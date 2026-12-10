import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentTracker } from '../src/agents/tracker.js';
import { INGEST_MAX_BYTES, IngestStats } from '../src/ingest.js';
import { createMetricsServer } from '../src/server.js';
import { CollectorState } from '../src/state.js';

let server: Server;
let base: string;

beforeEach(async () => {
  const state = new CollectorState();
  state.recordSuccess('local', 'cli', 1_790_000_000_000, 0.2);
  server = createMetricsServer({
    state,
    agents: new AgentTracker(),
    plugin: new IngestStats(),
    runtime: 'local',
    now: () => 1_790_000_000_000,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('metrics server', () => {
  it('serves Prometheus text on /metrics', async () => {
    const res = await fetch(`${base}/metrics`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe(
      'text/plain; version=0.0.4; charset=utf-8',
    );
    expect(await res.text()).toContain(
      'orca_collector_source_up{runtime="local",source="cli"} 1',
    );
  });

  it('serves the JSON summary on /api/summary', async () => {
    const res = await fetch(`${base}/api/summary`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      projects: 0,
      workspaces: { active: 0 },
    });
  });

  it('answers /healthz, 404 for unknown paths and 405 for non-GET', async () => {
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
    expect((await fetch(`${base}/nope`)).status).toBe(404);
    expect((await fetch(`${base}/metrics`, { method: 'POST' })).status).toBe(
      405,
    );
  });

  it('accepts plugin events on POST /ingest and exposes them in /metrics', async () => {
    const T = 1_790_000_000_000;
    const event = {
      name: 'agent.status.changed',
      receivedAt: T,
      payload: {
        workspaceId: 'r1::/w/a',
        paneKey: 'p1',
        state: 'working',
        receivedAt: T,
      },
    };
    const res = await fetch(`${base}/ingest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ events: [event] }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: 1, rejected: 0 });
    const text = await (await fetch(`${base}/metrics`)).text();
    expect(text).toContain(
      'orca_plugin_events_total{event="agent.status.changed"} 1',
    );
    expect(text).toContain(
      'orca_agent_state_seconds_total{runtime="local",project="unknown",worktree="r1::/w/a",agent_type="unknown",state="working"} 0',
    );
  });

  it('answers 400 for a malformed ingest body', async () => {
    const res = await fetch(`${base}/ingest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'not json',
    });
    expect(res.status).toBe(400);
  });

  it('answers 413 for an oversized ingest body and counts it as too large', async () => {
    const res = await fetch(`${base}/ingest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'x'.repeat(INGEST_MAX_BYTES + 1),
    });
    expect(res.status).toBe(413);
    expect(await (await fetch(`${base}/metrics`)).text()).toContain(
      'orca_plugin_requests_rejected_total{reason="too_large"} 1',
    );
  });

  it('rejects /ingest with an Origin header (403) and counts it', async () => {
    const res = await fetch(`${base}/ingest`, {
      method: 'POST',
      headers: {
        origin: 'http://evil.example',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ events: [] }),
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: 'cross-origin requests are not accepted',
    });
    expect(await (await fetch(`${base}/metrics`)).text()).toContain(
      'orca_plugin_requests_rejected_total{reason="origin"} 1',
    );
  });

  it('rejects /ingest without application/json (415) and counts it', async () => {
    const res = await fetch(`${base}/ingest`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ events: [] }),
    });
    expect(res.status).toBe(415);
    expect(await res.json()).toEqual({
      error: 'content-type must be application/json',
    });
    expect(await (await fetch(`${base}/metrics`)).text()).toContain(
      'orca_plugin_requests_rejected_total{reason="content_type"} 1',
    );
  });
});
