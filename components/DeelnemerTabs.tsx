'use client';

/**
 * The achterwacht participant's page once the roster is published, as tabs (2.15.0, step 4 of the
 * planner's six points): Jouw rooster and Ruilverzoeken bekijken side by side above one panel, instead of
 * the accordion of 0.110.0 (components/DeelnemerSectie.tsx until then). Jouw rooster is chosen when the
 * page comes up: the mail says to check the diensten (2.1.0, R2-02). The AIOS has its own copy.
 *
 * The ARIA tabs pattern: a tablist of buttons with role tab, one tabpanel per tab. The chosen tab is the
 * only one in the Tab order; the arrow keys, Home and End move between the tabs and choose at once.
 * Every panel stays mounted, hidden when not chosen: the swap requests report what waits (the hint on
 * their tab) and a dialog in the roster keeps its state. On paper the roster is there whatever is chosen
 * (`printOpen`), a panel with only buttons and requests not at all (`nietOpPapier`), nor the tabs.
 */

import { createContext, useContext, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

export interface DeelnemerTabInfo {
  sleutel: string;
  titel: string;
  /** Under the title, smaller: what waits there ("1 verzoek wacht op je antwoord"). */
  hint?: string;
}

interface TabStand {
  gekozen: string;
  basis: string;
}

const DeelnemerTabsContext = createContext<TabStand | null>(null);

export function DeelnemerTabs({ tabs, begin, children }: { tabs: DeelnemerTabInfo[]; begin: string; children: ReactNode }) {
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
    <DeelnemerTabsContext.Provider value={{ gekozen, basis }}>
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
                data-testid={`deelnemer-tab-${tab.sleutel}`}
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
    </DeelnemerTabsContext.Provider>
  );
}

export function DeelnemerTab({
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
  const stand = useContext(DeelnemerTabsContext)!;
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
