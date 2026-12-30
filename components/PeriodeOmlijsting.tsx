'use client';

/**
 * The frame of a page behind the period (2.7.0, the planner's wish): one person, Lege diensten aanvullen,
 * Eerdere toewijzingen and Personeel beheren reached from a period. The list of the period's sections
 * stays on the left (below 1100 px behind the button in the blue bar) and the blue bar names the period,
 * as on the period page itself. Clicking through used to take the menu away.
 *
 * The list is the period page's (lib/periodeIndeling.ts periodeOnderdelen): this page asks the same
 * routes for what its summaries name. Each item is a link back to the period page, on that section.
 * What a route does not answer leaves its summary out; it never stops the page.
 */

import { useEffect, useState, type ReactNode } from 'react';
import { withBasePath } from '@/lib/basePath';
import { periodeStatusTekst } from '@/lib/statusLabels';
import { ADRES, onderdelenInLijst, periodeOnderdelen, type OnderdeelSleutel } from '@/lib/periodeIndeling';
import { OnderdelenMenu, PeriodeInKop, type OnderdelenWaarde } from './PeriodeOnderdelen';
import { RoosterbureauWijzigingen } from './RoosterbureauWijzigingen';

interface Stand {
  naam: string;
  statusTekst: string;
  waarde: OnderdelenWaarde;
}

const leeg = (periodId: string): OnderdelenWaarde => ({
  onderdelen: {} as OnderdelenWaarde['onderdelen'],
  actief: null,
  inLijst: new Set<OnderdeelSleutel>(),
  adresVoor: (k) => withBasePath(`/planner/period/${periodId}?onderdeel=${ADRES[k]}`),
});

async function vraag(adres: string): Promise<{ data?: unknown } | null> {
  try {
    const res = await fetch(adres);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

/** What the list of a period is made of, from the routes the period page reads too. */
export function usePeriodeOnderdelen(periodId: string | null): Stand | null {
  const [stand, setStand] = useState<Stand | null>(null);
  useEffect(() => {
    if (!periodId) return;
    let actueel = true;
    (async () => {
      const [periode, dashboard, mail, ik, lege, voorstellen] = await Promise.all([
        vraag(withBasePath(`/api/periods/${periodId}`)),
        vraag(withBasePath(`/api/planner/period/${periodId}/dashboard`)),
        vraag(withBasePath('/api/planner/mail-settings')),
        vraag(withBasePath('/api/auth/me')),
        vraag(withBasePath(`/api/planner/period/${periodId}/unfilled-slots/count`)),
        vraag(withBasePath(`/api/planner/period/${periodId}/rebalance-suggestions`)),
      ]);
      const d = dashboard?.data as
        | {
            status: string;
            definitief_op: string | null;
            large_imbalances: unknown[];
            total_staff: number;
            submission_stats: { confirmed: number; in_progress: number; not_started: number };
            assignment_count: number;
          }
        | undefined;
      if (!actueel || !d) return;
      const m = mail?.data as { uitgeschakeld?: boolean; ingesteld?: boolean; tegengehouden?: string | null; laatste_fout?: string | null; roosterbureau_ontbreekt?: boolean } | undefined;
      // The same rule as the notice about mail on the period page (components/MailWarning.tsx).
      const mailMelding = Boolean(m && (m.uitgeschakeld || !m.ingesteld || m.tegengehouden || m.laatste_fout || m.roosterbureau_ontbreekt));
      const statusTekst = periodeStatusTekst(d.status, Boolean(d.definitief_op));
      const aantalVoorstellen = Array.isArray(voorstellen?.data) ? voorstellen.data.length : null;
      const onderdelen = periodeOnderdelen({
        status: d.status,
        statusTekst,
        definitief: Boolean(d.definitief_op),
        meldingen: (mailMelding ? 1 : 0) + (d.large_imbalances.length > 0 ? 1 : 0),
        legeDiensten: (lege?.data as { count?: number } | undefined)?.count ?? null,
        totaalPersonen: d.total_staff,
        stats: d.submission_stats,
        beheerder: (ik?.data as { role?: string } | undefined)?.role === 'ADMIN',
        voorstellen: aantalVoorstellen,
        toewijzingen: d.assignment_count,
      });
      setStand({
        naam: (periode?.data as { naam?: string } | undefined)?.naam ?? '',
        statusTekst,
        waarde: { ...leeg(periodId), onderdelen, inLijst: onderdelenInLijst(onderdelen, aantalVoorstellen) },
      });
    })();
    return () => {
      actueel = false;
    };
  }, [periodId]);
  return stand;
}

/**
 * periodId null: Personeel beheren opened without a period (from the start page). The same tree then,
 * only without the list, so the page is not built up again once it knows the period.
 */
export function PeriodeOmlijsting({ periodId, children }: { periodId: string | null; children: ReactNode }) {
  const stand = usePeriodeOnderdelen(periodId);
  // One tree from the start, with an empty list while it loads: the page's own content is not built up
  // again when the list arrives.
  return (
    <div className="min-[1100px]:flex min-[1100px]:items-stretch">
      <aside id="onderdelen-links" className="onderdelen-links" />
      <div className="container-main py-8 min-[1100px]:flex-1 min-[1100px]:min-w-0">
        {periodId && stand?.naam && <PeriodeInKop naam={stand.naam} status={stand.statusTekst} alsKop={false} />}
        <OnderdelenMenu waarde={stand?.waarde ?? leeg(periodId ?? '')} zonderLijst={!periodId}>
          <div className="space-y-6">
            {/* What the roosterbureau does not have yet (2.12.0): above every page behind the period. */}
            {periodId && <RoosterbureauWijzigingen periodId={periodId} />}
            {children}
          </div>
        </OnderdelenMenu>
      </div>
    </div>
  );
}
