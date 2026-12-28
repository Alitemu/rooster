/**
 * In-memory rate limiting for auth endpoints.
 *
 * This app runs as a single Next.js process (docker-compose.yml has no
 * horizontal scaling and no shared cache like Redis), so a plain in-memory
 * map keyed by client+route is enough and matches the rest of the stack's
 * "no extra infrastructure" approach.
 *
 * Checking and counting are deliberately separate calls: checkRateLimit()
 * only reads, and a caller records an attempt explicitly. Auth routes
 * record ONLY failures, because counting successes breaks legitimate use
 * here: every staff member reaches this app through one hospital NAT, so
 * they all share a single client IP. Counting every attempt meant 30
 * participants opening their personal link (one verify-link call per page
 * load) exhausted the shared allowance, and the 31st got a 429 that the
 * participant page renders as "Ongeldige of verlopen toegangslink" - which
 * sends someone chasing a replacement link they never needed. Counting
 * only failures leaves brute-force (all failures) fully limited while
 * normal use never consumes the allowance at all.
 */

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
const WINDOW_MS = 15 * 60 * 1000;

/** Drop expired buckets so the map doesn't grow without bound under a flood of distinct keys. */
function sweepExpired(now: number): void {
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

/**
 * Read-only: is this key still allowed an attempt? Never counts anything
 * itself - see recordAttempt.
 */
export function checkRateLimit(
  key: string,
  maxAttempts: number
): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const bucket = buckets.get(key);

  if (!bucket || bucket.resetAt <= now) {
    return { allowed: true, retryAfterSeconds: 0 };
  }

  if (bucket.count >= maxAttempts) {
    return { allowed: false, retryAfterSeconds: Math.ceil((bucket.resetAt - now) / 1000) };
  }

  return { allowed: true, retryAfterSeconds: 0 };
}

/**
 * Count one attempt against this key. Auth routes call this only when an
 * attempt actually failed; routes that limit a costly operation rather
 * than a guess (e.g. a password reset request) call it for every attempt.
 *
 * The window starts at the first counted attempt and is not extended by
 * later ones, so a blocked key always frees itself within the window
 * (WINDOW_MS unless the caller asks for another).
 */
export function recordAttempt(key: string, windowMs: number = WINDOW_MS): void {
  const now = Date.now();
  if (buckets.size > 10000) sweepExpired(now);

  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }

  bucket.count += 1;
}

/** Forget a key's counted attempts (e.g. after a successful login). */
export function clearRateLimit(key: string): void {
  buckets.delete(key);
}

/**
 * Checks every key and, only when none of them has reached its maximum,
 * counts one attempt on each - in one synchronous step, so call it right
 * before the comparison it guards and after the last await before that.
 *
 * Checking first and counting a failure only after an awaited password
 * comparison let a burst through: thirty guesses sent at once all passed
 * the check before the first of them was counted, and all thirty were
 * compared (audit 8, app/api/auth/rateLimitConcurrency.test.ts). Counted
 * up front, the eleventh is refused whatever the timing. An attempt that
 * turns out not to be a failed guess (the right password, a first step
 * that is not a guess at all) is given back with releaseAttempt.
 */
export function takeAttempt(limits: ReadonlyArray<readonly [key: string, max: number]>): {
  allowed: boolean;
  retryAfterSeconds: number;
} {
  for (const [key, max] of limits) {
    const limit = checkRateLimit(key, max);
    if (!limit.allowed) return limit;
  }
  for (const [key] of limits) recordAttempt(key);
  return { allowed: true, retryAfterSeconds: 0 };
}

/** Gives back one attempt takeAttempt counted. */
export function releaseAttempt(key: string): void {
  const bucket = buckets.get(key);
  if (!bucket) return;
  bucket.count -= 1;
  if (bucket.count <= 0) buckets.delete(key);
}

/**
 * "Link kwijt?" for a day, the achterwacht's and the AIOS's routes together
 * (2.25.0, the security audit). Every request costs a mail from the one Gmail
 * account the app shares, whose daily limit (about 500) the invitations,
 * reminders and the backup need too, and issues a fresh link for every
 * participant. Without a day's cap a few addresses at 3 an hour could use the
 * whole limit up. The form asks both routes, so 100 is some 50 requests: far
 * more than a ward asks in a day.
 */
export const LINK_AANVRAAG_PER_DAG = { key: 'link-aanvraag:dag', max: 100, windowMs: 24 * 60 * 60 * 1000 } as const;

/**
 * "Link kwijt?" once a dienst works with names (2.101.0): the app knows whose address it is, so only a mail that
 * goes out counts. Counting every request, as above, let an outsider lock everyone out with a hundred made-up
 * addresses. Per person five a day, and a hundred for both diensten together to spare the Gmail account's limit, in
 * a count of its own: the one above still fills up with the requests to a dienst with codenamen. Past either
 * nothing goes out and the answer stays the same, or it would tell which addresses the app knows.
 */
export const LINK_PER_PERSOON = { key: (personId: string) => `link-aanvraag-persoon:${personId}`, max: 5, windowMs: 24 * 60 * 60 * 1000 } as const;
export const LINK_NAMEN_PER_DAG = { key: 'link-aanvraag-namen:dag', max: 100, windowMs: 24 * 60 * 60 * 1000 } as const;

/** Whether one more link may go to this person now, and counts it when it may. */
export function neemLinkVoor(personId: string): boolean {
  const eigen = LINK_PER_PERSOON.key(personId);
  if (!checkRateLimit(eigen, LINK_PER_PERSOON.max).allowed) return false;
  if (!checkRateLimit(LINK_NAMEN_PER_DAG.key, LINK_NAMEN_PER_DAG.max).allowed) {
    console.warn(`[link-aanvragen] de limiet van ${LINK_NAMEN_PER_DAG.max} links per dag is bereikt`);
    return false;
  }
  recordAttempt(eigen, LINK_PER_PERSOON.windowMs);
  recordAttempt(LINK_NAMEN_PER_DAG.key, LINK_NAMEN_PER_DAG.windowMs);
  return true;
}

/**
 * The beheerder's password reset ("Link kwijt?" with the Gmail address of
 * Mailinstellingen, lib/wachtwoordHerstel.ts) for a day, a count of its own
 * (2.25.2, the audit of 2.2.0). It used to share the participants' limits:
 * a flood of requests for other addresses filled them and so locked the
 * beheerder out of the one way back in. Each request mails the Gmail
 * account itself; ten a day is far more than a beheerder needs. Past it the
 * answer stays the same and nothing is sent. The per caller limit still
 * holds for it.
 */
export const HERSTEL_AANVRAAG_PER_DAG = { key: 'herstel-aanvraag:dag', max: 10, windowMs: 24 * 60 * 60 * 1000 } as const;

/**
 * Client identifier for rate-limiting keys.
 *
 * Only trusts `X-Real-IP` when TRUST_PROXY_HEADERS is explicitly enabled,
 * which docker-compose.yml sets because that deployment always has Caddy
 * in front setting the header itself (`header_up X-Real-IP
 * {http.request.remote.host}` - no `+`, so it replaces rather than appends
 * and a client can never forge it there). Without a trusted proxy the
 * header is attacker-controlled in both directions: rotating it walks past
 * the limit entirely, and spoofing someone else's address locks that
 * person out. A Next.js route handler has no access to the real socket
 * address, so the safe fallback is one shared bucket - acceptable because
 * only failures are counted (see the module docstring), meaning normal use
 * never fills it.
 */
export function getClientIp(req: { headers: { get(name: string): string | null } }): string {
  if (process.env.TRUST_PROXY_HEADERS !== 'true') return 'unknown';
  const realIp = req.headers.get('x-real-ip');
  if (realIp) return realIp.trim();
  return 'unknown';
}

export function rateLimitedResponseBody(retryAfterSeconds: number) {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return {
    success: false as const,
    error: {
      code: 'RATE_LIMITED',
      message: `Te veel pogingen. Probeer het over ${minutes} ${minutes === 1 ? 'minuut' : 'minuten'} opnieuw.`,
    },
  };
}
