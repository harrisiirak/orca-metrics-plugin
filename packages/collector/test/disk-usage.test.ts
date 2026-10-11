import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { measureDir } from '../src/filesystem/disk-usage.js';

// Removing a directory between two steps of the walk needs a deterministic interleaving.
const afterReaddir = vi.hoisted(() => ({
  run: undefined as ((path: string) => void) | undefined,
}));
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const readdir = async (
    ...args: Parameters<typeof actual.readdir>
  ): Promise<unknown> => {
    const entries = await actual.readdir(...args);
    afterReaddir.run?.(String(args[0]));
    return entries;
  };
  return { ...actual, readdir };
});

const asRoot = process.getuid?.() === 0;
const BLOCK = 512;
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orca-metrics-du-'));
});
afterEach(() => {
  afterReaddir.run = undefined;
  chmodSync(dir, 0o755);
  rmSync(dir, { recursive: true, force: true });
});

describe('measureDir', () => {
  it('counts an empty directory as its own allocated blocks', async () => {
    expect(await measureDir(dir)).toEqual({
      bytes: lstatSync(dir).blocks * BLOCK,
      skippedEntries: 0,
    });
  });

  it('adds the allocated blocks of files and nested directories', async () => {
    mkdirSync(join(dir, 'sub'));
    writeFileSync(join(dir, 'sub', 'data.bin'), randomBytes(64 * 1024));
    const expected = [
      dir,
      join(dir, 'sub'),
      join(dir, 'sub', 'data.bin'),
    ].reduce((sum, p) => sum + lstatSync(p).blocks * BLOCK, 0);
    expect((await measureDir(dir)).bytes).toBe(expected);
  });

  it('counts a hard-linked file once', async () => {
    writeFileSync(join(dir, 'a.bin'), randomBytes(64 * 1024));
    const before = (await measureDir(dir)).bytes;
    linkSync(join(dir, 'a.bin'), join(dir, 'b.bin'));
    expect((await measureDir(dir)).bytes).toBe(before);
  });

  it('does not follow symlinks, including a loop back to the root', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'orca-metrics-du-outside-'));
    writeFileSync(join(outside, 'big.bin'), randomBytes(256 * 1024));
    symlinkSync(outside, join(dir, 'to-outside'));
    symlinkSync(dir, join(dir, 'loop'));
    try {
      expect((await measureDir(dir)).bytes).toBeLessThan(256 * 1024);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it.skipIf(asRoot)(
    'skips an unreadable subdirectory and reports it',
    async () => {
      mkdirSync(join(dir, 'locked'));
      writeFileSync(join(dir, 'locked', 'secret.bin'), randomBytes(64 * 1024));
      chmodSync(join(dir, 'locked'), 0o000);
      try {
        const usage = await measureDir(dir);
        expect(usage.skippedEntries).toBe(1);
        expect(usage.bytes).toBeLessThan(64 * 1024);
      } finally {
        chmodSync(join(dir, 'locked'), 0o755);
      }
    },
  );

  it('rejects when the directory does not exist', async () => {
    await expect(measureDir(join(dir, 'gone'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('rejects when the directory is removed during the walk', async () => {
    const tree = join(dir, 'tree');
    mkdirSync(join(tree, 'sub'), { recursive: true });
    writeFileSync(join(tree, 'sub', 'data.bin'), randomBytes(64 * 1024));
    afterReaddir.run = (path) => {
      if (path === tree) rmSync(tree, { recursive: true });
    };
    await expect(measureDir(tree)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it.skipIf(asRoot)(
    'rejects when the directory itself cannot be read',
    async () => {
      chmodSync(dir, 0o000);
      await expect(measureDir(dir)).rejects.toMatchObject({ code: 'EACCES' });
    },
  );
});
