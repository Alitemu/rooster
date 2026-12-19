import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { checkRateLimit, clearRateLimit, LINK_AANVRAAG_PER_DAG, recordAttempt } from '@/lib/rateLimit';
import { startSmtpSink, configureSmtp, clearSmtpConfig, type SmtpSink } from '@/tests/smtpSink';
import { POST as achterwacht } from './link-aanvragen/route';
import { POST as aios } from './aios/link-aanvragen/route';

/**
 * "Link kwijt?" has a cap per day, the achterwacht's and the AIOS's routes
 * together (2.25.0, the security audit): every request costs a mail from the
 * one Gmail account the app shares, and without the cap a few addresses at
 * 3 an hour could use its daily limit up, so that invitations, reminders and
 * the backup no longer went.
 */

let sink: SmtpSink;
beforeAll(async () => {
  sink = await startSmtpSink();
});
afterAll(async () => {
  await sink.close();
});
afterEach(() => {
  clearSmtpConfig();
  for (const key of ['link-aanvraag:unknown', 'link-aanvraag:alle', 'aios-link-aanvraag:unknown', 'aios-link-aanvraag:alle', LINK_AANVRAAG_PER_DAG.key]) {
    clearRateLimit(key);
  }
});

const vraag = async (route: typeof achterwacht, pad: string) =>
  (
    await route(
      new NextRequest(`https://rooster.test${pad}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'iemand@organisatie.example' }),
      })
    )
  ).status;

const vulDag = (n: number) => {
  for (let i = 0; i < n; i++) recordAttempt(LINK_AANVRAAG_PER_DAG.key, LINK_AANVRAAG_PER_DAG.windowMs);
};

describe('the cap per day on Link kwijt', () => {
  it('stays far below the daily limit of the Gmail account, and lasts a day', () => {
    expect(LINK_AANVRAAG_PER_DAG.max).toBeLessThanOrEqual(100);
    expect(LINK_AANVRAAG_PER_DAG.windowMs).toBe(24 * 60 * 60 * 1000);
  });

  it('refuses both routes once the day is full, also with the limits per caller and per quarter untouched', async () => {
    vulDag(LINK_AANVRAAG_PER_DAG.max);
    expect(await vraag(achterwacht, '/api/link-aanvragen')).toBe(429);
    expect(await vraag(aios, '/api/aios/link-aanvragen')).toBe(429);
  });

  it('counts a request of the achterwacht against the AIOS too', async () => {
    configureSmtp(sink);
    vulDag(LINK_AANVRAAG_PER_DAG.max - 1);
    expect(await vraag(achterwacht, '/api/link-aanvragen')).toBe(200);
    expect(checkRateLimit(LINK_AANVRAAG_PER_DAG.key, LINK_AANVRAAG_PER_DAG.max).allowed).toBe(false);
    expect(await vraag(aios, '/api/aios/link-aanvragen')).toBe(429);
  });
});
