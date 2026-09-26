import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parse, YAMLParseError } from 'yaml'
import { z } from 'zod'

export type Config = {
  host: string
  port: number
  pollIntervalSec: number
  orcaBin: string
}

// Why: strict so a typo like `prot:` fails loudly instead of silently using the default.
const configFileSchema = z
  .object({
    host: z.string().min(1).optional(),
    port: z.number().int().min(1).max(65_535).optional(),
    pollIntervalSec: z.number().int().min(5).optional(),
    orcaBin: z.string().min(1).optional()
  })
  .strict()

export function defaultConfigPath(env: Record<string, string | undefined> = process.env): string {
  return join(env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'orca-metrics', 'config.yaml')
}

export function loadConfig(path: string): Config {
  let raw: unknown = {}
  try {
    raw = parse(readFileSync(path, 'utf8')) ?? {}
  } catch (error) {
    if (isMissingFile(error)) {
      // fall through with defaults
    } else if (error instanceof YAMLParseError) {
      throw new Error(`invalid config ${path}: ${error.message}`)
    } else {
      throw error
    }
  }
  const parsed = configFileSchema.safeParse(raw)
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
    throw new Error(`invalid config ${path}: ${issues.join('; ')}`)
  }
  const file = parsed.data
  return {
    host: file.host ?? '127.0.0.1',
    port: file.port ?? 9464,
    pollIntervalSec: file.pollIntervalSec ?? 30,
    orcaBin: file.orcaBin ?? 'orca'
  }
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}
