import { accessSync, constants, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { parse, YAMLParseError } from 'yaml';
import { z } from 'zod';

export type Config = {
  host: string;
  port: number;
  pollIntervalSec: number;
  orcaBin: string;
  /** Orca's workspace root (`<root>/<project>/<name>`); absolute, `~` already expanded. */
  workspacesDir: string;
  diskIntervalSec: number;
};

const DEFAULT_WORKSPACES_DIR = '~/orca/workspaces';

// Strict so a typo like `prot:` fails loudly instead of silently using the default.
const configFileSchema = z
  .object({
    host: z.string().min(1).optional(),
    port: z.number().int().min(1).max(65_535).optional(),
    pollIntervalSec: z.number().int().min(5).optional(),
    orcaBin: z.string().min(1).optional(),
    workspacesDir: z
      .string()
      .refine(
        (p) => p.startsWith('/') || p === '~' || p.startsWith('~/'),
        'must be absolute or start with ~/',
      )
      .optional(),
    diskIntervalSec: z.number().int().min(60).optional(),
  })
  .strict();

export function defaultConfigPath(
  env: Record<string, string | undefined> = process.env,
): string {
  return join(
    env.XDG_CONFIG_HOME ?? join(homedir(), '.config'),
    'orca-metrics',
    'config.yaml',
  );
}

export function loadConfig(
  path: string,
  env: Record<string, string | undefined> = process.env,
): Config {
  let raw: unknown = {};
  try {
    raw = parse(readFileSync(path, 'utf8')) ?? {};
  } catch (error) {
    if (isMissingFile(error)) {
      // fall through with defaults
    } else if (error instanceof YAMLParseError) {
      throw new Error(`invalid config ${path}: ${error.message}`, {
        cause: error,
      });
    } else {
      throw error;
    }
  }
  const parsed = configFileSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map(
      (i) => `${i.path.join('.') || '(root)'}: ${i.message}`,
    );
    throw new Error(`invalid config ${path}: ${issues.join('; ')}`);
  }
  const file = parsed.data;
  return {
    host: file.host ?? '127.0.0.1',
    port: file.port ?? 9464,
    pollIntervalSec: file.pollIntervalSec ?? 30,
    // The Debian package installs the CLI as `orca-ide`, other installs as `orca`, and
    // `orca-ide` is preferred because a bare `orca` can be the GNOME screen reader.
    orcaBin: file.orcaBin ?? (env.ORCA_METRICS_ORCA_BIN || defaultOrcaBin(env)),
    workspacesDir: expandHome(file.workspacesDir ?? DEFAULT_WORKSPACES_DIR),
    diskIntervalSec: file.diskIntervalSec ?? 900,
  };
}

/**
 * Returns `orca-ide` when a PATH directory in `env` holds an executable file
 * of that name, otherwise `orca`.
 */
export function defaultOrcaBin(
  env: Record<string, string | undefined> = process.env,
): string {
  for (const entry of (env.PATH ?? '').split(delimiter)) {
    // An empty entry means the current directory, which is not what we want here.
    if (entry === '') continue;
    if (isExecutableFile(join(entry, 'orca-ide'))) return 'orca-ide';
  }
  return 'orca';
}

// statSync follows symlinks, so a symlink to an executable counts as one.
function isExecutableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Expands a leading `~` to the home directory; other paths are returned unchanged. */
export function expandHome(path: string, home: string = homedir()): string {
  if (path === '~') return home;
  if (path.startsWith('~/')) return join(home, path.slice(2));
  return path;
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}
