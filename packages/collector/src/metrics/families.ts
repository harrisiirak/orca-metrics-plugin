import type { CollectorState } from '../state.js'
import type { ProjectState, SourceStatus, WorktreeState } from '../types.js'
import { labelKey, type Labels, type MetricFamily, type Sample } from './types.js'

const MS_PER_SECOND = 1000

type RuntimeWorktree = { runtime: string; worktree: WorktreeState }
type RuntimeProject = { runtime: string; project: ProjectState }

export function buildMetricFamilies(state: CollectorState): MetricFamily[] {
  const snapshots = state.listSnapshots()
  const worktrees: RuntimeWorktree[] = snapshots.flatMap(({ runtime, snapshot }) =>
    snapshot.worktrees.map((worktree) => ({ runtime, worktree }))
  )
  const projects: RuntimeProject[] = snapshots.flatMap(({ runtime, snapshot }) =>
    snapshot.projects.map((project) => ({ runtime, project }))
  )
  const statuses = state.listSourceStatuses()

  return [
    gauge(
      'orca_workspace_info',
      'Workspace (non-main worktree) known to Orca; the value is always 1.',
      worktrees.map(({ runtime, worktree: w }) => ({
        labels: {
          ...worktreeLabels(runtime, w),
          branch: w.branch,
          status: w.workspaceStatus ?? '',
          archived: String(w.isArchived)
        },
        value: 1
      }))
    ),
    gauge(
      'orca_workspace_created_timestamp_seconds',
      'Unix time the workspace was created.',
      worktrees.flatMap(({ runtime, worktree: w }) =>
        w.createdAt === null ? [] : [{ labels: worktreeLabels(runtime, w), value: w.createdAt / MS_PER_SECOND }]
      )
    ),
    gauge(
      'orca_workspace_last_activity_timestamp_seconds',
      'Unix time of the last recorded activity in the workspace.',
      worktrees.flatMap(({ runtime, worktree: w }) =>
        w.lastActivityAt === null
          ? []
          : [{ labels: worktreeLabels(runtime, w), value: w.lastActivityAt / MS_PER_SECOND }]
      )
    ),
    gauge(
      'orca_workspace_pr_linked',
      '1 when a pull request is linked to the workspace.',
      worktrees.map(({ runtime, worktree: w }) => ({ labels: worktreeLabels(runtime, w), value: w.hasPR ? 1 : 0 }))
    ),
    gauge(
      'orca_workspaces',
      'Workspaces per project, split by archived state.',
      countBy(worktrees, ({ runtime, worktree: w }) => ({
        runtime,
        project: w.project,
        archived: String(w.isArchived)
      }))
    ),
    gauge(
      'orca_project_info',
      'Project known to Orca; the value is always 1.',
      projects.map(({ runtime, project }) => ({ labels: projectLabels(runtime, project), value: 1 }))
    ),
    gauge(
      'orca_project_created_timestamp_seconds',
      'Unix time the project was added to Orca.',
      projects.flatMap(({ runtime, project }) =>
        project.createdAt === null
          ? []
          : [{ labels: projectLabels(runtime, project), value: project.createdAt / MS_PER_SECOND }]
      )
    ),
    gauge(
      'orca_collector_source_up',
      '1 when the last poll of the source succeeded.',
      statuses.map((s) => ({ labels: sourceLabels(s), value: s.up ? 1 : 0 }))
    ),
    counter(
      'orca_collector_poll_errors_total',
      'Failed polls per source since the collector started.',
      statuses.map((s) => ({ labels: sourceLabels(s), value: s.errorsTotal }))
    ),
    gauge(
      'orca_collector_last_success_timestamp_seconds',
      'Unix time of the last successful poll of the source.',
      statuses.flatMap((s) =>
        s.lastSuccessAt === null ? [] : [{ labels: sourceLabels(s), value: s.lastSuccessAt / MS_PER_SECOND }]
      )
    ),
    gauge(
      'orca_collector_poll_duration_seconds',
      'Duration of the most recent poll of the source.',
      statuses.flatMap((s) =>
        s.lastPollDurationSeconds === null ? [] : [{ labels: sourceLabels(s), value: s.lastPollDurationSeconds }]
      )
    ),
    gauge(
      'orca_collector_snapshot_truncated',
      '1 when the last worktree listing hit its row limit.',
      snapshots.map(({ runtime, snapshot }) => ({ labels: { runtime }, value: snapshot.truncated ? 1 : 0 }))
    )
  ]
}

function gauge(name: string, help: string, samples: Sample[]): MetricFamily {
  return { kind: 'gauge', name, help, samples }
}

function counter(name: string, help: string, samples: Sample[]): MetricFamily {
  return { kind: 'counter', name, help, samples }
}

function countBy<T>(items: T[], labelsOf: (item: T) => Labels): Sample[] {
  const totals = new Map<string, Sample>()
  for (const item of items) {
    const labels = labelsOf(item)
    const key = labelKey(labels)
    totals.set(key, { labels, value: (totals.get(key)?.value ?? 0) + 1 })
  }
  return [...totals.values()]
}

function worktreeLabels(runtime: string, w: WorktreeState): Labels {
  return { runtime, project: w.project, worktree: w.id }
}

function projectLabels(runtime: string, project: ProjectState): Labels {
  return { runtime, project: project.name, project_id: project.id }
}

function sourceLabels(status: SourceStatus): Labels {
  return { runtime: status.runtime, source: status.source }
}
