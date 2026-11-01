import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultConfigPath, expandHome, loadConfig } from '../src/config.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orca-metrics-config-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('loadConfig', () => {
  it('returns defaults when the file does not exist', () => {
    expect(loadConfig(join(dir, 'missing.yaml'))).toEqual({
      host: '127.0.0.1',
      port: 9464,
      pollIntervalSec: 30,
      orcaBin: 'orca-ide',
      workspacesDir: join(homedir(), 'orca', 'workspaces'),
      diskIntervalSec: 900,
    });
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
