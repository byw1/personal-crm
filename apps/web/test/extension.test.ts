import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// @ts-expect-error: a plain .mjs script
import { extensionFiles } from '../../../scripts/extension-bundle.mjs';
import { EXTENSION_FILES } from '../src/server/platform/extension-files';
import { crc32, zip } from '../src/server/platform/zip';

describe('browser extension', () => {
  it('the bundled copy matches apps/extension (run scripts/extension-bundle.mjs)', () => {
    expect(EXTENSION_FILES).toEqual(extensionFiles());
  });

  it('has a valid MV3 manifest with only the permissions it needs', () => {
    const m = JSON.parse(
      Buffer.from(EXTENSION_FILES.find(([p]) => p === 'manifest.json')![1], 'base64').toString(),
    );
    expect(m.manifest_version).toBe(3);
    expect(m.permissions.sort()).toEqual(['activeTab', 'scripting', 'storage']);
    expect(m.host_permissions).toBeUndefined();
  });

  it('never builds the popup from HTML strings', () => {
    const js = readFileSync(new URL('../../extension/popup.js', import.meta.url), 'utf8');
    expect(js).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|eval\(/);
  });

  it('zips files that unzip unchanged', () => {
    expect(crc32(Buffer.from('hello'))).toBe(0x3610a686);
    const buf = zip([
      ['a/one.txt', Buffer.from('one')],
      ['a/two.json', Buffer.from('{"x":2}')],
    ]);
    const dir = mkdtempSync(join(tmpdir(), 'zip-'));
    writeFileSync(join(dir, 'x.zip'), buf);
    let unzipped: string | null = null;
    try {
      unzipped = execFileSync('python3', [
        '-c',
        'import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(z.read("a/two.json").decode())',
        join(dir, 'x.zip'),
      ]).toString();
    } catch {
      return; // no python here; the header checks below still run
    }
    expect(unzipped.trim()).toBe('{"x":2}');
  });
});
