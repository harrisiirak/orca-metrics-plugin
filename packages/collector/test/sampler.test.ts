import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FILESYSTEM_SOURCE,
  sampleOnce,
  startSampling,
  type SamplerDeps,
} from '../src/filesystem/sampler.js';
import { CollectorState } from '../src/state.js';
import type { WorktreeState } from '../src/types.js';

const asRoot = process.getuid?.() === 0;
const MAX_AGE_MS = 60_000;
let root: string;
let clock: number;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'orca-metrics-sampler-'));
  clock = Date.now();
});
afterEach(() => {
  chmodSync(root, 0o755);
  rmSync(root, { recursive: true, force: true });
});

const wt = (
  id: string,
  path: string,
  project = 'alpha',
  hostId = 'local',
): WorktreeState => ({
  id,
  hostId,
  project,
  branch: id,
  path,
  isArchived: false,
  isMain: false,
  workspaceStatus: null,
  createdAt: null,
  lastActivityAt: null,
  hasPR: false,
  liveTerminals: 0,
  lastOutputAt: null,
});

function setSnapshot(
  state: CollectorState,
  worktrees: WorktreeState[],
  truncated = false,
  observedAt = clock,
): void {
  state.setSnapshot('local', {
    takenAt: clock,
    observedAt,
    truncated,
    projects: [],
    worktrees,
    agents: [],
  });
}

function deps(state: CollectorState, logs: string[] = []): SamplerDeps {
  return {
    state,
    runtime: 'local',
    workspacesDir: root,
    maxSnapshotAgeMs: MAX_AGE_MS,
    now: () => clock,
    log: (m) => logs.push(m),
  };
}

/** Creates `<root>/<project>/<name>` holding one file, last modified an hour before the test clock. */
function makeDir(project: string, name: string): string {
  const path = join(root, project, name);
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, 'file.txt'), 'x'.repeat(10_000));
  const anHourAgo = new Date(clock - 3_600_000);
  utimesSync(path, anHourAgo, anHourAgo);
  return path;
}

describe('sampleOnce', () => {
  it('reports an untracked directory with its size and measures known workspaces', async () => {
    const tracked = makeDir('alpha', 'feature-a');
    const leftover = makeDir('meteo', 'create-initial-plan');
    const state = new CollectorState();
    setSnapshot(state, [wt('r1::a', tracked)]);

    expect(await sampleOnce(deps(state))).toBe(true);

    const sample = state.getFilesystemSample('local');
    expect(sample?.orphans).toEqual([
      {
        kind: 'untracked_dir',
        project: 'meteo',
        path: leftover,
        bytes: expect.any(Number) as number,
      },
    ]);
    expect(sample?.orphans[0]?.bytes).toBeGreaterThan(0);
    expect(sample?.workspaceSizes).toEqual([
      {
        worktreeId: 'r1::a',
        project: 'alpha',
        bytes: expect.any(Number) as number,
      },
    ]);
    expect(state.listSourceStatuses()).toMatchObject([
      { source: FILESYSTEM_SOURCE, up: true },
    ]);
  });

  it('measures a main checkout outside the workspace root without reporting it as a leftover', async () => {
    const main = join(root, '..', `${root.split('/').pop()}-main-checkout`);
    mkdirSync(main, { recursive: true });
    writeFileSync(join(main, 'file.txt'), 'x'.repeat(10_000));
    const state = new CollectorState();
    setSnapshot(state, [{ ...wt('r1::main', main), isMain: true }]);

    try {
      expect(await sampleOnce(deps(state))).toBe(true);

      const sample = state.getFilesystemSample('local');
      expect(sample?.orphans).toEqual([]);
      expect(sample?.workspaceSizes).toEqual([
        {
          worktreeId: 'r1::main',
          project: 'alpha',
          bytes: expect.any(Number) as number,
        },
      ]);
    } finally {
      rmSync(main, { recursive: true, force: true });
    }
  });

  it('does not report a missing main checkout as a leftover', async () => {
    const state = new CollectorState();
    setSnapshot(state, [
      {
        ...wt('r1::gone', join(root, '..', 'no-such-main-checkout')),
        isMain: true,
      },
    ]);

    expect(await sampleOnce(deps(state))).toBe(true);

    const sample = state.getFilesystemSample('local');
    expect(sample?.orphans).toEqual([]);
    expect(sample?.workspaceSizes).toEqual([]);
  });

  it('ignores workspaces on remote hosts', async () => {
    const state = new CollectorState();
    setSnapshot(state, [
      wt('r2::remote', join(root, 'beta', 'remote-ws'), 'beta', 'ssh-box'),
    ]);

    expect(await sampleOnce(deps(state))).toBe(true);

    const sample = state.getFilesystemSample('local');
    expect(sample?.orphans).toEqual([]);
    expect(sample?.workspaceSizes).toEqual([]);
  });

  it.skipIf(asRoot)(
    'keeps an unreadable leftover in the list without a size',
    async () => {
      const leftover = makeDir('meteo', 'locked');
      chmodSync(leftover, 0o000);
      const state = new CollectorState();
      setSnapshot(state, []);
      const logs: string[] = [];

      try {
        expect(await sampleOnce(deps(state, logs))).toBe(true);
      } finally {
        chmodSync(leftover, 0o755);
      }

      expect(state.getFilesystemSample('local')?.orphans).toEqual([
        {
          kind: 'untracked_dir',
          project: 'meteo',
          path: leftover,
          bytes: null,
        },
      ]);
      expect(
        logs.some((l) => l.includes('cannot read') && l.includes(leftover)),
      ).toBe(true);
    },
  );

  it.skipIf(asRoot)(
    'keeps a known leftover when its project directory becomes unreadable',
    async () => {
      const leftover = makeDir('meteo', 'old-plan');
      const project = join(root, 'meteo');
      const state = new CollectorState();
      setSnapshot(state, []);
      await sampleOnce(deps(state));

      chmodSync(project, 0o000);
      try {
        expect(await sampleOnce(deps(state))).toBe(true);
      } finally {
        chmodSync(project, 0o755);
      }

      expect(state.getFilesystemSample('local')?.orphans).toEqual([
        {
          kind: 'untracked_dir',
          project: 'meteo',
          path: leftover,
          bytes: null,
        },
      ]);
    },
  );

  it.skipIf(asRoot)(
    'does not keep a leftover that Orca now tracks beneath an unreadable directory',
    async () => {
      const adopted = makeDir('meteo', 'adopted');
      const project = join(root, 'meteo');
      const state = new CollectorState();
      setSnapshot(state, []);
      await sampleOnce(deps(state));

      setSnapshot(state, [wt('r1::adopted', adopted, 'meteo')]);
      chmodSync(project, 0o000);
      try {
        await sampleOnce(deps(state));
      } finally {
        chmodSync(project, 0o755);
      }

      expect(state.getFilesystemSample('local')?.orphans).toEqual([]);
    },
  );

  it.skipIf(asRoot)(
    'drops a removed leftover whose project name only starts with an unreadable one',
    async () => {
      makeDir('meteo', 'kept');
      const removed = makeDir('meteo-old', 'plan');
      const project = join(root, 'meteo');
      const state = new CollectorState();
      setSnapshot(state, []);
      await sampleOnce(deps(state));

      rmSync(removed, { recursive: true });
      chmodSync(project, 0o000);
      try {
        await sampleOnce(deps(state));
      } finally {
        chmodSync(project, 0o755);
      }

      expect(
        state.getFilesystemSample('local')?.orphans.map((o) => o.path),
      ).toEqual([join(project, 'kept')]);
    },
  );

  it('reports a workspace whose directory is gone as missing_dir without a size', async () => {
    const state = new CollectorState();
    const gone = join(root, 'alpha', 'gone');
    setSnapshot(state, [wt('r1::gone', gone)]);

    await sampleOnce(deps(state));

    const sample = state.getFilesystemSample('local');
    expect(sample?.orphans).toEqual([
      { kind: 'missing_dir', project: 'alpha', path: gone, bytes: null },
    ]);
    expect(sample?.workspaceSizes).toEqual([]);
  });

  it('does not report a directory modified after the snapshot', async () => {
    const fresh = makeDir('alpha', 'just-created');
    const later = new Date(clock + 60_000);
    utimesSync(fresh, later, later);
    const state = new CollectorState();
    setSnapshot(state, []);

    await sampleOnce(deps(state));

    expect(state.getFilesystemSample('local')?.orphans).toEqual([]);
  });

  it('does not report a directory created while the CLI poll was running', async () => {
    const created = makeDir('alpha', 'created-mid-poll');
    const duringPoll = new Date(clock - 5_000);
    utimesSync(created, duringPoll, duringPoll);
    const state = new CollectorState();
    setSnapshot(state, [], false, clock - 10_000);

    await sampleOnce(deps(state));

    expect(state.getFilesystemSample('local')?.orphans).toEqual([]);
  });

  it('skips leftover detection and keeps the previous list when the snapshot is too old', async () => {
    const tracked = makeDir('alpha', 'feature-a');
    const first = makeDir('meteo', 'first');
    const state = new CollectorState();
    setSnapshot(state, [wt('r1::a', tracked)]);
    await sampleOnce(deps(state));

    makeDir('meteo', 'second');
    clock += MAX_AGE_MS + 1;
    await sampleOnce(deps(state));

    const sample = state.getFilesystemSample('local');
    expect(sample?.orphans.map((o) => o.path)).toEqual([first]);
    expect(sample?.workspaceSizes.map((s) => s.worktreeId)).toEqual(['r1::a']);
  });

  it('records when leftover detection last ran', async () => {
    const state = new CollectorState();
    setSnapshot(state, []);
    const ranAt = clock;

    await sampleOnce(deps(state));

    expect(state.getFilesystemSample('local')?.orphansCheckedAt).toBe(ranAt);
  });

  it('keeps the previous check time when detection is skipped', async () => {
    const state = new CollectorState();
    setSnapshot(state, []);
    const ranAt = clock;
    await sampleOnce(deps(state));

    clock += MAX_AGE_MS + 1;
    await sampleOnce(deps(state));

    expect(state.getFilesystemSample('local')?.takenAt).toBe(clock);
    expect(state.getFilesystemSample('local')?.orphansCheckedAt).toBe(ranAt);
  });

  it('skips leftover detection and keeps the previous list when the snapshot is truncated', async () => {
    const tracked = makeDir('alpha', 'feature-a');
    const first = makeDir('meteo', 'first');
    const state = new CollectorState();
    setSnapshot(state, [wt('r1::a', tracked)]);
    await sampleOnce(deps(state));

    makeDir('alpha', 'cut-off-workspace');
    setSnapshot(state, [wt('r1::a', tracked)], true);
    await sampleOnce(deps(state));

    const sample = state.getFilesystemSample('local');
    expect(sample?.orphans.map((o) => o.path)).toEqual([first]);
    expect(sample?.workspaceSizes.map((s) => s.worktreeId)).toEqual(['r1::a']);
  });

  it('produces no leftovers and no workspace sizes before the first snapshot', async () => {
    makeDir('meteo', 'leftover');
    const state = new CollectorState();

    expect(await sampleOnce(deps(state))).toBe(true);

    expect(state.getFilesystemSample('local')).toMatchObject({
      orphans: [],
      workspaceSizes: [],
      orphansCheckedAt: null,
    });
  });

  it('treats a missing workspace root as no workspaces', async () => {
    const state = new CollectorState();
    setSnapshot(state, []);

    expect(
      await sampleOnce({
        ...deps(state),
        workspacesDir: join(root, 'not-created-yet'),
      }),
    ).toBe(true);

    expect(state.getFilesystemSample('local')).toMatchObject({
      orphans: [],
      workspaceSizes: [],
    });
    expect(state.listSourceStatuses()).toMatchObject([
      { source: FILESYSTEM_SOURCE, up: true },
    ]);
  });

  it.skipIf(asRoot)(
    'marks the source down and keeps the last sample when the root cannot be read',
    async () => {
      makeDir('meteo', 'leftover');
      const state = new CollectorState();
      setSnapshot(state, []);
      const logs: string[] = [];
      await sampleOnce(deps(state, logs));
      const good = state.getFilesystemSample('local');

      chmodSync(root, 0o000);
      expect(await sampleOnce(deps(state, logs))).toBe(false);

      expect(state.getFilesystemSample('local')).toBe(good);
      expect(state.listSourceStatuses()).toMatchObject([
        { source: FILESYSTEM_SOURCE, up: false, errorsTotal: 1 },
      ]);
      expect(logs.some((l) => l.includes('filesystem sample failed'))).toBe(
        true,
      );
    },
  );
});

describe('startSampling', () => {
  it('samples immediately, repeats, and stop() halts it', async () => {
    const state = new CollectorState();
    let samples = 0;
    const stop = startSampling(
      { ...deps(state), now: () => (samples += 1) },
      5,
    );
    await new Promise((resolve) => setTimeout(resolve, 60));
    await stop();
    const atStop = samples;
    expect(atStop).toBeGreaterThan(2);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(samples).toBe(atStop);
  });
});
