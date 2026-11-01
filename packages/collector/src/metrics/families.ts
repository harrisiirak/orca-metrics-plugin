import type { CollectorState } from '../state.js';
import type {
  AgentPane,
  ProjectState,
  SourceStatus,
  WorktreeState,
} from '../types.js';
import {
  labelKey,
  type Labels,
  type MetricFamily,
  type Sample,
} from './types.js';
import type { AgentStats } from '../agents/tracker.js';
import type { PluginStats } from '../ingest.js';

const MS_PER_SECOND = 1000;

type RuntimeWorktree = { runtime: string; worktree: WorktreeState };
type RuntimeProject = { runtime: string; project: ProjectState };
type RuntimeAgent = { runtime: string; agent: AgentPane };

export type ActivityStats = { agents: AgentStats; plugin: PluginStats };

export const EMPTY_ACTIVITY: ActivityStats = {
  agents: { seconds: [], transitions: [] },
  plugin: {
    eventsTotal: [],
    rejectedTotal: 0,
    requestsRejected: [],
    lastEventAt: null,
  },
};

export function buildMetricFamilies(
  state: CollectorState,
  activity: ActivityStats,
): MetricFamily[] {
  const snapshots = state.listSnapshots();
  const worktrees: RuntimeWorktree[] = snapshots.flatMap(
    ({ runtime, snapshot }) =>
      snapshot.worktrees.map((worktree) => ({ runtime, worktree })),
  );
  const projects: RuntimeProject[] = snapshots.flatMap(
    ({ runtime, snapshot }) =>
      snapshot.projects.map((project) => ({ runtime, project })),
  );
  const agents: RuntimeAgent[] = snapshots.flatMap(({ runtime, snapshot }) =>
    snapshot.agents.map((agent) => ({ runtime, agent })),
  );
  const statuses = state.listSourceStatuses();
  const filesystem = state.listFilesystemSamples();

  return [
    gauge(
      'orca_workspace_info',
      'Workspace known to Orca, main checkouts included (main="true"); the value is always 1.',
      worktrees.map(({ runtime, worktree: w }) => ({
        labels: {
          ...worktreeLabels(runtime, w),
          branch: w.branch,
          status: w.workspaceStatus ?? '',
          archived: String(w.isArchived),
          main: String(w.isMain),
        },
        value: 1,
      })),
    ),
    gauge(
      'orca_workspace_created_timestamp_seconds',
      'Unix time the workspace was created.',
      worktrees.flatMap(({ runtime, worktree: w }) =>
        w.createdAt === null
          ? []
          : [
              {
                labels: worktreeLabels(runtime, w),
                value: w.createdAt / MS_PER_SECOND,
              },
            ],
      ),
    ),
    gauge(
      'orca_workspace_last_activity_timestamp_seconds',
      'Unix time of the last recorded activity in the workspace.',
      worktrees.flatMap(({ runtime, worktree: w }) =>
        w.lastActivityAt === null
          ? []
          : [
              {
                labels: worktreeLabels(runtime, w),
                value: w.lastActivityAt / MS_PER_SECOND,
              },
            ],
      ),
    ),
    gauge(
      'orca_workspace_pr_linked',
      '1 when a pull request is linked to the workspace.',
      worktrees.map(({ runtime, worktree: w }) => ({
        labels: worktreeLabels(runtime, w),
        value: w.hasPR ? 1 : 0,
      })),
    ),
    gauge(
      'orca_workspaces',
      'Workspaces per project, split by archived state and main checkout.',
      countBy(worktrees, ({ runtime, worktree: w }) => ({
        runtime,
        project: w.project,
        archived: String(w.isArchived),
        main: String(w.isMain),
      })),
    ),
    gauge(
      'orca_project_info',
      'Project known to Orca; the value is always 1.',
      projects.map(({ runtime, project }) => ({
        labels: projectLabels(runtime, project),
        value: 1,
      })),
    ),
    gauge(
      'orca_project_created_timestamp_seconds',
      'Unix time the project was added to Orca.',
      projects.flatMap(({ runtime, project }) =>
        project.createdAt === null
          ? []
          : [
              {
                labels: projectLabels(runtime, project),
                value: project.createdAt / MS_PER_SECOND,
              },
            ],
      ),
    ),
    gauge(
      'orca_collector_source_up',
      '1 when the last poll of the source succeeded.',
      statuses.map((s) => ({ labels: sourceLabels(s), value: s.up ? 1 : 0 })),
    ),
    counter(
      'orca_collector_poll_errors_total',
      'Failed polls per source since the collector started.',
      statuses.map((s) => ({ labels: sourceLabels(s), value: s.errorsTotal })),
    ),
    gauge(
      'orca_collector_last_success_timestamp_seconds',
      'Unix time of the last successful poll of the source.',
      statuses.flatMap((s) =>
        s.lastSuccessAt === null
          ? []
          : [
              {
                labels: sourceLabels(s),
                value: s.lastSuccessAt / MS_PER_SECOND,
              },
            ],
      ),
    ),
    gauge(
      'orca_collector_poll_duration_seconds',
      'Duration of the most recent poll of the source.',
      statuses.flatMap((s) =>
        s.lastPollDurationSeconds === null
          ? []
          : [{ labels: sourceLabels(s), value: s.lastPollDurationSeconds }],
      ),
    ),
    gauge(
      'orca_collector_snapshot_truncated',
      '1 when the last worktree listing hit its row limit.',
      snapshots.map(({ runtime, snapshot }) => ({
        labels: { runtime },
        value: snapshot.truncated ? 1 : 0,
      })),
    ),
    gauge(
      'orca_agent_panes',
      'Agent panes by agent type and state.',
      countBy(agents, ({ runtime, agent }) => ({
        runtime,
        project: agent.project,
        agent_type: agent.agentType ?? 'unknown',
        state: agent.state,
        subagent: String(agent.parentPaneKey !== null),
      })),
    ),
    counter(
      'orca_agent_state_seconds_total',
      'Seconds agents spent in each state since the collector started.',
      activity.agents.seconds.map((s) => ({
        labels: {
          runtime: s.runtime,
          project: s.project,
          worktree: s.worktree,
          agent_type: s.agentType,
          state: s.state,
        },
        value: s.seconds,
      })),
    ),
    counter(
      'orca_agent_state_transitions_total',
      'Agent state transitions since the collector started.',
      activity.agents.transitions.map((t) => ({
        labels: {
          runtime: t.runtime,
          agent_type: t.agentType,
          from: t.from,
          to: t.to,
        },
        value: t.count,
      })),
    ),
    gauge(
      'orca_workspace_live_terminals',
      'Live terminals in the workspace.',
      worktrees.map(({ runtime, worktree: w }) => ({
        labels: worktreeLabels(runtime, w),
        value: w.liveTerminals,
      })),
    ),
    gauge(
      'orca_workspace_last_output_timestamp_seconds',
      'Unix time of the last terminal output in the workspace.',
      worktrees.flatMap(({ runtime, worktree: w }) =>
        w.lastOutputAt === null
          ? []
          : [
              {
                labels: worktreeLabels(runtime, w),
                value: w.lastOutputAt / MS_PER_SECOND,
              },
            ],
      ),
    ),
    counter(
      'orca_plugin_events_total',
      'Events received from the Orca plugin since the collector started.',
      activity.plugin.eventsTotal.map((e) => ({
        labels: { event: e.event },
        value: e.count,
      })),
    ),
    counter(
      'orca_plugin_events_rejected_total',
      'Plugin events rejected as invalid since the collector started.',
      [{ labels: {}, value: activity.plugin.rejectedTotal }],
    ),
    counter(
      'orca_plugin_requests_rejected_total',
      'Whole /ingest requests refused since the collector started, by reason.',
      activity.plugin.requestsRejected.map((r) => ({
        labels: { reason: r.reason },
        value: r.count,
      })),
    ),
    gauge(
      'orca_plugin_last_event_timestamp_seconds',
      'Unix time the collector last received a plugin event.',
      activity.plugin.lastEventAt === null
        ? []
        : [{ labels: {}, value: activity.plugin.lastEventAt / MS_PER_SECOND }],
    ),
    gauge(
      'orca_workspace_disk_bytes',
      'Allocated disk bytes of the workspace directory; hard-linked files count once per workspace.',
      filesystem.flatMap(({ runtime, sample }) =>
        sample.workspaceSizes.map((s) => ({
          labels: { runtime, project: s.project, worktree: s.worktreeId },
          value: s.bytes,
        })),
      ),
    ),
    gauge(
      'orca_orphaned_worktree_info',
      'Leftover worktree: a directory Orca does not list (untracked_dir) or an Orca workspace whose directory is gone (missing_dir); the value is always 1.',
      filesystem.flatMap(({ runtime, sample }) =>
        sample.orphans.map((o) => ({
          labels: { runtime, kind: o.kind, project: o.project, path: o.path },
          value: 1,
        })),
      ),
    ),
    gauge(
      'orca_orphaned_worktree_disk_bytes',
      'Allocated disk bytes of a leftover worktree directory.',
      filesystem.flatMap(({ runtime, sample }) =>
        sample.orphans.flatMap((o) =>
          o.bytes === null
            ? []
            : [
                {
                  labels: { runtime, project: o.project, path: o.path },
                  value: o.bytes,
                },
              ],
        ),
      ),
    ),
    gauge(
      'orca_orphaned_worktree_last_check_timestamp_seconds',
      "Unix time of the last comparison of the workspace root with Orca's workspace list.",
      filesystem.flatMap(({ runtime, sample }) =>
        sample.orphansCheckedAt === null
          ? []
          : [
              {
                labels: { runtime },
                value: sample.orphansCheckedAt / MS_PER_SECOND,
              },
            ],
      ),
    ),
  ];
}

function gauge(name: string, help: string, samples: Sample[]): MetricFamily {
  return { kind: 'gauge', name, help, samples };
}

function counter(name: string, help: string, samples: Sample[]): MetricFamily {
  return { kind: 'counter', name, help, samples };
}

function countBy<T>(items: T[], labelsOf: (item: T) => Labels): Sample[] {
  const totals = new Map<string, Sample>();
  for (const item of items) {
    const labels = labelsOf(item);
    const key = labelKey(labels);
    totals.set(key, { labels, value: (totals.get(key)?.value ?? 0) + 1 });
  }
  return [...totals.values()];
}

function worktreeLabels(runtime: string, w: WorktreeState): Labels {
  return { runtime, project: w.project, worktree: w.id };
}

function projectLabels(runtime: string, project: ProjectState): Labels {
  return { runtime, project: project.name, project_id: project.id };
}

function sourceLabels(status: SourceStatus): Labels {
  return { runtime: status.runtime, source: status.source };
}
