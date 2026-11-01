import { resolve } from 'node:path';
import type { Orphan, WorkspaceDir } from '../types.js';

export type OrphanInput = {
  /** Directories found under the workspace root. */
  dirs: WorkspaceDir[];
  /** Orca-created workspaces (main checkouts excluded) from a snapshot fresh enough to compare against. */
  workspaces: { path: string; project: string }[];
  /** Resolved workspace paths proven missing on disk. */
  missingPaths: ReadonlySet<string>;
  /** When the snapshot was taken (epoch ms). */
  snapshotAt: number;
};

/** Compares the workspace root with Orca's workspace list. Pure: no filesystem access. */
export function findOrphans(input: OrphanInput): Orphan[] {
  const known = new Set(input.workspaces.map((w) => resolve(w.path)));
  const untracked: Orphan[] = input.dirs
    // A directory changed after the snapshot may be a workspace Orca created since its last poll.
    .filter((d) => !known.has(resolve(d.path)) && d.mtimeMs <= input.snapshotAt)
    .map((d) => ({
      kind: 'untracked_dir',
      project: d.project,
      path: resolve(d.path),
    }));
  const missing: Orphan[] = input.workspaces
    .filter((w) => input.missingPaths.has(resolve(w.path)))
    .map((w) => ({
      kind: 'missing_dir',
      project: w.project,
      path: resolve(w.path),
    }));
  return [...untracked, ...missing].sort(compareOrphans);
}

/** Orders leftovers by path, then kind. */
export function compareOrphans(a: Orphan, b: Orphan): number {
  return a.path.localeCompare(b.path) || a.kind.localeCompare(b.kind);
}
