import type { Snapshot, SourceStatus } from './types.js'

/** Latest known state per runtime. In-memory by design: the metrics backend keeps history. */
export class CollectorState {
  private readonly snapshotsByRuntime = new Map<string, Snapshot>()
  private readonly sourcesByKey = new Map<string, SourceStatus>()

  setSnapshot(runtime: string, snapshot: Snapshot): void {
    this.snapshotsByRuntime.set(runtime, snapshot)
  }

  listSnapshots(): { runtime: string; snapshot: Snapshot }[] {
    return [...this.snapshotsByRuntime]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([runtime, snapshot]) => ({ runtime, snapshot }))
  }

  recordSuccess(runtime: string, source: string, at: number, durationSeconds: number): void {
    const previous = this.source(runtime, source)
    this.sourcesByKey.set(sourceKey(runtime, source), {
      ...previous,
      up: true,
      lastSuccessAt: at,
      lastError: null,
      lastPollDurationSeconds: durationSeconds
    })
  }

  recordFailure(runtime: string, source: string, message: string, durationSeconds: number): void {
    const previous = this.source(runtime, source)
    this.sourcesByKey.set(sourceKey(runtime, source), {
      ...previous,
      up: false,
      lastError: message,
      errorsTotal: previous.errorsTotal + 1,
      lastPollDurationSeconds: durationSeconds
    })
  }

  listSourceStatuses(): SourceStatus[] {
    return [...this.sourcesByKey.values()].sort(
      (a, b) => a.runtime.localeCompare(b.runtime) || a.source.localeCompare(b.source)
    )
  }

  private source(runtime: string, source: string): SourceStatus {
    return (
      this.sourcesByKey.get(sourceKey(runtime, source)) ?? {
        runtime,
        source,
        up: false,
        lastSuccessAt: null,
        lastError: null,
        errorsTotal: 0,
        lastPollDurationSeconds: null
      }
    )
  }
}

function sourceKey(runtime: string, source: string): string {
  return `${runtime}\u0000${source}`
}
