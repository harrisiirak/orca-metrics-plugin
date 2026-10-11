import { describe, expect, it } from 'vitest';
import { AgentTracker } from '../src/agents/tracker.js';
import { OrcaCliError, type ExecFn } from '../src/orca/run-orca.js';
import {
  pollOnce,
  startPolling,
  WORKTREE_PAGE_LIMIT,
  type PollerDeps,
} from '../src/poller.js';
import { CollectorState } from '../src/state.js';
import {
  cliWorktree,
  envelope,
  errorEnvelope,
  projectListResult,
  worktreePsResult,
} from './fixtures.js';

type OrcaState = {
  worktrees: Record<string, unknown>[];
  truncated?: boolean;
  fail?: string;
};

const START = 1_790_001_000_000;

function fakeOrca(orca: OrcaState, calls: string[][] = []): ExecFn {
  return async (_file, args) => {
    calls.push(args);
    if (orca.fail)
      return {
        stdout: errorEnvelope('runtime_unavailable', orca.fail),
        stderr: '',
        exitCode: 1,
      };
    if (args[0] === 'project')
      return { stdout: envelope(projectListResult()), stderr: '', exitCode: 0 };
    return {
      stdout: envelope(worktreePsResult(orca.worktrees, orca.truncated)),
      stderr: '',
      exitCode: 0,
    };
  };
}

function deps(
  orca: OrcaState,
  calls: string[][] = [],
): PollerDeps & { logs: string[] } {
  const logs: string[] = [];
  let clock = START;
  return {
    state: new CollectorState(),
    agents: new AgentTracker(),
    exec: fakeOrca(orca, calls),
    orcaBin: 'orca',
    runtime: 'local',
    // Each call advances 250 ms, so one poll (start + finish) measures 0.25 s.
    now: () => (clock += 250),
    log: (message) => logs.push(message),
    logs,
  };
}

describe('pollOnce', () => {
  it('queries both orca commands with --json and the page limit', async () => {
    const calls: string[][] = [];
    await pollOnce(deps({ worktrees: [] }, calls));
    expect(calls).toEqual(
      expect.arrayContaining([
        ['project', 'list', '--json'],
        ['worktree', 'ps', '--limit', String(WORKTREE_PAGE_LIMIT), '--json'],
      ]),
    );
    expect(calls).toHaveLength(2);
  });

  it('stores the snapshot and records success with duration', async () => {
    const d = deps({ worktrees: [cliWorktree()] });
    const result = await pollOnce(d);
    expect(result.ok).toBe(true);
    const [entry] = d.state.listSnapshots();
    expect(entry?.runtime).toBe('local');
    expect(entry?.snapshot.worktrees.map((w) => w.branch)).toEqual([
      'feature-a',
    ]);
    expect(d.state.listSourceStatuses()).toEqual([
      {
        runtime: 'local',
        source: 'cli',
        up: true,
        lastSuccessAt: START + 500,
        lastError: null,
        errorsTotal: 0,
        lastPollDurationSeconds: 0.25,
      },
    ]);
  });

  it('marks the snapshot as observed at the time before the CLI calls', async () => {
    const d = deps({ worktrees: [] });
    await pollOnce(d);
    expect(d.state.listSnapshots()[0]?.snapshot).toMatchObject({
      observedAt: START + 250,
      takenAt: START + 500,
    });
  });

  it('keeps the last good snapshot when orca becomes unavailable', async () => {
    const orca: OrcaState = { worktrees: [cliWorktree()] };
    const d = deps(orca);
    await pollOnce(d);
    orca.fail = 'Orca is not running';
    expect(await pollOnce(d)).toEqual({
      ok: false,
      error: 'Orca is not running',
    });
    expect(d.state.listSnapshots()[0]?.snapshot.worktrees).toHaveLength(1);
    expect(d.state.listSourceStatuses()[0]).toMatchObject({
      up: false,
      errorsTotal: 1,
      lastError: 'Orca is not running',
      lastSuccessAt: START + 500,
    });
    expect(d.logs.some((l) => l.includes('Orca is not running'))).toBe(true);
  });

  it('reports schema drift as an unexpected-output error', async () => {
    const broken = cliWorktree();
    delete broken.worktreeId;
    const result = await pollOnce(deps({ worktrees: [broken] }));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toMatch(
      /^unexpected orca output: worktrees\.0\.worktreeId/,
    );
  });

  it('reports spawn failures without rejecting', async () => {
    const d = deps({ worktrees: [] });
    d.exec = async () => {
      throw new OrcaCliError('cannot run orca: ENOENT', 'spawn_failed');
    };
    expect(await pollOnce(d)).toEqual({
      ok: false,
      error: 'cannot run orca: ENOENT',
    });
    expect(d.state.listSnapshots()).toEqual([]);
  });

  it('stores and logs a truncated page', async () => {
    const d = deps({ worktrees: [cliWorktree()], truncated: true });
    await pollOnce(d);
    expect(d.state.listSnapshots()[0]?.snapshot.truncated).toBe(true);
    expect(d.logs.some((l) => l.includes('truncated'))).toBe(true);
  });

  it('feeds agent panes into the tracker', async () => {
    const d = deps({
      worktrees: [
        cliWorktree({
          agents: [
            {
              paneKey: 'p1',
              parentPaneKey: null,
              state: 'working',
              agentType: 'claude',
              prompt: 'x',
            },
          ],
        }),
      ],
    });
    await pollOnce(d);
    expect(d.agents.stats(START + 10_250).seconds).toEqual([
      {
        runtime: 'local',
        project: 'alpha',
        worktree: 'r1::/work/alpha/feature-a',
        agentType: 'claude',
        state: 'working',
        seconds: 10,
      },
    ]);
  });
});

describe('startPolling', () => {
  it('polls immediately, repeats, and stops without further polls', async () => {
    const calls: string[][] = [];
    const d = deps({ worktrees: [cliWorktree()] }, calls);
    const stop = startPolling(d, 10);
    await new Promise((resolve) => setTimeout(resolve, 60));
    await stop();
    expect(d.state.listSourceStatuses()[0]?.up).toBe(true);
    const callsAtStop = calls.length;
    expect(callsAtStop).toBeGreaterThanOrEqual(4);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(calls).toHaveLength(callsAtStop);
  });

  it('calls onSuccess after a successful poll and not after a failed one', async () => {
    const orca: OrcaState = {
      worktrees: [cliWorktree()],
      fail: 'runtime down',
    };
    const successes: number[] = [];
    const stop = startPolling(deps(orca), 10, () =>
      successes.push(successes.length),
    );
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(successes).toEqual([]);

    orca.fail = undefined;
    await new Promise((resolve) => setTimeout(resolve, 40));
    await stop();
    expect(successes.length).toBeGreaterThan(0);
  });
});
