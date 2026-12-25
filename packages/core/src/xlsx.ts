/**
 * Reads the cells of an Excel workbook (.xlsx) as text, enough to import a
 * list of people without saving it as CSV first. Formulas come out as their
 * last result and dates as `YYYY-MM-DD`; charts, colours and the rest are
 * ignored.
 */
import { openZip, ZipError } from './unzip.js';

export interface Sheet {
  name: string;
  rows: string[][];
}

/** No spreadsheet of people is wider or longer than this; a damaged one can claim to be. */
const MAX_COLUMNS = 500;
const MAX_ROWS = 200_000;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => {
    if (e[0] !== '#') return ENTITIES[e] ?? all;
    const n = e[1]!.toLowerCase() === 'x' ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });

const attr = (tag: string, name: string) => {
  const m = tag.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
  return m ? decode(m[1] ?? m[2] ?? '') : null;
};

/** The text of every `<t>` in a string item, without the phonetic guides Japanese Excel adds. */
function richText(xml: string): string {
  let out = '';
  const plain = xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '');
  for (const m of plain.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g))
    out += decode(m[1]!);
  return out;
}

/** Built-in number formats that show a date. */
const DATE_FORMATS = new Set([
  14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 36, 50, 51, 52, 53, 54, 57, 58,
]);
const isDateCode = (code: string) =>
  /[dy]/i.test(code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '').replace(/general/gi, ''));

/** Which cell styles are dates, by index. */
function dateStyles(xml: string): boolean[] {
  const custom = new Map<number, boolean>();
  for (const m of xml.matchAll(/<(?:\w+:)?numFmt\s([^>]*?)\/?>/g))
    custom.set(Number(attr(m[1]!, 'numFmtId')), isDateCode(attr(m[1]!, 'formatCode') ?? ''));
  const xfs = xml.match(/<(?:\w+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/)?.[1] ?? '';
  return [...xfs.matchAll(/<(?:\w+:)?xf\s([^>]*?)\/?>/g)].map((m) => {
    const id = Number(attr(m[1]!, 'numFmtId') ?? 0);
    return custom.get(id) ?? DATE_FORMATS.has(id);
  });
}

/** Excel counts days from the end of 1899 (or 1904 in old Mac files). */
function serialDate(n: number, from1904: boolean): string | null {
  const days = from1904 ? n + 1462 : n;
  if (!(days >= 1) || days > 2_958_465) return null;
  const iso = new Date(Math.round((days - 25_569) * 86_400) * 1000).toISOString();
  return days % 1 ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : iso.slice(0, 10);
}

/** "BC12" → 54. */
function columnOf(ref: string): number {
  let n = 0;
  for (const c of ref) {
    const v = c.charCodeAt(0) - 64;
    if (v < 1 || v > 26) break;
    n = n * 26 + v;
  }
  return n - 1;
}

function readSheet(xml: string, strings: string[], dates: boolean[], from1904: boolean) {
  const rows: string[][] = [];
  const rowRe = /<(?:\w+:)?row\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g;
  const cellRe = /<(?:\w+:)?c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g;
  for (const r of xml.matchAll(rowRe)) {
    if (rows.length >= MAX_ROWS) break;
    const row: string[] = [];
    for (const c of (r[1] ?? '').matchAll(cellRe)) {
      const attrs = c[1] ?? '';
      const ref = attr(attrs, 'r');
      const at = ref ? columnOf(ref) : row.length;
      if (at < 0 || at >= MAX_COLUMNS) continue;
      const type = attr(attrs, 't');
      const body = c[2] ?? '';
      const raw = body.match(/<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1];
      let v = '';
      if (type === 'inlineStr') v = richText(body);
      else if (raw !== undefined) {
        if (type === 's') v = strings[Number(raw)] ?? '';
        else if (type === 'b') v = raw === '1' ? 'Yes' : 'No';
        else if (type === 'e') v = '';
        else if (type === 'str') v = decode(raw);
        else if (type === 'd') v = decode(raw).slice(0, 10);
        else {
          const n = Number(raw);
          const isDate = dates[Number(attr(attrs, 's') ?? -1)];
          // Long numbers (phones) are stored as 1.5125550100E10.
          v = (isDate && serialDate(n, from1904)) || (Number.isFinite(n) ? String(n) : decode(raw));
        }
      }
      while (row.length < at) row.push('');
      row[at] = v;
    }
    if (row.some((v) => v.trim())) rows.push(row);
  }
  return rows;
}

/** Every sheet with something in it, in tab order. */
export async function readXlsx(file: Blob): Promise<Sheet[]> {
  const entries = new Map((await openZip(file)).map((e) => [e.name.replace(/^\//, ''), e]));
  const read = async (name: string) => (await entries.get(name)?.text()) ?? '';
  const workbook = await read('xl/workbook.xml');
  if (!workbook) throw new ZipError('That isn’t an Excel workbook.');
  const rels = new Map<string, string>();
  for (const m of (await read('xl/_rels/workbook.xml.rels')).matchAll(
    /<(?:\w+:)?Relationship\s([^>]*?)\/?>/g,
  )) {
    const target = attr(m[1]!, 'Target') ?? '';
    rels.set(attr(m[1]!, 'Id') ?? '', target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  }
  const strings = [
    ...(await read('xl/sharedStrings.xml')).matchAll(
      /<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g,
    ),
  ].map((m) => richText(m[1] ?? ''));
  const dates = dateStyles(await read('xl/styles.xml'));
  const from1904 = /date1904\s*=\s*["'](?:1|true)["']/.test(workbook);
  const sheets: Sheet[] = [];
  for (const m of workbook.matchAll(/<(?:\w+:)?sheet\s([^>]*?)\/?>/g)) {
    const id = m[1]!.match(/\s\w+:id\s*=\s*["']([^"']*)["']/)?.[1] ?? '';
    const xml = await read(rels.get(id) ?? '');
    const rows = readSheet(xml, strings, dates, from1904);
    if (rows.length) sheets.push({ name: attr(m[1]!, 'name') ?? 'Sheet', rows });
  }
  return sheets;
}
