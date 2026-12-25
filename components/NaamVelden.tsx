'use client';

/** Voornaam, achternaam and e-mailadres, for adding someone while the dienst works with names (2.99.0, lib/poolLeden.ts). */

export interface NaamInvoer {
  voornaam: string;
  achternaam: string;
  email: string;
}
export const LEGE_NAAM: NaamInvoer = { voornaam: '', achternaam: '', email: '' };

const VELDEN = [
  ['voornaam', 'Voornaam', 'Anna'],
  ['achternaam', 'Tussenvoegsel en achternaam', 'de Vries'],
  ['email', 'E-mailadres', ''],
] as const;

export function NaamVelden({ id, waarde, onChange }: { id: string; waarde: NaamInvoer; onChange: (w: NaamInvoer) => void }) {
  return VELDEN.map(([veld, label, voorbeeld]) => (
    <div key={veld}>
      <label htmlFor={`${id}-${veld}`} className="block text-xs font-medium text-neutral-600 mb-1">
        {label}
      </label>
      <input
        id={`${id}-${veld}`}
        type={veld === 'email' ? 'email' : 'text'}
        autoComplete="off"
        value={waarde[veld]}
        placeholder={voorbeeld && `bijv. ${voorbeeld}`}
        onChange={(e) => onChange({ ...waarde, [veld]: e.target.value })}
        className="w-full px-2 py-2 border rounded text-sm"
      />
    </div>
  ));
}
