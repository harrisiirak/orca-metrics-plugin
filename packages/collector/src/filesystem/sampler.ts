import { resolve, sep } from 'node:path';
import type { CollectorState } from '../state.js';
import type { FilesystemSample } from '../types.js';
import { LOCAL_HOST_ID } from '../orca/schemas.js';
import { measureDir } from './disk-usage.js';
import { describeError, errorCode } from './errors.js';
import { compareOrphans, findOrphans } from './orphans.js';
import { listWorkspaceDirs, missingPaths } from './scan.js';

export const FILESYSTEM_SOURCE = 'filesystem';

export type SamplerDeps = {
  state: CollectorState;
  runtime: string;
  /** Orca's workspace root; absolute. */
  workspacesDir: string;
  /** Older snapshots are not compared with the disk. */
  maxSnapshotAgeMs: number;
  now: () => number;
  log: (message: string) => void;
};

/** Scans the workspace root, finds leftovers and measures sizes; returns true on success. */
export async function sampleOnce(deps: SamplerDeps): Promise<boolean> {
  const { state, runtime } = deps;
  const startedAt = deps.now();
  try {
    const scan = await listWorkspaceDirs(deps.workspacesDir);
    for (const entry of scan.unreadable)
      deps.log(
        `[${runtime}] filesystem: cannot read ${entry.path}: ${entry.error}`,
      );

    const snapshot = state.getSnapshot(runtime);
    // A remote host's workspace paths are not on this disk; checking them would report healthy ones as missing.
    const workspaces = (snapshot?.worktrees ?? []).filter(
      (w) => w.hostId === LOCAL_HOST_ID,
    );
    // Leftovers are about Orca-created workspace directories; a main checkout is never one.
    const created = workspaces.filter((w) => !w.isMain);
    const previous = state.getFilesystemSample(runtime);
    let orphans: FilesystemSample['orphans'];
    let orphansCheckedAt = previous?.orphansCheckedAt ?? null;
    // Comparing the disk with a missing, old or truncated snapshot would report real workspaces as leftovers.
    if (
      snapshot !== undefined &&
      !snapshot.truncated &&
      startedAt - snapshot.takenAt <= deps.maxSnapshotAgeMs
    ) {
      const found = findOrphans({
        dirs: scan.dirs,
        workspaces: created,
        missingPaths: await missingPaths(created.map((w) => w.path)),
        // The CLI calls run in parallel, so a workspace created during the poll can be absent from the list
        // yet older than takenAt; only a directory unchanged since the poll started is proven untracked.
        snapshotAt: snapshot.observedAt,
      });
      orphans = [];
      orphansCheckedAt = startedAt;
      for (const orphan of found) {
        if (orphan.kind === 'missing_dir') {
          orphans.push({ ...orphan, bytes: null });
          continue;
        }
        const size = await measure(orphan.path, deps);
        // A leftover that cannot be read is still a leftover; only one that vanished is dropped.
        if (size !== 'vanished')
          orphans.push({
            ...orphan,
            bytes: size === 'unreadable' ? null : size,
          });
      }
      // A leftover beneath an unreadable directory was not seen, which does not prove it was removed.
      const hidden = scan.unreadable.map((entry) => resolve(entry.path));
      const tracked = new Set(created.map((w) => resolve(w.path)));
      for (const orphan of previous?.orphans ?? []) {
        if (
          orphan.kind !== 'untracked_dir' ||
          orphans.some((o) => o.path === orphan.path)
        )
          continue;
        if (tracked.has(resolve(orphan.path))) continue;
        if (hidden.some((dir) => isWithin(resolve(orphan.path), dir)))
          orphans.push({ ...orphan, bytes: null });
      }
      orphans.sort(compareOrphans);
    } else {
      orphans = previous?.orphans ?? [];
    }

    const workspaceSizes: FilesystemSample['workspaceSizes'] = [];
    for (const workspace of workspaces) {
      const size = await measure(workspace.path, deps);
      if (typeof size === 'number')
        workspaceSizes.push({
          worktreeId: workspace.id,
          project: workspace.project,
          bytes: size,
        });
    }

    const finishedAt = deps.now();
    state.setFilesystemSample(runtime, {
      takenAt: finishedAt,
      orphans,
      workspaceSizes,
      orphansCheckedAt,
    });
    state.recordSuccess(
      runtime,
      FILESYSTEM_SOURCE,
      finishedAt,
      (finishedAt - startedAt) / 1000,
    );
    return true;
  } catch (error) {
    const message = describeError(error);
    // Keep serving the last good sample; source_up and last_success expose staleness.
    state.recordFailure(
      runtime,
      FILESYSTEM_SOURCE,
      message,
      (deps.now() - startedAt) / 1000,
    );
    deps.log(`[${runtime}] filesystem sample failed: ${message}`);
    return false;
  }
}

/** Size of a directory; a vanished one is silent, an unreadable one is logged. */
async function measure(
  path: string,
  deps: SamplerDeps,
): Promise<number | 'vanished' | 'unreadable'> {
  try {
    return (await measureDir(path)).bytes;
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return 'vanished';
    deps.log(
      `[${deps.runtime}] filesystem: cannot read ${path}: ${describeError(error)}`,
    );
    return 'unreadable';
  }
}

/** True when `path` is `dir` or lies beneath it; both resolved. */
function isWithin(path: string, dir: string): boolean {
  return path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep);
}

/** Samples now, then every `intervalMs` after each sample finishes. */
export function startSampling(
  deps: SamplerDeps,
  intervalMs: number,
): () => Promise<void> {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let inFlight: Promise<void> = Promise.resolve();

  const tick = (): void => {
    inFlight = sampleOnce(deps).then(() => {
      if (!stopped) timer = setTimeout(tick, intervalMs);
    });
  };
  tick();

  return async () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    await inFlight;
  };
}
