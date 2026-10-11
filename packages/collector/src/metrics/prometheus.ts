import {
  labelKey,
  type HistogramSeries,
  type Labels,
  type MetricFamily,
} from './types.js';

/** Prometheus text exposition format 0.0.4. */
export function renderPrometheus(families: MetricFamily[]): string {
  const lines: string[] = [];
  for (const family of families) {
    lines.push(`# HELP ${family.name} ${escapeHelp(family.help)}`);
    lines.push(`# TYPE ${family.name} ${family.kind}`);
    if (family.kind === 'histogram') {
      for (const series of sortByLabels(family.series)) {
        lines.push(...renderHistogram(family.name, family.buckets, series));
      }
    } else {
      for (const sample of sortByLabels(family.samples)) {
        lines.push(
          `${family.name}${formatLabels(sample.labels)} ${formatValue(sample.value)}`,
        );
      }
    }
  }
  return `${lines.join('\n')}\n`;
}

function renderHistogram(
  name: string,
  buckets: readonly number[],
  series: HistogramSeries,
): string[] {
  const lines = buckets.map(
    (le) =>
      `${name}_bucket${formatLabels({ ...series.labels, le: formatValue(le) })} ${series.values.filter((v) => v <= le).length}`,
  );
  lines.push(
    `${name}_bucket${formatLabels({ ...series.labels, le: '+Inf' })} ${series.values.length}`,
  );
  lines.push(
    `${name}_sum${formatLabels(series.labels)} ${formatValue(sum(series.values))}`,
  );
  lines.push(
    `${name}_count${formatLabels(series.labels)} ${series.values.length}`,
  );
  return lines;
}

function formatLabels(labels: Labels): string {
  const entries = Object.entries(labels);
  if (entries.length === 0) return '';
  return `{${entries.map(([k, v]) => `${k}="${escapeLabelValue(v)}"`).join(',')}}`;
}

function escapeLabelValue(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n');
}

function escapeHelp(help: string): string {
  return help.replace(/\\/g, '\\\\').replace(/\n/g, '\\n');
}

function formatValue(value: number): string {
  if (value === Infinity) return '+Inf';
  if (value === -Infinity) return '-Inf';
  if (Number.isNaN(value)) return 'NaN';
  return String(value);
}

function sortByLabels<T extends { labels: Labels }>(items: T[]): T[] {
  return [...items].sort((a, b) =>
    labelKey(a.labels).localeCompare(labelKey(b.labels)),
  );
}

function sum(values: number[]): number {
  return values.reduce((total, v) => total + v, 0);
}
