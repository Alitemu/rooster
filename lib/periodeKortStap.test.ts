import { describe, it, expect } from 'vitest';
import { periodeKortStap, type KortStapInvoer } from './periodeKortStap';

/** The start page's next step of an achterwacht period (2.13.0 step 3): only what the list knows for sure. */
const basis: KortStapInvoer = { status: 'OPEN', deadline: '2027-04-23T17:00', uitgenodigd_op: null, definitief_op: null, lege_diensten: 0, diensten_na_vertrek: 0 };
const voor = new Date('2027-04-20T12:00');
const na = new Date('2027-04-24T12:00');

describe('periodeKortStap', () => {
  it('a dienst on the name of somebody who left: that first, also when the roster is definitief (2.103.0)', () => {
    const definitief = { ...basis, status: 'GEPUBLICEERD', definitief_op: '2027-05-01T10:00:00Z' };
    expect(periodeKortStap({ ...definitief, diensten_na_vertrek: 1 }, voor)).toBe('1 dienst opnieuw toewijzen');
    expect(periodeKortStap({ ...basis, status: 'GEGENEREERD', diensten_na_vertrek: 2, lege_diensten: 1 }, voor)).toBe('2 diensten opnieuw toewijzen');
    expect(periodeKortStap({ ...basis, status: 'GESLOTEN', diensten_na_vertrek: 2 }, voor)).not.toContain('toewijzen');
  });

  it('follows the planner\'s order of work, status by status', () => {
    expect(periodeKortStap({ ...basis, status: 'CONCEPT' }, voor)).toBe('Instellen afmaken');
    expect(periodeKortStap(basis, voor)).toBe('Uitnodigingen versturen');
    expect(periodeKortStap({ ...basis, status: 'GESLOTEN' }, voor)).toBe('Rooster genereren');
    expect(periodeKortStap({ ...basis, status: 'GEGENEREERD' }, voor)).toBe('Nakijken en voorlopig publiceren');
    expect(periodeKortStap({ ...basis, status: 'GEPUBLICEERD' }, voor)).toBe('Definitief maken');
    expect(periodeKortStap({ ...basis, status: 'GEPUBLICEERD', definitief_op: '2027-05-01T10:00:00Z' }, voor)).toBe('Klaar');
  });

  it('an open period after the invitations: collecting until the deadline, in dd-mm-jjjj, then closing', () => {
    const uitgenodigd = { ...basis, uitgenodigd_op: '2027-04-01T09:00:00Z' };
    expect(periodeKortStap(uitgenodigd, voor)).toBe('Voorkeuren verzamelen tot 23-04-2027');
    expect(periodeKortStap(uitgenodigd, na)).toBe('Periode sluiten');
    // Not invited yet, also after the deadline: nobody knows the period is open.
    expect(periodeKortStap(basis, na)).toBe('Uitnodigingen versturen');
  });

  it('a published roster with a dienst nobody has: that first, also when it is definitief (2.27.0)', () => {
    const voorlopig = { ...basis, status: 'GEPUBLICEERD' };
    const definitief = { ...voorlopig, definitief_op: '2027-05-01T10:00:00Z' };
    expect(periodeKortStap({ ...voorlopig, lege_diensten: 1 }, voor)).toBe('1 lege dienst invullen');
    expect(periodeKortStap({ ...definitief, lege_diensten: 1 }, voor)).toBe('1 lege dienst invullen');
    expect(periodeKortStap({ ...definitief, lege_diensten: 3 }, voor)).toBe('3 lege diensten invullen');
  });

  it('a deadline that cannot be read counts as passed; a status it does not know gets no step', () => {
    expect(periodeKortStap({ ...basis, uitgenodigd_op: '2027-04-01T09:00:00Z', deadline: 'onzin' }, voor)).toBe('Periode sluiten');
    expect(periodeKortStap({ ...basis, status: 'ONBEKEND' }, voor)).toBeNull();
  });
});
