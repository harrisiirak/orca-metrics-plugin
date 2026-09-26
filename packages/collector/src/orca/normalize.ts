import type { ProjectState, Snapshot, WorktreeState } from '../types.js'
import { projectListResultSchema, worktreePsResultSchema } from './schemas.js'

const BRANCH_REF_PREFIX = 'refs/heads/'

export function normalizeSnapshot(
  projectsResult: unknown,
  psResult: unknown,
  takenAt: number
): Snapshot {
  const { projects } = projectListResultSchema.parse(projectsResult)
  const ps = worktreePsResultSchema.parse(psResult)

  const projectNameByRepoId = new Map<string, string>()
  const projectStates: ProjectState[] = projects.map((project) => {
    for (const repoId of project.sourceRepoIds) projectNameByRepoId.set(repoId, project.displayName)
    return {
      id: project.id,
      name: project.displayName,
      repoIds: project.sourceRepoIds,
      createdAt: positiveOrNull(project.createdAt)
    }
  })

  const worktrees: WorktreeState[] = ps.worktrees
    .filter((row) => !row.isMainWorktree)
    .map((row) => ({
      id: row.worktreeId,
      project: projectNameByRepoId.get(row.repoId) ?? row.repo ?? row.repoId,
      branch: shortBranch(row.branch ?? ''),
      path: row.path,
      isArchived: row.isArchived,
      workspaceStatus: row.workspaceStatus ?? null,
      createdAt: positiveOrNull(row.createdAt),
      lastActivityAt: positiveOrNull(row.lastActivityAt),
      hasPR: row.linkedPR != null
    }))

  return { takenAt, truncated: ps.truncated, projects: projectStates, worktrees }
}

function shortBranch(ref: string): string {
  return ref.startsWith(BRANCH_REF_PREFIX) ? ref.slice(BRANCH_REF_PREFIX.length) : ref
}

// Why: orca reports "never" as 0; treating it as a timestamp would yield 56-year ages.
function positiveOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && value > 0 ? value : null
}
