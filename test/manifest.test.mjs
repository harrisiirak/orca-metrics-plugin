import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_COLLECTOR_URL } from '../lib/forwarder.mjs';

const manifest = JSON.parse(
  readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'),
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

  it('carries the id, name and description shown in the Orca directory', () => {
    expect(manifest.id).toBe('workspace-metrics');
    expect(manifest.name).toBe('Workspace Metrics for Prometheus');
    expect(manifest.description).toBe(
      'Exports workspace and agent activity as Prometheus metrics through the local orca-metrics collector.',
    );
  });

  it('leaves the publisher to be derived from the repository owner', () => {
    expect(manifest.publisher).toBeUndefined();
  });

  it('names its license, repository and author', () => {
    expect(manifest.license).toBe('MIT');
    expect(manifest.repository).toBe(
      'https://github.com/harrisiirak/orca-metrics-plugin',
    );
    expect(manifest.author).toEqual({ name: 'Harri Siirak' });
  });

  it('lists one screenshot for each dashboard section', () => {
    expect(manifest.screenshots).toEqual([
      {
        path: 'dashboards/screenshot-agents.png',
        alt: 'Grafana dashboard section with agent counts, busy time and waiting time per project',
        caption: 'Agents',
      },
      {
        path: 'dashboards/screenshot-workspaces.png',
        alt: 'Grafana dashboard section with workspace counts, the active workspaces table and workspaces per project',
        caption: 'Workspaces',
      },
      {
        path: 'dashboards/screenshot-collector.png',
        alt: 'Grafana dashboard section with disk use per workspace and collector health',
        caption: 'Disk use and collector health',
      },
    ]);
  });

  it('ships every screenshot the manifest lists', () => {
    const missing = manifest.screenshots
      .map((shot) => shot.path)
      .filter((path) => !existsSync(new URL(`../${path}`, import.meta.url)));
    expect(missing).toEqual([]);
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
    const { default: activate } = await import('../main.mjs');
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
