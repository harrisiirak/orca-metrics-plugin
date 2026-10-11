import { ZodError } from 'zod';
import type { AgentTracker } from './agents/tracker.js';
import { normalizeSnapshot } from './orca/normalize.js';
import { runOrcaJson, type ExecFn } from './orca/run-orca.js';
import type { CollectorState } from './state.js';
import type { Snapshot } from './types.js';

export const CLI_SOURCE = 'cli';
export const WORKTREE_PAGE_LIMIT = 10_000;

export type PollerDeps = {
  state: CollectorState;
  agents: AgentTracker;
  exec: ExecFn;
  orcaBin: string;
  runtime: string;
  now: () => number;
  log: (message: string) => void;
};

export type PollResult =
  { ok: true; snapshot: Snapshot } | { ok: false; error: string };

export async function pollOnce(deps: PollerDeps): Promise<PollResult> {
  const { state, runtime } = deps;
  const startedAt = deps.now();
  try {
    const [projects, ps] = await Promise.all([
      runOrcaJson(deps.exec, deps.orcaBin, ['project', 'list']),
      runOrcaJson(deps.exec, deps.orcaBin, [
        'worktree',
        'ps',
        '--limit',
        String(WORKTREE_PAGE_LIMIT),
      ]),
    ]);
    const finishedAt = deps.now();
    const snapshot = normalizeSnapshot(projects, ps, finishedAt, startedAt);
    state.setSnapshot(runtime, snapshot);
    // startedAt is the instant before the CLI calls, the closest we have to when orca
    // actually observed the pane's state; finishedAt only marks when the collector heard back.
    for (const agent of snapshot.agents) {
      deps.agents.observe({
        runtime,
        paneKey: agent.paneKey,
        state: agent.state,
        at: startedAt,
        source: 'poll',
        worktreeId: agent.worktreeId,
        project: agent.project,
        agentType: agent.agentType,
      });
    }
    state.recordSuccess(
      runtime,
      CLI_SOURCE,
      finishedAt,
      (finishedAt - startedAt) / 1000,
    );
    if (snapshot.truncated) {
      deps.log(
        `[${runtime}] worktree list truncated at ${WORKTREE_PAGE_LIMIT} rows; some workspaces are missing`,
      );
    }
    return { ok: true, snapshot };
  } catch (error) {
    const message = describeError(error);
    // Keep serving the last good snapshot; source_up and last_success expose staleness.
    state.recordFailure(
      runtime,
      CLI_SOURCE,
      message,
      (deps.now() - startedAt) / 1000,
    );
    deps.log(`[${runtime}] poll failed: ${message}`);
    return { ok: false, error: message };
  }
}

/** Polls now and every `intervalMs` after each poll finishes; `onSuccess` runs after each successful poll. */
export function startPolling(
  deps: PollerDeps,
  intervalMs: number,
  onSuccess?: () => void,
): () => Promise<void> {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let inFlight: Promise<void> = Promise.resolve();

  const tick = (): void => {
    inFlight = pollOnce(deps).then((result) => {
      if (stopped) return;
      if (result.ok) onSuccess?.();
      timer = setTimeout(tick, intervalMs);
    });
  };
  tick();

  return async () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    await inFlight;
  };
}

function describeError(error: unknown): string {
  if (error instanceof ZodError) {
    const issues = error.issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ');
    return `unexpected orca output: ${issues}`;
  }
  return error instanceof Error ? error.message : String(error);
}
