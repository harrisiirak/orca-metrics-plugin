import { describe, expect, it } from 'vitest'
import { ZodError } from 'zod'
import { normalizeSnapshot } from '../src/orca/normalize.js'
import { cliWorktree, projectListResult, worktreePsResult } from './fixtures.js'

const NOW = 1_790_001_000_000

describe('normalizeSnapshot', () => {
  it('maps a workspace row to WorktreeState with the project name and a short branch', () => {
    const snap = normalizeSnapshot(projectListResult(), worktreePsResult(), NOW)
    expect(snap).toEqual({
      takenAt: NOW,
      truncated: false,
      projects: [{ id: 'repo:r1', name: 'alpha', repoIds: ['r1'], createdAt: 1_790_000_000_000 }],
      worktrees: [
        {
          id: 'r1::/work/alpha/feature-a',
          project: 'alpha',
          branch: 'feature-a',
          path: '/work/alpha/feature-a',
          isArchived: false,
          workspaceStatus: 'in-progress',
          createdAt: 1_790_000_000_000,
          lastActivityAt: 1_790_000_600_000,
          hasPR: false
        }
      ]
    })
  })

  it('excludes main worktrees', () => {
    const snap = normalizeSnapshot(
      projectListResult(),
      worktreePsResult([cliWorktree({ isMainWorktree: true })]),
      NOW
    )
    expect(snap.worktrees).toEqual([])
  })

  it('treats missing createdAt and lastActivityAt of 0 as unknown', () => {
    const row = cliWorktree({ lastActivityAt: 0 })
    delete row.createdAt
    const [wt] = normalizeSnapshot(projectListResult(), worktreePsResult([row]), NOW).worktrees
    expect(wt?.createdAt).toBeNull()
    expect(wt?.lastActivityAt).toBeNull()
  })

  it('falls back to the repo field when no project claims the repoId', () => {
    const snap = normalizeSnapshot(
      projectListResult([]),
      worktreePsResult([cliWorktree({ repoId: 'orphan', repo: 'orphan-repo' })]),
      NOW
    )
    expect(snap.worktrees[0]?.project).toBe('orphan-repo')
  })

  it('marks hasPR when linkedPR is present and keeps the truncated flag', () => {
    const snap = normalizeSnapshot(
      projectListResult(),
      worktreePsResult([cliWorktree({ linkedPR: { number: 7 } })], true),
      NOW
    )
    expect(snap.worktrees[0]?.hasPR).toBe(true)
    expect(snap.truncated).toBe(true)
  })

  it('normalizes archived rows with their workspace status intact', () => {
    const row = cliWorktree({ isArchived: true, workspaceStatus: 'completed' })
    const [wt] = normalizeSnapshot(projectListResult(), worktreePsResult([row]), NOW).worktrees
    expect(wt?.isArchived).toBe(true)
    expect(wt?.workspaceStatus).toBe('completed')
  })

  it('ignores unknown fields and rejects rows missing required ones', () => {
    expect(() =>
      normalizeSnapshot(projectListResult(), worktreePsResult([cliWorktree({ extra: 1 })]), NOW)
    ).not.toThrow()
    const broken = cliWorktree()
    delete broken.worktreeId
    expect(() => normalizeSnapshot(projectListResult(), worktreePsResult([broken]), NOW)).toThrow(
      ZodError
    )
  })
})
