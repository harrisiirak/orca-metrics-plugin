import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const scriptPath = fileURLToPath(
  new URL('../scripts/prepare-release.mjs', import.meta.url),
);
const cliffPath = fileURLToPath(new URL('../cliff.toml', import.meta.url));
const binPath = fileURLToPath(new URL('../node_modules/.bin', import.meta.url));

// Git settings come from the environment, so the tests do not read this machine's
// global config and do not need a git identity on the CI runner.
const inheritedEnv = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
);
const gitEnv = {
  ...inheritedEnv,
  GIT_AUTHOR_NAME: 'Test Author',
  GIT_AUTHOR_EMAIL: 'author@example.com',
  GIT_COMMITTER_NAME: 'Test Author',
  GIT_COMMITTER_EMAIL: 'author@example.com',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
};

const dated = (iso) => ({ GIT_AUTHOR_DATE: iso, GIT_COMMITTER_DATE: iso });

const packageJson = (version) =>
  `${JSON.stringify({ name: 'orca-metrics-plugin', private: true, version }, null, 2)}\n`;

const collectorPackage = `{
  "name": "orca-metrics",
  "version": "0.4.2",
  "type": "module"
}
`;

const pluginManifest = `{
  "manifestVersion": 2,
  "id": "workspace-metrics",
  "version": "0.4.2",
  "author": { "name": "x" }
}
`;

const git = (cwd, args, env = {}) =>
  execFileSync('git', args, {
    cwd,
    env: { ...gitEnv, ...env },
    encoding: 'utf8',
    stdio: 'pipe',
  });

const readText = (dir, file) => readFileSync(join(dir, file), 'utf8');

const stagedFiles = (dir) =>
  git(dir, ['diff', '--cached', '--name-only']).split('\n').filter(Boolean);

// Sets the version in the root package.json the way npm does before it runs the version script.
const setRootVersion = (dir, version) =>
  writeFileSync(join(dir, 'package.json'), packageJson(version));

const runRelease = (dir) =>
  spawnSync(process.execPath, [scriptPath], {
    cwd: dir,
    env: { ...gitEnv, PATH: `${binPath}${delimiter}${process.env.PATH}` },
    encoding: 'utf8',
  });

describe('prepare-release', () => {
  const dirs = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // A repository with the first commit tagged v0.4.1 and v0.4.2, and optionally one more commit.
  const makeRepo = ({ secondCommit = true } = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'prepare-release-'));
    dirs.push(dir);

    git(dir, ['init', '-q', '-b', 'main']);
    copyFileSync(cliffPath, join(dir, 'cliff.toml'));
    writeFileSync(join(dir, 'package.json'), packageJson('0.4.2'));
    mkdirSync(join(dir, 'packages/collector'), { recursive: true });
    writeFileSync(
      join(dir, 'packages/collector/package.json'),
      collectorPackage,
    );
    writeFileSync(join(dir, 'orca-plugin.json'), pluginManifest);
    git(dir, [
      'add',
      'cliff.toml',
      'package.json',
      'packages/collector/package.json',
      'orca-plugin.json',
    ]);
    git(
      dir,
      ['commit', '-q', '-m', 'feat: first'],
      dated('2026-01-01T10:00:00Z'),
    );
    git(dir, ['tag', '-a', 'v0.4.1', '-m', 'v0.4.1']);
    git(dir, ['tag', '-a', 'v0.4.2', '-m', 'v0.4.2']);

    if (secondCommit) {
      git(
        dir,
        ['commit', '-q', '--allow-empty', '-m', 'fix: second (#7)'],
        dated('2026-01-02T10:00:00Z'),
      );
    }

    return dir;
  };

  it('writes the new version to the collector and the manifest and leaves the rest of each file as it was', () => {
    const dir = makeRepo();
    setRootVersion(dir, '0.5.0');

    const result = runRelease(dir);

    expect(result.status).toBe(0);
    expect(readText(dir, 'packages/collector/package.json')).toBe(
      collectorPackage.replace('0.4.2', '0.5.0'),
    );
    expect(readText(dir, 'orca-plugin.json')).toBe(
      pluginManifest.replace('0.4.2', '0.5.0'),
    );
  });

  it('adds a changelog section and stages the changed files', () => {
    const dir = makeRepo();
    setRootVersion(dir, '0.5.0');

    const result = runRelease(dir);

    expect(result.status).toBe(0);
    const changelogLines = readText(dir, 'CHANGELOG.md').split('\n');
    expect(changelogLines.some((line) => line.startsWith('## 0.5.0 - '))).toBe(
      true,
    );
    expect(changelogLines).toContain('- second');
    expect(stagedFiles(dir)).toEqual([
      'CHANGELOG.md',
      'orca-plugin.json',
      'packages/collector/package.json',
    ]);
  });

  it('refuses a prerelease version', () => {
    const dir = makeRepo();
    setRootVersion(dir, '0.5.0-rc.1');

    const result = runRelease(dir);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('0.5.0-rc.1');
    expect(stagedFiles(dir)).toEqual([]);
    expect(readText(dir, 'packages/collector/package.json')).toBe(
      collectorPackage,
    );
  });

  it('refuses a version that is already tagged', () => {
    const dir = makeRepo();
    setRootVersion(dir, '0.4.1');

    const result = runRelease(dir);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('v0.4.1');
    expect(stagedFiles(dir)).toEqual([]);
    expect(readText(dir, 'packages/collector/package.json')).toBe(
      collectorPackage,
    );
  });

  it('refuses a version lower than the latest release tag', () => {
    const dir = makeRepo();
    setRootVersion(dir, '0.3.9');

    const result = runRelease(dir);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('0.3.9');
    expect(result.stderr).toContain('v0.4.2');
    expect(stagedFiles(dir)).toEqual([]);
    expect(readText(dir, 'packages/collector/package.json')).toBe(
      collectorPackage,
    );
  });

  it('refuses a version lower than the latest release tag when git lists tags in columns', () => {
    const dir = makeRepo();
    git(dir, ['config', 'column.tag', 'always']);
    setRootVersion(dir, '0.3.9');

    const result = runRelease(dir);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('0.3.9');
    expect(result.stderr).toContain('v0.4.2');
    expect(stagedFiles(dir)).toEqual([]);
    expect(readText(dir, 'packages/collector/package.json')).toBe(
      collectorPackage,
    );
  });

  it('refuses a release without changes since the last tag', () => {
    const dir = makeRepo({ secondCommit: false });
    setRootVersion(dir, '0.5.0');

    const result = runRelease(dir);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('0.5.0');
    expect(stagedFiles(dir)).toEqual([]);
  });
});
