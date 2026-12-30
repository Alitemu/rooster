import { describe, expect, it } from 'vitest';
import { adresWaarschuwing, type AdresPersoon } from './adresControle';

/** The rule (2.103.0): an address that does not look like the person's own is pointed out, one that does is not. */
const mens = (naam: string, adres: string): AdresPersoon => {
  const [voornaam, ...rest] = naam.split(' ');
  return { person_id: naam, voornaam, achternaam: rest.join(' '), email: `${adres}@ward.test` };
};
const uitkomst = (...paren: Array<[string, string]>) => {
  const allen = paren.map(([n, a]) => mens(n, a));
  return allen.map((p) => adresWaarschuwing(p, allen));
};

describe('an address against the name', () => {
  it.each([
    ['Anna van den Berg', 'a.h.j.vandenberg'],
    ['Bram de Vries', 'a.devries-3'],
    ['Carla Jansen-van den Berg', 'a.f.m.jansen-vandenberg'],
    ['Zoë Müller', 'z.muller2'],
    ['Anton Behéter', 'i.j.k.beheter'],
    ['Zoë Müller', 'z.mueller'],
    ['Zoë Mu\u0308ller', 'z.mueller2'],
    ['Zoë Müller-de Boer', 'z.mueller'],
    ['Jörg Sørensen', 'j.soerensen'],
    ['Adam Kowałski', 'a.kowalski'],
    ['Aylin Yıldız', 'a.yildiz'],
    ['Ana Đorđević', 'a.dordevic'],
    ['Léa Œuvray', 'l.oeuvray'],
    ["Dirk in 't Veld", 'd.intveld'],
    ['Eva Smit - de Boer', 'e.smit-deboer'],
    ['Finn Bakker-Visser', 'f.bakker'],
    ['Finn Bakker', 'f.bakker-visser'],
    ['Gijs van den Berg', 'g.van.den.berg'],
  ])('%s with %s@ is fine', (naam, adres) => {
    expect(uitkomst([naam, adres])).toEqual([null]);
  });

  it('Muller and Müller are told apart by an address with ue, not by one with u', () => {
    expect(uitkomst(['Tim Muller', 't.mueller'], ['Tom Müller', 't.jansen'])[0]).toBe('Dit adres lijkt van Tom Müller. Klopt het?');
    expect(uitkomst(['Tim Muller', 't.muller'], ['Bas Müller', 'b.mueller'])).toEqual([null, null]);
  });

  it('two swapped addresses name each other', () => {
    expect(uitkomst(['Anna van den Berg', 'a.devries'], ['Anna de Vries', 'a.vandenberg'])).toEqual([
      'Dit adres lijkt van Anna de Vries. Klopt het?',
      'Dit adres lijkt van Anna van den Berg. Klopt het?',
    ]);
  });

  it('Berg and van den Berg are two names', () => {
    expect(uitkomst(['Tim Berg', 't.vandenberg'], ['Tom van den Berg', 't.berg'])).toEqual([
      'Dit adres lijkt van Tom van den Berg. Klopt het?',
      'Dit adres lijkt van Tim Berg. Klopt het?',
    ]);
  });

  it('a whole name goes before half a double one', () => {
    expect(uitkomst(['Anna Jansen', 'a.jansen-vandenberg'], ['Carla Jansen-van den Berg', 'c.jansen'])).toEqual([
      'Dit adres lijkt van Carla Jansen-van den Berg. Klopt het?',
      'Dit adres lijkt van Anna Jansen. Klopt het?',
    ]);
  });

  it('an achternaam that is not in it is pointed out', () => {
    expect(uitkomst(['Tom Kok', 'x.kook'])).toEqual(['De achternaam komt niet terug in dit adres. Klopt het?']);
  });

  it('one achternaam: the initial decides, and says so when it cannot', () => {
    expect(uitkomst(['Anna Jansen', 'b.jansen'], ['Bram Jansen', 'a.jansen'])).toEqual([
      'Dit adres lijkt van Bram Jansen. Klopt het?',
      'Dit adres lijkt van Anna Jansen. Klopt het?',
    ]);
    expect(uitkomst(['Bas de Boer', 'b.deboer'], ['Bea de Boer', 'b.deboer-2'])).toEqual([
      'Niet zeker of dit adres klopt: Bea de Boer heeft dezelfde achternaam en voorletter. Controleer het zelf.',
      'Niet zeker of dit adres klopt: Bas de Boer heeft dezelfde achternaam en voorletter. Controleer het zelf.',
    ]);
    expect(uitkomst(['Bob Mulder', 'r.mulder'], ['Carin Mulder', 'c.mulder'])).toEqual([
      'Niet zeker of dit adres klopt: Carin Mulder heeft dezelfde achternaam en de voorletter past niet bij Bob. Controleer het zelf.',
      null,
    ]);
  });

  it('says nothing while the name or the address is not there', () => {
    expect(adresWaarschuwing({ person_id: '1', voornaam: 'Anna', achternaam: null, email: 'a.kok@ward.test' }, [])).toBeNull();
    expect(adresWaarschuwing({ person_id: '1', voornaam: 'Anna', achternaam: 'Kok', email: null }, [])).toBeNull();
  });
});
