import { execFile } from 'node:child_process';
import { cliEnvelopeSchema } from './schemas.js';

export type ExecFn = (
  file: string,
  args: string[],
  opts: { timeoutMs: number },
) => Promise<{ stdout: string; stderr: string; exitCode: number }>;

export class OrcaCliError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'OrcaCliError';
  }
}

const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 20_000;

export const defaultExec: ExecFn = (file, args, { timeoutMs }) =>
  new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { timeout: timeoutMs, maxBuffer: MAX_OUTPUT_BYTES },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ stdout, stderr, exitCode: 0 });
          return;
        }
        if (error.killed) {
          reject(
            new OrcaCliError(
              `${file} timed out after ${timeoutMs}ms`,
              'timeout',
            ),
          );
          return;
        }
        // Orca exits non-zero for ok:false envelopes; the envelope carries the real error.
        if (typeof error.code === 'number') {
          resolve({ stdout, stderr, exitCode: error.code });
          return;
        }
        reject(
          new OrcaCliError(
            `cannot run ${file}: ${error.message}`,
            'spawn_failed',
          ),
        );
      },
    );
  });

export async function runOrcaJson(
  exec: ExecFn,
  orcaBin: string,
  args: string[],
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<unknown> {
  const command = `orca ${args.join(' ')}`;
  const { stdout, stderr, exitCode } = await exec(
    orcaBin,
    [...args, '--json'],
    { timeoutMs },
  );
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    const firstStderrLine = stderr
      .split('\n')
      .find((line) => line.trim() !== '');
    const suffix = firstStderrLine ? `: ${firstStderrLine}` : '';
    throw new OrcaCliError(
      `${command} exited ${exitCode} with non-JSON output${suffix}`,
      'bad_output',
    );
  }
  const envelope = cliEnvelopeSchema.safeParse(parsed);
  if (!envelope.success) {
    throw new OrcaCliError(
      `${command} returned an unexpected envelope`,
      'bad_output',
    );
  }
  if (!envelope.data.ok) {
    throw new OrcaCliError(
      envelope.data.error?.message ?? `${command} failed`,
      envelope.data.error?.code ?? 'orca_error',
    );
  }
  return envelope.data.result;
}
