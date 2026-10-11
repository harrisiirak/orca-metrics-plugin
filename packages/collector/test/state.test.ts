import { describe, expect, it } from 'vitest';
import { CollectorState } from '../src/state.js';
import type { Snapshot } from '../src/types.js';

const T0 = 1_790_000_000_000;

const snap = (takenAt: number): Snapshot => ({
  takenAt,
  observedAt: takenAt,
  truncated: false,
  projects: [],
  worktrees: [],
  agents: [],
});

describe('CollectorState', () => {
  it('starts empty', () => {
    const state = new CollectorState();
    expect(state.listSnapshots()).toEqual([]);
    expect(state.listSourceStatuses()).toEqual([]);
  });

  it('replaces the snapshot per runtime and lists runtimes in order', () => {
    const state = new CollectorState();
    state.setSnapshot('local', snap(T0));
    state.setSnapshot('b-remote', snap(T0));
    state.setSnapshot('local', snap(T0 + 1));
    expect(state.listSnapshots()).toEqual([
      { runtime: 'b-remote', snapshot: snap(T0) },
      { runtime: 'local', snapshot: snap(T0 + 1) },
    ]);
  });

  it('records a first failure with defaults filled in', () => {
    const state = new CollectorState();
    state.recordFailure('local', 'cli', 'boom', 0.5);
    expect(state.listSourceStatuses()).toEqual([
      {
        runtime: 'local',
        source: 'cli',
        up: false,
        lastSuccessAt: null,
        lastError: 'boom',
        errorsTotal: 1,
        lastPollDurationSeconds: 0.5,
      },
    ]);
  });

  it('keeps errorsTotal across a success and lastSuccessAt across a failure', () => {
    const state = new CollectorState();
    state.recordFailure('local', 'cli', 'boom', 0.1);
    state.recordSuccess('local', 'cli', T0, 0.2);
    expect(state.listSourceStatuses()[0]).toMatchObject({
      up: true,
      lastSuccessAt: T0,
      lastError: null,
      errorsTotal: 1,
      lastPollDurationSeconds: 0.2,
    });
    state.recordFailure('local', 'cli', 'again', 0.3);
    expect(state.listSourceStatuses()[0]).toMatchObject({
      up: false,
      lastSuccessAt: T0,
      lastError: 'again',
      errorsTotal: 2,
    });
  });

  it('sorts source statuses by runtime then source', () => {
    const state = new CollectorState();
    state.recordSuccess('local', 'stats', T0, 0);
    state.recordSuccess('local', 'cli', T0, 0);
    state.recordSuccess('a-remote', 'cli', T0, 0);
    expect(
      state.listSourceStatuses().map((s) => `${s.runtime}/${s.source}`),
    ).toEqual(['a-remote/cli', 'local/cli', 'local/stats']);
  });
});
