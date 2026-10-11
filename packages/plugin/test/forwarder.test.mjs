import { describe, expect, it } from 'vitest';
import {
  createForwarder,
  DEFAULT_COLLECTOR_URL,
  MAX_BUFFERED,
  BUFFER_KEY,
} from '../plugin/lib/forwarder.mjs';

function fakeOrca(settings = {}, { failGet = false, failSetTimes = 0 } = {}) {
  const storage = new Map();
  const logs = [];
  let setFailCount = 0;
  return {
    storage,
    logs,
    log: (message) => logs.push(message),
    host: {
      call: async (method, params) => {
        if (method === 'storage.get') {
          if (failGet) throw new Error('storage.get failed');
          return {
            value: storage.has(params.key) ? storage.get(params.key) : null,
          };
        }
        if (method === 'storage.set') {
          if (setFailCount < failSetTimes) {
            setFailCount++;
            throw new Error('storage.set failed');
          }
          storage.set(params.key, params.value);
          return { ok: true };
        }
        if (method === 'settings.get') return { settings };
        throw new Error(`unexpected host call ${method}`);
      },
    },
  };
}

function fakeFetch(responses = []) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    const next = responses.shift() ?? { ok: true };
    if (next instanceof Error) throw next;
    return next;
  };
  fn.calls = calls;
  return fn;
}

function manualTimer() {
  const pending = [];
  return {
    setTimer: (fn) => {
      pending.push(fn);
    },
    fire: () => {
      for (const fn of pending.splice(0)) fn();
    },
    get scheduled() {
      return pending.length;
    },
  };
}

function setup({ settings, responses, failGet, failSetTimes } = {}) {
  const orca = fakeOrca(settings, { failGet, failSetTimes });
  const fetch = fakeFetch(responses);
  const timer = manualTimer();
  let clock = 1_000;
  const forwarder = createForwarder(orca, {
    fetch,
    setTimer: timer.setTimer,
    now: () => clock++,
  });
  return { orca, fetch, timer, forwarder };
}

async function round({ timer, forwarder }) {
  timer.fire();
  await forwarder.idle();
}

describe('createForwarder', () => {
  it('batches events into one POST to the default URL after the flush delay', async () => {
    const t = setup();
    t.forwarder.enqueue('agent.status.changed', { paneKey: 'p1' });
    t.forwarder.enqueue('worktree.created', { worktreeId: 'w' });
    expect(t.timer.scheduled).toBe(1);
    await round(t);
    expect(t.fetch.calls).toHaveLength(1);
    expect(t.fetch.calls[0].url).toBe(DEFAULT_COLLECTOR_URL);
    expect(t.fetch.calls[0].body.events).toEqual([
      {
        name: 'agent.status.changed',
        payload: { paneKey: 'p1' },
        receivedAt: 1_000,
      },
      {
        name: 'worktree.created',
        payload: { worktreeId: 'w' },
        receivedAt: 1_001,
      },
    ]);
  });

  it('uses the collectorUrl setting when present', async () => {
    const t = setup({
      settings: { collectorUrl: 'http://127.0.0.1:1234/ingest' },
    });
    t.forwarder.enqueue('worktree.removed', { worktreeId: 'w' });
    await round(t);
    expect(t.fetch.calls[0].url).toBe('http://127.0.0.1:1234/ingest');
  });

  it('buffers on failure and delivers the buffer with new events after recovery', async () => {
    const t = setup({ responses: [{ ok: false, status: 503 }, { ok: true }] });
    t.forwarder.enqueue('worktree.created', { n: 1 });
    await round(t);
    expect(t.orca.storage.get(BUFFER_KEY).map((e) => e.payload.n)).toEqual([1]);
    t.forwarder.enqueue('worktree.created', { n: 2 });
    await round(t);
    expect(t.fetch.calls[1].body.events.map((e) => e.payload.n)).toEqual([
      1, 2,
    ]);
    expect(t.orca.storage.get(BUFFER_KEY)).toEqual([]);
  });

  it('drops a batch the collector rejects with 4xx', async () => {
    const t = setup({ responses: [{ ok: false, status: 413 }] });
    t.forwarder.enqueue('worktree.created', { n: 1 });
    await round(t);
    expect(t.orca.storage.has(BUFFER_KEY)).toBe(false);
    expect(t.orca.logs).toContainEqual(
      expect.stringMatching(/rejected 1 events \(HTTP 413\)/),
    );
  });

  it('treats network errors as failures', async () => {
    const t = setup({ responses: [new TypeError('fetch failed')] });
    t.forwarder.enqueue('worktree.created', { n: 1 });
    await round(t);
    expect(t.orca.storage.get(BUFFER_KEY)).toHaveLength(1);
  });

  it('keeps at most MAX_BUFFERED events, dropping the oldest', async () => {
    const t = setup({ responses: [{ ok: false, status: 503 }] });
    t.orca.storage.set(
      BUFFER_KEY,
      Array.from({ length: MAX_BUFFERED }, (_, n) => ({
        name: 'worktree.created',
        payload: { n },
        receivedAt: n,
      })),
    );
    t.forwarder.enqueue('worktree.created', { n: 'new' });
    await round(t);
    const buffer = t.orca.storage.get(BUFFER_KEY);
    expect(buffer).toHaveLength(MAX_BUFFERED);
    expect(buffer[0].payload.n).toBe(1);
    expect(buffer[MAX_BUFFERED - 1].payload.n).toBe('new');
  });

  it('sends at most MAX_BUFFERED events per request', async () => {
    const t = setup();
    t.orca.storage.set(
      BUFFER_KEY,
      Array.from({ length: MAX_BUFFERED }, (_, n) => ({
        name: 'worktree.created',
        payload: { n },
        receivedAt: n,
      })),
    );
    t.forwarder.enqueue('worktree.created', { n: 'new' });
    await round(t);
    expect(t.fetch.calls[0].body.events).toHaveLength(MAX_BUFFERED);
    expect(t.fetch.calls[0].body.events.at(-1).payload.n).toBe('new');
  });

  it('logs only when delivery switches between failing and working', async () => {
    const t = setup({
      responses: [
        { ok: false, status: 503 },
        { ok: false, status: 503 },
        { ok: true },
      ],
    });
    for (let i = 0; i < 3; i++) {
      t.forwarder.enqueue('worktree.created', { i });
      await round(t);
    }
    expect(t.orca.logs).toHaveLength(2);
    expect(t.orca.logs[0]).toMatch(/unreachable/);
    expect(t.orca.logs[1]).toMatch(/reachable again/);
  });

  it('keeps events in memory and logs when the buffer cannot be written', async () => {
    const t = setup({
      responses: [{ ok: false, status: 503 }, { ok: true }],
      failSetTimes: 1,
    });
    t.forwarder.enqueue('worktree.created', { n: 1 });
    await round(t);
    expect(t.orca.logs).toContainEqual(
      expect.stringMatching(/storage write failed/),
    );
    t.forwarder.enqueue('worktree.created', { n: 2 });
    await round(t);
    expect(t.fetch.calls[1].body.events.map((e) => e.payload.n)).toEqual([
      1, 2,
    ]);
  });

  it('does not overwrite a stored backlog it could not read', async () => {
    const t = setup({ responses: [{ ok: false, status: 503 }], failGet: true });
    t.orca.storage.set(BUFFER_KEY, [
      { name: 'old', payload: { n: 'old' }, receivedAt: 0 },
    ]);
    t.forwarder.enqueue('worktree.created', { n: 1 });
    await round(t);
    expect(t.orca.storage.get(BUFFER_KEY)).toEqual([
      { name: 'old', payload: { n: 'old' }, receivedAt: 0 },
    ]);
    expect(t.orca.logs).toContainEqual(expect.stringMatching(/unreadable/));
  });

  it('does not clear an unread backlog after a successful send', async () => {
    const t = setup({ responses: [{ ok: true }], failGet: true });
    t.orca.storage.set(BUFFER_KEY, [
      { name: 'old', payload: { n: 'old' }, receivedAt: 0 },
    ]);
    t.forwarder.enqueue('worktree.created', { n: 1 });
    await round(t);
    expect(t.orca.storage.get(BUFFER_KEY)).toEqual([
      { name: 'old', payload: { n: 'old' }, receivedAt: 0 },
    ]);
  });
});
