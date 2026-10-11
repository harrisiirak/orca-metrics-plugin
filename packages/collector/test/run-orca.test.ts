import { describe, expect, it } from 'vitest';
import {
  defaultExec,
  OrcaCliError,
  runOrcaJson,
  type ExecFn,
} from '../src/orca/run-orca.js';
import { envelope, errorEnvelope } from './fixtures.js';

const execReturning =
  (stdout: string, exitCode = 0, stderr = ''): ExecFn =>
  async () => ({ stdout, stderr, exitCode });

describe('runOrcaJson', () => {
  it('appends --json and returns the result payload', async () => {
    const calls: string[][] = [];
    const exec: ExecFn = async (_file, args) => {
      calls.push(args);
      return { stdout: envelope({ projects: [] }), stderr: '', exitCode: 0 };
    };
    await expect(
      runOrcaJson(exec, 'orca', ['project', 'list']),
    ).resolves.toEqual({ projects: [] });
    expect(calls).toEqual([['project', 'list', '--json']]);
  });

  it('throws OrcaCliError with the orca error code for ok:false', async () => {
    const exec = execReturning(
      errorEnvelope('runtime_unavailable', 'Orca is not running'),
      1,
    );
    await expect(
      runOrcaJson(exec, 'orca', ['worktree', 'ps']),
    ).rejects.toMatchObject({
      name: 'OrcaCliError',
      code: 'runtime_unavailable',
      message: 'Orca is not running',
    });
  });

  it('throws bad_output for non-JSON stdout', async () => {
    const error = await runOrcaJson(
      execReturning('Segmentation fault', 139),
      'orca',
      ['x'],
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OrcaCliError);
    expect((error as OrcaCliError).code).toBe('bad_output');
  });

  it('includes the first non-empty stderr line in the non-JSON error message', async () => {
    const exec = execReturning('', 1, 'boom: cannot connect\nmore');
    await expect(runOrcaJson(exec, 'orca', ['x'])).rejects.toMatchObject({
      code: 'bad_output',
      message: 'orca x exited 1 with non-JSON output: boom: cannot connect',
    });
  });

  it('throws bad_output for JSON that is not an envelope', async () => {
    await expect(
      runOrcaJson(execReturning('[1,2]'), 'orca', ['x']),
    ).rejects.toMatchObject({
      code: 'bad_output',
    });
  });
});

describe('defaultExec', () => {
  it('reports spawn_failed when the binary does not exist', async () => {
    await expect(
      defaultExec('/nonexistent/orca-binary', ['--json'], { timeoutMs: 5_000 }),
    ).rejects.toMatchObject({ code: 'spawn_failed' });
  });

  it('resolves with the exit code for a failing command', async () => {
    await expect(
      defaultExec('node', ['-e', 'process.exit(3)'], { timeoutMs: 5_000 }),
    ).resolves.toEqual({
      stdout: '',
      stderr: '',
      exitCode: 3,
    });
  });

  it('rejects with timeout when the command runs too long', async () => {
    await expect(
      defaultExec('node', ['-e', 'setTimeout(() => {}, 10000)'], {
        timeoutMs: 200,
      }),
    ).rejects.toMatchObject({ code: 'timeout' });
  });
});
