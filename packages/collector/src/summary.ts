import type { CollectorState } from './state.js';
import type { SourceStatus } from './types.js';

export type Summary = {
  generatedAt: number;
  sources: SourceStatus[];
  projects: number;
  workspaces: { active: number; archived: number; withPR: number };
  activeWorkspaces: {
    runtime: string;
    project: string;
    branch: string;
    ageSeconds: number | null;
    idleSeconds: number | null;
    status: string | null;
    hasPR: boolean;
  }[];
};

export function buildSummary(state: CollectorState, now: number): Summary {
  const snapshots = state.listSnapshots();
  const worktrees = snapshots.flatMap(({ runtime, snapshot }) =>
    snapshot.worktrees.map((w) => ({ runtime, w })),
  );
  const active = worktrees.filter(({ w }) => !w.isArchived);
  const since = (t: number | null): number | null =>
    t === null ? null : Math.max(0, (now - t) / 1000);

  return {
    generatedAt: now,
    sources: state.listSourceStatuses(),
    projects: snapshots.reduce(
      (total, { snapshot }) => total + snapshot.projects.length,
      0,
    ),
    workspaces: {
      active: active.length,
      archived: worktrees.length - active.length,
      withPR: worktrees.filter(({ w }) => w.hasPR).length,
    },
    activeWorkspaces: active
      .map(({ runtime, w }) => ({
        runtime,
        project: w.project,
        branch: w.branch,
        ageSeconds: since(w.createdAt),
        idleSeconds: since(w.lastActivityAt),
        status: w.workspaceStatus,
        hasPR: w.hasPR,
      }))
      .sort(
        (a, b) =>
          a.runtime.localeCompare(b.runtime) ||
          a.project.localeCompare(b.project) ||
          a.branch.localeCompare(b.branch),
      ),
  };
}

export function formatSummary(s: Summary): string {
  const lines = [
    `Orca metrics — ${new Date(s.generatedAt).toISOString()}`,
    'Sources:',
  ];
  if (s.sources.length === 0) lines.push('  (no polls yet)');
  for (const src of s.sources) {
    lines.push(
      src.up
        ? `  ${src.runtime}/${src.source}: up`
        : `  ${src.runtime}/${src.source}: DOWN — ${src.lastError ?? 'unknown error'}`,
    );
  }
  lines.push(
    `Projects: ${s.projects}`,
    `Workspaces: ${s.workspaces.active} active, ${s.workspaces.archived} archived, ${s.workspaces.withPR} with a linked PR`,
    '',
    'Active workspaces:',
  );
  const rows = [
    ['PROJECT', 'BRANCH', 'AGE', 'IDLE', 'STATUS', 'PR'],
    ...s.activeWorkspaces.map((w) => [
      w.project,
      w.branch,
      formatDuration(w.ageSeconds),
      formatDuration(w.idleSeconds),
      w.status ?? '—',
      w.hasPR ? 'yes' : 'no',
    ]),
  ];
  const widths = rows[0]!.map((_, col) =>
    Math.max(...rows.map((r) => r[col]!.length)),
  );
  for (const row of rows) {
    lines.push(
      `  ${row
        .map((cell, col) => cell.padEnd(widths[col]!))
        .join('  ')
        .trimEnd()}`,
    );
  }
  return lines.join('\n');
}

export function formatDuration(seconds: number | null): string {
  if (seconds === null) return '—';
  const s = Math.floor(seconds);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400)
    return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return `${Math.floor(s / 86_400)}d ${Math.floor((s % 86_400) / 3600)}h`;
}
