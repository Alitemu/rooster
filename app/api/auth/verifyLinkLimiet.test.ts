import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { hashToken } from '@/lib/auth';
import { clearRateLimit } from '@/lib/rateLimit';
import { GET as verifyLink } from './verify-link/route';
import { buildWorld, deleteRowsAfter, insert, now, rowidSnapshot, tag } from '../../../tests/fixtures/dienstWorlds';

/**
 * The whole ward reaches the app from one address. Thirty wrong links from
 * one colleague used to lock everyone out of their own link for a quarter of
 * an hour: the limit was checked before the link was looked up. Since 2.25.0
 * a link that works is always let through; only a wrong one past the
 * allowance answers 429 (the security audit).
 */

let snapshot: Map<string, number>;
const goed = `limiet-goed-${tag}`;
const ingetrokken = `limiet-ingetrokken-${tag}`;

const vraag = async (token: string) => (await verifyLink(new NextRequest(`http://localhost/api/auth/verify-link?token=${token}`))).status;

beforeAll(() => {
  snapshot = rowidSnapshot();
  const w = buildWorld('ACHTERWACHT');
  insert('dienstrooster_person_access_link', { person_id: w.x, geldt_voor_periode_id: w.period, token_hash: hashToken(goed), aangemaakt_op: now });
  insert('dienstrooster_person_access_link', {
    person_id: w.y,
    geldt_voor_periode_id: w.period,
    token_hash: hashToken(ingetrokken),
    aangemaakt_op: now,
    ingetrokken_op: now,
  });
});
afterAll(() => deleteRowsAfter(snapshot));
beforeEach(() => clearRateLimit('verify-link:unknown'));

describe('the limit on wrong personal links', () => {
  it('stops the 31st wrong link, but a link that works still opens', async () => {
    for (let i = 0; i < 30; i++) expect(await vraag(`fout-${i}-${tag}`)).toBe(401);
    expect(await vraag(`fout-31-${tag}`)).toBe(429);
    expect(await vraag(ingetrokken)).toBe(429);
    expect(await vraag(goed)).toBe(200);
    expect(await vraag(goed)).toBe(200);
  });

  it('counts a revoked link as a wrong one, and a link that works not at all', async () => {
    for (let i = 0; i < 40; i++) expect(await vraag(goed)).toBe(200);
    for (let i = 0; i < 29; i++) expect(await vraag(`fout-b${i}-${tag}`)).toBe(401);
    expect(await vraag(ingetrokken)).toBe(401);
    expect(await vraag(`fout-b-laatste-${tag}`)).toBe(429);
  });
});
