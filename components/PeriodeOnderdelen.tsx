'use client';

/**
 * The list of the period's sections and the period in the blue bar (1.9.0 to 1.12.0 on the period page,
 * since 2.7.0 its own file): the period page shows it with the section on screen, the pages behind the
 * period (one person, Lege diensten aanvullen, Eerdere toewijzingen, Personeel beheren) show the same
 * list, so the menu on the left never goes when the planner clicks through (the planner's wish).
 *
 * What the list holds comes from lib/periodeIndeling.ts periodeOnderdelen, for both, so the two cannot
 * drift apart. On the period page a click changes the section in the browser itself (`kies`); on a page
 * behind the period an item is a plain link back to the period page, on that section.
 */

import { useEffect, useId, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { ADRES, BOVEN, GROEPEN, type OnderdeelSleutel } from '@/lib/periodeIndeling';
import { InPlek } from './InPlek';

export interface OnderdelenWaarde {
  onderdelen: Record<OnderdeelSleutel, { titel: string; hint?: string }>;
  /** The section on screen; null on a page behind the period, where none is. */
  actief: OnderdeelSleutel | null;
  inLijst: ReadonlySet<OnderdeelSleutel>;
  adresVoor: (key: OnderdeelSleutel) => string;
  /** The period page: a click changes the section in the browser itself. Absent: the link is followed. */
  kies?: (key: OnderdeelSleutel) => void;
}

/**
 * Brings the chosen section on screen with its title (1.10.0): the page stays where it was scrolled to,
 * so after a long section the next one began above the screen. Then the focus: the button a next step
 * points to, else the title.
 */
export function toonOnderdeel(adres: string, elementId?: string, poging = 0) {
  const sectie = document.querySelector<HTMLElement>(`[data-testid="onderdeel-${adres}"]`);
  if (!sectie) return;
  const knop = elementId ? document.getElementById(elementId) : null;
  // The button of a section that still loads: a moment later, then the title after all.
  if (elementId && !knop && poging < 5) {
    window.setTimeout(() => toonOnderdeel(adres, elementId, poging + 1), 100);
    return;
  }
  if (knop) {
    knop.scrollIntoView({ block: 'center' });
    knop.focus({ preventScroll: true });
    return;
  }
  const marge = parseFloat(getComputedStyle(sectie).scrollMarginTop) || 0;
  const top = sectie.getBoundingClientRect().top;
  if (top < marge || top > window.innerHeight * 0.6) sectie.scrollIntoView({ block: 'start' });
  sectie.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
}

/** A click that opens the link elsewhere (new tab, new window) is the browser's. */
const gewoneKlik = (e: MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/**
 * The sections: the list all the way left on a wide screen, the menu behind the button in the blue bar on
 * a narrow one. "Periode" and its roster on top under no heading (2.13.0); the sections of a group moved in under its heading
 * with a thin line down the group (1.12.0, the planner's choice out of three sketches), so the headings
 * read as headings and it shows what belongs to each.
 */
function OnderdelenLijst({ waarde, naKeuze }: { waarde: OnderdelenWaarde; naKeuze?: () => void }) {
  // A link with the section's address, so it opens in a new tab too. On the period page a plain click
  // changes the address in the browser itself (waarde.kies): no request to the server.
  const item = (k: OnderdeelSleutel) => {
    const { titel, hint } = waarde.onderdelen[k];
    const actief = k === waarde.actief;
    return (
      <a
        key={k}
        href={waarde.adresVoor(k)}
        aria-current={actief ? 'page' : undefined}
        onClick={(e) => {
          if (!waarde.kies || !gewoneKlik(e)) return;
          e.preventDefault();
          naKeuze?.();
          waarde.kies(k);
        }}
        className={`block px-3 py-2.5 rounded-lg ${actief ? 'bg-blue-700 text-white' : 'hover:bg-neutral-50'}`}
      >
        <span className="block font-medium">{titel}</span>
        {hint && <span className={`block text-xs ${actief ? 'text-blue-100' : 'text-neutral-600'}`}>{hint}</span>}
      </a>
    );
  };
  return (
    <>
      {BOVEN.filter((k) => waarde.inLijst.has(k)).map((k) => item(k))}
      {GROEPEN.map((groep) => {
        const items = groep.onderdelen.filter((k) => waarde.inLijst.has(k));
        if (items.length === 0) return null;
        return (
          <div key={groep.naam}>
            <p className="px-3 pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-neutral-600">{groep.naam}</p>
            <div className="ml-4 pl-1.5 border-l-2 border-neutral-300">{items.map((k) => item(k))}</div>
          </div>
        );
      })}
    </>
  );
}

/**
 * The frame of the sections: the list of sections and what is next to it.
 *
 * 1.12.0 (the planner's wish): the list is no longer a column inside the page, below everything that
 * stood above the sections. On a wide screen it stands all the way left, from the blue bar down
 * (onderdelen-links, the page's own column). Below 1100 px its button is in the blue bar, left of
 * "Dienstrooster" (kop-links), and the list slides in from the left under that bar, which sticks to the
 * top there so the button is always in reach.
 */
export function OnderdelenMenu({
  waarde,
  naWisselRef,
  zonderLijst = false,
  children,
}: {
  waarde: OnderdelenWaarde;
  /** The period page: the section a click just chose, and the button a next step points to in it. */
  naWisselRef?: RefObject<{ sectie: OnderdeelSleutel; element?: string } | null>;
  /** Personeel beheren reached without a period: the same frame, no list (2.7.0). */
  zonderLijst?: boolean;
  children: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  // Where the blue bar ends when the menu opened: the menu and the haze behind it start there.
  const [menuTop, setMenuTop] = useState(0);
  const menuKnopRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLElement>(null);
  const menuId = useId();

  // After the chosen section is on the page: its title in view and the focus there.
  useEffect(() => {
    const wacht = naWisselRef?.current;
    if (!naWisselRef || !wacht || wacht.sectie !== waarde.actief) return;
    naWisselRef.current = null;
    toonOnderdeel(ADRES[wacht.sectie], wacht.element);
  }, [waarde.actief, naWisselRef]);

  // The blue bar sticks to the top below 1100 px while this list is on the page (app/globals.css).
  useEffect(() => {
    if (zonderLijst) return;
    document.documentElement.dataset.kopPlakt = 'ja';
    return () => {
      delete document.documentElement.dataset.kopPlakt;
    };
  }, [zonderLijst]);

  // The open menu: the focus goes to the section on screen, and Escape closes it.
  useEffect(() => {
    if (!menuOpen) return;
    (menuRef.current?.querySelector<HTMLElement>('[aria-current="page"]') ?? menuRef.current?.querySelector<HTMLElement>('a'))?.focus();
    const toets = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMenuOpen(false);
      menuKnopRef.current?.focus();
    };
    document.addEventListener('keydown', toets);
    return () => document.removeEventListener('keydown', toets);
  }, [menuOpen]);

  // Without the list the same elements around the content, so it is not built up again when the list comes.
  return (
    <div data-testid={zonderLijst ? undefined : 'indeling-nieuw'}>
      {!zonderLijst && (
      <InPlek plek="kop-links">
        <button
          ref={menuKnopRef}
          type="button"
          data-testid="onderdelen-menu"
          aria-label="Onderdelen van de periode"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? menuId : undefined}
          onClick={() => {
            if (!menuOpen) setMenuTop(Math.max(0, Math.round(menuKnopRef.current?.closest('header')?.getBoundingClientRect().bottom ?? 0)));
            setMenuOpen(!menuOpen);
          }}
          className="min-[1100px]:hidden -ml-2 w-11 h-11 flex items-center justify-center rounded hover:bg-white/10"
        >
          <svg className="w-7 h-7" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M3 5h14M3 10h14M3 15h14" />
          </svg>
        </button>
      </InPlek>
      )}
      {!zonderLijst && menuOpen && (
        <>
          {/* A tap next to the menu closes it. */}
          <div className="min-[1100px]:hidden fixed inset-x-0 bottom-0 z-30 bg-black/40" style={{ top: menuTop }} onClick={() => setMenuOpen(false)} data-testid="onderdelen-waas" />
          <nav
            ref={menuRef}
            id={menuId}
            aria-label="Onderdelen van de periode"
            className="min-[1100px]:hidden fixed left-0 bottom-0 z-30 w-[84%] max-w-xs bg-white shadow-xl p-2 overflow-y-auto overscroll-contain"
            style={{ top: menuTop }}
          >
            <OnderdelenLijst waarde={waarde} naKeuze={() => setMenuOpen(false)} />
          </nav>
        </>
      )}
      {/* Its own scroll bar: with ten sections the list is higher than a laptop screen, and stuck to the
          top its last items (the roster) could not be reached (1.10.0). */}
      {!zonderLijst && (
      <InPlek plek="onderdelen-links">
        <nav aria-label="Onderdelen van de periode" className="sticky top-0 max-h-screen overflow-y-auto px-2 py-4">
          <OnderdelenLijst waarde={waarde} />
        </nav>
      </InPlek>
      )}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/**
 * The period in the app's blue bar, between "Dienstrooster" and the version (1.12.0): its name, which is
 * the page's heading there, and its status, which must stay in sight now that the block with the status
 * badge is a section of its own. Since 2.7.0 on the pages behind the period too, with the list.
 */
export function PeriodeInKop({ naam, status, alsKop = true }: { naam: string; status: string; alsKop?: boolean }) {
  // A page behind the period has a heading of its own (the person, the screen): there the name is no heading.
  const Naam = alsKop ? 'h1' : 'p';
  return (
    <InPlek plek="kop-midden">
      <div className="flex items-baseline gap-3 min-w-0 min-[1100px]:ml-2 min-[1100px]:pl-6 min-[1100px]:border-l min-[1100px]:border-white/40" data-testid="kop-periode">
        <Naam className="text-base min-[1100px]:text-lg font-semibold truncate">{naam}</Naam>
        <span className="shrink-0 px-2.5 py-0.5 rounded-full border border-white/70 bg-white/15 text-[0.8125rem] font-semibold whitespace-nowrap">{status}</span>
      </div>
    </InPlek>
  );
}
