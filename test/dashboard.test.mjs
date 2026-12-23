import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dashboard = JSON.parse(
  readFileSync(
    new URL('../dashboards/orca-metrics.json', import.meta.url),
    'utf8',
  ),
);

const collectPrometheusDatasources = (node, found = []) => {
  if (Array.isArray(node)) {
    for (const item of node) collectPrometheusDatasources(item, found);
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      // A plain string datasource has no uid, so the uid check below rejects it.
      if (
        key === 'datasource' &&
        (typeof value === 'string' || value?.type === 'prometheus')
      ) {
        found.push(value);
      }
      collectPrometheusDatasources(value, found);
    }
  }
  return found;
};

// Every panel in the dashboard, including panels nested in rows.
const collectPanels = (node, found = []) => {
  if (Array.isArray(node)) {
    for (const item of node) collectPanels(item, found);
  } else if (node && typeof node === 'object') {
    if (Array.isArray(node.targets)) found.push(node);
    for (const value of Object.values(node)) collectPanels(value, found);
  }
  return found;
};

// Some titles repeat across panel types, so a panel is found by title and type.
const targetsOf = (title, type) => {
  const matches = collectPanels(dashboard).filter(
    (panel) => panel.title === title && panel.type === type,
  );
  expect(matches).toHaveLength(1);
  expect(matches[0].targets.length).toBeGreaterThan(0);
  return matches[0].targets;
};

const HOST_JOIN = 'on (instance, runtime, project, worktree)';

// Each `on (...)` clause as the query spells it, so spacing differences fail too.
const joinClauses = (expr) => expr.match(/\bon\s*\([^)]*\)/g) ?? [];

// The matchers inside one metric's selector, such as `source="cli"`.
const matchersOf = (expr, metric) => {
  const selector = new RegExp(`\\b${metric}\\{([^}]*)\\}`).exec(expr);
  if (!selector) throw new Error(`no ${metric} selector in: ${expr}`);
  return selector[1].split(',').map((matcher) => matcher.trim());
};

const expectEveryTargetJoinsOnHost = (targets) => {
  for (const target of targets) {
    expect({ refId: target.refId, joins: joinClauses(target.expr) }).toEqual({
      refId: target.refId,
      joins: [HOST_JOIN],
    });
  }
};

describe('orca-metrics dashboard', () => {
  it('points every Prometheus panel, query and variable at the datasource variable', () => {
    const uids = collectPrometheusDatasources(dashboard).map(
      (datasource) => datasource.uid,
    );

    expect(uids.length).toBeGreaterThan(0);
    expect(new Set(uids)).toEqual(new Set(['${datasource}']));
  });

  it('declares the Prometheus datasource variable first', () => {
    expect(dashboard.templating.list[0]).toMatchObject({
      name: 'datasource',
      type: 'datasource',
      query: 'prometheus',
    });
    expect(dashboard.templating.list[0].current).toEqual({});
    expect(dashboard.templating.list[0].options).toEqual([]);
  });

  it('carries nothing from the Grafana it was exported from', () => {
    expect(dashboard.id).toBeNull();
    expect(dashboard.uid).toBe('orca-metrics');
    expect(dashboard.description).toBe(
      'Orca agents, workspaces and collector health from the orca-metrics collector. Counters reset when the collector restarts; increase() handles it.',
    );
    const otherVariables = dashboard.templating.list.filter(
      (variable) => variable.name !== 'datasource',
    );
    expect(otherVariables.length).toBeGreaterThan(0);
    for (const variable of otherVariables) {
      expect(variable.current).toEqual({
        selected: true,
        text: ['All'],
        value: ['$__all'],
      });
    }
  });

  it('joins every Active workspaces query on the host as well as the workspace', () => {
    expectEveryTargetJoinsOnHost(targetsOf('Active workspaces', 'table'));
  });

  it('joins Disk per workspace on the host as well as the workspace', () => {
    expectEveryTargetJoinsOnHost(targetsOf('Disk per workspace', 'bargauge'));
  });

  it('filters both sides of the Disk per workspace join by instance and project', () => {
    for (const target of targetsOf('Disk per workspace', 'bargauge')) {
      for (const metric of [
        'orca_workspace_disk_bytes',
        'orca_workspace_info',
      ]) {
        expect(matchersOf(target.expr, metric)).toEqual(
          expect.arrayContaining([
            'instance=~"$instance"',
            'project=~"$project"',
          ]),
        );
      }
    }
  });

  it('reads the CLI source panel only from the cli source', () => {
    for (const target of targetsOf('CLI source', 'stat')) {
      expect(matchersOf(target.expr, 'orca_collector_source_up')).toContain(
        'source="cli"',
      );
    }
  });
});
