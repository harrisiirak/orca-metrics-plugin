export function envelope(result: unknown): string {
  return JSON.stringify({
    id: 'req-1',
    ok: true,
    result,
    _meta: { runtimeId: 'rt-1' },
  });
}

export function errorEnvelope(code: string, message: string): string {
  return JSON.stringify({ id: 'req-1', ok: false, error: { code, message } });
}

export function cliProject(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: 'repo:r1',
    displayName: 'alpha',
    badgeColor: '#737373',
    kind: 'git',
    sourceRepoIds: ['r1'],
    createdAt: 1_790_000_000_000,
    updatedAt: 1_790_000_000_000,
    ...overrides,
  };
}

export function cliWorktree(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    workspaceKind: 'git',
    worktreeId: 'r1::/work/alpha/feature-a',
    repoId: 'r1',
    hostId: 'local',
    repo: 'alpha',
    path: '/work/alpha/feature-a',
    branch: 'refs/heads/feature-a',
    isArchived: false,
    isMainWorktree: false,
    workspaceStatus: 'in-progress',
    status: 'active',
    lastActivityAt: 1_790_000_600_000,
    createdAt: 1_790_000_000_000,
    linkedPR: null,
    agents: [],
    ...overrides,
  };
}

export function projectListResult(
  projects: Record<string, unknown>[] = [cliProject()],
): unknown {
  return { projects };
}

export function worktreePsResult(
  worktrees: Record<string, unknown>[] = [cliWorktree()],
  truncated = false,
): unknown {
  return {
    worktrees,
    hostScope: { hostIds: ['local'], omittedHostIds: [] },
    totalCount: worktrees.length,
    truncated,
  };
}
