import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  defaultConfigPath,
  defaultOrcaBin,
  expandHome,
  loadConfig,
} from '../src/config.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orca-metrics-config-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function writeExecutable(path: string): void {
  writeFileSync(path, '', { mode: 0o755 });
}

describe('loadConfig', () => {
  it('returns defaults when the file does not exist', () => {
    expect(loadConfig(join(dir, 'missing.yaml'), { PATH: dir })).toEqual({
      host: '127.0.0.1',
      port: 9464,
      pollIntervalSec: 30,
      orcaBin: 'orca',
      workspacesDir: join(homedir(), 'orca', 'workspaces'),
      diskIntervalSec: 900,
    });
  });

  it('defaults orcaBin to orca-ide when it is on PATH', () => {
    writeExecutable(join(dir, 'orca-ide'));
    expect(loadConfig(join(dir, 'missing.yaml'), { PATH: dir }).orcaBin).toBe(
      'orca-ide',
    );
  });

  it('keeps a configured orcaBin when orca-ide is on PATH', () => {
    writeExecutable(join(dir, 'orca-ide'));
    const path = join(dir, 'config.yaml');
    writeFileSync(path, 'orcaBin: /opt/orca\n');
    expect(loadConfig(path, { PATH: dir }).orcaBin).toBe('/opt/orca');
  });

  it('takes the Orca command from ORCA_METRICS_ORCA_BIN when the config file does not set one', () => {
    writeExecutable(join(dir, 'orca-ide'));
    expect(
      loadConfig(join(dir, 'missing.yaml'), {
        PATH: dir,
        ORCA_METRICS_ORCA_BIN: '/opt/orca/bin/orca-cli',
      }).orcaBin,
    ).toBe('/opt/orca/bin/orca-cli');
  });

  it('prefers orcaBin from the config file over ORCA_METRICS_ORCA_BIN', () => {
    const path = join(dir, 'config.yaml');
    writeFileSync(path, 'orcaBin: /opt/orca\n');
    expect(
      loadConfig(path, { ORCA_METRICS_ORCA_BIN: '/elsewhere/orca' }).orcaBin,
    ).toBe('/opt/orca');
  });

  it('ignores an empty ORCA_METRICS_ORCA_BIN', () => {
    expect(
      loadConfig(join(dir, 'missing.yaml'), {
        PATH: dir,
        ORCA_METRICS_ORCA_BIN: '',
      }).orcaBin,
    ).toBe('orca');
  });

  it('reads overrides', () => {
    const path = join(dir, 'config.yaml');
    writeFileSync(
      path,
      'port: 9999\npollIntervalSec: 60\norcaBin: /opt/orca\nworkspacesDir: /srv/ws\ndiskIntervalSec: 120\n',
    );
    expect(loadConfig(path)).toEqual({
      host: '127.0.0.1',
      port: 9999,
      pollIntervalSec: 60,
      orcaBin: '/opt/orca',
      workspacesDir: '/srv/ws',
      diskIntervalSec: 120,
    });
  });

  it('expands a leading ~ in workspacesDir to the home directory', () => {
    const path = join(dir, 'config.yaml');
    writeFileSync(path, 'workspacesDir: ~/elsewhere/ws/\n');
    expect(loadConfig(path).workspacesDir).toBe(
      join(homedir(), 'elsewhere', 'ws/'),
    );
  });

  it('rejects a relative workspacesDir', () => {
    const path = join(dir, 'config.yaml');
    writeFileSync(path, 'workspacesDir: orca/workspaces\n');
    expect(() => loadConfig(path)).toThrow(/workspacesDir/);
  });

  it('rejects a disk interval below 60 seconds', () => {
    const path = join(dir, 'config.yaml');
    writeFileSync(path, 'diskIntervalSec: 30\n');
    expect(() => loadConfig(path)).toThrow(/diskIntervalSec/);
  });

  it('treats an empty file as defaults', () => {
    const path = join(dir, 'config.yaml');
    writeFileSync(path, '');
    expect(loadConfig(path).port).toBe(9464);
  });

  it('rejects unknown keys and invalid values with the file path in the message', () => {
    const path = join(dir, 'config.yaml');
    writeFileSync(path, 'prot: 9999\n');
    expect(() => loadConfig(path)).toThrow(`invalid config ${path}`);
    writeFileSync(path, 'pollIntervalSec: 1\n');
    expect(() => loadConfig(path)).toThrow(/pollIntervalSec/);
  });

  it('names the file in malformed YAML errors', () => {
    const path = join(dir, 'config.yaml');
    writeFileSync(path, 'port: [\n');
    expect(() => loadConfig(path)).toThrow(`invalid config ${path}`);
  });
});

describe('defaultOrcaBin', () => {
  it('picks orca-ide when a PATH directory has an executable of that name', () => {
    writeExecutable(join(dir, 'orca-ide'));
    expect(defaultOrcaBin({ PATH: dir })).toBe('orca-ide');
  });

  it('finds orca-ide in a later PATH directory', () => {
    const empty = join(dir, 'empty');
    mkdirSync(empty);
    writeExecutable(join(dir, 'orca-ide'));
    expect(defaultOrcaBin({ PATH: empty + delimiter + dir })).toBe('orca-ide');
  });

  it('falls back to orca when no PATH directory has orca-ide', () => {
    expect(defaultOrcaBin({ PATH: dir })).toBe('orca');
  });

  it('ignores an orca-ide file that is not executable', () => {
    writeFileSync(join(dir, 'orca-ide'), '', { mode: 0o644 });
    expect(defaultOrcaBin({ PATH: dir })).toBe('orca');
  });

  it('ignores a directory named orca-ide', () => {
    mkdirSync(join(dir, 'orca-ide'));
    expect(defaultOrcaBin({ PATH: dir })).toBe('orca');
  });

  it('accepts a symlink to an executable as orca-ide', () => {
    writeExecutable(join(dir, 'real'));
    symlinkSync(join(dir, 'real'), join(dir, 'orca-ide'));
    expect(defaultOrcaBin({ PATH: dir })).toBe('orca-ide');
  });

  it('falls back to orca when PATH is not set', () => {
    expect(defaultOrcaBin({})).toBe('orca');
  });

  it('skips PATH entries that do not exist', () => {
    writeExecutable(join(dir, 'orca-ide'));
    const path = join(dir, 'gone') + delimiter + delimiter + dir;
    expect(defaultOrcaBin({ PATH: path })).toBe('orca-ide');
  });

  it('ignores an empty PATH entry instead of searching the current directory', () => {
    writeExecutable(join(dir, 'orca-ide'));
    const previous = process.cwd();
    process.chdir(dir);
    try {
      expect(defaultOrcaBin({ PATH: '' })).toBe('orca');
    } finally {
      process.chdir(previous);
    }
  });
});

describe('defaultConfigPath', () => {
  it('honours XDG_CONFIG_HOME', () => {
    expect(defaultConfigPath({ XDG_CONFIG_HOME: '/cfg' })).toBe(
      '/cfg/orca-metrics/config.yaml',
    );
  });
});

describe('expandHome', () => {
  it('expands ~ and ~/ and leaves absolute paths alone', () => {
    expect(expandHome('~', '/home/u')).toBe('/home/u');
    expect(expandHome('~/ws', '/home/u')).toBe('/home/u/ws');
    expect(expandHome('/abs/ws', '/home/u')).toBe('/abs/ws');
  });
});
