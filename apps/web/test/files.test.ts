import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb, fileData, files, openSqlite, upgradeOpen, type Database } from '@crm/db';
import { MAX_FILE_BYTES } from '@crm/core/shared';

vi.mock('server-only', () => ({}));
let db: Database;
let sqlite: ReturnType<typeof openSqlite>;
let signedIn = true;
vi.mock('../src/server/db', () => ({ db: () => db }));
vi.mock('../src/server/session', () => ({
  currentUser: async () => (signedIn ? { id: 'usr_1' } : null),
}));

const m = await import('../src/server/model/mutations');
const f = await import('../src/server/model/files');
const trash = await import('../src/server/model/trash');
const { exportJson, exportZip } = await import('../src/server/model/export');
const { handleApi } = await import('../src/server/platform/api');
const { POST } = await import('../src/app/api/files/route');
const { GET } = await import('../src/app/api/files/[id]/route');

const migrationsFolder = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../packages/db/migrations',
);

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('picture')]);
const PDF = Buffer.from('%PDF-1.7 menu');

beforeEach(async () => {
  signedIn = true;
  sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
});

const person = (firstName = 'Ana') => m.createPerson(db, { firstName });
const rows = () => db.select().from(files).all();
const blobs = () => db.select({ id: fileData.fileId }).from(fileData).all().length;

describe('adding files', () => {
  it('goes on one person or one note, and only ones that exist', () => {
    const personId = person();
    const noteId = m.createNote(db, { body: 'Lunch', personId });
    const a = f.addFile(db, { personId, name: 'menu.pdf', data: PDF });
    const b = f.addFile(db, { noteId, name: 'us.jpg', data: JPEG, thumb: JPEG });
    expect(() => f.addFile(db, { name: 'x', data: PDF })).toThrow('one person or one note');
    expect(() => f.addFile(db, { personId, noteId, name: 'x', data: PDF })).toThrow('one person');
    expect(() => f.addFile(db, { personId: 'per_no', name: 'x', data: PDF })).toThrow('gone');
    // Someone's page shows both; the note shows its own.
    expect(
      f
        .filesForPerson(db, personId)
        .map((x) => x.id)
        .sort(),
    ).toEqual([a, b].sort());
    expect(f.filesForNotes(db, [noteId]).get(noteId)).toMatchObject([
      { id: b, hasThumb: true, mime: 'image/jpeg' },
    ]);
    expect(f.readFile(db, a)).toEqual(PDF);
    expect(f.fileTotals(db)).toEqual({ count: 2, bytes: PDF.length + JPEG.length });
  });

  it('refuses empty and huge files', () => {
    const personId = person();
    expect(() => f.addFile(db, { personId, name: 'x', data: Buffer.alloc(0) })).toThrow('empty');
    expect(() =>
      f.addFile(db, { personId, name: 'x', data: Buffer.alloc(MAX_FILE_BYTES + 1) }),
    ).toThrow('25 MB');
    expect(blobs()).toBe(0);
  });

  it('goes by what is in the file, not what it says it is', () => {
    const personId = person();
    const mimeOf = (mime: string, data: Buffer) =>
      f.getFile(db, f.addFile(db, { personId, name: 'x', mime, data }))!.mime;
    const page = Buffer.from('<html><script>alert(1)</script>');
    expect(mimeOf('image/png', page)).toBe('application/octet-stream');
    expect(mimeOf('text/html', page)).toBe('application/octet-stream');
    expect(mimeOf('image/svg+xml', page)).toBe('application/octet-stream');
    expect(mimeOf('text/plain', PDF)).toBe('application/pdf');
    expect(mimeOf('application/zip', Buffer.from('PK'))).toBe('application/zip');
    // A small picture that isn't one is dropped.
    const id = f.addFile(db, { personId, name: 'x.jpg', data: JPEG, thumb: page });
    expect(f.getFile(db, id)!.hasThumb).toBe(false);
  });
});

describe('the rest of the app', () => {
  it('moves with a merge', () => {
    const keep = person('Ana');
    const drop = person('Anna');
    f.addFile(db, { personId: drop, name: 'cv.pdf', data: PDF });
    f.addFile(db, {
      noteId: m.createNote(db, { body: 'Hi', personId: drop }),
      name: 'n.pdf',
      data: PDF,
    });
    m.mergePeople(db, keep, drop);
    expect(
      f
        .filesForPerson(db, keep)
        .map((x) => x.name)
        .sort(),
    ).toEqual(['cv.pdf', 'n.pdf']);
  });

  it('goes to the trash and back, and purging frees the bytes', () => {
    const personId = person();
    const id = f.addFile(db, { personId, name: 'cv.pdf', data: PDF });
    trash.moveToTrash(db, 'file', id);
    expect(f.filesForPerson(db, personId)).toEqual([]);
    expect(trash.trashCount(db)).toBe(1);
    expect(trash.listTrash(db)).toMatchObject([
      { kind: 'file', title: 'cv.pdf', href: `/people/${personId}` },
    ]);
    trash.restoreFromTrash(db, 'file', id);
    expect(f.filesForPerson(db, personId)).toHaveLength(1);
    trash.purge(db, 'file', id); // not in the trash: left alone
    expect(blobs()).toBe(1);
    trash.moveToTrash(db, 'file', id);
    trash.purge(db, 'file', id);
    expect([rows().length, blobs()]).toEqual([0, 0]);
  });

  it('goes with a person or note that is deleted for good', () => {
    const personId = person();
    const noteId = m.createNote(db, { body: 'Hi', personId });
    f.addFile(db, { personId, name: 'a.pdf', data: PDF });
    f.addFile(db, { noteId, name: 'b.pdf', data: PDF });
    trash.moveToTrash(db, 'note', noteId);
    expect(f.filesForPerson(db, personId).map((x) => x.name)).toEqual(['a.pdf']);
    trash.purge(db, 'note', noteId);
    expect(blobs()).toBe(1);
    trash.moveToTrash(db, 'person', personId);
    trash.purge(db, 'person', personId);
    expect(blobs()).toBe(0);
  });

  it('is in backups', async () => {
    const id = f.addFile(db, { personId: person(), name: 'a.pdf', data: PDF });
    const dir = mkdtempSync(join(tmpdir(), 'crm-files-'));
    try {
      const copy = join(dir, 'copy.sqlite');
      await sqlite.backup(copy);
      const back = openSqlite(copy);
      expect(f.readFile(createDb(back), id)).toEqual(PDF);
      back.close();
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it('exports: listed in the JSON, and whole in the zip', () => {
    const id = f.addFile(db, { personId: person(), name: 'Zoë’s menu.pdf', data: PDF });
    expect(JSON.parse(exportJson(db)).tables.files).toMatchObject([{ id, name: 'Zoë’s menu.pdf' }]);
    expect(exportJson(db)).not.toContain(PDF.toString('base64'));
    const dir = mkdtempSync(join(tmpdir(), 'crm-files-'));
    try {
      const path = join(dir, 'all.zip');
      writeFileSync(path, Buffer.concat([...exportZip(db)]));
      const script =
        'import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(sorted(z.namelist())); print(z.read(sys.argv[2]).decode())';
      const out = execFileSync('python3', ['-c', script, path, `files/${id}/Zoë’s menu.pdf`], {
        encoding: 'utf8',
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      });
      expect(out).toContain("'data.json'");
      expect(out).toContain('%PDF-1.7 menu');
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});

describe('/api/files', () => {
  const upload = async (fields: Record<string, string | File>, headers = {}) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    const body = new Request('http://crm.test/', { method: 'POST', body: form });
    const bytes = Buffer.from(await body.arrayBuffer());
    return POST(
      new Request('http://crm.test/api/files', {
        method: 'POST',
        body: bytes,
        headers: {
          'content-type': body.headers.get('content-type')!,
          'content-length': String(bytes.length),
          ...headers,
        },
      }),
    );
  };
  const open = (id: string, q = '') =>
    GET(new Request(`http://crm.test/api/files/${id}${q}`), { params: Promise.resolve({ id }) });
  const file = (data: Buffer, name: string, type = '') =>
    new File([new Uint8Array(data)], name, { type });

  it('takes a file from its own pages, from someone signed in', async () => {
    const personId = person();
    const good = { personId, file: file(PDF, 'menu.pdf') };
    expect((await upload(good, { origin: 'http://evil.test' })).status).toBe(403);
    signedIn = false;
    expect((await upload(good)).status).toBe(401);
    signedIn = true;
    expect((await upload({ personId })).status).toBe(400);
    expect((await upload(good, { 'content-length': String(MAX_FILE_BYTES * 2) })).status).toBe(413);
    expect(rows()).toHaveLength(0);
    const res = await upload(good);
    expect(res.status).toBe(200);
    expect(rows()).toMatchObject([{ id: (await res.json()).id, name: 'menu.pdf', personId }]);
  });

  it('opens pictures and PDFs, and only downloads the rest', async () => {
    const personId = person();
    const pdf = f.addFile(db, { personId, name: 'Zoë’s "menu".pdf', data: PDF });
    const page = f.addFile(db, { personId, name: 'x.html', data: Buffer.from('<script>') });
    const pic = f.addFile(db, { personId, name: 'x.jpg', data: JPEG, thumb: JPEG });

    const res = await open(pdf);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(PDF);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-disposition')).toBe(
      `inline; filename="Zo__s _menu_.pdf"; filename*=UTF-8''Zo%C3%AB%E2%80%99s%20%22menu%22.pdf`,
    );
    expect((await open(pdf, '?download=1')).headers.get('content-disposition')).toMatch(/^attach/);
    const html = await open(page);
    expect(html.headers.get('content-disposition')).toMatch(/^attachment/);
    expect(html.headers.get('content-type')).toBe('application/octet-stream');
    expect((await open(pic, '?thumb=1')).headers.get('content-type')).toBe('image/jpeg');
    expect((await open(pdf, '?thumb=1')).status).toBe(404);

    trash.moveToTrash(db, 'file', pdf);
    expect((await open(pdf)).status).toBe(404);
    signedIn = false;
    expect((await open(pic)).status).toBe(401);
    expect((await open(pic, '?thumb=1')).status).toBe(401);
  });

  it('the public API lists names, not contents', async () => {
    const personId = person();
    f.addFile(db, { personId, name: 'menu.pdf', data: PDF });
    const res = handleApi(db, {
      method: 'GET',
      path: ['people', personId],
      query: new URLSearchParams(),
      body: {},
      origin: 'http://x',
      key: { id: 'k', name: 'test', scope: 'read' },
    });
    expect(await res.json()).toMatchObject({
      files: [{ name: 'menu.pdf', type: 'application/pdf', size: PDF.length }],
    });
  });
});
