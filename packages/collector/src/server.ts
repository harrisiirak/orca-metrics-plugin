import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AgentTracker } from './agents/tracker.js';
import { INGEST_MAX_BYTES, ingestBody, type IngestStats } from './ingest.js';
import { buildMetricFamilies } from './metrics/families.js';
import { renderPrometheus } from './metrics/prometheus.js';
import type { CollectorState } from './state.js';
import { buildSummary } from './summary.js';

const PROMETHEUS_CONTENT_TYPE = 'text/plain; version=0.0.4; charset=utf-8';

export type ServerDeps = {
  state: CollectorState;
  agents: AgentTracker;
  plugin: IngestStats;
  runtime: string;
  now: () => number;
};

export function createMetricsServer(deps: ServerDeps): Server {
  return createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (req.method === 'POST' && path === '/ingest') {
      handleIngest(req, res, deps);
      return;
    }
    if (req.method !== 'GET') {
      send(res, 405, 'text/plain', 'method not allowed\n');
      return;
    }
    try {
      if (path === '/metrics') {
        const now = deps.now();
        const activity = {
          agents: deps.agents.stats(now),
          plugin: deps.plugin.snapshot(),
        };
        send(
          res,
          200,
          PROMETHEUS_CONTENT_TYPE,
          renderPrometheus(buildMetricFamilies(deps.state, activity)),
        );
      } else if (path === '/api/summary') {
        send(
          res,
          200,
          'application/json',
          JSON.stringify(buildSummary(deps.state, deps.now())),
        );
      } else if (path === '/healthz') {
        send(res, 200, 'text/plain', 'ok\n');
      } else {
        send(res, 404, 'text/plain', 'not found\n');
      }
    } catch (error) {
      send(res, 500, 'text/plain', `internal error: ${errorMessage(error)}\n`);
    }
  });
}

function handleIngest(
  req: IncomingMessage,
  res: ServerResponse,
  deps: ServerDeps,
): void {
  // /ingest is meant for the Orca plugin host, never a browser; check before reading the
  // body so a hostile cross-origin request or wrong content-type is rejected without parsing it.
  if (req.headers.origin !== undefined) {
    deps.plugin.recordRequestRejected('origin');
    req.resume();
    sendJson(res, 403, { error: 'cross-origin requests are not accepted' });
    return;
  }
  const contentType = (req.headers['content-type'] ?? '')
    .split(';', 1)[0]
    ?.trim()
    .toLowerCase();
  if (contentType !== 'application/json') {
    deps.plugin.recordRequestRejected('content_type');
    req.resume();
    sendJson(res, 415, { error: 'content-type must be application/json' });
    return;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  let tooLarge = false;
  req.on('data', (chunk: Buffer) => {
    size += chunk.length;
    if (size > INGEST_MAX_BYTES) tooLarge = true;
    else chunks.push(chunk);
  });
  req.on('end', () => {
    if (tooLarge) {
      deps.plugin.recordRequestRejected('too_large');
      sendJson(res, 413, { error: `body exceeds ${INGEST_MAX_BYTES} bytes` });
      return;
    }
    try {
      const result = ingestBody(Buffer.concat(chunks).toString('utf8'), {
        agents: deps.agents,
        stats: deps.plugin,
        runtime: deps.runtime,
        now: deps.now,
      });
      sendJson(res, result.status, result.body);
    } catch (error) {
      send(res, 500, 'text/plain', `internal error: ${errorMessage(error)}\n`);
    }
  });
  req.on('error', () => res.destroy());
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  send(res, status, 'application/json', JSON.stringify(body));
}

function send(
  res: ServerResponse,
  status: number,
  contentType: string,
  body: string,
): void {
  res.writeHead(status, { 'content-type': contentType }).end(body);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
