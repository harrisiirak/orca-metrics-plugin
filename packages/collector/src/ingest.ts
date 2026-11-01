import { z } from 'zod';
import { normalizeAgentState, type AgentTracker } from './agents/tracker.js';

export const INGEST_MAX_BYTES = 1024 * 1024;
export const INGEST_MAX_EVENTS = 1000;
// Allows for clock drift between the agent host and the collector, not for stale replays.
export const INGEST_MAX_CLOCK_SKEW_MS = 5_000;

const worktreeId = z.string().min(1).max(2048);
const path = z
  .string()
  .min(1)
  .max(32 * 1024);

// Copies of Orca's public plugin payload contracts (src/shared/plugins/plugin-events.ts, pluginApi 1).
const agentStatusChangedPayload = z.object({
  worktreeId: worktreeId.nullable(),
  paneKey: z.string().min(1).max(2048),
  state: z.string().min(1).max(256),
  receivedAt: z.number().positive(),
  mainAgent: z
    .object({
      state: z.string().min(1).max(256),
      outcome: z.string().max(256).optional(),
      stateStartedAt: z.number(),
    })
    .optional(),
});
const worktreeCreatedPayload = z.object({
  worktreeId,
  path,
  branch: z.string().max(1024),
});
const worktreeRemovedPayload = z.object({ worktreeId, path });

const pluginEventSchema = z.discriminatedUnion('name', [
  z.object({
    name: z.literal('agent.status.changed'),
    receivedAt: z.number(),
    payload: agentStatusChangedPayload,
  }),
  z.object({
    name: z.literal('worktree.created'),
    receivedAt: z.number(),
    payload: worktreeCreatedPayload,
  }),
  z.object({
    name: z.literal('worktree.removed'),
    receivedAt: z.number(),
    payload: worktreeRemovedPayload,
  }),
]);
type PluginEvent = z.infer<typeof pluginEventSchema>;

const envelopeSchema = z.object({ events: z.array(z.unknown()) });

/** Why a whole /ingest request was refused before any of its events were read. */
export type RequestRejectReason =
  'origin' | 'content_type' | 'too_large' | 'malformed' | 'too_many_events';

export type PluginStats = {
  eventsTotal: { event: string; count: number }[];
  rejectedTotal: number;
  requestsRejected: { reason: RequestRejectReason; count: number }[];
  lastEventAt: number | null;
};

/** Plugin delivery counters; in-memory, reset on collector restart. */
export class IngestStats {
  private readonly eventCounts = new Map<string, number>();
  private rejected = 0;
  private readonly requestRejects = new Map<RequestRejectReason, number>();
  private lastEventAt: number | null = null;

  recordAccepted(event: string, at: number): void {
    this.eventCounts.set(event, (this.eventCounts.get(event) ?? 0) + 1);
    this.lastEventAt = Math.max(this.lastEventAt ?? 0, at);
  }

  recordRejected(count: number): void {
    this.rejected += count;
  }

  recordRequestRejected(reason: RequestRejectReason): void {
    this.requestRejects.set(reason, (this.requestRejects.get(reason) ?? 0) + 1);
  }

  snapshot(): PluginStats {
    return {
      eventsTotal: [...this.eventCounts]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([event, count]) => ({ event, count })),
      rejectedTotal: this.rejected,
      requestsRejected: [...this.requestRejects]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([reason, count]) => ({ reason, count })),
      lastEventAt: this.lastEventAt,
    };
  }
}

export type IngestDeps = {
  agents: AgentTracker;
  stats: IngestStats;
  runtime: string;
  now: () => number;
};

export type IngestResult =
  | { status: 200; body: { accepted: number; rejected: number } }
  | { status: 400 | 413; body: { error: string } };

export function ingestBody(raw: string, deps: IngestDeps): IngestResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    deps.stats.recordRequestRejected('malformed');
    return { status: 400, body: { error: 'body is not JSON' } };
  }
  const envelope = envelopeSchema.safeParse(parsed);
  if (!envelope.success) {
    deps.stats.recordRequestRejected('malformed');
    return { status: 400, body: { error: 'expected {"events": [...]}' } };
  }
  if (envelope.data.events.length > INGEST_MAX_EVENTS) {
    deps.stats.recordRequestRejected('too_many_events');
    return {
      status: 413,
      body: { error: `at most ${INGEST_MAX_EVENTS} events per request` },
    };
  }

  const receivedAt = deps.now();
  let accepted = 0;
  let rejected = 0;
  for (const candidate of envelope.data.events) {
    const event = pluginEventSchema.safeParse(candidate);
    if (!event.success) {
      rejected += 1;
      continue;
    }
    if (isFutureDated(event.data, deps)) {
      rejected += 1;
      continue;
    }
    apply(event.data, deps);
    deps.stats.recordAccepted(event.data.name, receivedAt);
    accepted += 1;
  }
  if (rejected > 0) deps.stats.recordRejected(rejected);
  return { status: 200, body: { accepted, rejected } };
}

// Rejects clearly bogus future timestamps (clock skew, corrupt payloads) so they can't
// freeze a pane's accounting; ordinary poll/plugin race conditions stay within the skew budget.
function isFutureDated(event: PluginEvent, deps: IngestDeps): boolean {
  if (event.name !== 'agent.status.changed') return false;
  return event.payload.receivedAt > deps.now() + INGEST_MAX_CLOCK_SKEW_MS;
}

function apply(event: PluginEvent, deps: IngestDeps): void {
  // The snapshot is the source of truth for worktrees; those events only feed counters.
  if (event.name !== 'agent.status.changed') return;
  const { payload } = event;
  // payload.state is the combined state (working while any child works), the same meaning as
  // `worktree ps` agents[].state. mainAgent.state is a different signal, and mainAgent.stateStartedAt
  // uses the agent host's clock, which can differ from the collector's; never use mainAgent here.
  deps.agents.observe({
    runtime: deps.runtime,
    paneKey: payload.paneKey,
    state: normalizeAgentState(payload.state),
    at: payload.receivedAt,
    source: 'plugin',
    worktreeId: payload.worktreeId,
  });
}
