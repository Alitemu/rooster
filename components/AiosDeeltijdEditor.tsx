'use client';

/**
 * The AIOS's part-time days, on their own screen (app/aios/[token]): a copy
 * of components/ParttimePatternEditor.tsx with the AIOS's routes
 * (/api/aios/deelnemer/[id]/deeltijd) and what a part-time day means for
 * them, not a change to it (docs/development/diensten.md, "Copied, not
 * changed").
 */

import { useState, useId } from 'react';
import { withBasePath } from '@/lib/basePath';
import { foutTekst } from '@/lib/aiosFoutTekst';
import { DatumVeld, DatumTekst } from '@/components/DatumVeld';

export interface ParttimePattern {
  id: string;
  weekdag: string;
  frequentie: string;
  geldig_vanaf: string;
  geldig_tot: string;
}

interface Props {
  personId: string;
  patterns: ParttimePattern[];
  defaultVanaf: string;
  defaultTot: string;
  readOnly?: boolean; // True once the period's deadline has passed - view only
  onPatternsChange: (patterns: ParttimePattern[]) => void;
}

// Full map (incl. weekend) so any pre-existing pattern still displays
// correctly. Selectable options below are deliberately narrower: a
// part-time pattern only ever means "I don't work this weekday" - weekend
// shifts are their own separate WEEKEND counter, not something a part-time
// pattern blocks.
const WEEKDAG_LABEL: Record<string, string> = {
  MA: 'Maandag',
  DI: 'Dinsdag',
  WO: 'Woensdag',
  DO: 'Donderdag',
  VR: 'Vrijdag',
  ZA: 'Zaterdag',
  ZO: 'Zondag',
};

const WEEKDAG_OPTIONS = ['MA', 'DI', 'WO', 'DO', 'VR'];

const FREQUENTIE_LABEL: Record<string, string> = {
  ELKE_WEEK: 'Elke week',
  EVEN_WEKEN: 'Even weken',
  ONEVEN_WEKEN: 'Oneven weken',
};

const emptyForm = (defaultVanaf: string, defaultTot: string) => ({
  weekdag: 'MA',
  frequentie: 'ELKE_WEEK',
  geldig_vanaf: defaultVanaf,
  geldig_tot: defaultTot,
});

export function AiosDeeltijdEditor({
  personId,
  patterns,
  defaultVanaf,
  defaultTot,
  readOnly = false,
  onPatternsChange,
}: Props) {
  const veldId = useId();
  const [form, setForm] = useState(emptyForm(defaultVanaf, defaultTot));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);

  const refresh = async () => {
    try {
      const res = await fetch(withBasePath(`/api/aios/deelnemer/${personId}/deeltijd`));
      if (!res.ok) throw new Error();
      const data = await res.json();
      onPatternsChange(data.data);
    } catch {
      // The mutation itself already succeeded (this only re-fetches the
      // list afterwards) - without surfacing this, a save/delete that
      // worked looks like it silently did nothing, since the list the
      // participant sees never updates.
      setError('Wijziging opgeslagen, maar de lijst kon niet worden vernieuwd. Ververs de pagina.');
    }
  };

  const startEdit = (pattern: ParttimePattern) => {
    setError(null);
    setWarning(null);
    setEditingId(pattern.id);
    setForm({
      weekdag: pattern.weekdag,
      frequentie: pattern.frequentie,
      geldig_vanaf: pattern.geldig_vanaf,
      geldig_tot: pattern.geldig_tot,
    });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setForm(emptyForm(defaultVanaf, defaultTot));
    setError(null);
  };

  const handleSubmit = async () => {
    setSaving(true);
    setError(null);
    setWarning(null);
    try {
      const url = editingId
        ? withBasePath(`/api/aios/deelnemer/${personId}/deeltijd/${editingId}`)
        : withBasePath(`/api/aios/deelnemer/${personId}/deeltijd`);
      const res = await fetch(url, {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Opslaan van deeltijdpatroon mislukt');
      if (data.data?.warning) setWarning(data.data.warning);

      cancelEdit();
      await refresh();
    } catch (err) {
      setError(foutTekst(err, 'Opslaan van deeltijdpatroon mislukt'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (patternId: string) => {
    setRemovingId(patternId);
    setError(null);
    setWarning(null);
    try {
      const res = await fetch(withBasePath(`/api/aios/deelnemer/${personId}/deeltijd/${patternId}`), {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Verwijderen van deeltijdpatroon mislukt');

      if (editingId === patternId) cancelEdit();
      if (data.data?.warning) setWarning(data.data.warning);
      await refresh();
    } catch (err) {
      setError(foutTekst(err, 'Verwijderen van deeltijdpatroon mislukt'));
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <div className="card p-6 space-y-4">
      <div>
        <h3 className="font-bold text-lg mb-1">Deeltijdpatroon instellen</h3>
        <p className="text-sm text-neutral-600">
          Werk je een vaste dag (of om de week) niet? Geef dat hier op. Op die dag krijg je dan geen
          uitloopdienst. Je avond op die dag staat op liever niet: het rooster plant hem alleen als het niet
          anders kan. Wil je hem juist wel, kies dan voorkeur. Wil je hem echt niet, blokkeer hem dan. Een
          nachtdienst of weekenddienst kan gewoon.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{error}</div>
      )}
      {warning && (
        <div className="p-3 rounded bg-amber-50 border border-amber-200 text-sm text-amber-900">{warning}</div>
      )}

      {patterns.length > 0 && (
        <div className="space-y-2">
          {patterns.map((p) => (
            <div
              key={p.id}
              className="flex flex-wrap items-center justify-between gap-2 p-3 rounded border border-neutral-200 bg-neutral-50 text-sm"
            >
              <div>
                <span className="font-medium">{WEEKDAG_LABEL[p.weekdag] || p.weekdag}</span>
                <span className="text-neutral-600"> · {FREQUENTIE_LABEL[p.frequentie] || p.frequentie}</span>
                <span className="text-neutral-500 text-xs block sm:inline sm:ml-2">
                  <DatumTekst iso={p.geldig_vanaf} /> t/m <DatumTekst iso={p.geldig_tot} />
                </span>
              </div>
              {!readOnly && (
                <div className="flex gap-3 shrink-0">
                  <button
                    onClick={() => startEdit(p)}
                    className="text-xs font-medium text-blue-600 hover:text-blue-800"
                  >
                    Bewerken
                  </button>
                  <button
                    onClick={() => handleDelete(p.id)}
                    disabled={removingId === p.id}
                    className="text-xs font-medium text-red-600 hover:text-red-800 disabled:opacity-50"
                  >
                    {removingId === p.id ? 'Bezig…' : 'Verwijderen'}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {readOnly ? (
        <div className="border-t border-neutral-200 pt-4">
          <p className="text-sm text-neutral-600">
            Deze periode is gesloten voor wijzigingen. Deeltijdpatronen kun je nu alleen nog bekijken.
          </p>
        </div>
      ) : (
      <div className="border-t border-neutral-200 pt-4 space-y-3">
        <p className="text-sm font-medium text-neutral-800">
          {editingId ? 'Patroon bewerken' : 'Nieuw patroon toevoegen'}
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <label htmlFor={`${veldId}-0`} className="block text-xs font-medium text-neutral-600 mb-1">Dag</label>
            <select id={`${veldId}-0`}
              value={form.weekdag}
              onChange={(e) => setForm({ ...form, weekdag: e.target.value })}
              className="w-full px-2 py-2 border border-neutral-300 rounded text-sm"
            >
              {WEEKDAG_OPTIONS.map((code) => (
                <option key={code} value={code}>{WEEKDAG_LABEL[code]}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${veldId}-1`} className="block text-xs font-medium text-neutral-600 mb-1">Frequentie</label>
            <select id={`${veldId}-1`}
              value={form.frequentie}
              onChange={(e) => setForm({ ...form, frequentie: e.target.value })}
              className="w-full px-2 py-2 border border-neutral-300 rounded text-sm"
            >
              {Object.entries(FREQUENTIE_LABEL).map(([code, label]) => (
                <option key={code} value={code}>{label}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${veldId}-2`} className="block text-xs font-medium text-neutral-600 mb-1">Vanaf</label>
            <DatumVeld id={`${veldId}-2`}
              value={form.geldig_vanaf}
              onChange={(waarde) => setForm({ ...form, geldig_vanaf: waarde })}
              className="w-full px-2 py-2 border border-neutral-300 rounded text-sm"
            />
          </div>
          <div>
            <label htmlFor={`${veldId}-3`} className="block text-xs font-medium text-neutral-600 mb-1">Tot en met</label>
            <DatumVeld id={`${veldId}-3`}
              value={form.geldig_tot}
              onChange={(waarde) => setForm({ ...form, geldig_tot: waarde })}
              className="w-full px-2 py-2 border border-neutral-300 rounded text-sm"
            />
          </div>
        </div>
        <div className="flex gap-3">
          <button
            onClick={handleSubmit}
            disabled={saving || !form.geldig_vanaf || !form.geldig_tot}
            className="px-4 py-2 rounded font-medium text-sm bg-blue-600 text-white hover:bg-blue-700
              disabled:bg-neutral-300 transition-colors"
          >
            {saving ? 'Bezig…' : editingId ? 'Wijzigen opslaan' : 'Toevoegen'}
          </button>
          {editingId && (
            <button
              onClick={() => {
                cancelEdit();
                setWarning(null);
              }}
              className="px-4 py-2 rounded font-medium text-sm bg-neutral-200 text-neutral-900 hover:bg-neutral-300 transition-colors"
            >
              Annuleren
            </button>
          )}
        </div>
      </div>
      )}
    </div>
  );
}
