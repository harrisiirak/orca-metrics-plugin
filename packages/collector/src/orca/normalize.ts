import { normalizeAgentState } from '../agents/tracker.js';
import type {
  AgentPane,
  ProjectState,
  Snapshot,
  WorktreeState,
} from '../types.js';
import {
  cliAgentSchema,
  projectListResultSchema,
  worktreePsResultSchema,
} from './schemas.js';

const BRANCH_REF_PREFIX = 'refs/heads/';

export function normalizeSnapshot(
  projectsResult: unknown,
  psResult: unknown,
  takenAt: number,
  observedAt: number,
): Snapshot {
  const { projects } = projectListResultSchema.parse(projectsResult);
  const ps = worktreePsResultSchema.parse(psResult);

  const projectNameByRepoId = new Map<string, string>();
  const projectStates: ProjectState[] = projects.map((project) => {
    for (const repoId of project.sourceRepoIds)
      projectNameByRepoId.set(repoId, project.displayName);
    return {
      id: project.id,
      name: project.displayName,
      repoIds: project.sourceRepoIds,
      createdAt: positiveOrNull(project.createdAt),
    };
  });

  const projectOf = (row: {
    repoId: string;
    repo?: string | undefined;
  }): string => projectNameByRepoId.get(row.repoId) ?? row.repo ?? row.repoId;

  const worktrees: WorktreeState[] = ps.worktrees
    .filter((row) => !row.isMainWorktree)
    .map((row) => ({
      id: row.worktreeId,
      hostId: row.hostId,
      project: projectOf(row),
      branch: shortBranch(row.branch ?? ''),
      path: row.path,
      isArchived: row.isArchived,
      workspaceStatus: row.workspaceStatus ?? null,
      createdAt: positiveOrNull(row.createdAt),
      lastActivityAt: positiveOrNull(row.lastActivityAt),
      hasPR: row.linkedPR != null,
      liveTerminals: row.liveTerminalCount,
      lastOutputAt: positiveOrNull(row.lastOutputAt),
    }));

  const agents: AgentPane[] = ps.worktrees.flatMap((row) =>
    row.agents.flatMap((raw) => {
      const agent = cliAgentSchema.safeParse(raw);
      if (!agent.success) return [];
      return [
        {
          paneKey: agent.data.paneKey,
          parentPaneKey: agent.data.parentPaneKey ?? null,
          state: normalizeAgentState(agent.data.state),
          agentType: agent.data.agentType ?? null,
          worktreeId: row.worktreeId,
          project: projectOf(row),
        },
      ];
    }),
  );

  return {
    takenAt,
    observedAt,
    truncated: ps.truncated,
    projects: projectStates,
    worktrees,
    agents,
  };
}

function shortBranch(ref: string): string {
  return ref.startsWith(BRANCH_REF_PREFIX)
    ? ref.slice(BRANCH_REF_PREFIX.length)
    : ref;
}

// Orca reports "never" as 0; treating it as a timestamp would yield 56-year ages.
function positiveOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && value > 0 ? value : null;
}
