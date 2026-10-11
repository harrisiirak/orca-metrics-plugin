import { describe, expect, it } from 'vitest';
import { findOrphans, type OrphanInput } from '../src/filesystem/orphans.js';

const SNAPSHOT_AT = 1_790_000_000_000;

function input(overrides: Partial<OrphanInput> = {}): OrphanInput {
  return {
    dirs: [],
    workspaces: [],
    missingPaths: new Set(),
    snapshotAt: SNAPSHOT_AT,
    ...overrides,
  };
}

const dir = (
  path: string,
  project: string,
  mtimeMs = SNAPSHOT_AT - 60_000,
) => ({ path, project, mtimeMs });

describe('findOrphans', () => {
  it('does not report directories Orca lists', () => {
    const result = findOrphans(
      input({
        dirs: [dir('/ws/alpha/a', 'alpha')],
        workspaces: [{ path: '/ws/alpha/a', project: 'alpha' }],
      }),
    );
    expect(result).toEqual([]);
  });

  it('reports a directory Orca does not list as untracked_dir', () => {
    const result = findOrphans(
      input({ dirs: [dir('/ws/meteo/plan', 'meteo')] }),
    );
    expect(result).toEqual([
      { kind: 'untracked_dir', project: 'meteo', path: '/ws/meteo/plan' },
    ]);
  });

  it('reports an Orca workspace whose directory is missing as missing_dir', () => {
    const result = findOrphans(
      input({
        workspaces: [{ path: '/ws/alpha/gone', project: 'alpha' }],
        missingPaths: new Set(['/ws/alpha/gone']),
      }),
    );
    expect(result).toEqual([
      { kind: 'missing_dir', project: 'alpha', path: '/ws/alpha/gone' },
    ]);
  });

  it('reports both kinds together, sorted by path', () => {
    const result = findOrphans(
      input({
        dirs: [dir('/ws/zeta/left', 'zeta'), dir('/ws/alpha/a', 'alpha')],
        workspaces: [
          { path: '/ws/alpha/a', project: 'alpha' },
          { path: '/elsewhere/beta/b', project: 'beta' },
        ],
        missingPaths: new Set(['/elsewhere/beta/b']),
      }),
    );
    expect(result).toEqual([
      { kind: 'missing_dir', project: 'beta', path: '/elsewhere/beta/b' },
      { kind: 'untracked_dir', project: 'zeta', path: '/ws/zeta/left' },
    ]);
  });

  it('ignores a directory modified after the snapshot, which may be a new workspace', () => {
    const result = findOrphans(
      input({ dirs: [dir('/ws/alpha/new', 'alpha', SNAPSHOT_AT + 1)] }),
    );
    expect(result).toEqual([]);
  });

  it('matches paths that differ only by a trailing slash or dot segments', () => {
    const result = findOrphans(
      input({
        dirs: [dir('/ws/alpha/a/', 'alpha'), dir('/ws/./beta/b', 'beta')],
        workspaces: [
          { path: '/ws/alpha/a', project: 'alpha' },
          { path: '/ws/beta/b/', project: 'beta' },
        ],
      }),
    );
    expect(result).toEqual([]);
  });
});
