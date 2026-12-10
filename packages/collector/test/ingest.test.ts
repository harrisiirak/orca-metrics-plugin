import { describe, expect, it } from 'vitest';
import { AgentTracker } from '../src/agents/tracker.js';
import {
  INGEST_MAX_EVENTS,
  IngestStats,
  ingestBody,
  type IngestDeps,
} from '../src/ingest.js';

const T0 = 1_790_000_000_000;

function setup(): IngestDeps {
  return {
    agents: new AgentTracker(),
    stats: new IngestStats(),
    runtime: 'local',
    now: () => T0,
  };
}

const agentEvent = (payload: Record<string, unknown> = {}) => ({
  name: 'agent.status.changed',
  receivedAt: T0,
  payload: {
    workspaceId: 'r1::/w/a',
    paneKey: 'p1',
    state: 'working',
    receivedAt: T0,
    ...payload,
  },
});

const body = (events: unknown[]) => JSON.stringify({ events });

describe('ingestBody', () => {
  it('applies agent events to the tracker and counts them', () => {
    const deps = setup();
    expect(ingestBody(body([agentEvent()]), deps)).toEqual({
      status: 200,
      body: { accepted: 1, rejected: 0 },
    });
    expect(deps.agents.stats(T0 + 1_000).seconds).toEqual([
      {
        runtime: 'local',
        project: 'unknown',
        worktree: 'r1::/w/a',
        agentType: 'unknown',
        state: 'working',
        seconds: 1,
      },
    ]);
    expect(deps.stats.snapshot()).toEqual({
      eventsTotal: [{ event: 'agent.status.changed', count: 1 }],
      rejectedTotal: 0,
      requestsRejected: [],
      lastEventAt: T0,
    });
  });

  it('uses the combined state and receivedAt even when mainAgent is present', () => {
    const deps = setup();
    ingestBody(
      body([
        agentEvent({
          state: 'working',
          receivedAt: T0,
          mainAgent: { state: 'done', stateStartedAt: T0 - 2_000 },
        }),
      ]),
      deps,
    );
    expect(deps.agents.stats(T0 + 1_000).seconds).toEqual([
      {
        runtime: 'local',
        project: 'unknown',
        worktree: 'r1::/w/a',
        agentType: 'unknown',
        state: 'working',
        seconds: 1,
      },
    ]);
  });

  it('rejects an agent event without a workspaceId', () => {
    const deps = setup();
    const result = ingestBody(
      body([agentEvent({ workspaceId: undefined })]),
      deps,
    );
    expect(result).toEqual({ status: 200, body: { accepted: 0, rejected: 1 } });
  });

  it('counts an agent event with a null workspaceId under the unknown worktree', () => {
    const deps = setup();
    ingestBody(body([agentEvent({ workspaceId: null })]), deps);
    expect(deps.agents.stats(T0 + 1_000).seconds).toEqual([
      expect.objectContaining({ worktree: 'unknown', state: 'working' }),
    ]);
  });

  it('counts workspace events without touching the tracker', () => {
    const deps = setup();
    const result = ingestBody(
      body([
        {
          name: 'workspace.created',
          receivedAt: T0,
          payload: { workspaceId: 'w', path: '/w', branch: 'b' },
        },
        {
          name: 'workspace.removed',
          receivedAt: T0,
          payload: { workspaceId: 'w', path: '/w' },
        },
      ]),
      deps,
    );
    expect(result).toEqual({ status: 200, body: { accepted: 2, rejected: 0 } });
    expect(deps.agents.stats(T0).seconds).toEqual([]);
    expect(deps.stats.snapshot().eventsTotal).toEqual([
      { event: 'workspace.created', count: 1 },
      { event: 'workspace.removed', count: 1 },
    ]);
  });

  it('rejects invalid events but still applies the valid ones', () => {
    const deps = setup();
    const result = ingestBody(
      body([
        agentEvent(),
        { name: 'agent.status.changed', receivedAt: T0, payload: {} },
        { name: 'bogus', payload: {} },
      ]),
      deps,
    );
    expect(result).toEqual({ status: 200, body: { accepted: 1, rejected: 2 } });
    expect(deps.stats.snapshot().rejectedTotal).toBe(2);
  });

  it("maps unknown states to 'unknown'", () => {
    const deps = setup();
    ingestBody(body([agentEvent({ state: 'bogus' })]), deps);
    expect(deps.agents.stats(T0 + 1_000).seconds).toEqual([
      {
        runtime: 'local',
        project: 'unknown',
        worktree: 'r1::/w/a',
        agentType: 'unknown',
        state: 'unknown',
        seconds: 1,
      },
    ]);
  });

  it('answers 400 and counts a malformed request for bodies that are not JSON or lack an events array', () => {
    const deps = setup();
    expect(ingestBody('not json', deps).status).toBe(400);
    expect(ingestBody(JSON.stringify({ nope: [] }), deps).status).toBe(400);
    expect(deps.stats.snapshot().requestsRejected).toEqual([
      { reason: 'malformed', count: 2 },
    ]);
  });

  it('rejects events dated in the future', () => {
    const deps = setup();
    const result = ingestBody(
      body([agentEvent({ receivedAt: T0 + 60_000 })]),
      deps,
    );
    expect(result).toEqual({ status: 200, body: { accepted: 0, rejected: 1 } });
    expect(deps.agents.stats(T0 + 1_000).seconds).toEqual([]);
  });

  it('answers 413 for too many events', () => {
    const events = Array.from({ length: INGEST_MAX_EVENTS + 1 }, () =>
      agentEvent(),
    );
    const deps = setup();
    expect(ingestBody(body(events), deps).status).toBe(413);
    expect(deps.stats.snapshot().requestsRejected).toEqual([
      { reason: 'too_many_events', count: 1 },
    ]);
  });
});
