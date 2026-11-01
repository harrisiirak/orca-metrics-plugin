import { describe, expect, it } from 'vitest';
import {
  buildMetricFamilies,
  EMPTY_ACTIVITY,
  type ActivityStats,
} from '../src/metrics/families.js';
import type { MetricFamily, Sample } from '../src/metrics/types.js';
import { CollectorState } from '../src/state.js';
import type { AgentPane, WorktreeState } from '../src/types.js';

const T0 = 1_790_000_000_000;

const wt = (
  id: string,
  overrides: Partial<WorktreeState> = {},
): WorktreeState => ({
  id,
  hostId: 'local',
  project: 'alpha',
  branch: `br-${id}`,
  path: `/w/${id}`,
  isArchived: false,
  isMain: false,
  workspaceStatus: 'in-progress',
  createdAt: T0,
  lastActivityAt: T0 + 60_000,
  hasPR: false,
  liveTerminals: 0,
  lastOutputAt: null,
  ...overrides,
});

const agent = (
  paneKey: string,
  overrides: Partial<AgentPane> = {},
): AgentPane => ({
  paneKey,
  parentPaneKey: null,
  state: 'working',
  agentType: 'claude',
  worktreeId: 'a',
  project: 'alpha',
  ...overrides,
});

function stateWith(
  worktrees: WorktreeState[],
  truncated = false,
  agents: AgentPane[] = [],
): CollectorState {
  const state = new CollectorState();
  state.setSnapshot('local', {
    takenAt: T0,
    observedAt: T0,
    truncated,
    projects: [
      { id: 'repo:r1', name: 'alpha', repoIds: ['r1'], createdAt: T0 - 1000 },
    ],
    worktrees,
    agents,
  });
  state.recordSuccess('local', 'cli', T0, 0.2);
  return state;
}

function samples(
  state: CollectorState,
  name: string,
  activity: ActivityStats = EMPTY_ACTIVITY,
): Sample[] {
  const family = new Map<string, MetricFamily>(
    buildMetricFamilies(state, activity).map((f) => [f.name, f]),
  ).get(name);
  if (!family || family.kind === 'histogram')
    throw new Error(`${name} missing or not a gauge/counter`);
  return family.samples;
}

describe('buildMetricFamilies', () => {
  it('exports workspace info with state labels for active and archived workspaces', () => {
    const state = stateWith([
      wt('a'),
      wt('b', { isArchived: true, workspaceStatus: null }),
    ]);
    expect(samples(state, 'orca_workspace_info')).toEqual([
      {
        labels: {
          runtime: 'local',
          project: 'alpha',
          worktree: 'a',
          branch: 'br-a',
          status: 'in-progress',
          archived: 'false',
          main: 'false',
        },
        value: 1,
      },
      {
        labels: {
          runtime: 'local',
          project: 'alpha',
          worktree: 'b',
          branch: 'br-b',
          status: '',
          archived: 'true',
          main: 'false',
        },
        value: 1,
      },
    ]);
  });

  it('exports timestamps in seconds and omits unknown ones', () => {
    const state = stateWith([
      wt('a'),
      wt('b', { createdAt: null, lastActivityAt: null }),
    ]);
    const labels = { runtime: 'local', project: 'alpha', worktree: 'a' };
    expect(samples(state, 'orca_workspace_created_timestamp_seconds')).toEqual([
      { labels, value: T0 / 1000 },
    ]);
    expect(
      samples(state, 'orca_workspace_last_activity_timestamp_seconds'),
    ).toEqual([{ labels, value: (T0 + 60_000) / 1000 }]);
  });

  it('exports pr_linked as 0 or 1', () => {
    const state = stateWith([wt('a'), wt('b', { hasPR: true })]);
    expect(
      samples(state, 'orca_workspace_pr_linked').map((s) => [
        s.labels.worktree,
        s.value,
      ]),
    ).toEqual([
      ['a', 0],
      ['b', 1],
    ]);
  });

  it('counts workspaces per project split by archived', () => {
    const state = stateWith([wt('a'), wt('b'), wt('c', { isArchived: true })]);
    expect(samples(state, 'orca_workspaces')).toEqual([
      {
        labels: {
          runtime: 'local',
          project: 'alpha',
          archived: 'false',
          main: 'false',
        },
        value: 2,
      },
      {
        labels: {
          runtime: 'local',
          project: 'alpha',
          archived: 'true',
          main: 'false',
        },
        value: 1,
      },
    ]);
  });

  it('labels a main checkout as main in workspace info and counts', () => {
    const state = stateWith([wt('main', { isMain: true }), wt('a')]);
    expect(
      samples(state, 'orca_workspace_info').map((s) => [
        s.labels.worktree,
        s.labels.main,
      ]),
    ).toEqual([
      ['main', 'true'],
      ['a', 'false'],
    ]);
    expect(samples(state, 'orca_workspaces')).toEqual([
      {
        labels: {
          runtime: 'local',
          project: 'alpha',
          archived: 'false',
          main: 'true',
        },
        value: 1,
      },
      {
        labels: {
          runtime: 'local',
          project: 'alpha',
          archived: 'false',
          main: 'false',
        },
        value: 1,
      },
    ]);
  });

  it('exports project info and creation time', () => {
    const state = stateWith([]);
    const labels = {
      runtime: 'local',
      project: 'alpha',
      project_id: 'repo:r1',
    };
    expect(samples(state, 'orca_project_info')).toEqual([{ labels, value: 1 }]);
    expect(samples(state, 'orca_project_created_timestamp_seconds')).toEqual([
      { labels, value: (T0 - 1000) / 1000 },
    ]);
  });

  it('exports collector health, keeping last success across a failure', () => {
    const state = stateWith([], true);
    const labels = { runtime: 'local', source: 'cli' };
    expect(samples(state, 'orca_collector_source_up')).toEqual([
      { labels, value: 1 },
    ]);
    expect(samples(state, 'orca_collector_snapshot_truncated')).toEqual([
      { labels: { runtime: 'local' }, value: 1 },
    ]);
    state.recordFailure('local', 'cli', 'boom', 0.4);
    expect(samples(state, 'orca_collector_source_up')).toEqual([
      { labels, value: 0 },
    ]);
    expect(samples(state, 'orca_collector_poll_errors_total')).toEqual([
      { labels, value: 1 },
    ]);
    expect(
      samples(state, 'orca_collector_last_success_timestamp_seconds'),
    ).toEqual([{ labels, value: T0 / 1000 }]);
    expect(samples(state, 'orca_collector_poll_duration_seconds')).toEqual([
      { labels, value: 0.4 },
    ]);
  });

  it('counts agent panes by type, state and subagent', () => {
    const state = stateWith([], false, [
      agent('p1'),
      agent('p2', { parentPaneKey: 'p1' }),
      agent('p3', { state: 'done', agentType: null }),
    ]);
    expect(samples(state, 'orca_agent_panes')).toEqual([
      {
        labels: {
          runtime: 'local',
          project: 'alpha',
          agent_type: 'claude',
          state: 'working',
          subagent: 'false',
        },
        value: 1,
      },
      {
        labels: {
          runtime: 'local',
          project: 'alpha',
          agent_type: 'claude',
          state: 'working',
          subagent: 'true',
        },
        value: 1,
      },
      {
        labels: {
          runtime: 'local',
          project: 'alpha',
          agent_type: 'unknown',
          state: 'done',
          subagent: 'false',
        },
        value: 1,
      },
    ]);
  });

  it('exports tracker and plugin statistics', () => {
    const activity: ActivityStats = {
      agents: {
        seconds: [
          {
            runtime: 'local',
            project: 'alpha',
            worktree: 'a',
            agentType: 'claude',
            state: 'working',
            seconds: 12.5,
          },
        ],
        transitions: [
          {
            runtime: 'local',
            agentType: 'claude',
            from: 'working',
            to: 'waiting',
            count: 2,
          },
        ],
      },
      plugin: {
        eventsTotal: [{ event: 'agent.status.changed', count: 3 }],
        rejectedTotal: 1,
        requestsRejected: [{ reason: 'origin', count: 4 }],
        lastEventAt: T0,
      },
    };
    const state = stateWith([]);
    expect(samples(state, 'orca_agent_state_seconds_total', activity)).toEqual([
      {
        labels: {
          runtime: 'local',
          project: 'alpha',
          worktree: 'a',
          agent_type: 'claude',
          state: 'working',
        },
        value: 12.5,
      },
    ]);
    expect(
      samples(state, 'orca_agent_state_transitions_total', activity),
    ).toEqual([
      {
        labels: {
          runtime: 'local',
          agent_type: 'claude',
          from: 'working',
          to: 'waiting',
        },
        value: 2,
      },
    ]);
    expect(samples(state, 'orca_plugin_events_total', activity)).toEqual([
      { labels: { event: 'agent.status.changed' }, value: 3 },
    ]);
    expect(
      samples(state, 'orca_plugin_events_rejected_total', activity),
    ).toEqual([{ labels: {}, value: 1 }]);
    expect(
      samples(state, 'orca_plugin_requests_rejected_total', activity),
    ).toEqual([{ labels: { reason: 'origin' }, value: 4 }]);
    expect(
      samples(state, 'orca_plugin_last_event_timestamp_seconds', activity),
    ).toEqual([{ labels: {}, value: T0 / 1000 }]);
  });

  it('exports live terminals and last output time per workspace', () => {
    const state = stateWith([
      wt('a', { liveTerminals: 2, lastOutputAt: T0 + 120_000 }),
      wt('b'),
    ]);
    expect(
      samples(state, 'orca_workspace_live_terminals').map((s) => [
        s.labels.worktree,
        s.value,
      ]),
    ).toEqual([
      ['a', 2],
      ['b', 0],
    ]);
    expect(
      samples(state, 'orca_workspace_last_output_timestamp_seconds'),
    ).toEqual([
      {
        labels: { runtime: 'local', project: 'alpha', worktree: 'a' },
        value: (T0 + 120_000) / 1000,
      },
    ]);
  });

  it('emits every family, with only the rejected counter populated, for an empty state', () => {
    const families = buildMetricFamilies(new CollectorState(), EMPTY_ACTIVITY);
    expect(families.map((f) => f.name)).toEqual([
      'orca_workspace_info',
      'orca_workspace_created_timestamp_seconds',
      'orca_workspace_last_activity_timestamp_seconds',
      'orca_workspace_pr_linked',
      'orca_workspaces',
      'orca_project_info',
      'orca_project_created_timestamp_seconds',
      'orca_collector_source_up',
      'orca_collector_poll_errors_total',
      'orca_collector_last_success_timestamp_seconds',
      'orca_collector_poll_duration_seconds',
      'orca_collector_snapshot_truncated',
      'orca_agent_panes',
      'orca_agent_state_seconds_total',
      'orca_agent_state_transitions_total',
      'orca_workspace_live_terminals',
      'orca_workspace_last_output_timestamp_seconds',
      'orca_plugin_events_total',
      'orca_plugin_events_rejected_total',
      'orca_plugin_requests_rejected_total',
      'orca_plugin_last_event_timestamp_seconds',
      'orca_workspace_disk_bytes',
      'orca_orphaned_worktree_info',
      'orca_orphaned_worktree_disk_bytes',
      'orca_orphaned_worktree_last_check_timestamp_seconds',
    ]);
    for (const family of families) {
      if (family.kind === 'histogram') throw new Error('unexpected histogram');
      const expected =
        family.name === 'orca_plugin_events_rejected_total'
          ? [{ labels: {}, value: 0 }]
          : [];
      expect(family.samples).toEqual(expected);
    }
  });

  it('exports workspace disk bytes and leftover worktrees from the filesystem sample', () => {
    const state = stateWith([wt('a')]);
    state.setFilesystemSample('local', {
      takenAt: T0,
      orphans: [
        { kind: 'missing_dir', project: 'alpha', path: '/w/gone', bytes: null },
        {
          kind: 'untracked_dir',
          project: 'meteo',
          path: '/w/meteo/plan',
          bytes: 4096,
        },
      ],
      workspaceSizes: [{ worktreeId: 'a', project: 'alpha', bytes: 8192 }],
      orphansCheckedAt: T0 + 5_000,
    });

    expect(samples(state, 'orca_workspace_disk_bytes')).toEqual([
      {
        labels: { runtime: 'local', project: 'alpha', worktree: 'a' },
        value: 8192,
      },
    ]);
    expect(samples(state, 'orca_orphaned_worktree_info')).toEqual([
      {
        labels: {
          runtime: 'local',
          kind: 'missing_dir',
          project: 'alpha',
          path: '/w/gone',
        },
        value: 1,
      },
      {
        labels: {
          runtime: 'local',
          kind: 'untracked_dir',
          project: 'meteo',
          path: '/w/meteo/plan',
        },
        value: 1,
      },
    ]);
    expect(samples(state, 'orca_orphaned_worktree_disk_bytes')).toEqual([
      {
        labels: { runtime: 'local', project: 'meteo', path: '/w/meteo/plan' },
        value: 4096,
      },
    ]);
    expect(
      samples(state, 'orca_orphaned_worktree_last_check_timestamp_seconds'),
    ).toEqual([{ labels: { runtime: 'local' }, value: (T0 + 5_000) / 1000 }]);
  });

  it('exports no leftover check time before leftover detection has run', () => {
    const state = stateWith([wt('a')]);
    expect(
      samples(state, 'orca_orphaned_worktree_last_check_timestamp_seconds'),
    ).toEqual([]);
    state.setFilesystemSample('local', {
      takenAt: T0,
      orphans: [],
      workspaceSizes: [],
      orphansCheckedAt: null,
    });
    expect(
      samples(state, 'orca_orphaned_worktree_last_check_timestamp_seconds'),
    ).toEqual([]);
  });

  it('exports no filesystem series before the first sample', () => {
    const state = stateWith([wt('a')]);
    expect(samples(state, 'orca_workspace_disk_bytes')).toEqual([]);
    expect(samples(state, 'orca_orphaned_worktree_info')).toEqual([]);
  });
});
