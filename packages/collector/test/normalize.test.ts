import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { normalizeSnapshot } from '../src/orca/normalize.js';
import {
  cliWorktree,
  projectListResult,
  worktreePsResult,
} from './fixtures.js';

const NOW = 1_790_001_000_000;
const POLL_START = NOW - 500;

describe('normalizeSnapshot', () => {
  it('maps a workspace row to WorktreeState with the project name and a short branch', () => {
    const snap = normalizeSnapshot(
      projectListResult(),
      worktreePsResult(),
      NOW,
      POLL_START,
    );
    expect(snap).toEqual({
      takenAt: NOW,
      observedAt: POLL_START,
      truncated: false,
      projects: [
        {
          id: 'repo:r1',
          name: 'alpha',
          repoIds: ['r1'],
          createdAt: 1_790_000_000_000,
        },
      ],
      worktrees: [
        {
          id: 'r1::/work/alpha/feature-a',
          hostId: 'local',
          project: 'alpha',
          branch: 'feature-a',
          path: '/work/alpha/feature-a',
          isArchived: false,
          isMain: false,
          workspaceStatus: 'in-progress',
          createdAt: 1_790_000_000_000,
          lastActivityAt: 1_790_000_600_000,
          hasPR: false,
          liveTerminals: 0,
          lastOutputAt: null,
        },
      ],
      agents: [],
    });
  });

  it('keeps the host id and treats a row without one as local', () => {
    const noHost = cliWorktree({
      worktreeId: 'r1::/work/alpha/b',
      path: '/work/alpha/b',
    });
    delete noHost.hostId;
    const remote = cliWorktree({
      worktreeId: 'r1::/work/alpha/c',
      path: '/work/alpha/c',
      hostId: 'ssh-box',
    });
    const snap = normalizeSnapshot(
      projectListResult(),
      worktreePsResult([noHost, remote]),
      NOW,
      POLL_START,
    );
    expect(snap.worktrees.map((w) => w.hostId)).toEqual(['local', 'ssh-box']);
  });

  it('includes main worktrees and marks them as main', () => {
    const snap = normalizeSnapshot(
      projectListResult(),
      worktreePsResult([
        cliWorktree({
          worktreeId: 'r1::/projects/alpha',
          path: '/projects/alpha',
          isMainWorktree: true,
        }),
        cliWorktree(),
      ]),
      NOW,
      POLL_START,
    );
    expect(snap.worktrees.map((w) => [w.id, w.isMain])).toEqual([
      ['r1::/projects/alpha', true],
      ['r1::/work/alpha/feature-a', false],
    ]);
  });

  it('treats missing createdAt and lastActivityAt of 0 as unknown', () => {
    const row = cliWorktree({ lastActivityAt: 0 });
    delete row.createdAt;
    const [wt] = normalizeSnapshot(
      projectListResult(),
      worktreePsResult([row]),
      NOW,
      POLL_START,
    ).worktrees;
    expect(wt?.createdAt).toBeNull();
    expect(wt?.lastActivityAt).toBeNull();
  });

  it('falls back to the repo field when no project claims the repoId', () => {
    const snap = normalizeSnapshot(
      projectListResult([]),
      worktreePsResult([
        cliWorktree({ repoId: 'orphan', repo: 'orphan-repo' }),
      ]),
      NOW,
      POLL_START,
    );
    expect(snap.worktrees[0]?.project).toBe('orphan-repo');
  });

  it('marks hasPR when linkedPR is present and keeps the truncated flag', () => {
    const snap = normalizeSnapshot(
      projectListResult(),
      worktreePsResult([cliWorktree({ linkedPR: { number: 7 } })], true),
      NOW,
      POLL_START,
    );
    expect(snap.worktrees[0]?.hasPR).toBe(true);
    expect(snap.truncated).toBe(true);
  });

  it('normalizes archived rows with their workspace status intact', () => {
    const row = cliWorktree({ isArchived: true, workspaceStatus: 'completed' });
    const [wt] = normalizeSnapshot(
      projectListResult(),
      worktreePsResult([row]),
      NOW,
      POLL_START,
    ).worktrees;
    expect(wt?.isArchived).toBe(true);
    expect(wt?.workspaceStatus).toBe('completed');
  });

  it('ignores unknown fields and rejects rows missing required ones', () => {
    expect(() =>
      normalizeSnapshot(
        projectListResult(),
        worktreePsResult([cliWorktree({ extra: 1 })]),
        NOW,
        POLL_START,
      ),
    ).not.toThrow();
    const broken = cliWorktree();
    delete broken.worktreeId;
    expect(() =>
      normalizeSnapshot(
        projectListResult(),
        worktreePsResult([broken]),
        NOW,
        POLL_START,
      ),
    ).toThrow(ZodError);
  });

  it("maps unknown agent states to 'unknown'", () => {
    const snap = normalizeSnapshot(
      projectListResult(),
      worktreePsResult([
        cliWorktree({ agents: [{ paneKey: 'p1', state: 'bogus' }] }),
      ]),
      NOW,
      POLL_START,
    );
    expect(snap.agents).toEqual([
      {
        paneKey: 'p1',
        parentPaneKey: null,
        state: 'unknown',
        agentType: null,
        worktreeId: 'r1::/work/alpha/feature-a',
        project: 'alpha',
      },
    ]);
  });

  it('drops malformed agent entries without failing the poll', () => {
    const snap = normalizeSnapshot(
      projectListResult(),
      worktreePsResult([
        cliWorktree({
          agents: [{ paneKey: 'p1', state: 'working' }, { state: 'x' }, 'junk'],
        }),
      ]),
      NOW,
      POLL_START,
    );
    expect(snap.agents).toEqual([
      {
        paneKey: 'p1',
        parentPaneKey: null,
        state: 'working',
        agentType: null,
        worktreeId: 'r1::/work/alpha/feature-a',
        project: 'alpha',
      },
    ]);
  });

  it('collects agent panes from every row, including main worktrees, without user content', () => {
    const snap = normalizeSnapshot(
      projectListResult(),
      worktreePsResult([
        cliWorktree({
          liveTerminalCount: 2,
          lastOutputAt: 1_790_000_700_000,
          agents: [
            {
              paneKey: 'p1',
              parentPaneKey: null,
              state: 'working',
              agentType: 'claude',
              prompt: 'SECRET prompt',
              taskTitle: 'SECRET title',
              displayName: 'SECRET name',
              lastAssistantMessage: 'SECRET reply',
            },
          ],
        }),
        cliWorktree({
          worktreeId: 'r1::/main',
          path: '/main',
          isMainWorktree: true,
          lastOutputAt: 0,
          agents: [{ paneKey: 'p2', parentPaneKey: 'p1', state: 'done' }],
        }),
      ]),
      NOW,
      POLL_START,
    );
    expect(snap.agents).toEqual([
      {
        paneKey: 'p1',
        parentPaneKey: null,
        state: 'working',
        agentType: 'claude',
        worktreeId: 'r1::/work/alpha/feature-a',
        project: 'alpha',
      },
      {
        paneKey: 'p2',
        parentPaneKey: 'p1',
        state: 'done',
        agentType: null,
        worktreeId: 'r1::/main',
        project: 'alpha',
      },
    ]);
    expect(snap.worktrees).toMatchObject([
      { liveTerminals: 2, lastOutputAt: 1_790_000_700_000, isMain: false },
      { id: 'r1::/main', lastOutputAt: null, isMain: true },
    ]);
    expect(JSON.stringify(snap)).not.toContain('SECRET');
  });
});
