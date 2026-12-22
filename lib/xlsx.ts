/**
 * Reads the first worksheet of an .xlsx file into rows of cell text. Just
 * enough for the preferences import (lib/preferencesImport.ts): no styles,
 * formulas only by their cached value, no dates (a date cell comes back as
 * Excel's day number; the caller knows which column holds dates).
 *
 * Written against Node's own zlib instead of a library: the ones that read
 * xlsx pull in several packages of their own, for what is a zip of a few
 * XML files. The file comes from a beheerder's upload, so sizes are capped
 * before anything is inflated, and a file that isn't a workbook is
 * refused with a message in Dutch.
 *
 * Read in one forward pass (elements(), no regular expression that can
 * backtrack over the whole sheet): a sheet full of rows that never close
 * used to take time quadratic in its size, and 20 MB of "<row>" packs into
 * a 29 kB upload. A cell reference beyond Excel's last column (XFD) is
 * refused rather than used as an array length.
 */

import zlib from 'zlib';

const MAX_ENTRIES = 2000;
const MAX_ENTRY_BYTES = 20 * 1024 * 1024;
/** Excel's last column, XFD. */
const MAX_COLUMNS = 16384;
// A worksheet is read into memory as rows of text cells. A row with one cell in
// the last column is padded to 16384 cells, so 343 000 such rows (59 kB zipped)
// used to exhaust the heap and take the whole app down. The planner's own files
// have a few hundred rows of a few dozen columns. Only a cell with text is
// padded out to: empty cells take no room, so an empty row costs nothing.
const MAX_ROWS = 20_000;
const MAX_CELL_SLOTS = 1_000_000;

export class XlsxError extends Error {}

interface ZipEntry {
  method: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

function readZip(buf: Buffer): Map<string, ZipEntry> {
  // End of central directory: 22 bytes plus a comment of at most 64 KB.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) throw new XlsxError('Dit is geen Excel-bestand (.xlsx).');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (count > MAX_ENTRIES) throw new XlsxError('Dit Excel-bestand is te groot.');

  const entries = new Map<string, ZipEntry>();
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new XlsxError('Het Excel-bestand is beschadigd.');
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    entries.set(buf.toString('utf8', p + 46, p + 46 + nameLen), {
      method: buf.readUInt16LE(p + 10),
      compressedSize: buf.readUInt32LE(p + 20),
      size: buf.readUInt32LE(p + 24),
      localOffset: buf.readUInt32LE(p + 42),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function entryText(buf: Buffer, entries: Map<string, ZipEntry>, name: string): string | null {
  const e = entries.get(name);
  if (!e) return null;
  if (e.size > MAX_ENTRY_BYTES) throw new XlsxError('Dit Excel-bestand is te groot.');
  const p = e.localOffset;
  if (p + 30 > buf.length || buf.readUInt32LE(p) !== 0x04034b50) throw new XlsxError('Het Excel-bestand is beschadigd.');
  const start = p + 30 + buf.readUInt16LE(p + 26) + buf.readUInt16LE(p + 28);
  const data = buf.subarray(start, start + e.compressedSize);
  if (e.method === 0) return data.toString('utf8');
  if (e.method === 8) {
    try {
      return zlib.inflateRawSync(data, { maxOutputLength: MAX_ENTRY_BYTES }).toString('utf8');
    } catch {
      throw new XlsxError('Het Excel-bestand is beschadigd of te groot.');
    }
  }
  throw new XlsxError('Dit Excel-bestand gebruikt een opslagvorm die niet gelezen kan worden.');
}

function decodeXml(text: string): string {
  return text
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&(#x[0-9A-Fa-f]+|#\d+|amp|lt|gt|quot|apos);/g, (_, ent: string) => {
      if (ent[0] === '#') {
        const codePoint = ent[1] === 'x' ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
        if (!(codePoint <= 0x10ffff)) throw new XlsxError('Het Excel-bestand is beschadigd.');
        return String.fromCodePoint(codePoint);
      }
      return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[ent]!;
    });
}

interface XmlElement {
  /** The start tag's attributes, as written. */
  attrs: string;
  /** What is between the start and end tag; null for <tag/>. */
  body: string | null;
}

/**
 * Every <tag ...>...</tag> and <tag .../> in `xml`, in order, found by
 * searching forward only. Not nested in itself (none of the tags read here
 * are). An element that never closes ends the list, the way the regular
 * expressions this replaces skipped it.
 */
function* elements(xml: string, tag: string): Generator<XmlElement> {
  const open = `<${tag}`;
  const close = `</${tag}>`;
  let at = 0;
  for (;;) {
    const start = xml.indexOf(open, at);
    if (start === -1) return;
    const next = xml[start + open.length];
    if (next !== '>' && next !== '/' && next !== ' ' && next !== '\t' && next !== '\n' && next !== '\r') {
      at = start + open.length;
      continue;
    }
    const tagEnd = xml.indexOf('>', start);
    if (tagEnd === -1) return;
    if (xml[tagEnd - 1] === '/') {
      yield { attrs: xml.slice(start + open.length, tagEnd - 1), body: null };
      at = tagEnd + 1;
      continue;
    }
    const end = xml.indexOf(close, tagEnd + 1);
    if (end === -1) return;
    yield { attrs: xml.slice(start + open.length, tagEnd), body: xml.slice(tagEnd + 1, end) };
    at = end + close.length;
  }
}

/** All <t> text inside a string item, without phonetic hints (<rPh>). */
function itemText(xml: string): string {
  let withoutPhonetic = '';
  let at = 0;
  for (;;) {
    const start = xml.indexOf('<rPh', at);
    if (start === -1) break;
    const end = xml.indexOf('</rPh>', start);
    if (end === -1) break;
    withoutPhonetic += xml.slice(at, start);
    at = end + '</rPh>'.length;
  }
  withoutPhonetic += xml.slice(at);
  let text = '';
  for (const t of elements(withoutPhonetic, 't')) text += t.body ?? '';
  return decodeXml(text);
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? decodeXml(m[1]) : null;
}

/** "A1" -> 0, "XFD7" -> 16383. Anything else is not a cell of a worksheet. */
function columnIndex(ref: string): number {
  const letters = /^([A-Z]{1,3})\d*$/.exec(ref)?.[1];
  if (!letters) throw new XlsxError('Het Excel-bestand is beschadigd.');
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  if (n > MAX_COLUMNS) throw new XlsxError('Het Excel-bestand heeft een cel buiten het werkblad.');
  return n - 1;
}

function firstSheetPath(buf: Buffer, entries: Map<string, ZipEntry>): string {
  const workbook = entryText(buf, entries, 'xl/workbook.xml');
  if (!workbook) throw new XlsxError('Dit is geen Excel-bestand (.xlsx).');
  // elements(), not a regular expression: /<sheet\b[^>]*>/ looked on to the end of the part from every tag that
  // never closes, so 1 kB of upload held the app up for twenty seconds and 20 kB for hours (2.27.0).
  const sheet = elements(workbook, 'sheet').next().value;
  const relId = sheet ? attr(sheet.attrs, 'r:id') : null;
  const rels = entryText(buf, entries, 'xl/_rels/workbook.xml.rels') ?? '';
  for (const { attrs } of elements(rels, 'Relationship')) {
    if (attr(attrs, 'Id') !== relId) continue;
    const target = attr(attrs, 'Target') ?? '';
    return target.startsWith('/') ? target.slice(1) : `xl/${target}`;
  }
  return 'xl/worksheets/sheet1.xml';
}

/** One part of the file as text (e.g. "xl/styles.xml"), null when it has none. For tests of the writer. */
export function readPart(buf: Buffer, name: string): string | null {
  return entryText(buf, readZip(buf), name);
}

/** Rows of the first worksheet, cells as text, empty rows left out. */
export function readFirstSheet(buf: Buffer): string[][] {
  return readFirstSheetMetRegels(buf).rijen;
}

/**
 * The same rows, and for each the row number it has in Excel. The rows left
 * out (empty ones) still count there: a message "Regel 12" has to point at
 * the row the user sees.
 */
export function readFirstSheetMetRegels(buf: Buffer): { rijen: string[][]; regels: number[] } {
  if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) {
    throw new XlsxError('Dit is geen Excel-bestand (.xlsx).');
  }
  const entries = readZip(buf);
  const sheet = entryText(buf, entries, firstSheetPath(buf, entries));
  if (sheet === null) throw new XlsxError('Het Excel-bestand heeft geen werkblad.');
  const shared = [...elements(entryText(buf, entries, 'xl/sharedStrings.xml') ?? '', 'si')].map((si) => itemText(si.body ?? ''));

  const rijen: string[][] = [];
  const regels: number[] = [];
  let celPlaatsen = 0;
  let teller = 0;
  for (const row of elements(sheet, 'row')) {
    teller++;
    const opgegeven = Number(attr(` ${row.attrs}`, 'r'));
    const regel = Number.isInteger(opgegeven) && opgegeven >= teller ? opgegeven : teller;
    teller = regel;
    const cells: string[] = [];
    // Where a cell without a reference goes: after the one before it, empty or not.
    let volgende = 0;
    for (const c of elements(row.body ?? '', 'c')) {
      const tag = ` ${c.attrs}`;
      const ref = attr(tag, 'r');
      const col = ref ? columnIndex(ref) : volgende;
      volgende = col + 1;
      if (col >= MAX_COLUMNS) throw new XlsxError('Het Excel-bestand heeft een cel buiten het werkblad.');
      const body = c.body ?? '';
      const type = attr(tag, 't');
      const v = elements(body, 'v').next().value?.body ?? undefined;
      let text = '';
      if (type === 's') text = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') text = itemText(body);
      else if (type === 'b') text = v === '1' ? 'WAAR' : 'ONWAAR';
      else if (v !== undefined) text = decodeXml(v);
      const waarde = text.trim();
      // An empty cell is not padded out to its column: a row that is empty but for one empty cell in
      // XFD used to become 16384 slots, and an empty row is left out without being counted, so a
      // 60 kB file of such rows held the app up for a minute and a half (2.25.2).
      if (waarde === '') continue;
      while (cells.length < col) cells.push('');
      cells[col] = waarde;
    }
    if (cells.some((cell) => cell !== '')) {
      celPlaatsen += cells.length;
      if (rijen.length >= MAX_ROWS || celPlaatsen > MAX_CELL_SLOTS) {
        throw new XlsxError('Dit Excel-bestand heeft te veel rijen of cellen om in te lezen.');
      }
      rijen.push(cells);
      regels.push(regel);
    }
  }
  return { rijen, regels };
}

// Moved to lib/isoDate.ts, which the browser can load too.
export { excelSerialToDate } from './isoDate';
