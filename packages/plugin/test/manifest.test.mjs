import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const manifest = JSON.parse(
  readFileSync(new URL('../plugin/orca-plugin.json', import.meta.url), 'utf8'),
);
const EVENTS = ['agent.status.changed', 'worktree.created', 'worktree.removed'];

describe('orca-plugin.json', () => {
  it('declares the worker, the three events and only the needed capabilities', () => {
    expect(manifest).toMatchObject({
      manifestVersion: 1,
      id: 'orca-metrics',
      publisher: 'harri',
      version: '0.2.0',
      pluginApi: 1,
      main: 'main.mjs',
      engines: { orca: '>=1.4.0' },
    });
    expect(manifest.contributes.events.map((e) => e.on)).toEqual(EVENTS);
    expect(manifest.contributes.panels).toBeUndefined();
    expect(manifest.contributes.commands).toBeUndefined();
    expect(manifest.capabilities.map((c) => c.kind).sort()).toEqual([
      'events:subscribe',
      'settings:own',
      'storage',
    ]);
  });

  it('main.mjs registers a handler for every declared event', async () => {
    const { default: activate } = await import('../plugin/main.mjs');
    const handlers = new Map();
    activate({
      events: { on: (name, fn) => handlers.set(name, fn) },
      host: { call: async () => ({}) },
      log: () => {},
    });
    expect([...handlers.keys()]).toEqual(EVENTS);
  });
});
