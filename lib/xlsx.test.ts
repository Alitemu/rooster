import { describe, it, expect } from 'vitest';
import zlib from 'zlib';
import { readFirstSheet, readFirstSheetMetRegels, excelSerialToDate, XlsxError } from './xlsx';
import { buildXlsx } from '@/tests/fixtures/buildXlsx';

describe('readFirstSheet', () => {
  it('reads strings, numbers and gaps, packed or stored', () => {
    const rows = [
      ['Datum', 'Dienst', 'Persoon-01', 'Persoon-02'],
      [46391, 'avonddienst', null, 'geblokkeerd'],
      [],
      ['A & B <c>', 'weekenddienst', 'voorkeur', null],
    ];
    for (const deflate of [false, true]) {
      expect(readFirstSheet(buildXlsx(rows, { deflate }))).toEqual([
        ['Datum', 'Dienst', 'Persoon-01', 'Persoon-02'],
        ['46391', 'avonddienst', '', 'geblokkeerd'],
        ['A & B <c>', 'weekenddienst', 'voorkeur'],
      ]);
    }
  });

  it('refuses what is not a workbook, with a Dutch message', () => {
    expect(() => readFirstSheet(Buffer.from('Datum;Dienst\n2027-01-04;avonddienst'))).toThrow(XlsxError);
    expect(() => readFirstSheet(Buffer.from('Datum;Dienst'))).toThrow('geen Excel-bestand');
  });

  it('stops inflating a part that unpacks far beyond what it declares', () => {
    const bomb = zlib.deflateRawSync(Buffer.alloc(30 * 1024 * 1024));
    const file = buildXlsx([['x']], { sheetOverride: { packed: bomb, size: 1000 } });
    expect(() => readFirstSheet(file)).toThrow('beschadigd of te groot');
  });

  // The one thread that serves everyone stood still for 22 seconds on 400 kB of "<sheet " (1 kB packed), four
  // times as long for twice as much, and hours at the 20 MB a part may unpack to (audit of 2.26.0).
  it.each([
    ['xl/workbook.xml', '<sheet '],
    ['xl/_rels/workbook.xml.rels', '<Relationship '],
  ])('reads past %s full of tags that never close in no time', (deel, tag) => {
    const file = buildXlsx([['x']], { deflate: true, partOverride: { [deel]: tag.repeat(200_000) } });
    const begin = performance.now();
    expect(readFirstSheet(file)).toEqual([['x']]);
    expect(performance.now() - begin).toBeLessThan(1000);
  });

  it('finds the first sheet through its relationship, whatever the order and the name', () => {
    const file = buildXlsx([['x']], {
      partOverride: {
        'xl/workbook.xml': '<workbook><sheets><sheets2/><sheet\n name="A" r:id="rId7"/><sheet name="B" r:id="rId1"/></sheets></workbook>',
        'xl/_rels/workbook.xml.rels':
          '<Relationships><Relationship Id="rId1" Target="worksheets/ander.xml"/><Relationship Id="rId7" Target="/xl/worksheets/sheet1.xml"></Relationship></Relationships>',
      },
    });
    expect(readFirstSheet(file)).toEqual([['x']]);
  });

  // A 59 kB file used to take the whole app down: about 343 000 rows with one
  // cell in the last column, each row padded to 16384 empty cells in memory.
  it('refuses rows that are padded out to the last column by the hundreds of thousands', () => {
    const rij = (n: number) => `<row r="${n}"><c r="XFD${n}" t="inlineStr"><is><t>x</t></is></c></row>`;
    const sheet = `<worksheet><sheetData>${Array.from({ length: 400 }, (_, i) => rij(i + 1)).join('')}</sheetData></worksheet>`;
    const file = buildXlsx([['x']], { sheetOverride: { packed: zlib.deflateRawSync(Buffer.from(sheet)), size: sheet.length } });
    expect(() => readFirstSheet(file)).toThrow('te veel rijen of cellen');
  });

  // An empty row is left out without being counted, so an empty cell may not cost anything either: a
  // 60 kB file of rows with nothing but an empty cell in XFD held the app up for a minute and a half (2.25.2).
  it('does not pad an empty cell out to its column', () => {
    const sheet =
      '<worksheet><sheetData>' +
      '<row r="1"><c r="XFD1"/></row>' +
      '<row r="2"><c r="A2" t="inlineStr"><is><t>x</t></is></c><c r="Z2"/><c r="XFD2" t="inlineStr"><is><t> </t></is></c></row>' +
      '</sheetData></worksheet>';
    const file = buildXlsx([['x']], { sheetOverride: { packed: zlib.deflateRawSync(Buffer.from(sheet)), size: sheet.length } });
    expect(readFirstSheet(file)).toEqual([['x']]);
  });

  it('keeps the column of a cell without a reference that follows an empty one', () => {
    const tekst = (t: string) => `<c t="inlineStr"><is><t>${t}</t></is></c>`;
    const sheet = `<worksheet><sheetData><row r="1">${tekst('a')}<c/>${tekst('c')}</row></sheetData></worksheet>`;
    const file = buildXlsx([['x']], { sheetOverride: { packed: zlib.deflateRawSync(Buffer.from(sheet)), size: sheet.length } });
    expect(readFirstSheet(file)).toEqual([['a', '', 'c']]);
  });

  it('refuses more rows than a roster file ever has, and takes the most it allows', () => {
    const sheetMet = (n: number) =>
      `<worksheet><sheetData>${Array.from({ length: n }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}" t="inlineStr"><is><t>x</t></is></c></row>`).join('')}</sheetData></worksheet>`;
    const bestand = (n: number) => {
      const sheet = sheetMet(n);
      return buildXlsx([['x']], { sheetOverride: { packed: zlib.deflateRawSync(Buffer.from(sheet)), size: sheet.length } });
    };
    expect(readFirstSheet(bestand(20_000))).toHaveLength(20_000);
    expect(() => readFirstSheet(bestand(20_001))).toThrow('te veel rijen of cellen');
  });

  it('refuses a part that declares more than the cap', () => {
    const file = buildXlsx([['x']], { sheetOverride: { packed: zlib.deflateRawSync(Buffer.from('<worksheet/>')), size: 50 * 1024 * 1024 } });
    expect(() => readFirstSheet(file)).toThrow('te groot');
  });
});

describe('readFirstSheetMetRegels', () => {
  // Excel leaves empty rows out of the file altogether: the number is in the row's r attribute, not in its place.
  it('takes the number from the file when rows are left out of it', () => {
    const rij = (n: number, tekst: string) => `<row r="${n}"><c r="A${n}" t="inlineStr"><is><t>${tekst}</t></is></c></row>`;
    const sheet = `<worksheet><sheetData>${rij(1, 'kop')}${rij(4, 'vier')}${rij(9, 'negen')}</sheetData></worksheet>`;
    const file = buildXlsx([['x']], { sheetOverride: { packed: zlib.deflateRawSync(Buffer.from(sheet)), size: sheet.length } });
    const { rijen, regels } = readFirstSheetMetRegels(file);
    expect(rijen.map((r) => r[0])).toEqual(['kop', 'vier', 'negen']);
    expect(regels).toEqual([1, 4, 9]);
  });

  it('counts on from the last when a row has no number', () => {
    const sheet = '<worksheet><sheetData><row><c t="inlineStr"><is><t>a</t></is></c></row><row r="5"><c r="A5" t="inlineStr"><is><t>b</t></is></c></row><row><c t="inlineStr"><is><t>c</t></is></c></row></sheetData></worksheet>';
    const file = buildXlsx([['x']], { sheetOverride: { packed: zlib.deflateRawSync(Buffer.from(sheet)), size: sheet.length } });
    expect(readFirstSheetMetRegels(file).regels).toEqual([1, 5, 6]);
  });

  it('gives each row the number it has in Excel, empty rows counted', () => {
    const rows = [['Datum', 'Dienst'], [], ['2027-01-04', 'avonddienst'], [], [], ['2027-01-05', 'avonddienst']];
    const { rijen, regels } = readFirstSheetMetRegels(buildXlsx(rows));
    expect(rijen).toHaveLength(3);
    expect(regels).toEqual([1, 3, 6]);
  });
});

describe('excelSerialToDate', () => {
  it('turns the day number Excel stores for a date back into the date', () => {
    expect(excelSerialToDate(46391)).toBe('2027-01-04');
    expect(excelSerialToDate(45658)).toBe('2025-01-01');
    expect(excelSerialToDate(61)).toBe('1900-03-01');
  });
});
