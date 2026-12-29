/** A small RFC 4180 CSV reader and writer: quotes, doubled quotes, newlines inside fields, a BOM. */

export function parseCsv(text: string, separator = ','): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      field += c;
      i++;
      continue;
    }
    if (c === '"' && field === '') {
      quoted = true;
      i++;
    } else if (c === separator) {
      row.push(field);
      field = '';
      i++;
    } else if (c === '\r' || c === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += c === '\r' && src[i + 1] === '\n' ? 2 : 1;
    } else {
      field += c;
      i++;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // Blank lines come out as [''].
  return rows.filter((r) => !(r.length === 1 && r[0]!.trim() === ''));
}

/**
 * What separates the columns. Excel writes `;` in countries where the comma
 * is the decimal point, and copying from a sheet gives tabs.
 */
export function csvSeparator(text: string): ',' | ';' | '\t' {
  const head = text.slice(0, 20_000);
  let best: ',' | ';' | '\t' = ',';
  let most = 0;
  for (const sep of [',', ';', '\t'] as const) {
    // Columns in the first few rows: the real separator splits all of them.
    const rows = parseCsv(head, sep).slice(0, 5);
    const columns = Math.min(...rows.map((r) => r.length));
    if (rows.length && columns > most) {
      most = columns;
      best = sep;
    }
  }
  return best;
}

const needsQuotes = /[",\r\n]|^\s|\s$/;

/** One CSV line per row, CRLF between them (what Excel and Numbers expect). */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return (
    rows
      .map((r) =>
        r
          .map((v) => {
            const s = v == null ? '' : String(v);
            return needsQuotes.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
          })
          .join(','),
      )
      .join('\r\n') + '\r\n'
  );
}
