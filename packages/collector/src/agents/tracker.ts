export type AgentSource = 'poll' | 'plugin';

export type AgentObservationInput = {
  runtime: string;
  paneKey: string;
  state: string;
  at: number;
  source: AgentSource;
  worktreeId?: string | null;
  project?: string | null;
  agentType?: string | null;
};

export type AgentSecondsSample = {
  runtime: string;
  project: string;
  worktree: string;
  agentType: string;
  state: string;
  seconds: number;
};

export type AgentTransitionSample = {
  runtime: string;
  agentType: string;
  from: string;
  to: string;
  count: number;
};

export type AgentStats = {
  seconds: AgentSecondsSample[];
  transitions: AgentTransitionSample[];
};

export type AgentTrackerOptions = {
  /** Count a pane's current state only up to this long after any source last saw it. */
  staleAfterMs?: number;
  /** Forget a pane this long after any source last saw it; its seconds are kept. */
  evictAfterMs?: number;
  /** Clock used to clamp future-dated observations; defaults to Date.now. */
  now?: () => number;
};

type SecondsLabels = Omit<AgentSecondsSample, 'seconds'>;

type Pane = {
  runtime: string;
  state: string;
  since: number;
  lastSeenAt: number;
  /** Latest instant already included in reported seconds; intervals never close before it. */
  reportedUntil: number;
  worktreeId: string | null;
  project: string | null;
  agentType: string | null;
};

const UNKNOWN = 'unknown';

export const AGENT_STATES = ['working', 'blocked', 'waiting', 'done'] as const;

/** Maps an arbitrary reported state to a known label, so unrecognized states don't fragment metrics. */
export function normalizeAgentState(state: string): string {
  return (AGENT_STATES as readonly string[]).includes(state) ? state : UNKNOWN;
}

/** In-memory time-in-state accounting for agent panes, fed by the poller and the plugin. */
export class AgentTracker {
  private readonly panes = new Map<string, Pane>();
  private readonly closedSeconds = new Map<string, AgentSecondsSample>();
  private readonly transitionCounts = new Map<string, AgentTransitionSample>();
  private readonly staleAfterMs: number;
  private readonly evictAfterMs: number;
  private readonly now: () => number;

  constructor(options: AgentTrackerOptions = {}) {
    this.staleAfterMs = options.staleAfterMs ?? 90_000;
    this.evictAfterMs = options.evictAfterMs ?? 600_000;
    this.now = options.now ?? Date.now;
  }

  observe(rawInput: AgentObservationInput): void {
    // A future-dated observation (clock skew, corrupt payload) must not freeze a pane's
    // accounting at a timestamp stats(now) can never reach.
    const input = { ...rawInput, at: Math.min(rawInput.at, this.now()) };
    const key = `${input.runtime}\u0000${input.paneKey}`;
    const pane = this.panes.get(key);
    if (!pane) {
      this.panes.set(key, {
        runtime: input.runtime,
        state: input.state,
        since: input.at,
        lastSeenAt: input.at,
        reportedUntil: input.at,
        worktreeId: input.worktreeId ?? null,
        project: input.project ?? null,
        agentType: input.agentType ?? null,
      });
      return;
    }
    // A state change older than the latest observation is already contradicted by newer
    // evidence (e.g. a delayed plugin event arriving after a later poll); drop it entirely rather
    // than rewriting history. Same-state older observations may still fill metadata.
    if (input.at < pane.lastSeenAt && input.state !== pane.state) return;

    const filledWorktreeId = input.worktreeId ?? pane.worktreeId;
    const filledProject = input.project ?? pane.project;
    const filledAgentType = input.agentType ?? pane.agentType;
    const labelsChanged =
      filledWorktreeId !== pane.worktreeId ||
      filledProject !== pane.project ||
      filledAgentType !== pane.agentType;
    const stateChanged = input.state !== pane.state;

    // A gap longer than staleAfterMs must not credit the old state for the whole gap.
    const staleAt = pane.lastSeenAt + this.staleAfterMs;
    if (input.at > staleAt) {
      const closeAt = Math.max(pane.reportedUntil, staleAt);
      this.addClosed(pane, pane.state, (closeAt - pane.since) / 1000);
      pane.since = input.at;
      pane.reportedUntil = input.at;
    } else if (stateChanged || labelsChanged) {
      // Close the interval under the OLD labels before switching to the new ones.
      const at = Math.max(input.at, pane.reportedUntil);
      this.addClosed(pane, pane.state, (at - pane.since) / 1000);
      pane.since = at;
      pane.reportedUntil = at;
    }

    if (stateChanged) {
      const agentType = filledAgentType ?? UNKNOWN;
      this.countTransitionDirect(
        pane.runtime,
        agentType,
        pane.state,
        input.state,
      );
      pane.state = input.state;
    }

    // Apply filled metadata only after any interval closing above used the old labels.
    pane.worktreeId = filledWorktreeId;
    pane.project = filledProject;
    pane.agentType = filledAgentType;

    pane.lastSeenAt = Math.max(pane.lastSeenAt, input.at);
  }

  stats(now: number): AgentStats {
    this.evict(now);
    const seconds = new Map<string, AgentSecondsSample>();
    for (const [key, sample] of this.closedSeconds)
      seconds.set(key, { ...sample });
    for (const pane of this.panes.values()) {
      const until = Math.max(
        pane.reportedUntil,
        Math.min(now, pane.lastSeenAt + this.staleAfterMs),
      );
      pane.reportedUntil = until;
      addSeconds(
        seconds,
        secondsLabels(pane, pane.state),
        (until - pane.since) / 1000,
      );
    }
    return {
      seconds: [...seconds.values()],
      transitions: [...this.transitionCounts.values()].map((t) => ({ ...t })),
    };
  }

  private evict(now: number): void {
    for (const [key, pane] of this.panes) {
      if (now - pane.lastSeenAt <= this.evictAfterMs) continue;
      const until = Math.max(
        pane.reportedUntil,
        pane.lastSeenAt + this.staleAfterMs,
      );
      this.addClosed(pane, pane.state, (until - pane.since) / 1000);
      this.panes.delete(key);
    }
  }

  private addClosed(pane: Pane, state: string, seconds: number): void {
    addSeconds(this.closedSeconds, secondsLabels(pane, state), seconds);
  }

  private countTransitionDirect(
    runtime: string,
    agentType: string,
    from: string,
    to: string,
  ): void {
    const key = JSON.stringify([runtime, agentType, from, to]);
    const existing = this.transitionCounts.get(key);
    if (existing) existing.count += 1;
    else
      this.transitionCounts.set(key, {
        runtime,
        agentType,
        from,
        to,
        count: 1,
      });
  }
}

function secondsLabels(pane: Pane, state: string): SecondsLabels {
  return {
    runtime: pane.runtime,
    project: pane.project ?? UNKNOWN,
    worktree: pane.worktreeId ?? UNKNOWN,
    agentType: pane.agentType ?? UNKNOWN,
    state,
  };
}

function addSeconds(
  map: Map<string, AgentSecondsSample>,
  labels: SecondsLabels,
  seconds: number,
): void {
  const key = JSON.stringify([
    labels.runtime,
    labels.project,
    labels.worktree,
    labels.agentType,
    labels.state,
  ]);
  const existing = map.get(key);
  const delta = Math.max(0, seconds);
  if (existing) existing.seconds += delta;
  else map.set(key, { ...labels, seconds: delta });
}
