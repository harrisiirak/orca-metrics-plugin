import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listWorkspaceDirs, missingPaths } from '../src/filesystem/scan.js';

const asRoot = process.getuid?.() === 0;
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orca-metrics-scan-'));
});
afterEach(() => {
  chmodSync(dir, 0o755);
  rmSync(dir, { recursive: true, force: true });
});

describe('listWorkspaceDirs', () => {
  it('lists project/name directories with their project and mtime', async () => {
    mkdirSync(join(dir, 'alpha', 'feature-a'), { recursive: true });
    mkdirSync(join(dir, 'beta', 'fix-b'), { recursive: true });
    const scan = await listWorkspaceDirs(dir);
    expect(scan.unreadable).toEqual([]);
    expect(scan.dirs).toEqual([
      {
        path: join(dir, 'alpha', 'feature-a'),
        project: 'alpha',
        mtimeMs: statSync(join(dir, 'alpha', 'feature-a')).mtimeMs,
      },
      {
        path: join(dir, 'beta', 'fix-b'),
        project: 'beta',
        mtimeMs: statSync(join(dir, 'beta', 'fix-b')).mtimeMs,
      },
    ]);
  });

  it('ignores files and symlinked directories at both levels', async () => {
    mkdirSync(join(dir, 'alpha', 'real'), { recursive: true });
    writeFileSync(join(dir, 'alpha', 'notes.txt'), 'x');
    writeFileSync(join(dir, 'stray.txt'), 'x');
    const outside = mkdtempSync(join(tmpdir(), 'orca-metrics-outside-'));
    mkdirSync(join(outside, 'inner'));
    symlinkSync(outside, join(dir, 'linked-project'));
    symlinkSync(join(outside, 'inner'), join(dir, 'alpha', 'linked-ws'));
    try {
      const scan = await listWorkspaceDirs(dir);
      expect(scan.dirs.map((d) => d.path)).toEqual([
        join(dir, 'alpha', 'real'),
      ]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('returns no directories when the root does not exist', async () => {
    expect(await listWorkspaceDirs(join(dir, 'missing'))).toEqual({
      dirs: [],
      unreadable: [],
    });
  });

  it('returns normalized paths when the root has a trailing slash', async () => {
    mkdirSync(join(dir, 'alpha', 'feature-a'), { recursive: true });
    const scan = await listWorkspaceDirs(`${dir}/`);
    expect(scan.dirs.map((d) => d.path)).toEqual([
      join(dir, 'alpha', 'feature-a'),
    ]);
  });

  it.skipIf(asRoot)(
    'rejects when the root exists but cannot be read',
    async () => {
      chmodSync(dir, 0o000);
      await expect(listWorkspaceDirs(dir)).rejects.toMatchObject({
        code: 'EACCES',
      });
    },
  );

  it.skipIf(asRoot)(
    'reports an unreadable project directory and keeps scanning the others',
    async () => {
      mkdirSync(join(dir, 'alpha', 'feature-a'), { recursive: true });
      mkdirSync(join(dir, 'locked', 'ws'), { recursive: true });
      chmodSync(join(dir, 'locked'), 0o000);
      try {
        const scan = await listWorkspaceDirs(dir);
        expect(scan.dirs.map((d) => d.path)).toEqual([
          join(dir, 'alpha', 'feature-a'),
        ]);
        expect(scan.unreadable.map((u) => u.path)).toEqual([
          join(dir, 'locked'),
        ]);
      } finally {
        chmodSync(join(dir, 'locked'), 0o755);
      }
    },
  );
});

describe('missingPaths', () => {
  it('returns only the paths that do not exist, resolved', async () => {
    mkdirSync(join(dir, 'present'));
    writeFileSync(join(dir, 'file'), 'x');
    const missing = await missingPaths([
      join(dir, 'present'),
      `${join(dir, 'gone')}/`,
      join(dir, 'file', 'below'),
    ]);
    expect(missing).toEqual(
      new Set([join(dir, 'gone'), join(dir, 'file', 'below')]),
    );
  });
});
