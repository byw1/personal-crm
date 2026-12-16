import { describe, expect, it } from 'vitest';
import {
  Outbox,
  STORAGE_KEY,
  isNetworkError,
  type OutboxOp,
  type Performer,
} from '../src/lib/outbox';

function memoryStore() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

const offlineError = () => new TypeError('Failed to fetch');

describe('outbox', () => {
  it('sends straight away when the server answers', async () => {
    const sent: OutboxOp[] = [];
    const box = new Outbox(async (op) => {
      sent.push(op);
      return { ok: true, value: 'tch_1' };
    });
    const res = await box.submit('logTouch', ['per_1', 'call'], 'Logged a call');
    expect(res).toMatchObject({ ok: true, queued: false, value: 'tch_1' });
    expect(sent[0]!.id).toMatch(/^op_[a-z0-9]{12}$/);
    expect(box.pending()).toHaveLength(0);
  });

  it('keeps a tap when the server is unreachable, then sends it with its id and time', async () => {
    let online = false;
    const seen: OutboxOp[] = [];
    const perform: Performer = async (op) => {
      if (!online) throw offlineError();
      seen.push(op);
      return { ok: true, value: 'tch_9' };
    };
    const store = memoryStore();
    const box = new Outbox(perform, store);
    const res = await box.submit('logTouch', ['per_1', 'text'], 'Logged a text');
    expect(res).toMatchObject({ ok: true, queued: true });
    expect(box.pending()).toHaveLength(1);
    expect(JSON.parse(store.data.get(STORAGE_KEY)!)).toHaveLength(1);

    // Still offline: nothing lost.
    expect(await box.flush()).toMatchObject({ sent: 0, offline: true });
    expect(box.pending()).toHaveLength(1);

    online = true;
    const queued = box.pending()[0]!;
    expect(await box.flush()).toMatchObject({ sent: 1, offline: false, refused: [] });
    expect(seen[0]).toEqual(queued);
    expect(box.pending()).toHaveLength(0);
    if (res.ok && res.queued) expect(box.resultOf(res.opId)).toBe('tch_9');
  });

  it('queues without trying when the browser says it is offline', async () => {
    let calls = 0;
    const box = new Outbox(
      async () => {
        calls++;
        return { ok: true, value: null };
      },
      null,
      () => false,
    );
    expect(await box.submit('completeReminder', ['rem_1', null], 'Done')).toMatchObject({
      queued: true,
    });
    expect(calls).toBe(0);
  });

  it('survives a reload: the queue lives in storage', async () => {
    const store = memoryStore();
    const a = new Outbox(async () => Promise.reject(offlineError()), store);
    await a.submit('snoozePerson', ['per_1', 'week'], 'Snoozed');
    const b = new Outbox(async () => ({ ok: true, value: '2027-01-01' }), store);
    expect(b.pending()).toHaveLength(1);
    expect((await b.flush()).sent).toBe(1);
    expect(JSON.parse(store.data.get(STORAGE_KEY)!)).toEqual([]);
  });

  it('Undo takes a waiting tap back out of the queue', async () => {
    const box = new Outbox(async () => Promise.reject(offlineError()));
    const res = await box.submit('deleteReminder', ['rem_1', null], 'Deleted');
    if (!res.ok || !res.queued) throw new Error('expected queued');
    expect(box.remove(res.opId)).toBe(true);
    expect(box.remove(res.opId)).toBe(false);
    expect(box.pending()).toHaveLength(0);
  });

  it('drops a tap the server refuses and reports it', async () => {
    let online = false;
    const box = new Outbox(async () => {
      if (!online) throw offlineError();
      return { ok: false, error: 'That reminder was deleted.' };
    });
    await box.submit('completeReminder', ['rem_gone', null], 'Done: Call mum');
    online = true;
    const r = await box.flush();
    expect(r.sent).toBe(0);
    expect(r.refused).toEqual([expect.objectContaining({ error: 'That reminder was deleted.' })]);
    expect(box.pending()).toHaveLength(0);
  });

  it('a refused tap comes back as an error, not queued', async () => {
    const box = new Outbox(async () => ({ ok: false, error: 'Pick who you were in touch with.' }));
    expect(await box.submit('logTouch', ['', 'call'], 'x')).toEqual({
      ok: false,
      error: 'Pick who you were in touch with.',
    });
    expect(box.pending()).toHaveLength(0);
  });

  it('a server crash is an error, not a queued tap', async () => {
    const box = new Outbox(async () => {
      throw new Error('An error occurred in the Server Components render.');
    });
    const res = await box.submit('logTouch', ['per_1', 'call'], 'x');
    expect(res.ok).toBe(false);
    expect(box.pending()).toHaveLength(0);
  });

  it('a slow server: the tap is queued too, and dropped from the queue once the first try lands', async () => {
    let land: (v: { ok: true; value: string }) => void = () => {};
    const box = new Outbox(
      () => new Promise((resolve) => (land = resolve)),
      null,
      () => true,
      10,
    );
    const res = await box.submit('logTouch', ['per_1', 'meet'], 'Logged a meetup');
    expect(res).toMatchObject({ queued: true });
    expect(box.pending()).toHaveLength(1);
    land({ ok: true, value: 'tch_late' });
    await new Promise((r) => setTimeout(r, 0));
    expect(box.pending()).toHaveLength(0);
    if (res.ok && res.queued) expect(box.resultOf(res.opId)).toBe('tch_late');
  });

  it('keeps taps when a replay comes back signed out', async () => {
    let online = false;
    const box = new Outbox(async () => {
      if (!online) throw offlineError();
      return undefined as never; // a redirect to sign-in resolves with nothing
    });
    await box.submit('logTouch', ['per_1', 'call'], 'x');
    online = true;
    expect(await box.flush()).toMatchObject({ sent: 0, offline: true });
    expect(box.pending()).toHaveLength(1);
  });

  it('ignores a corrupt stored queue', () => {
    const store = memoryStore();
    store.setItem(STORAGE_KEY, '{not json');
    expect(new Outbox(async () => ({ ok: true, value: null }), store).pending()).toEqual([]);
  });

  it('recognises network failures from each browser', () => {
    expect(isNetworkError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isNetworkError(new Error('Load failed'))).toBe(true);
    expect(isNetworkError(new Error('NetworkError when attempting to fetch resource.'))).toBe(true);
    expect(isNetworkError(new Error('Something broke'))).toBe(false);
  });
});
