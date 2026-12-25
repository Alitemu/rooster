/**
 * Runs the flow's Office Script (docs/power-automate/dienstrooster-ontsleutelen.ts) as Excel does: plain
 * ECMAScript, without Node or a browser around it.
 */
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import ts from 'typescript';

const bron = fs.readFileSync(path.join(process.cwd(), 'docs/power-automate/dienstrooster-ontsleutelen.ts'), 'utf8');
export const scriptContext = vm.createContext({});
vm.runInContext(ts.transpileModule(bron, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText, scriptContext);

export function ontsleutelMetScript(sleutel: string, bijlage: string): string {
  Object.assign(scriptContext, { __sleutel: sleutel, __bijlage: bijlage });
  return vm.runInContext('main({}, __sleutel, __bijlage)', scriptContext) as string;
}

/** The attachment of a mail to the flow, decoded from the raw MIME message. */
export function bijlageVan(raw: string): string {
  const deel = raw.split(/\r?\n--/).find((p) => /Content-Type: application\/json/i.test(p));
  if (!deel) throw new Error('geen bijlage');
  const [kop, ...rest] = deel.split(/\r?\n\r?\n/);
  const inhoud = rest.join('\n\n').trim();
  return /base64/i.test(kop) ? Buffer.from(inhoud.replace(/\s+/g, ''), 'base64').toString('utf8') : inhoud;
}
