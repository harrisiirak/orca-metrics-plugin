import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createMetricsServer } from '../src/server.js'
import { CollectorState } from '../src/state.js'

let server: Server
let base: string

beforeEach(async () => {
  const state = new CollectorState()
  state.recordSuccess('local', 'cli', 1_790_000_000_000, 0.2)
  server = createMetricsServer({ state, now: () => 1_790_000_000_000 })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

describe('metrics server', () => {
  it('serves Prometheus text on /metrics', async () => {
    const res = await fetch(`${base}/metrics`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/plain; version=0.0.4; charset=utf-8')
    expect(await res.text()).toContain('orca_collector_source_up{runtime="local",source="cli"} 1')
  })

  it('serves the JSON summary on /api/summary', async () => {
    const res = await fetch(`${base}/api/summary`)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ projects: 0, workspaces: { active: 0 } })
  })

  it('answers /healthz, 404 for unknown paths and 405 for non-GET', async () => {
    expect((await fetch(`${base}/healthz`)).status).toBe(200)
    expect((await fetch(`${base}/nope`)).status).toBe(404)
    expect((await fetch(`${base}/metrics`, { method: 'POST' })).status).toBe(405)
  })
})
