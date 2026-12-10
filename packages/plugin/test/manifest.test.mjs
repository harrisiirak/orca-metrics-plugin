import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_COLLECTOR_URL } from '../plugin/lib/forwarder.mjs';

const manifest = JSON.parse(
  readFileSync(new URL('../plugin/orca-plugin.json', import.meta.url), 'utf8'),
);
const EVENTS = [
  'agent.status.changed',
  'workspace.created',
  'workspace.removed',
];

describe('orca-plugin.json', () => {
  it('declares the worker, the three events and only the needed capabilities', () => {
    expect(manifest).toMatchObject({
      manifestVersion: 2,
      execution: 'trusted-worker',
      id: 'orca-metrics',
      publisher: 'harri',
      version: '0.3.0',
      main: 'main.mjs',
      engines: { orca: '>=1.4.246' },
    });
    expect(manifest.contributes.events.map((e) => e.on)).toEqual(EVENTS);
    expect(manifest.contributes.panels).toBeUndefined();
    expect(manifest.contributes.commands).toBeUndefined();
    expect(manifest.capabilities.map((c) => c.kind).sort()).toEqual([
      'agent:read',
      'settings:own',
      'storage:own',
      'workspace:read',
    ]);
  });

  it('declares the collectorUrl setting with the forwarder default', () => {
    expect(manifest.contributes.settings).toEqual([
      expect.objectContaining({
        key: 'collectorUrl',
        type: 'string',
        default: DEFAULT_COLLECTOR_URL,
      }),
    ]);
  });

  it('main.mjs registers a handler for every declared event', async () => {
    const { default: activate } = await import('../plugin/main.mjs');
    const handlers = new Map();
    activate({
      events: { on: (name, fn) => handlers.set(name, fn) },
      storage: { get: async () => null, set: async () => {} },
      settings: { get: async () => undefined },
      log: () => {},
    });
    expect([...handlers.keys()]).toEqual(EVENTS);
  });
});
