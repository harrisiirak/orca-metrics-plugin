export type Labels = Readonly<Record<string, string>>;
export type Sample = { labels: Labels; value: number };
export type HistogramSeries = { labels: Labels; values: number[] };

export type MetricFamily =
  | { kind: 'gauge' | 'counter'; name: string; help: string; samples: Sample[] }
  | {
      kind: 'histogram';
      name: string;
      help: string;
      buckets: readonly number[];
      series: HistogramSeries[];
    };

/** Stable identity for a label set, independent of key insertion order. */
export function labelKey(labels: Labels): string {
  return JSON.stringify(
    Object.entries(labels).sort(([a], [b]) => a.localeCompare(b)),
  );
}
