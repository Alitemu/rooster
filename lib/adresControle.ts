/**
 * Whether an e-mail address looks like the person's own (2.103.0). The addresses read initials, tussenvoegsel and
 * achternaam, sometimes with a number: a.h.j.vandenberg@, a.devries-3@, a.f.m.jansen-vandenberg@. Two addresses
 * swapped while typing put somebody else's link in a mailbox and nothing else in the app would show it.
 *
 * A warning, never a refusal: somebody may have an address on another name. Pure: the screens use it too. It does not
 * see a typing error in the initials of a name nobody else has, nor behind the @.
 */

export interface AdresPersoon {
  person_id: string;
  voornaam: string | null;
  achternaam: string | null;
  email: string | null;
}

/** Letters that are no letter with an accent, so NFD leaves them; an address has them plain. */
const LOSSE_LETTERS: Record<string, string> = { ø: 'o', ß: 'ss', æ: 'ae', œ: 'oe', ł: 'l', ı: 'i', đ: 'd', ð: 'd' };
const kaal = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[øßæœłıđð]/g, (l) => LOSSE_LETTERS[l]);
const letters = (s: string) => kaal(s).replace(/[^a-z]/g, '');
const naamVan = (p: AdresPersoon) => `${p.voornaam} ${p.achternaam}`;

/** What the address may hold as the achternaam: behind the initials, and without them when there is no dot at all. */
function namenInAdres(email: string): string[] {
  const delen = kaal(email.split('@')[0]).replace(/[-_.]?\d+$/, '').split('.').filter(Boolean);
  if (delen.length === 1) return [delen[0]];
  // Every tail, so a.van.den.berg@ reads as vandenberg too.
  return delen.slice(1).map((_, i) => delen.slice(i + 1).join(''));
}

/** An achternaam as an address may spell it: Müller is muller or mueller, Sørensen sorensen or soerensen. */
const MET_E: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ø: 'oe', å: 'aa' };
const schrijfwijzen = (achternaam: string) => [
  achternaam,
  achternaam.normalize('NFC').toLowerCase().replace(/[äöüøå]/g, (l) => MET_E[l]),
];

/** 2: the whole achternaam, 1: one half of a double one (Bakker-Visser with f.bakker@, or the other way round), 0: not there. */
function past(achternaam: string, email: string): 0 | 1 | 2 {
  return Math.max(...schrijfwijzen(achternaam).map((naam) => pastZo(naam, email))) as 0 | 1 | 2;
}

function pastZo(achternaam: string, email: string): 0 | 1 | 2 {
  const naam = letters(achternaam);
  if (naam === '') return 0;
  const helften = (s: string) => (s.includes('-') ? s.split('-').map(letters).filter(Boolean) : []);
  let beste: 0 | 1 | 2 = 0;
  for (const deel of namenInAdres(email)) {
    if (letters(deel) === naam) return 2;
    if (helften(achternaam).includes(letters(deel)) || helften(deel).includes(naam)) beste = 1;
  }
  return beste;
}

const lijst = (namen: string[]) => (namen.length <= 1 ? namen.join('') : `${namen.slice(0, -1).join(', ')} of ${namen[namen.length - 1]}`);

/** What to check about this person's address, or null. `allen`: everyone of the dienst; who has no whole name yet is left out. */
export function adresWaarschuwing(persoon: AdresPersoon, allen: AdresPersoon[]): string | null {
  const { voornaam, achternaam, email } = persoon;
  if (!voornaam || !achternaam || !email) return null;
  const anderen = allen
    .filter((p) => p.person_id !== persoon.person_id && p.voornaam && p.achternaam)
    .map((p) => ({ p, score: past(p.achternaam!, email), letter: letters(p.voornaam!)[0] }));
  const eigen = past(achternaam, email);
  const hoogste = Math.max(0, ...anderen.map((a) => a.score));
  const beste = anderen.filter((a) => a.score === hoogste && hoogste > 0);
  const letter = letters(email.split('@')[0])[0];

  if (hoogste > eigen) {
    // The initial says which of them, when it fits one.
    const metLetter = beste.filter((a) => a.letter === letter);
    return `Dit adres lijkt van ${lijst((metLetter.length > 0 ? metLetter : beste).map((a) => naamVan(a.p)))}. Klopt het?`;
  }
  if (eigen === 0) return 'De achternaam komt niet terug in dit adres. Klopt het?';
  // The initial counts only between people of one achternaam: a roepnaam often starts with another letter than the official name.
  if (hoogste < eigen || beste.length === 0) return null;
  const zelfdeLetter = beste.filter((a) => a.letter === letter);
  if (letters(voornaam)[0] === letter) {
    return zelfdeLetter.length === 0 ? null : `Niet zeker of dit adres klopt: ${lijst(zelfdeLetter.map((a) => naamVan(a.p)))} heeft dezelfde achternaam en voorletter. Controleer het zelf.`;
  }
  return zelfdeLetter.length > 0
    ? `Dit adres lijkt van ${lijst(zelfdeLetter.map((a) => naamVan(a.p)))}. Klopt het?`
    : `Niet zeker of dit adres klopt: ${lijst(beste.map((a) => naamVan(a.p)))} heeft dezelfde achternaam en de voorletter past niet bij ${voornaam}. Controleer het zelf.`;
}
