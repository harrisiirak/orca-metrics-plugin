export const BUFFER_KEY = 'buffer';
// Orca caps one plugin storage value at 256 KiB; 500 events stays well under it.
export const MAX_BUFFERED = 500;
export const DEFAULT_COLLECTOR_URL = 'http://127.0.0.1:9464/ingest';
export const FLUSH_DELAY_MS = 250;
export const SEND_TIMEOUT_MS = 2000;

/**
 * Batches plugin events and POSTs them to the collector, buffering in plugin storage while it is down.
 * @param {{ host: { call(method: string, params?: object): Promise<any> }, log(message: string): void }} orca
 * @param {{ fetch?: typeof fetch, now?: () => number, setTimer?: (fn: () => void, ms: number) => unknown }} [env]
 */
export function createForwarder(orca, env = {}) {
  const doFetch = env.fetch ?? globalThis.fetch;
  const now = env.now ?? Date.now;
  const setTimer = env.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  let queue = [];
  let scheduled = false;
  let chain = Promise.resolve();
  let deliveringOk = true;

  function enqueue(name, payload) {
    queue.push({ name, payload, receivedAt: now() });
    if (scheduled) return;
    scheduled = true;
    setTimer(() => {
      scheduled = false;
      void flush();
    }, FLUSH_DELAY_MS);
  }

  function flush() {
    chain = chain.then(flushOnce, flushOnce);
    return chain;
  }

  async function flushOnce() {
    try {
      const pending = queue;
      queue = [];
      const stored = await readBuffer();
      const known = stored ?? [];
      const events = [...known, ...pending].slice(-MAX_BUFFERED);
      if (events.length === 0) return;
      const result = await send(events);
      // A 4xx means the collector is reachable but will never accept this batch (bad
      // request, oversized, etc); retrying it forever would just keep losing newer events to
      // the MAX_BUFFERED cap, so it is dropped exactly like a delivered batch.
      const delivered = result.ok || result.rejected;
      if (delivered) {
        // Only clear storage if we successfully read it and it was non-empty
        if (stored !== null && stored.length > 0) {
          try {
            await orca.host.call('storage.set', { key: BUFFER_KEY, value: [] });
          } catch {
            orca.log('plugin storage clear failed; events will be redelivered');
          }
        }
      } else {
        // Send failed
        if (stored === null) {
          // We couldn't read storage, so don't overwrite it; keep pending in memory
          queue = [...pending, ...queue].slice(-MAX_BUFFERED);
          orca.log('plugin storage unreadable; keeping events in memory');
        } else {
          // We read storage successfully; try to persist the combined backlog
          try {
            await orca.host.call('storage.set', {
              key: BUFFER_KEY,
              value: events,
            });
          } catch {
            // Storage write failed; keep pending in memory instead
            queue = [...pending, ...queue].slice(-MAX_BUFFERED);
            orca.log('plugin storage write failed; keeping events in memory');
          }
        }
      }
      if (result.rejected) {
        orca.log(
          `collector rejected ${events.length} events (HTTP ${result.status}); dropped`,
        );
      }
      if (delivered !== deliveringOk) {
        deliveringOk = delivered;
        orca.log(
          delivered
            ? `collector reachable again; delivered ${events.length} events`
            : 'collector unreachable; buffering events',
        );
      }
    } catch (err) {
      orca.log(`forwarder error: ${err.message}`);
    }
  }

  async function readBuffer() {
    try {
      const result = await orca.host.call('storage.get', { key: BUFFER_KEY });
      return Array.isArray(result?.value) ? result.value : [];
    } catch {
      return null;
    }
  }

  async function collectorUrl() {
    try {
      const result = await orca.host.call('settings.get');
      const url = result?.settings?.collectorUrl;
      return typeof url === 'string' && url.length > 0
        ? url
        : DEFAULT_COLLECTOR_URL;
    } catch {
      return DEFAULT_COLLECTOR_URL;
    }
  }

  async function send(events) {
    try {
      const res = await doFetch(await collectorUrl(), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ events }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      const rejected = !res.ok && res.status >= 400 && res.status < 500;
      return { ok: res.ok, rejected, status: res.status };
    } catch {
      return { ok: false, rejected: false };
    }
  }

  return { enqueue, flush, idle: () => chain };
}
