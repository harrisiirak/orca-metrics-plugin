import { describe, expect, it } from 'vitest'
import { buildMetricFamilies } from '../src/metrics/families.js'
import type { MetricFamily, Sample } from '../src/metrics/types.js'
import { CollectorState } from '../src/state.js'
import type { WorktreeState } from '../src/types.js'

const T0 = 1_790_000_000_000

const wt = (id: string, overrides: Partial<WorktreeState> = {}): WorktreeState => ({
  id,
  project: 'alpha',
  branch: `br-${id}`,
  path: `/w/${id}`,
  isArchived: false,
  workspaceStatus: 'in-progress',
  createdAt: T0,
  lastActivityAt: T0 + 60_000,
  hasPR: false,
  ...overrides
})

function stateWith(worktrees: WorktreeState[], truncated = false): CollectorState {
  const state = new CollectorState()
  state.setSnapshot('local', {
    takenAt: T0,
    truncated,
    projects: [{ id: 'repo:r1', name: 'alpha', repoIds: ['r1'], createdAt: T0 - 1000 }],
    worktrees
  })
  state.recordSuccess('local', 'cli', T0, 0.2)
  return state
}

function samples(state: CollectorState, name: string): Sample[] {
  const family = new Map<string, MetricFamily>(buildMetricFamilies(state).map((f) => [f.name, f])).get(name)
  if (!family || family.kind === 'histogram') throw new Error(`${name} missing or not a gauge/counter`)
  return family.samples
}

describe('buildMetricFamilies', () => {
  it('exports workspace info with state labels for active and archived workspaces', () => {
    const state = stateWith([wt('a'), wt('b', { isArchived: true, workspaceStatus: null })])
    expect(samples(state, 'orca_workspace_info')).toEqual([
      {
        labels: { runtime: 'local', project: 'alpha', worktree: 'a', branch: 'br-a', status: 'in-progress', archived: 'false' },
        value: 1
      },
      {
        labels: { runtime: 'local', project: 'alpha', worktree: 'b', branch: 'br-b', status: '', archived: 'true' },
        value: 1
      }
    ])
  })

  it('exports timestamps in seconds and omits unknown ones', () => {
    const state = stateWith([wt('a'), wt('b', { createdAt: null, lastActivityAt: null })])
    const labels = { runtime: 'local', project: 'alpha', worktree: 'a' }
    expect(samples(state, 'orca_workspace_created_timestamp_seconds')).toEqual([{ labels, value: T0 / 1000 }])
    expect(samples(state, 'orca_workspace_last_activity_timestamp_seconds')).toEqual([
      { labels, value: (T0 + 60_000) / 1000 }
    ])
  })

  it('exports pr_linked as 0 or 1', () => {
    const state = stateWith([wt('a'), wt('b', { hasPR: true })])
    expect(samples(state, 'orca_workspace_pr_linked').map((s) => [s.labels.worktree, s.value])).toEqual([
      ['a', 0],
      ['b', 1]
    ])
  })

  it('counts workspaces per project split by archived', () => {
    const state = stateWith([wt('a'), wt('b'), wt('c', { isArchived: true })])
    expect(samples(state, 'orca_workspaces')).toEqual([
      { labels: { runtime: 'local', project: 'alpha', archived: 'false' }, value: 2 },
      { labels: { runtime: 'local', project: 'alpha', archived: 'true' }, value: 1 }
    ])
  })

  it('exports project info and creation time', () => {
    const state = stateWith([])
    const labels = { runtime: 'local', project: 'alpha', project_id: 'repo:r1' }
    expect(samples(state, 'orca_project_info')).toEqual([{ labels, value: 1 }])
    expect(samples(state, 'orca_project_created_timestamp_seconds')).toEqual([
      { labels, value: (T0 - 1000) / 1000 }
    ])
  })

  it('exports collector health, keeping last success across a failure', () => {
    const state = stateWith([], true)
    const labels = { runtime: 'local', source: 'cli' }
    expect(samples(state, 'orca_collector_source_up')).toEqual([{ labels, value: 1 }])
    expect(samples(state, 'orca_collector_snapshot_truncated')).toEqual([{ labels: { runtime: 'local' }, value: 1 }])
    state.recordFailure('local', 'cli', 'boom', 0.4)
    expect(samples(state, 'orca_collector_source_up')).toEqual([{ labels, value: 0 }])
    expect(samples(state, 'orca_collector_poll_errors_total')).toEqual([{ labels, value: 1 }])
    expect(samples(state, 'orca_collector_last_success_timestamp_seconds')).toEqual([{ labels, value: T0 / 1000 }])
    expect(samples(state, 'orca_collector_poll_duration_seconds')).toEqual([{ labels, value: 0.4 }])
  })

  it('emits every family with no samples for an empty state', () => {
    const families = buildMetricFamilies(new CollectorState())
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
      'orca_collector_snapshot_truncated'
    ])
    expect(families.every((f) => f.kind !== 'histogram' && f.samples.length === 0)).toBe(true)
  })
})
