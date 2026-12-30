'use client';

/**
 * The codenamen of a dienst from before the names become names (2.102.0, lib/namen.ts zetOm): the planner first sees
 * who becomes who, with the address, and only then confirms. Whose address does not look like their own comes first
 * (2.103.0, lib/adresControle.ts). The server refuses when the list changed meanwhile.
 */

import { useState } from 'react';
import { withBasePath } from '@/lib/basePath';
import { foutTekst } from '@/lib/foutTekst';
import { adresWaarschuwing } from '@/lib/adresControle';
import type { LijstRegel, NaamDienst, Persoon } from '@/lib/namen';

const KNOP = 'px-3 py-2 rounded text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:bg-neutral-500';

export function NamenOmzetten({ dienst, mensen, roosterbureau, onGewijzigd }: { dienst: NaamDienst; mensen: Persoon[]; roosterbureau: string | null; onGewijzigd: (gelukt: boolean) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const zonder = mensen.filter((m) => m.doet_mee && !(m.voornaam && m.achternaam && m.email)).map((m) => m.codenaam);
  const lijst: LijstRegel[] = mensen
    .filter((m) => m.doet_mee || m.scherm_naam !== null)
    .map((m) => ({ person_id: m.person_id, van: m.schuilnaam ?? m.codenaam, naar: m.scherm_naam, email: m.email }));

  const twijfel = new Map(mensen.flatMap((m) => (m.doet_mee ? [[m.person_id, adresWaarschuwing(m, mensen)] as const] : [])).filter(([, w]) => w !== null));
  const opVolgorde = [...lijst.filter((r) => twijfel.has(r.person_id)), ...lijst.filter((r) => !twijfel.has(r.person_id))];

  const zetOm = async () => {
    setBezig(true);
    setFout(null);
    let gelukt = false;
    try {
      const res = await fetch(withBasePath('/api/planner/namen'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dienst, lijst }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Omzetten is mislukt.');
      gelukt = true;
    } catch (err) {
      setFout(foutTekst(err, 'Omzetten is mislukt.'));
    } finally {
      await onGewijzigd(gelukt);
      setBezig(false);
    }
  };

  return (
    <section className="card p-4 sm:p-6 space-y-3 border border-amber-300 bg-amber-50" data-testid="namen-omzetten" aria-label="Codenamen omzetten in namen">
      <h2 className="text-lg font-bold text-neutral-900">Codenamen omzetten in namen</h2>
      <p className="text-sm text-neutral-800">
        Deze dienst heeft nog codenamen. Zolang dat zo is, verstuurt de app geen uitnodigingen, herinneringen en andere mails. Vul
        hieronder van iedereen de naam en het e-mailadres in, loop de lijst na en bevestig hem. Dan staat overal de naam in plaats van
        de codenaam. Roosters, voorkeuren, saldo en links blijven bij dezelfde persoon.
      </p>
      {zonder.length > 0 ? (
        <p className="text-sm text-neutral-800" data-testid="omzetten-ontbreekt">
          Nog in te vullen: {zonder.join(', ')}. Doet iemand niet meer mee? Zet dan bij Personeel beheren een einddatum die voorbij is.
        </p>
      ) : !roosterbureau ? (
        <p className="text-sm text-neutral-800" data-testid="omzetten-roosterbureau">
          Iedereen is ingevuld. Vul hierboven nog het e-mailadres van het roosterbureau in. Daarna kun je de lijst bekijken en bevestigen.
        </p>
      ) : !open ? (
        <button type="button" onClick={() => setOpen(true)} className={KNOP}>
          Bekijk de lijst
        </button>
      ) : (
        <div className="space-y-3" data-testid="omzetten-lijst">
          <p className="text-sm font-medium text-neutral-900">
            Klopt elke regel? Leg hem naast je eigen lijst. Een verwisselde naam krijgt de diensten, het saldo en de link van een ander.
          </p>
          {twijfel.size > 0 && (
            <p className="text-sm font-medium text-amber-900" data-testid="omzetten-twijfel">
              ⚠ Kijk eerst naar {twijfel.size === 1 ? 'de bovenste regel. Dat adres past' : `de bovenste ${twijfel.size} regels. Die adressen passen`} misschien niet bij de naam.
            </p>
          )}
          <div className="border rounded bg-white overflow-auto max-h-96">
            <table className="w-full text-sm">
              <thead className="bg-neutral-100">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Codenaam</th>
                  <th className="px-3 py-2 text-left font-medium">Wordt</th>
                  <th className="px-3 py-2 text-left font-medium">E-mailadres</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {opVolgorde.map((r) => (
                  <tr key={r.person_id}>
                    <td className="px-3 py-1.5">{r.van}</td>
                    <td className="px-3 py-1.5 font-medium">{r.naar}</td>
                    <td className="px-3 py-1.5">
                      <span className="break-all">{r.email ?? 'doet niet meer mee, geen adres'}</span>
                      {twijfel.has(r.person_id) && <span className="block text-xs text-amber-900">⚠ {twijfel.get(r.person_id)}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-sm text-neutral-800">Terug naar codenamen kan daarna niet meer in de app.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={zetOm} disabled={bezig} className={KNOP}>
              {bezig ? 'Bezig…' : 'De lijst klopt, zet om'}
            </button>
            <button type="button" onClick={() => setOpen(false)} disabled={bezig} className="px-3 py-2 rounded text-sm font-medium border border-neutral-300 bg-white hover:bg-neutral-50">
              Annuleren
            </button>
          </div>
        </div>
      )}
      {fout && (
        <p role="alert" className="text-sm text-red-700">
          {fout}
        </p>
      )}
    </section>
  );
}
