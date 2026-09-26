import { createServer, type Server, type ServerResponse } from 'node:http'
import { buildMetricFamilies } from './metrics/families.js'
import { renderPrometheus } from './metrics/prometheus.js'
import type { CollectorState } from './state.js'
import { buildSummary } from './summary.js'

const PROMETHEUS_CONTENT_TYPE = 'text/plain; version=0.0.4; charset=utf-8'

export function createMetricsServer(deps: { state: CollectorState; now: () => number }): Server {
  return createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname
    if (req.method !== 'GET') {
      send(res, 405, 'text/plain', 'method not allowed\n')
      return
    }
    try {
      if (path === '/metrics') {
        send(res, 200, PROMETHEUS_CONTENT_TYPE, renderPrometheus(buildMetricFamilies(deps.state)))
      } else if (path === '/api/summary') {
        send(res, 200, 'application/json', JSON.stringify(buildSummary(deps.state, deps.now())))
      } else if (path === '/healthz') {
        send(res, 200, 'text/plain', 'ok\n')
      } else {
        send(res, 404, 'text/plain', 'not found\n')
      }
    } catch (error) {
      send(res, 500, 'text/plain', `internal error: ${error instanceof Error ? error.message : String(error)}\n`)
    }
  })
}

function send(res: ServerResponse, status: number, contentType: string, body: string): void {
  res.writeHead(status, { 'content-type': contentType }).end(body)
}
