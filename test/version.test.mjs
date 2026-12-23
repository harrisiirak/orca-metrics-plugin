import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const readJson = (path) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

describe('package versions', () => {
  it('gives the plugin manifest, the collector package and the workspace root the same version', () => {
    const manifestVersion = readJson('../orca-plugin.json').version;
    const collectorVersion = readJson(
      '../packages/collector/package.json',
    ).version;
    const rootVersion = readJson('../package.json').version;

    expect(typeof manifestVersion).toBe('string');
    expect(manifestVersion).not.toBe('');
    expect(collectorVersion).toBe(manifestVersion);
    expect(rootVersion).toBe(manifestVersion);
  });

  it('has a changelog section for the current version', () => {
    const manifestVersion = readJson('../orca-plugin.json').version;
    const changelogLines = readFileSync(
      new URL('../CHANGELOG.md', import.meta.url),
      'utf8',
    ).split('\n');

    expect(
      changelogLines.some((line) =>
        line.startsWith(`## ${manifestVersion} - `),
      ),
    ).toBe(true);
  });
});
