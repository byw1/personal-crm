import { isZip, openZip, parseWhatsApp, readXlsx, ZipError, type Sheet } from '@crm/core/imports';
import {
  csvSeparator,
  detectImportFormat,
  findHeader,
  parseContactsFile,
  parseCsv,
  type ParsedImport,
} from '@crm/core/shared';

/**
 * A file picked on the import page, read in the browser: contacts from an app
 * we know the export of, a table whose columns need matching up, or a
 * WhatsApp chat that belongs on the other tab. `sheets` is there for every
 * file with columns, so a wrong guess about the app can be put right by hand.
 */
export type ImportFile =
  | { kind: 'contacts'; parsed: ParsedImport; sheets: Sheet[] }
  | { kind: 'table'; sheets: Sheet[] }
  | { kind: 'whatsapp' };

/** The text of a file, also when Excel saved it as UTF-16 or an old Windows encoding. */
export async function readText(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function fromText(text: string, name: string): ImportFile {
  const format = detectImportFormat(text);
  if (format === 'vcard') return { kind: 'contacts', parsed: parseContactsFile(text), sheets: [] };
  if (format === 'csv' && parseWhatsApp(text.slice(0, 20_000))) return { kind: 'whatsapp' };
  const rows = parseCsv(text, csvSeparator(text));
  const sheets = rows.length > 1 ? [{ name, rows: rows.slice(findHeader(rows)) }] : [];
  if (format !== 'csv') return { kind: 'contacts', parsed: parseContactsFile(text), sheets };
  if (!sheets.length) throw new ZipError('That file has no rows to import.');
  return { kind: 'table', sheets };
}

export async function readImportFile(file: File): Promise<ImportFile> {
  if (!(await isZip(file))) return fromText(await readText(file), file.name);
  const entries = await openZip(file);
  if (entries.some((e) => e.name === 'xl/workbook.xml')) {
    const sheets = (await readXlsx(file)).filter((s) => s.rows.length > 1);
    if (!sheets.length) throw new ZipError('That workbook has no rows to import.');
    return { kind: 'table', sheets };
  }
  // A zip of exports: LinkedIn's has its connections in one file of many.
  const readable = entries.filter(
    (e) => /\.(csv|vcf|txt)$/i.test(e.name) && !e.name.startsWith('__MACOSX/'),
  );
  const pick =
    readable.find((e) => /(^|\/)connections\.csv$/i.test(e.name)) ??
    readable.sort((a, b) => b.size - a.size)[0];
  if (!pick) throw new ZipError('There’s no .csv or .vcf file in that zip.');
  const text = await readText(new Blob([(await pick.bytes()) as Uint8Array<ArrayBuffer>]));
  return fromText(text, pick.name);
}
