import { describe, expect, it } from 'vitest';
import { cleanFileName, formatBytes, opensInBrowser, sniffMime } from '../src/files';

const bytes = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));

describe('files', () => {
  it('knows a file by its first bytes, not its name', () => {
    expect(sniffMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffMime(bytes('\x89PNG\r\n\x1a\n'))).toBe('image/png');
    expect(sniffMime(bytes('GIF89a'))).toBe('image/gif');
    expect(sniffMime(bytes('RIFF1234WEBPVP8 '))).toBe('image/webp');
    expect(sniffMime(bytes('RIFF1234WAVEfmt '))).toBeNull();
    expect(sniffMime(bytes('%PDF-1.7'))).toBe('application/pdf');
    expect(sniffMime(bytes('<svg onload=alert(1)>'))).toBeNull();
    expect(sniffMime(new Uint8Array())).toBeNull();
  });

  it('never opens anything that can run in the browser', () => {
    for (const m of ['text/html', 'image/svg+xml', 'text/xml', 'application/octet-stream']) {
      expect(opensInBrowser(m)).toBe(false);
    }
    expect(opensInBrowser('application/pdf')).toBe(true);
  });

  it('cleans names but keeps what people wrote', () => {
    expect(cleanFileName('../../etc/passwd')).toBe('passwd');
    expect(cleanFileName('C:\\Users\\me\\cv.pdf')).toBe('cv.pdf');
    expect(cleanFileName('Zoë’s résumé 简历.pdf')).toBe('Zoë’s résumé 简历.pdf');
    expect(cleanFileName('photo\u202egpj.exe')).toBe('photogpj.exe');
    expect(cleanFileName('a\r\nb.txt')).toBe('ab.txt');
    for (const bad of ['', '  ', '..', 'x/']) expect(cleanFileName(bad)).toBe('File');
    const long = cleanFileName(`${'x'.repeat(300)}.pdf`);
    expect(long).toHaveLength(150);
    expect(long.endsWith('.pdf')).toBe(true);
  });

  it('writes sizes for people', () => {
    expect([12, 840 * 1024, 2.4 * 1024 ** 2, 3 * 1024 ** 3].map(formatBytes)).toEqual([
      '12 B',
      '840 KB',
      '2.4 MB',
      '3 GB',
    ]);
  });
});
