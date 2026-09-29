export type ProjectState = {
  id: string
  name: string
  repoIds: string[]
  createdAt: number | null
}

/** A workspace: a non-main Orca worktree. Timestamps are epoch milliseconds. */
export type WorktreeState = {
  id: string
  project: string
  branch: string
  path: string
  isArchived: boolean
  workspaceStatus: string | null
  createdAt: number | null
  lastActivityAt: number | null
  hasPR: boolean
  liveTerminals: number
  lastOutputAt: number | null
}

export type Snapshot = {
  takenAt: number
  /** True when `orca worktree ps` hit its row limit; absent rows are not evidence of removal. */
  truncated: boolean
  projects: ProjectState[]
  worktrees: WorktreeState[]
  /** Agent panes from every worktree row, main worktrees included. */
  agents: AgentPane[]
}

/** One agent pane as reported by `orca worktree ps`. User content (prompts, replies) is never kept. */
export type AgentPane = {
  paneKey: string
  parentPaneKey: string | null
  state: string
  agentType: string | null
  worktreeId: string
  project: string
}

export type SourceStatus = {
  runtime: string
  source: string
  up: boolean
  lastSuccessAt: number | null
  lastError: string | null
  /** Failed polls since the collector started; in-memory, resets on restart. */
  errorsTotal: number
  lastPollDurationSeconds: number | null
}
