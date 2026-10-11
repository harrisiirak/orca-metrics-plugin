import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type Server } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentTracker } from '../src/agents/tracker.js';
import type { Config } from '../src/config.js';
import type { ExecFn } from '../src/orca/run-orca.js';
import type { PollerDeps } from '../src/poller.js';
import { startCollector } from '../src/serve.js';
import { CollectorState } from '../src/state.js';
import {
  envelope,
  errorEnvelope,
  projectListResult,
  worktreePsResult,
} from './fixtures.js';

function baseConfig(overrides: Partial<Config> = {}): Config {
  return {
    host: '127.0.0.1',
    port: 0,
    pollIntervalSec: 30,
    orcaBin: 'orca',
    workspacesDir: '/nonexistent/orca-metrics-test-workspaces',
    diskIntervalSec: 900,
    ...overrides,
  };
}

function baseDeps(exec: ExecFn): PollerDeps {
  return {
    state: new CollectorState(),
    agents: new AgentTracker(),
    exec,
    orcaBin: 'orca',
    runtime: 'local',
    now: Date.now,
    log: () => {},
  };
}

let blocker: Server | undefined;
let workspacesDir: string | undefined;

afterEach(async () => {
  if (workspacesDir) {
    rmSync(workspacesDir, { recursive: true, force: true });
    workspacesDir = undefined;
  }
  if (blocker) {
    await new Promise<void>((resolve) => blocker?.close(() => resolve()));
    blocker = undefined;
  }
});

describe('startCollector', () => {
  it('rejects with the listen error and never starts polling when the port is busy', async () => {
    blocker = createServer();
    await new Promise<void>((resolve) =>
      blocker?.listen(0, '127.0.0.1', resolve),
    );
    const busyPort = (blocker.address() as AddressInfo).port;

    const calls: string[][] = [];
    const exec: ExecFn = async (_file, args) => {
      calls.push(args);
      return { stdout: envelope({}), stderr: '', exitCode: 0 };
    };

    await expect(
      startCollector({
        config: baseConfig({ port: busyPort }),
        deps: baseDeps(exec),
      }),
    ).rejects.toMatchObject({ code: 'EADDRINUSE' });

    expect(calls).toEqual([]);
  });

  it('starts polling only after a successful listen, and stop() halts it', async () => {
    const calls: string[][] = [];
    const exec: ExecFn = async (_file, args) => {
      calls.push(args);
      if (args[0] === 'project')
        return {
          stdout: envelope(projectListResult()),
          stderr: '',
          exitCode: 0,
        };
      return { stdout: envelope(worktreePsResult()), stderr: '', exitCode: 0 };
    };

    const { address, stop } = await startCollector({
      config: baseConfig(),
      deps: baseDeps(exec),
    });

    const res = await fetch(`http://127.0.0.1:${address.port}/healthz`);
    expect(res.status).toBe(200);
    expect(calls.length).toBeGreaterThan(0);

    await stop();
    const callsAtStop = calls.length;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(calls).toHaveLength(callsAtStop);
  });

  it('starts sampling after the first successful poll', async () => {
    workspacesDir = mkdtempSync(join(tmpdir(), 'orca-metrics-serve-'));
    const exec: ExecFn = async (_file, args) => {
      if (args[0] === 'project')
        return {
          stdout: envelope(projectListResult()),
          stderr: '',
          exitCode: 0,
        };
      return { stdout: envelope(worktreePsResult()), stderr: '', exitCode: 0 };
    };
    const deps = baseDeps(exec);

    const { stop } = await startCollector({
      config: baseConfig({ workspacesDir }),
      deps,
    });
    try {
      await vi.waitFor(() =>
        expect(deps.state.getFilesystemSample('local')).toBeDefined(),
      );
    } finally {
      await stop();
    }
  });

  it('does not start sampling while no poll has succeeded', async () => {
    workspacesDir = mkdtempSync(join(tmpdir(), 'orca-metrics-serve-'));
    const exec: ExecFn = async () => ({
      stdout: errorEnvelope('runtime_unavailable', 'down'),
      stderr: '',
      exitCode: 1,
    });
    const deps = baseDeps(exec);

    const { stop } = await startCollector({
      config: baseConfig({ workspacesDir }),
      deps,
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await stop();

    expect(deps.state.getFilesystemSample('local')).toBeUndefined();
  });
});
