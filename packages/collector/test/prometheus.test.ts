import { describe, expect, it } from 'vitest';
import { renderPrometheus } from '../src/metrics/prometheus.js';

describe('renderPrometheus', () => {
  it('renders gauges and counters with HELP/TYPE and sorted series', () => {
    const text = renderPrometheus([
      {
        kind: 'counter',
        name: 'orca_x_total',
        help: 'X.',
        samples: [
          { labels: { runtime: 'local', project: 'b' }, value: 2 },
          { labels: { runtime: 'local', project: 'a' }, value: 1 },
        ],
      },
      { kind: 'gauge', name: 'orca_empty', help: 'Nothing yet.', samples: [] },
    ]);
    expect(text).toBe(
      [
        '# HELP orca_x_total X.',
        '# TYPE orca_x_total counter',
        'orca_x_total{runtime="local",project="a"} 1',
        'orca_x_total{runtime="local",project="b"} 2',
        '# HELP orca_empty Nothing yet.',
        '# TYPE orca_empty gauge',
        '',
      ].join('\n'),
    );
  });

  it('escapes quotes, backslashes and newlines in label values', () => {
    const text = renderPrometheus([
      {
        kind: 'gauge',
        name: 'orca_g',
        help: 'G.',
        samples: [{ labels: { branch: 'a"b\\c\nd' }, value: 1 }],
      },
    ]);
    expect(text).toContain('orca_g{branch="a\\"b\\\\c\\nd"} 1');
  });

  it('renders cumulative histogram buckets, sum and count', () => {
    const text = renderPrometheus([
      {
        kind: 'histogram',
        name: 'orca_h_seconds',
        help: 'H.',
        buckets: [10, 100],
        series: [{ labels: { runtime: 'local' }, values: [5, 50, 500] }],
      },
    ]);
    expect(text).toContain('orca_h_seconds_bucket{runtime="local",le="10"} 1');
    expect(text).toContain('orca_h_seconds_bucket{runtime="local",le="100"} 2');
    expect(text).toContain(
      'orca_h_seconds_bucket{runtime="local",le="+Inf"} 3',
    );
    expect(text).toContain('orca_h_seconds_sum{runtime="local"} 555');
    expect(text).toContain('orca_h_seconds_count{runtime="local"} 3');
  });
});
