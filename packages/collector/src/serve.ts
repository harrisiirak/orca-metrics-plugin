import type { AddressInfo } from 'node:net'
import type { Config } from './config.js'
import { IngestStats } from './ingest.js'
import { startPolling, type PollerDeps } from './poller.js'
import { createMetricsServer } from './server.js'

export type StartCollectorResult = {
  address: AddressInfo
  stop: () => Promise<void>
}

/**
 * Binds the metrics server first; only starts polling once the listen succeeds.
 * Why: starting the poller before a successful listen leaves its timer chain
 * alive after `listen` rejects (e.g. EADDRINUSE), so the process never exits.
 */
export async function startCollector(opts: {
  config: Config
  deps: PollerDeps
}): Promise<StartCollectorResult> {
  const { config, deps } = opts
  const server = createMetricsServer({
    state: deps.state,
    agents: deps.agents,
    plugin: new IngestStats(),
    runtime: deps.runtime,
    now: deps.now
  })

  const address = await new Promise<AddressInfo>((resolve, reject) => {
    const onError = (error: unknown): void => reject(error)
    server.once('error', onError)
    server.listen(config.port, config.host, () => {
      server.removeListener('error', onError)
      resolve(server.address() as AddressInfo)
    })
  })

  const stopPolling = startPolling(deps, config.pollIntervalSec * 1000)

  return {
    address,
    stop: async () => {
      await stopPolling()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }
}
