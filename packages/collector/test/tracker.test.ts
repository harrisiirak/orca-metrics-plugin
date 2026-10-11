import { describe, expect, it } from 'vitest';
import {
  AgentTracker,
  type AgentObservationInput,
} from '../src/agents/tracker.js';

const T0 = 1_790_000_000_000;

const obs = (
  overrides: Partial<AgentObservationInput> = {},
): AgentObservationInput => ({
  runtime: 'local',
  paneKey: 'p1',
  state: 'working',
  at: T0,
  source: 'poll',
  worktreeId: 'w1',
  project: 'alpha',
  agentType: 'claude',
  ...overrides,
});

const labels = {
  runtime: 'local',
  project: 'alpha',
  worktree: 'w1',
  agentType: 'claude',
};

describe('AgentTracker', () => {
  it('accrues the current state up to now', () => {
    const tracker = new AgentTracker();
    tracker.observe(obs());
    expect(tracker.stats(T0 + 10_000)).toEqual({
      seconds: [{ ...labels, state: 'working', seconds: 10 }],
      transitions: [],
    });
  });

  it('closes the interval and counts a transition on state change', () => {
    const tracker = new AgentTracker();
    tracker.observe(obs());
    tracker.observe(
      obs({ state: 'waiting', at: T0 + 5_000, source: 'plugin' }),
    );
    const stats = tracker.stats(T0 + 8_000);
    expect(stats.seconds).toEqual([
      { ...labels, state: 'working', seconds: 5 },
      { ...labels, state: 'waiting', seconds: 3 },
    ]);
    expect(stats.transitions).toEqual([
      {
        runtime: 'local',
        agentType: 'claude',
        from: 'working',
        to: 'waiting',
        count: 1,
      },
    ]);
  });

  it('ignores observations older than the current state', () => {
    const tracker = new AgentTracker();
    tracker.observe(obs());
    tracker.observe(obs({ state: 'waiting', at: T0 + 5_000 }));
    tracker.observe(
      obs({ state: 'working', at: T0 + 2_000, source: 'plugin' }),
    );
    const stats = tracker.stats(T0 + 6_000);
    expect(stats.transitions).toHaveLength(1);
    expect(stats.seconds.find((s) => s.state === 'waiting')?.seconds).toBe(1);
  });

  it('ignores a state change older than the latest observation', () => {
    const tracker = new AgentTracker();
    tracker.observe(obs({ state: 'working', at: T0 }));
    tracker.observe(obs({ state: 'working', at: T0 + 10_000 }));
    tracker.observe(
      obs({ state: 'waiting', at: T0 + 5_000, source: 'plugin' }),
    );
    const stats = tracker.stats(T0 + 12_000);
    expect(stats.seconds).toEqual([
      { ...labels, state: 'working', seconds: 12 },
    ]);
    expect(stats.transitions).toEqual([]);
  });

  it('keeps time reported under earlier labels when metadata fills in', () => {
    const tracker = new AgentTracker();
    tracker.observe(obs({ source: 'plugin', project: null, agentType: null }));
    tracker.observe(obs({ at: T0 + 1_000 }));
    expect(tracker.stats(T0 + 4_000).seconds).toEqual([
      {
        runtime: 'local',
        project: 'unknown',
        worktree: 'w1',
        agentType: 'unknown',
        state: 'working',
        seconds: 1,
      },
      { ...labels, state: 'working', seconds: 3 },
    ]);
  });

  it('never decreases a reported counter when a late event arrives', () => {
    const tracker = new AgentTracker();
    tracker.observe(obs());
    expect(tracker.stats(T0 + 10_000).seconds[0]?.seconds).toBe(10);
    tracker.observe(
      obs({ state: 'waiting', at: T0 + 5_000, source: 'plugin' }),
    );
    const stats = tracker.stats(T0 + 12_000);
    expect(stats.seconds).toEqual([
      { ...labels, state: 'working', seconds: 10 },
      { ...labels, state: 'waiting', seconds: 2 },
    ]);
  });

  it('stops accruing a pane nobody has seen for staleAfterMs', () => {
    const tracker = new AgentTracker({ staleAfterMs: 5_000 });
    tracker.observe(obs());
    expect(tracker.stats(T0 + 60_000).seconds[0]?.seconds).toBe(5);
  });

  it('evicts silent panes but keeps their seconds', () => {
    const tracker = new AgentTracker({
      staleAfterMs: 5_000,
      evictAfterMs: 20_000,
    });
    tracker.observe(obs());
    expect(tracker.stats(T0 + 30_000).seconds).toEqual([
      { ...labels, state: 'working', seconds: 5 },
    ]);
    tracker.observe(obs({ at: T0 + 40_000 }));
    expect(tracker.stats(T0 + 41_000).seconds).toEqual([
      { ...labels, state: 'working', seconds: 6 },
    ]);
  });

  it('keeps panes from different runtimes apart', () => {
    const tracker = new AgentTracker();
    tracker.observe(obs());
    tracker.observe(obs({ runtime: 'remote', state: 'waiting' }));
    const stats = tracker.stats(T0 + 1_000);
    expect(stats.transitions).toEqual([]);
    expect(stats.seconds.map((s) => `${s.runtime}/${s.state}`)).toEqual([
      'local/working',
      'remote/waiting',
    ]);
  });

  it('does not credit a stale gap to the old state on a delayed transition', () => {
    const tracker = new AgentTracker({ staleAfterMs: 5_000 });
    tracker.observe(obs());
    tracker.observe(obs({ state: 'waiting', at: T0 + 100_000 }));
    const stats = tracker.stats(T0 + 101_000);
    expect(stats.seconds).toEqual([
      { ...labels, state: 'working', seconds: 5 },
      { ...labels, state: 'waiting', seconds: 1 },
    ]);
    expect(stats.transitions).toEqual([
      {
        runtime: 'local',
        agentType: 'claude',
        from: 'working',
        to: 'waiting',
        count: 1,
      },
    ]);
  });

  it('does not credit a stale gap when a pane reappears in the same state', () => {
    const tracker = new AgentTracker({ staleAfterMs: 5_000 });
    tracker.observe(obs());
    tracker.observe(obs({ at: T0 + 100_000 }));
    const stats = tracker.stats(T0 + 101_000);
    expect(stats.seconds).toEqual([
      { ...labels, state: 'working', seconds: 6 },
    ]);
    expect(stats.transitions).toEqual([]);
  });

  it('clamps future observations to now', () => {
    const tracker = new AgentTracker({ now: () => T0 });
    tracker.observe(obs({ state: 'working', at: T0 + 1_000_000_000 }));
    tracker.observe(obs({ state: 'waiting', at: T0, source: 'plugin' }));
    const stats = tracker.stats(T0 + 1_000);
    expect(stats.transitions).toEqual([
      {
        runtime: 'local',
        agentType: 'claude',
        from: 'working',
        to: 'waiting',
        count: 1,
      },
    ]);
  });

  it('never removes an already-reported series when labels fill in', () => {
    const tracker = new AgentTracker();
    tracker.observe(obs({ project: null }));
    expect(tracker.stats(T0 + 2_000).seconds[0]?.seconds).toBe(2);
    tracker.observe(obs({ at: T0 + 2_000, project: 'alpha' }));
    const stats = tracker.stats(T0 + 4_000);
    expect(stats.seconds).toEqual([
      {
        runtime: 'local',
        project: 'unknown',
        worktree: 'w1',
        agentType: 'claude',
        state: 'working',
        seconds: 2,
      },
      { ...labels, state: 'working', seconds: 2 },
    ]);
  });
});
