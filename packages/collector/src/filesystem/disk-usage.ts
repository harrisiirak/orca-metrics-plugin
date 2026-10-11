import { lstat, readdir } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { join } from 'node:path';

export type DirUsage = {
  /** Allocated bytes, like `du`: `blocks * 512` of every entry, hard links counted once. */
  bytes: number;
  /** Entries that could not be read; when > 0, `bytes` is a lower bound. */
  skippedEntries: number;
};

const BLOCK_SIZE = 512;

/**
 * Measures the allocated size of a directory tree without following symlinks.
 * Rejects when `path` itself is missing, not a directory, or unreadable, or disappears during the walk.
 */
export async function measureDir(path: string): Promise<DirUsage> {
  const root = await lstatDir(path);

  const seenInodes = new Set<string>();
  let bytes = 0;
  let skippedEntries = 0;
  const count = (stats: Stats): void => {
    if (!stats.isDirectory() && stats.nlink > 1) {
      const key = `${stats.dev}:${stats.ino}`;
      if (seenInodes.has(key)) return;
      seenInodes.add(key);
    }
    bytes += stats.blocks * BLOCK_SIZE;
  };

  count(root);
  const pending = [path];
  while (pending.length > 0) {
    const dir = pending.pop() as string;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (dir === path) throw error;
      skippedEntries += 1;
      continue;
    }
    for (const entry of entries) {
      const child = join(dir, entry.name);
      let stats: Stats;
      try {
        stats = await lstat(child);
      } catch {
        skippedEntries += 1;
        continue;
      }
      count(stats);
      if (stats.isDirectory()) pending.push(child);
    }
  }
  // Per-entry failures are skipped, so a root removed mid-walk would otherwise yield a partial size.
  await lstatDir(path);
  return { bytes, skippedEntries };
}

async function lstatDir(path: string): Promise<Stats> {
  const stats = await lstat(path);
  if (!stats.isDirectory())
    throw Object.assign(new Error(`not a directory: ${path}`), {
      code: 'ENOTDIR',
    });
  return stats;
}
