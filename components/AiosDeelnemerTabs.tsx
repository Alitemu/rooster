'use client';

/**
 * The AIOS participant's page once the roster is published, as tabs (2.16.0, step 6 of the planner's six
 * points): Jouw rooster, Ruilverzoeken bekijken and Voorkeuren side by side above one panel, instead of the
 * accordion of 0.110.0 (AiosHarmonica until then). A copy of components/DeelnemerTabs.tsx, the
 * achterwacht's of 2.15.0, not shared with it (docs/development/diensten.md, "Copied, not changed").
 * Jouw rooster is chosen when the page comes up.
 *
 * The ARIA tabs pattern: a tablist of buttons with role tab, one tabpanel per tab. The chosen tab is the
 * only one in the Tab order; the arrow keys, Home and End move between the tabs and choose at once.
 * Every panel stays mounted, hidden when not chosen: the swap requests report what waits (the hint on
 * their tab), the steps of the preferences keep what was not saved yet. On paper the roster is there
 * whatever is chosen (`printOpen`), a panel with only buttons and requests not at all (`nietOpPapier`),
 * nor the tabs.
 */

import { createContext, useContext, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

export interface AiosDeelnemerTabInfo {
  sleutel: string;
  titel: string;
  /** Under the title, smaller: what waits there ("1 verzoek wacht op je antwoord"). */
  hint?: string;
}

interface TabStand {
  gekozen: string;
  basis: string;
}

const AiosDeelnemerTabsContext = createContext<TabStand | null>(null);

export function AiosDeelnemerTabs({ tabs, begin, children }: { tabs: AiosDeelnemerTabInfo[]; begin: string; children: ReactNode }) {
  const [gekozen, setGekozen] = useState(begin);
  const basis = useId();
  const knoppen = useRef<Array<HTMLButtonElement | null>>([]);

  const kies = (index: number) => {
    const tab = tabs[(index + tabs.length) % tabs.length];
    setGekozen(tab.sleutel);
    knoppen.current[(index + tabs.length) % tabs.length]?.focus();
  };
  const toets = (e: KeyboardEvent, index: number) => {
    const naar = e.key === 'ArrowRight' ? index + 1 : e.key === 'ArrowLeft' ? index - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
    if (naar === null) return;
    e.preventDefault();
    kies(naar);
  };

  return (
    <AiosDeelnemerTabsContext.Provider value={{ gekozen, basis }}>
      <div className="space-y-4">
        <div role="tablist" aria-label="Onderdelen van je pagina" className="flex gap-1 border-b border-neutral-300 print:hidden">
          {tabs.map((tab, index) => {
            const actief = tab.sleutel === gekozen;
            return (
              <button
                key={tab.sleutel}
                ref={(el) => {
                  knoppen.current[index] = el;
                }}
                type="button"
                role="tab"
                id={`${basis}-tab-${tab.sleutel}`}
                aria-selected={actief}
                aria-controls={`${basis}-paneel-${tab.sleutel}`}
                tabIndex={actief ? 0 : -1}
                onClick={() => setGekozen(tab.sleutel)}
                onKeyDown={(e) => toets(e, index)}
                data-testid={`aios-tab-${tab.sleutel}`}
                // The chosen tab: a thick line under it and bold, not colour alone.
                className={`-mb-px px-4 py-2.5 text-left rounded-t-lg border-b-4 ${
                  actief ? 'border-blue-700 font-bold text-neutral-900 bg-white' : 'border-transparent font-medium text-neutral-700 hover:bg-neutral-100'
                }`}
              >
                <span className="block">{tab.titel}</span>
                {tab.hint && <span className="block text-xs font-normal text-neutral-600">{tab.hint}</span>}
              </button>
            );
          })}
        </div>
        {children}
      </div>
    </AiosDeelnemerTabsContext.Provider>
  );
}

export function AiosDeelnemerTab({
  sleutel,
  testId,
  printOpen = false,
  nietOpPapier = false,
  children,
}: {
  sleutel: string;
  testId?: string;
  printOpen?: boolean;
  nietOpPapier?: boolean;
  children: ReactNode;
}) {
  const stand = useContext(AiosDeelnemerTabsContext)!;
  const actief = stand.gekozen === sleutel;
  const zicht = actief ? (nietOpPapier ? 'print:hidden' : '') : printOpen ? 'hidden print:block' : 'hidden';
  return (
    <div
      role="tabpanel"
      id={`${stand.basis}-paneel-${sleutel}`}
      aria-labelledby={`${stand.basis}-tab-${sleutel}`}
      // The panel takes the focus after the tab when it holds no control first, as the pattern asks.
      tabIndex={0}
      className={`card p-4 space-y-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 ${zicht}`}
      data-testid={testId}
    >
      {children}
    </div>
  );
}
