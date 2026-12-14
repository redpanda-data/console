/**
 * Copyright 2026 Redpanda Data, Inc.
 *
 * Use of this software is governed by the Business Source License
 * included in the file https://github.com/redpanda-data/redpanda/blob/dev/licenses/bsl.md
 *
 * As of the Change Date specified in that file, in accordance with
 * the Business Source License, use of this software will be governed
 * by the Apache License, Version 2.0
 */

import { mixQuantiles, QUANTILE_LEVELS, type QuantileSource } from './step-quantiles';

const FAST = { p50: 10, p90: 20, p99: 30 };
const SLOW = { p50: 100, p90: 200, p99: 300 };

describe('mixQuantiles', () => {
  it('returns a single source as it is', () => {
    expect(mixQuantiles([{ quantiles: FAST, weight: 4 }])).toEqual(FAST);
    expect(mixQuantiles([])).toEqual({});
  });

  it('leaves identical sources unchanged', () => {
    const mixed = mixQuantiles([
      { quantiles: SLOW, weight: 1 },
      { quantiles: SLOW, weight: 3 },
    ]);
    expect(mixed.p50).toBeCloseTo(100, 6);
    expect(mixed.p90).toBeCloseTo(200, 6);
    expect(mixed.p99).toBeCloseTo(300, 6);
  });

  it('reads each percentile off the combined distribution of evenly loaded sources', () => {
    // Half the batches at FAST, half at SLOW: 90% of FAST and 10% of SLOW are under 20.
    const mixed = mixQuantiles([{ quantiles: FAST }, { quantiles: SLOW }]);
    expect(mixed.p50).toBeCloseTo(20, 6);
    // The top 10% of all batches are SLOW's top 20%, the top 1% its top 2%.
    expect(mixed.p90).toBeCloseTo(175, 6);
    expect(mixed.p99).toBeCloseTo(288.89, 2);
  });

  it('weighs each source by the batches it handled', () => {
    const mixed = mixQuantiles([
      { quantiles: FAST, weight: 99 },
      { quantiles: SLOW, weight: 1 },
    ]);
    // A slow source with 1% of batches barely moves the median, but makes up the top 1%.
    expect(mixed.p50).toBeCloseTo(10.1, 1);
    expect(mixed.p99).toBeGreaterThan(FAST.p99);
    expect(mixed.p99).toBeLessThan(SLOW.p50);
  });

  it('ignores sources that handled no batches, and counts one without a count as an average one', () => {
    expect(
      mixQuantiles([
        { quantiles: FAST, weight: 5 },
        { quantiles: SLOW, weight: 0 },
      ])
    ).toEqual(FAST);
    const even = mixQuantiles([
      { quantiles: FAST, weight: 2 },
      { quantiles: SLOW, weight: 2 },
    ]);
    expect(mixQuantiles([{ quantiles: FAST }, { quantiles: SLOW }])).toEqual(even);
    expect(mixQuantiles([{ quantiles: FAST, weight: 2 }, { quantiles: SLOW }])).toEqual(even);
  });

  it('reports only the levels the sources do, and tolerates out-of-order quantiles', () => {
    expect(Object.keys(mixQuantiles([{ quantiles: { p99: 50 } }, { quantiles: { p99: 70 } }]))).toEqual(['p99']);
    const mixed = mixQuantiles([{ quantiles: { p50: 40, p90: 30, p99: 60 } }, { quantiles: FAST }]);
    for (const value of Object.values(mixed)) {
      expect(Number.isFinite(value)).toBe(true);
    }
  });

  it('always lands between the sources’ own percentiles', () => {
    const cases: QuantileSource[][] = [
      [
        { quantiles: FAST, weight: 1 },
        { quantiles: SLOW, weight: 7 },
      ],
      [{ quantiles: { p50: 5, p90: 6, p99: 900 } }, { quantiles: { p50: 50, p90: 51, p99: 52 } }],
      [{ quantiles: FAST }, { quantiles: SLOW }, { quantiles: { p50: 1, p90: 1000, p99: 2000 }, weight: 0.5 }],
    ];
    for (const sources of cases) {
      const mixed = mixQuantiles(sources);
      for (const [key] of QUANTILE_LEVELS) {
        const own = sources.map((s) => s.quantiles[key] ?? 0);
        expect(mixed[key]).toBeGreaterThanOrEqual(Math.min(...own) - 1e-9);
        expect(mixed[key]).toBeLessThanOrEqual(Math.max(...own) + 1e-9);
      }
    }
  });
});
