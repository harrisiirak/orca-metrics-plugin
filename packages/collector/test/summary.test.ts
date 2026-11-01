import { describe, expect, it } from 'vitest';
import { CollectorState } from '../src/state.js';
import { buildSummary, formatDuration, formatSummary } from '../src/summary.js';
import type { WorktreeState } from '../src/types.js';

const T0 = 1_790_000_000_000;
const NOW = T0 + 2 * 86_400_000 + 3_600_000;

const wt = (
  id: string,
  overrides: Partial<WorktreeState> = {},
): WorktreeState => ({
  id,
  hostId: 'local',
  project: 'alpha',
  branch: id,
  path: `/w/${id}`,
  isArchived: false,
  isMain: false,
  workspaceStatus: 'in-progress',
  createdAt: T0,
  lastActivityAt: NOW - 300_000,
  hasPR: false,
  liveTerminals: 0,
  lastOutputAt: null,
  ...overrides,
});

function seeded(): CollectorState {
  const state = new CollectorState();
  state.setSnapshot('local', {
    takenAt: NOW,
    observedAt: NOW,
    truncated: false,
    projects: [{ id: 'p1', name: 'alpha', repoIds: ['r1'], createdAt: T0 }],
    worktrees: [
      wt('zeta', { hasPR: true }),
      wt('feature-a', { createdAt: null }),
      wt('old', { isArchived: true }),
    ],
    agents: [],
  });
  state.recordSuccess('local', 'cli', NOW, 0.2);
  return state;
}

describe('formatDuration', () => {
  it.each([
    [null, '—'],
    [45, '45s'],
    [720, '12m'],
    [3 * 3600 + 5 * 60, '3h 5m'],
    [2 * 86_400 + 4 * 3600, '2d 4h'],
  ])('formats %s as %s', (input, expected) => {
    expect(formatDuration(input)).toBe(expected);
  });
});

describe('buildSummary', () => {
  it('summarises current state with sorted active workspaces', () => {
    expect(buildSummary(seeded(), NOW)).toEqual({
      generatedAt: NOW,
      sources: [
        {
          runtime: 'local',
          source: 'cli',
          up: true,
          lastSuccessAt: NOW,
          lastError: null,
          errorsTotal: 0,
          lastPollDurationSeconds: 0.2,
        },
      ],
      projects: 1,
      workspaces: { active: 2, archived: 1, withPR: 1 },
      activeWorkspaces: [
        {
          runtime: 'local',
          project: 'alpha',
          branch: 'feature-a',
          ageSeconds: null,
          idleSeconds: 300,
          status: 'in-progress',
          hasPR: false,
        },
        {
          runtime: 'local',
          project: 'alpha',
          branch: 'zeta',
          ageSeconds: 176_400,
          idleSeconds: 300,
          status: 'in-progress',
          hasPR: true,
        },
      ],
    });
  });
});

describe('formatSummary', () => {
  it('renders a readable report', () => {
    const text = formatSummary(buildSummary(seeded(), NOW));
    expect(text).toContain('local/cli: up');
    expect(text).toContain('Projects: 1');
    expect(text).toContain(
      'Workspaces: 2 active, 1 archived, 1 with a linked PR',
    );
    expect(text).toMatch(/alpha\s+zeta\s+2d 1h\s+5m\s+in-progress\s+yes/);
    expect(text).toMatch(/alpha\s+feature-a\s+—\s+5m\s+in-progress\s+no/);
  });

  it('shows the last error for a down source', () => {
    const state = seeded();
    state.recordFailure('local', 'cli', 'Orca is not running', 0.1);
    expect(formatSummary(buildSummary(state, NOW))).toContain(
      'local/cli: DOWN — Orca is not running',
    );
  });
});
