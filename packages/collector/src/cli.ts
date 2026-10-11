#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { AgentTracker } from './agents/tracker.js';
import { defaultConfigPath, loadConfig, type Config } from './config.js';
import { defaultExec } from './orca/run-orca.js';
import { pollOnce, type PollerDeps } from './poller.js';
import { startCollector } from './serve.js';
import { CollectorState } from './state.js';
import { buildSummary, formatSummary } from './summary.js';

const USAGE = 'Usage: orca-metrics <serve|summary> [--config <path>] [--json]';
const LOCAL_RUNTIME = 'local';

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      config: { type: 'string' },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  const command = positionals[0];
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  if (command !== 'serve' && command !== 'summary') {
    console.error(
      command === undefined ? USAGE : `unknown command: ${command}\n${USAGE}`,
    );
    return 2;
  }

  const config = loadConfig(values.config ?? defaultConfigPath());
  const state = new CollectorState();
  const log = (message: string): void =>
    console.error(`${new Date().toISOString()} ${message}`);
  const pollerDeps: PollerDeps = {
    state,
    agents: new AgentTracker({ staleAfterMs: config.pollIntervalSec * 3000 }),
    exec: defaultExec,
    orcaBin: config.orcaBin,
    runtime: LOCAL_RUNTIME,
    now: Date.now,
    log,
  };
  if (command === 'serve') return serve(config, pollerDeps);

  const result = await pollOnce(pollerDeps);
  const summary = buildSummary(state, Date.now());
  console.log(
    values.json ? JSON.stringify(summary, null, 2) : formatSummary(summary),
  );
  return result.ok ? 0 : 1;
}

async function serve(config: Config, deps: PollerDeps): Promise<number> {
  const { stop } = await startCollector({ config, deps });
  deps.log(`listening on http://${config.host}:${config.port}`);

  await new Promise<void>((resolve) => {
    process.once('SIGINT', () => resolve());
    process.once('SIGTERM', () => resolve());
  });
  deps.log('shutting down');
  await stop();
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  },
);
