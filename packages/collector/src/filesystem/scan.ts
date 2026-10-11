import { lstat, readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { WorkspaceDir } from '../types.js';
import { describeError, errorCode } from './errors.js';

export type WorkspaceScan = {
  dirs: WorkspaceDir[];
  /** Directories under the root that exist but could not be read. */
  unreadable: { path: string; error: string }[];
};

/**
 * Lists the `<root>/<project>/<name>` directories. Symlinks are not followed.
 * Orca creates the root with the first workspace, so a missing root means "no workspaces yet".
 */
export async function listWorkspaceDirs(root: string): Promise<WorkspaceScan> {
  const base = resolve(root);
  let projects;
  try {
    projects = await readdir(base, { withFileTypes: true });
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { dirs: [], unreadable: [] };
    throw error;
  }

  const dirs: WorkspaceDir[] = [];
  const unreadable: WorkspaceScan['unreadable'] = [];
  for (const project of projects) {
    // Dirent types come from lstat, so a symlinked directory is not a directory here.
    if (!project.isDirectory()) continue;
    const projectPath = join(base, project.name);
    let entries;
    try {
      entries = await readdir(projectPath, { withFileTypes: true });
    } catch (error) {
      if (errorCode(error) !== 'ENOENT')
        unreadable.push({ path: projectPath, error: describeError(error) });
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const path = join(projectPath, entry.name);
      try {
        dirs.push({
          path,
          project: project.name,
          mtimeMs: (await lstat(path)).mtimeMs,
        });
      } catch (error) {
        if (errorCode(error) !== 'ENOENT')
          unreadable.push({ path, error: describeError(error) });
      }
    }
  }
  dirs.sort((a, b) => a.path.localeCompare(b.path));
  return { dirs, unreadable };
}

/** The resolved paths that are proven missing. A permission error is not proof. */
export async function missingPaths(paths: string[]): Promise<Set<string>> {
  const missing = new Set<string>();
  for (const path of paths) {
    try {
      await stat(path);
    } catch (error) {
      const code = errorCode(error);
      if (code === 'ENOENT' || code === 'ENOTDIR') missing.add(resolve(path));
    }
  }
  return missing;
}
