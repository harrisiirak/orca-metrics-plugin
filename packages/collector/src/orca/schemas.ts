import { z } from 'zod';

// Zod objects strip unknown keys, so new orca fields never break parsing;
// only fields the collector depends on are required.
export const cliEnvelopeSchema = z.object({
  ok: z.boolean(),
  result: z.unknown().optional(),
  error: z
    .object({ code: z.string().optional(), message: z.string().optional() })
    .optional(),
});

export const cliProjectSchema = z.object({
  id: z.string().min(1),
  displayName: z.string(),
  sourceRepoIds: z.array(z.string()).default([]),
  createdAt: z.number().nullable().optional(),
});

export const projectListResultSchema = z.object({
  projects: z.array(cliProjectSchema),
});

// Only these fields are declared, so zod drops prompt/lastAssistantMessage/taskTitle/displayName.
export const cliAgentSchema = z.object({
  paneKey: z.string().min(1),
  parentPaneKey: z.string().nullable().optional(),
  state: z.string().min(1),
  agentType: z.string().nullable().optional(),
});

/** Host id Orca reports for workspaces on the machine running the collector. */
export const LOCAL_HOST_ID = 'local';

export const cliWorktreeSchema = z.object({
  worktreeId: z.string().min(1),
  repoId: z.string(),
  // Rows from older Orca versions carry no host id and are local.
  hostId: z.string().default(LOCAL_HOST_ID),
  repo: z.string().optional(),
  path: z.string(),
  branch: z.string().nullable().optional(),
  isArchived: z.boolean().default(false),
  isMainWorktree: z.boolean().default(false),
  workspaceStatus: z.string().nullable().optional(),
  createdAt: z.number().nullable().optional(),
  lastActivityAt: z.number().nullable().optional(),
  linkedPR: z.unknown().optional(),
  // Each entry is validated individually in normalize.ts, so one malformed agent doesn't
  // fail the whole poll.
  agents: z.array(z.unknown()).default([]),
  liveTerminalCount: z.number().int().nonnegative().default(0),
  lastOutputAt: z.number().nullable().optional(),
});

export const worktreePsResultSchema = z.object({
  worktrees: z.array(cliWorktreeSchema),
  truncated: z.boolean().default(false),
});
