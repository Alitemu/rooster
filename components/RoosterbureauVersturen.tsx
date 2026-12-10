'use client';

/**
 * "Naar het roosterbureau sturen" (2.10.0): the definitieve roster once more to the roosterbureau, and to
 * nobody else (POST /api/planner/period/[id]/roosterbureau-mail). "Definitief maken" sends it already, and a
 * change by hand goes on its own since 2.12.0 (components/RoosterbureauWijzigingen.tsx); this is for a mail
 * that failed, a roster made definitief before, or when the roosterbureau asks for it. Asks first, as
 * "Rooster opnieuw mailen" does. The explanation claims nothing it cannot know (audit after 2.11.0).
 */

import { useState } from 'react';
import { withBasePath } from '@/lib/basePath';
import { meldRoosterbureauVerstuurd } from '@/lib/roosterGewijzigd';
import { mailControleZin } from '@/components/RosterPublicationDialog';

export function RoosterbureauVersturen({ periodId, verzendlijstAan }: { periodId: string; verzendlijstAan: string | null }) {
  const [vraag, setVraag] = useState(false);
  const [bezig, setBezig] = useState(false);
  const [melding, setMelding] = useState<{ fout: boolean; tekst: string } | null>(null);

  const versturen = async () => {
    setBezig(true);
    setMelding(null);
    try {
      const res = await fetch(withBasePath(`/api/planner/period/${periodId}/roosterbureau-mail`), { method: 'POST' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setMelding({ fout: true, tekst: data?.error?.message ?? 'Versturen naar het roosterbureau is mislukt.' });
      } else if (data.data.roosterbureau.verstuurd) {
        setMelding({ fout: false, tekst: `Het rooster is naar het roosterbureau verstuurd. ${mailControleZin(verzendlijstAan)}` });
        meldRoosterbureauVerstuurd(periodId);
      } else {
        setMelding({ fout: true, tekst: data.data.roosterbureau.melding });
      }
    } catch {
      setMelding({ fout: true, tekst: 'Geen verbinding met de server. Controleer je netwerk.' });
    } finally {
      setBezig(false);
      setVraag(false);
    }
  };

  return (
    <div className="w-full space-y-2" data-testid="roosterbureau-versturen">
      {vraag ? (
        <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 space-y-2">
          <p className="text-sm text-blue-900">
            Het roosterbureau krijgt het hele definitieve rooster nog een keer per e-mail, met elke dienst op een eigen regel. De deelnemers krijgen niets.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={versturen}
              disabled={bezig}
              className="px-4 py-2 rounded font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:bg-neutral-400 transition-colors"
            >
              {bezig ? 'Bezig met versturen...' : 'Ja, versturen'}
            </button>
            <button
              type="button"
              onClick={() => setVraag(false)}
              disabled={bezig}
              className="px-4 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 transition-colors"
            >
              Annuleren
            </button>
          </div>
        </div>
      ) : (
        <>
        <p className="text-sm text-neutral-700" data-testid="roosterbureau-uitleg">
          Bij Definitief maken gaat het hele rooster vanzelf naar het roosterbureau. Een wijziging met de hand stuur je daarna los, vanuit de melding
          bovenaan de pagina. Hier stuur je het hele rooster nog een keer.
        </p>
        <button
          type="button"
          onClick={() => {
            setMelding(null);
            setVraag(true);
          }}
          className="px-4 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 transition-colors"
        >
          📨 Naar het roosterbureau sturen
        </button>
        </>
      )}
      {melding && (
        <p role={melding.fout ? 'alert' : 'status'} className={`text-sm ${melding.fout ? 'text-red-700' : 'text-neutral-800'}`}>
          {melding.tekst}
        </p>
      )}
    </div>
  );
}
