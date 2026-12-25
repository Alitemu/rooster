/**
 * Dienstrooster ontsleutelen (Office Script voor Power Automate)
 *
 * Ontsleutelt een bijlage die de app van Dienstrooster met AES-256-GCM heeft
 * versleuteld en geeft de oorspronkelijke tekst terug. Alles staat in dit
 * script zelf: het gebruikt geen bibliotheken en niets buiten Excel.
 *
 * Invoer vanuit Power Automate (actie "Script uitvoeren"):
 * - sleutel: de sleutel uit de Mailinstellingen van de app, 64 tekens 0-9 en a-f
 * - bijlage: de tekst van de bijlage, een JSON-object met formaat, iv en gegevens
 * Uitvoer: de ontsleutelde tekst (de JSON van de verzendlijst).
 *
 * Klopt de sleutel niet, of is de bijlage onderweg veranderd, dan stopt het
 * script met een foutmelding en gaat er niets verder.
 */
function main(workbook: ExcelScript.Workbook, sleutel: string, bijlage: string): string {
  const FORMAAT = 'dienstrooster-versleuteld-1';
  const sleutelTekst = sleutel.replace(/\s+/g, '');
  if (!/^[0-9a-fA-F]{64}$/.test(sleutelTekst)) {
    throw new Error('De sleutel moet 64 tekens zijn, alleen 0 tot 9 en a tot f.');
  }
  let envelop: Envelop;
  try {
    envelop = JSON.parse(bijlage) as Envelop;
  } catch (fout) {
    throw new Error('De bijlage is geen versleutelde bijlage van Dienstrooster.');
  }
  if (!envelop || envelop.formaat !== FORMAAT || typeof envelop.iv !== 'string' || typeof envelop.gegevens !== 'string') {
    throw new Error('De bijlage is geen versleutelde bijlage van Dienstrooster.');
  }
  const iv = vanBase64(envelop.iv);
  const gegevens = vanBase64(envelop.gegevens);
  if (iv.length !== 12 || gegevens.length < 16) {
    throw new Error('De bijlage is beschadigd.');
  }
  const tekst = gcmOntsleutel(vanHex(sleutelTekst), iv, gegevens, asciiBytes(FORMAAT));
  if (tekst === null) {
    throw new Error('De sleutel klopt niet of de bijlage is beschadigd.');
  }
  return vanUtf8(tekst);
}

interface Envelop {
  formaat: string;
  iv: string;
  gegevens: string;
}

// ---------------------------------------------------------------------------
// AES-256 (FIPS 197): alleen versleutelen van een blok, dat is alles wat GCM nodig heeft.
// ---------------------------------------------------------------------------

function maakSbox(): number[] {
  const sbox: number[] = new Array<number>(256).fill(0);
  let p = 1;
  let q = 1;
  const rotl = (x: number, n: number): number => ((x << n) | (x >>> (8 - n))) & 0xff;
  do {
    p = (p ^ ((p << 1) & 0xff) ^ (p & 0x80 ? 0x1b : 0)) & 0xff;
    q ^= q << 1;
    q ^= q << 2;
    q ^= q << 4;
    q &= 0xff;
    if (q & 0x80) q ^= 0x09;
    sbox[p] = (q ^ rotl(q, 1) ^ rotl(q, 2) ^ rotl(q, 3) ^ rotl(q, 4) ^ 0x63) & 0xff;
  } while (p !== 1);
  sbox[0] = 0x63;
  return sbox;
}

function xtime(x: number): number {
  return ((x << 1) ^ (x & 0x80 ? 0x1b : 0)) & 0xff;
}

/** De rondesleutels van AES-256: 15 x 16 bytes achter elkaar. */
function sleutelUitbreiden(sleutel: number[], sbox: number[]): number[] {
  const w: number[] = sleutel.slice();
  let rcon = 1;
  for (let i = 8; i < 60; i++) {
    let t0 = w[(i - 1) * 4];
    let t1 = w[(i - 1) * 4 + 1];
    let t2 = w[(i - 1) * 4 + 2];
    let t3 = w[(i - 1) * 4 + 3];
    if (i % 8 === 0) {
      const eerste = t0;
      t0 = sbox[t1] ^ rcon;
      t1 = sbox[t2];
      t2 = sbox[t3];
      t3 = sbox[eerste];
      rcon = xtime(rcon);
    } else if (i % 8 === 4) {
      t0 = sbox[t0];
      t1 = sbox[t1];
      t2 = sbox[t2];
      t3 = sbox[t3];
    }
    w.push(w[(i - 8) * 4] ^ t0, w[(i - 8) * 4 + 1] ^ t1, w[(i - 8) * 4 + 2] ^ t2, w[(i - 8) * 4 + 3] ^ t3);
  }
  return w;
}

function versleutelBlok(blok: number[], rondes: number[], sbox: number[]): number[] {
  let s: number[] = blok.map((b, i) => b ^ rondes[i]);
  for (let ronde = 1; ronde <= 14; ronde++) {
    // SubBytes en ShiftRows in één keer: byte (rij r, kolom c) komt uit kolom c + r.
    const t: number[] = new Array<number>(16).fill(0);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) t[r + 4 * c] = sbox[s[r + 4 * ((c + r) % 4)]];
    }
    if (ronde < 14) {
      for (let c = 0; c < 4; c++) {
        const a0 = t[4 * c];
        const a1 = t[4 * c + 1];
        const a2 = t[4 * c + 2];
        const a3 = t[4 * c + 3];
        const alle = a0 ^ a1 ^ a2 ^ a3;
        t[4 * c] = a0 ^ alle ^ xtime(a0 ^ a1);
        t[4 * c + 1] = a1 ^ alle ^ xtime(a1 ^ a2);
        t[4 * c + 2] = a2 ^ alle ^ xtime(a2 ^ a3);
        t[4 * c + 3] = a3 ^ alle ^ xtime(a3 ^ a0);
      }
    }
    s = t.map((b, i) => b ^ rondes[16 * ronde + i]);
  }
  return s;
}

// ---------------------------------------------------------------------------
// GCM (NIST SP 800-38D) met een iv van 96 bits.
// ---------------------------------------------------------------------------

/** X maal Y in GF(2^128), in de bitvolgorde van GCM. */
function ghashVermenigvuldig(x: number[], y: number[]): number[] {
  const z: number[] = new Array<number>(16).fill(0);
  const v: number[] = y.slice();
  for (let i = 0; i < 128; i++) {
    if ((x[i >> 3] >>> (7 - (i & 7))) & 1) {
      for (let j = 0; j < 16; j++) z[j] ^= v[j];
    }
    const laatste = v[15] & 1;
    for (let j = 15; j > 0; j--) v[j] = ((v[j] >>> 1) | ((v[j - 1] & 1) << 7)) & 0xff;
    v[0] = v[0] >>> 1;
    if (laatste) v[0] ^= 0xe1;
  }
  return z;
}

function ghash(h: number[], aad: number[], versleuteld: number[]): number[] {
  let y: number[] = new Array<number>(16).fill(0);
  const blokken = (bytes: number[]): void => {
    for (let i = 0; i < bytes.length; i += 16) {
      const blok: number[] = new Array<number>(16).fill(0);
      for (let j = 0; j < 16 && i + j < bytes.length; j++) blok[j] = bytes[i + j];
      for (let j = 0; j < 16; j++) blok[j] ^= y[j];
      y = ghashVermenigvuldig(blok, h);
    }
  };
  blokken(aad);
  blokken(versleuteld);
  const lengtes: number[] = [...lengte64(aad.length * 8), ...lengte64(versleuteld.length * 8)];
  for (let j = 0; j < 16; j++) lengtes[j] ^= y[j];
  return ghashVermenigvuldig(lengtes, h);
}

function lengte64(bits: number): number[] {
  const hoog = Math.floor(bits / 0x100000000);
  const laag = bits >>> 0;
  return [(hoog >>> 24) & 0xff, (hoog >>> 16) & 0xff, (hoog >>> 8) & 0xff, hoog & 0xff, (laag >>> 24) & 0xff, (laag >>> 16) & 0xff, (laag >>> 8) & 0xff, laag & 0xff];
}

function teller(iv: number[], n: number): number[] {
  return [...iv, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

/** De oorspronkelijke bytes, of null als de controle (de tag) niet klopt. */
function gcmOntsleutel(sleutel: number[], iv: number[], gegevens: number[], aad: number[]): number[] | null {
  const sbox = maakSbox();
  const rondes = sleutelUitbreiden(sleutel, sbox);
  const versleuteld = gegevens.slice(0, gegevens.length - 16);
  const tag = gegevens.slice(gegevens.length - 16);
  const h = versleutelBlok(new Array<number>(16).fill(0), rondes, sbox);
  const s = ghash(h, aad, versleuteld);
  const ej0 = versleutelBlok(teller(iv, 1), rondes, sbox);
  let verschil = 0;
  for (let j = 0; j < 16; j++) verschil |= (s[j] ^ ej0[j]) ^ tag[j];
  if (verschil !== 0) return null;
  const uit: number[] = new Array<number>(versleuteld.length).fill(0);
  for (let i = 0; i < versleuteld.length; i += 16) {
    const stroom = versleutelBlok(teller(iv, 2 + i / 16), rondes, sbox);
    for (let j = 0; j < 16 && i + j < versleuteld.length; j++) uit[i + j] = versleuteld[i + j] ^ stroom[j];
  }
  return uit;
}

// ---------------------------------------------------------------------------
// Omzetten: hex, base64 en UTF-8, zonder hulp van buiten.
// ---------------------------------------------------------------------------

function vanHex(tekst: string): number[] {
  const uit: number[] = [];
  for (let i = 0; i < tekst.length; i += 2) uit.push(parseInt(tekst.substring(i, i + 2), 16));
  return uit;
}

function asciiBytes(tekst: string): number[] {
  const uit: number[] = [];
  for (let i = 0; i < tekst.length; i++) uit.push(tekst.charCodeAt(i) & 0xff);
  return uit;
}

function vanBase64(tekst: string): number[] {
  const tekens = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const schoon = tekst.replace(/[\s=]+/g, '');
  const uit: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < schoon.length; i++) {
    const waarde = tekens.indexOf(schoon.charAt(i));
    if (waarde < 0) throw new Error('De bijlage is beschadigd.');
    buffer = ((buffer << 6) | waarde) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      uit.push((buffer >>> bits) & 0xff);
    }
  }
  return uit;
}

function vanUtf8(bytes: number[]): string {
  const delen: string[] = [];
  let codes: number[] = [];
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    let code: number;
    let extra: number;
    if (b < 0x80) {
      code = b;
      extra = 0;
    } else if (b >= 0xc2 && b < 0xe0) {
      code = b & 0x1f;
      extra = 1;
    } else if (b >= 0xe0 && b < 0xf0) {
      code = b & 0x0f;
      extra = 2;
    } else if (b >= 0xf0 && b < 0xf5) {
      code = b & 0x07;
      extra = 3;
    } else {
      throw new Error('De ontsleutelde tekst is geen geldige UTF-8.');
    }
    for (let k = 1; k <= extra; k++) {
      const vervolg = bytes[i + k];
      if (vervolg === undefined || (vervolg & 0xc0) !== 0x80) throw new Error('De ontsleutelde tekst is geen geldige UTF-8.');
      code = (code << 6) | (vervolg & 0x3f);
    }
    codes.push(code);
    i += extra + 1;
    if (codes.length >= 4096) {
      delen.push(String.fromCodePoint(...codes));
      codes = [];
    }
  }
  delen.push(String.fromCodePoint(...codes));
  return delen.join('');
}
