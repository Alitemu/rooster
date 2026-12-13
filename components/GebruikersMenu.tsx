'use client';

/**
 * The account and the app's settings on the planner's start page, behind one button (2.13.0, step 3 of
 * the planner's six points): Wachtwoord wijzigen and Uitloggen for everyone, and for the beheerder
 * Accounts beheren, Mailinstellingen and Back-up. Five buttons stood in the row next to the periods'
 * own until then, and wrapped onto a second row on a laptop.
 *
 * A disclosure, not an ARIA menu: a button that shows a list of ordinary buttons and one link, so Tab
 * goes through them as anywhere else. Escape and a click next to it close it, the focus back on the
 * button; choosing an item closes it too, with the focus on the button, where a dialog gives it back.
 * Shared by both diensten, as the start page is.
 */

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';

interface Props {
  beheerder: boolean;
  onWachtwoord: () => void;
  onMailinstellingen: () => void;
  onBackup: () => void;
  onUitloggen: () => void;
}

/** w-60 in pixels. */
const LIJST_BREEDTE = 240;

const ITEM = 'block w-full text-left px-4 py-2 text-sm text-neutral-900 hover:bg-neutral-100 focus:bg-neutral-100 focus:outline-none';

export function GebruikersMenu({ beheerder, onWachtwoord, onMailinstellingen, onBackup, onUitloggen }: Props) {
  const [open, setOpen] = useState(false);
  // Opens to the right of the button when it stands near the left edge (a phone, where the row wraps):
  // aligned to its right edge the list ran off the screen there.
  const [naarRechts, setNaarRechts] = useState(false);
  const knopRef = useRef<HTMLButtonElement>(null);
  const kaderRef = useRef<HTMLDivElement>(null);
  const lijstId = useId();

  useEffect(() => {
    if (!open) return;
    const toets = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      knopRef.current?.focus();
    };
    const klik = (e: MouseEvent) => {
      if (!kaderRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', toets);
    document.addEventListener('mousedown', klik);
    return () => {
      document.removeEventListener('keydown', toets);
      document.removeEventListener('mousedown', klik);
    };
  }, [open]);

  // Every item closes the list before it does its work: a dialog it opens is then the only thing on top.
  // The focus goes to the button first, so the dialog gives it back there when it closes: the item that
  // opened it is gone by then.
  const kies = (actie: () => void) => () => {
    setOpen(false);
    knopRef.current?.focus();
    actie();
  };

  return (
    <div ref={kaderRef} className="relative">
      <button
        ref={knopRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? lijstId : undefined}
        onClick={() => {
          if (!open) setNaarRechts((knopRef.current?.getBoundingClientRect().right ?? 0) < LIJST_BREEDTE + 16);
          setOpen(!open);
        }}
        className="btn-secondary"
        data-testid="gebruikersmenu"
      >
        👤 {beheerder ? 'Account en beheer' : 'Account'} <span aria-hidden="true" className="ml-1">▾</span>
      </button>
      {open && (
        <div id={lijstId} className={`absolute ${naarRechts ? 'left-0' : 'right-0'} z-40 mt-2 w-60 max-w-[calc(100vw-2rem)] rounded-lg border border-neutral-200 bg-white py-1 shadow-lg`}>
          <button type="button" className={ITEM} onClick={kies(onWachtwoord)}>
            Wachtwoord wijzigen
          </button>
          {beheerder && (
            <>
              <p className="px-4 pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-neutral-600">Beheer</p>
              <Link href="/planner/accounts" className={ITEM} onClick={() => setOpen(false)}>
                Accounts beheren
              </Link>
              {/* The Gmail account is the app's, not a period's (since 2.13.0 only here). */}
              <button type="button" className={ITEM} onClick={kies(onMailinstellingen)}>
                Mailinstellingen
              </button>
              {/* The backup by mail and its restore: the whole database, both diensten. */}
              <button type="button" className={ITEM} onClick={kies(onBackup)}>
                Back-up
              </button>
            </>
          )}
          <div className="my-1 border-t border-neutral-200" />
          <button type="button" className={ITEM} onClick={kies(onUitloggen)}>
            Uitloggen
          </button>
        </div>
      )}
    </div>
  );
}
