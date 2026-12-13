/**
 * The two pure parts of tests/e2e/indeling-behoud.e2e.ts (2.13.0): how a text read from a page is
 * written so that two runs on different days compare, and which texts of before are gone. Plain ESM, so
 * the browser test and vitest (scripts/indelingBehoud.test.ts) both use this one.
 */

/**
 * The text as it is compared: the names of the test's own people and periods replaced (`vervang`), no
 * numbers, no month or day by name, no signs around it.
 *
 * @param {string} tekst
 * @param {Array<[RegExp, string]>} [vervang]
 */
export function normaal(tekst, vervang = []) {
  let t = tekst.replace(/\s+/g, ' ').trim();
  for (const [patroon, door] of vervang) t = t.replace(patroon, door);
  t = t.replace(/\d+/g, '#');
  // The achterwacht's dates move with the real date (tests/e2e/setup.ts demoDatum): a month or a day by name
  // is any month or day.
  t = t.replace(/\b(januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december)\b/gi, '«maand»');
  t = t.replace(/\b(jan|feb|mrt|apr|jun|jul|aug|sep|sept|okt|nov|dec)\b\.?/gi, '«maand»');
  t = t.replace(/\b(maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)\b/gi, '«dag»');
  // Emoji, arrows and other signs at either end (the words are what counts).
  t = t.replace(/^[^\p{L}#(«]+/u, '').replace(/[^\p{L}#)»?.!]+$/u, '');
  return t.trim();
}

/**
 * What stood somewhere before and is nowhere now. Each part (`was` and `nu` by the same keys: the start
 * pages, a period of one status, the participant's open or definitief page, the AIOS) is compared on its
 * own, so a button gone from one is not hidden by the same button in another. A text renamed on purpose
 * (`hernoemd`, part -> old -> new) counts as there when its new text is; a text moved on purpose to
 * another part (`verplaatst`) counts when it is in any part. A text taken away on purpose (`verwijderd`,
 * part -> text -> why) counts only for that part. Where it stood is in the line, so a person
 * sees what to look for.
 *
 * @param {Record<string, Record<string, string[]>>} was  part -> text -> places, as the test writes it
 * @param {Record<string, Set<string> | Map<string, unknown>>} nu  part -> the texts read now
 * @param {Record<string, Record<string, string>>} hernoemd  part -> old text -> new text
 * @param {string[]} [verplaatst]  texts that may be in another part now
 * @param {Record<string, Record<string, string>>} [verwijderd]  part -> text taken away on purpose -> why
 * @returns {string[]}
 */
export function verdwenen(was, nu, hernoemd, verplaatst = [], verwijderd = {}) {
  const weg = [];
  const ergens = (t) => Object.values(nu).some((hier) => hier.has(t));
  for (const kant of Object.keys(was)) {
    const hier = nu[kant] ?? new Set();
    for (const [t, plekken] of Object.entries(was[kant])) {
      if (hier.has(t)) continue;
      if (verwijderd[kant]?.[t] !== undefined) continue;
      const nieuw = hernoemd[kant]?.[t];
      if (nieuw !== undefined && hier.has(nieuw)) continue;
      if (verplaatst.includes(t) && (ergens(t) || (nieuw !== undefined && ergens(nieuw)))) continue;
      weg.push(`${kant}: "${t}" (stond op ${plekken.join(', ')})${nieuw !== undefined ? ` en ook "${nieuw}" is er niet` : ''}`);
    }
  }
  return weg;
}
