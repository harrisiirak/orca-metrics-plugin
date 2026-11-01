export type ProjectState = {
  id: string;
  name: string;
  repoIds: string[];
  createdAt: number | null;
};

/** A workspace: an Orca worktree, the project's main checkout included. Timestamps are epoch milliseconds. */
export type WorktreeState = {
  id: string;
  /** Orca host the workspace lives on; 'local' for this machine. */
  hostId: string;
  project: string;
  branch: string;
  path: string;
  isArchived: boolean;
  /** True for the project's main checkout rather than an Orca-created worktree. */
  isMain: boolean;
  workspaceStatus: string | null;
  createdAt: number | null;
  lastActivityAt: number | null;
  hasPR: boolean;
  liveTerminals: number;
  lastOutputAt: number | null;
};

export type Snapshot = {
  takenAt: number;
  /** When the poll that produced this snapshot started, before the CLI calls (epoch ms). */
  observedAt: number;
  /** True when `orca worktree ps` hit its row limit; absent rows are not evidence of removal. */
  truncated: boolean;
  projects: ProjectState[];
  worktrees: WorktreeState[];
  /** Agent panes from every worktree row, main worktrees included. */
  agents: AgentPane[];
};

/** One agent pane as reported by `orca worktree ps`. User content (prompts, replies) is never kept. */
export type AgentPane = {
  paneKey: string;
  parentPaneKey: string | null;
  state: string;
  agentType: string | null;
  worktreeId: string;
  project: string;
};

export type SourceStatus = {
  runtime: string;
  source: string;
  up: boolean;
  lastSuccessAt: number | null;
  lastError: string | null;
  /** Failed polls since the collector started; in-memory, resets on restart. */
  errorsTotal: number;
  lastPollDurationSeconds: number | null;
};

/** A directory found at `<workspace root>/<project>/<name>`. `mtimeMs` is epoch milliseconds. */
export type WorkspaceDir = {
  path: string;
  project: string;
  mtimeMs: number;
};

/** A leftover worktree: a directory Orca does not list, or an Orca workspace whose directory is gone. */
export type Orphan = {
  kind: 'untracked_dir' | 'missing_dir';
  project: string;
  path: string;
};

/** One filesystem sample of the local runtime. `bytes` is null for `missing_dir` leftovers and for leftovers that cannot be read. */
export type FilesystemSample = {
  takenAt: number;
  orphans: (Orphan & { bytes: number | null })[];
  workspaceSizes: { worktreeId: string; project: string; bytes: number }[];
  /** When the sample that last compared the disk with the snapshot ran (ms); null if it never has. */
  orphansCheckedAt: number | null;
};
