import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defaultConfigPath, loadConfig } from '../src/config.js'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orca-metrics-config-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('loadConfig', () => {
  it('returns defaults when the file does not exist', () => {
    expect(loadConfig(join(dir, 'missing.yaml'))).toEqual({
      host: '127.0.0.1',
      port: 9464,
      pollIntervalSec: 30,
      orcaBin: 'orca'
    })
  })

  it('reads overrides', () => {
    const path = join(dir, 'config.yaml')
    writeFileSync(path, 'port: 9999\npollIntervalSec: 60\norcaBin: /opt/orca\n')
    expect(loadConfig(path)).toEqual({ host: '127.0.0.1', port: 9999, pollIntervalSec: 60, orcaBin: '/opt/orca' })
  })

  it('treats an empty file as defaults', () => {
    const path = join(dir, 'config.yaml')
    writeFileSync(path, '')
    expect(loadConfig(path).port).toBe(9464)
  })

  it('rejects unknown keys and invalid values with the file path in the message', () => {
    const path = join(dir, 'config.yaml')
    writeFileSync(path, 'prot: 9999\n')
    expect(() => loadConfig(path)).toThrow(`invalid config ${path}`)
    writeFileSync(path, 'pollIntervalSec: 1\n')
    expect(() => loadConfig(path)).toThrow(/pollIntervalSec/)
  })

  it('names the file in malformed YAML errors', () => {
    const path = join(dir, 'config.yaml')
    writeFileSync(path, 'port: [\n')
    expect(() => loadConfig(path)).toThrow(`invalid config ${path}`)
  })
})

describe('defaultConfigPath', () => {
  it('honours XDG_CONFIG_HOME', () => {
    expect(defaultConfigPath({ XDG_CONFIG_HOME: '/cfg' })).toBe('/cfg/orca-metrics/config.yaml')
  })
})
