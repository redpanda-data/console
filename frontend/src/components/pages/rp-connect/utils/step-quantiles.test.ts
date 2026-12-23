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

import { joinedMean, joinQuantiles, mixQuantiles, QUANTILE_LEVELS, type QuantileSource } from './step-quantiles';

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

// Uniform on 0–1000 (its CDF is drawn exactly through these).
const UNIFORM = { p50: 500, p90: 900, p99: 990 };

const expectWithin = (actual: number | undefined, expected: number, tolerance: number) => {
  expect(actual).toBeDefined();
  expect(Math.abs((actual ?? 0) - expected) / expected).toBeLessThan(tolerance);
};

describe('joinQuantiles', () => {
  it('returns a single source as it is', () => {
    expect(joinQuantiles([FAST], 'sum')).toEqual(FAST);
    expect(joinQuantiles([{}, FAST], 'max')).toEqual(FAST);
    expect(joinQuantiles([], 'sum')).toEqual({});
  });

  it('adds up independent latencies', () => {
    // Two uniforms add up to a triangle on 0–2000.
    const sum = joinQuantiles([UNIFORM, UNIFORM], 'sum');
    expectWithin(sum.p50, 1000, 0.01);
    expectWithin(sum.p90, 2000 - 1000 * Math.sqrt(0.2), 0.01);
    expectWithin(sum.p99, 2000 - 1000 * Math.sqrt(0.02), 0.01);
    // Three make an Irwin–Hall distribution: 1 − (3 − x)³ / 6 above 2000.
    const three = joinQuantiles([UNIFORM, UNIFORM, UNIFORM], 'sum');
    expectWithin(three.p50, 1500, 0.01);
    expectWithin(three.p90, 3000 - 1000 * Math.cbrt(0.6), 0.01);
    expectWithin(three.p99, 3000 - 1000 * Math.cbrt(0.06), 0.015);
  });

  it('takes the slowest of independent latencies', () => {
    // The slowest of two uniforms is under x with probability x².
    const max = joinQuantiles([UNIFORM, UNIFORM], 'max');
    expectWithin(max.p50, 1000 * Math.sqrt(0.5), 0.01);
    expectWithin(max.p90, 1000 * Math.sqrt(0.9), 0.01);
    expectWithin(max.p99, 1000 * Math.sqrt(0.99), 0.01);
  });

  it('barely moves a latency joined with a negligible one', () => {
    const tiny = { p50: 0.01, p90: 0.02, p99: 0.03 };
    for (const join of ['sum', 'max'] as const) {
      const joined = joinQuantiles([SLOW, tiny], join);
      for (const [key] of QUANTILE_LEVELS) {
        expectWithin(joined[key], SLOW[key], 0.01);
      }
    }
  });

  it('is never faster than its slowest part, and a sum never faster than the slowest of the same parts', () => {
    const sum = joinQuantiles([FAST, SLOW, UNIFORM], 'sum');
    const max = joinQuantiles([FAST, SLOW, UNIFORM], 'max');
    for (const [key] of QUANTILE_LEVELS) {
      const slowest = Math.max(FAST[key], SLOW[key], UNIFORM[key]);
      expect(max[key]).toBeGreaterThanOrEqual(slowest * 0.995);
      expect(sum[key]).toBeGreaterThanOrEqual((max[key] ?? 0) * 0.995);
    }
  });

  it('can put a skewed sum’s median above the sum of medians, so adding percentiles is no bound', () => {
    // SLOW's mean is well above its median; the sum's median moves toward the sum of means.
    const sum = joinQuantiles([SLOW, SLOW, SLOW], 'sum');
    expect(sum.p50).toBeGreaterThan(3 * SLOW.p50);
    expect(sum.p99).toBeLessThan(3 * SLOW.p99);
  });
});

describe('joinedMean', () => {
  it('adds up the means of steps in sequence', () => {
    expect(
      joinedMean(
        [
          { quantiles: FAST, mean: 12 },
          { quantiles: SLOW, mean: 130 },
        ],
        'sum'
      )
    ).toBe(142);
  });

  it('adds what waiting for the slowest of several costs, on top of the slowest one’s mean', () => {
    // The slowest of two uniforms on 0–1000 averages 667.
    const mean = joinedMean(
      [
        { quantiles: UNIFORM, mean: 500 },
        { quantiles: UNIFORM, mean: 500 },
      ],
      'max'
    );
    expectWithin(mean, 2000 / 3, 0.01);
    // A negligible writer adds nothing to a slow one.
    expectWithin(
      joinedMean(
        [
          { quantiles: SLOW, mean: 120 },
          { quantiles: { p50: 0.01, p90: 0.02, p99: 0.03 }, mean: 0.01 },
        ],
        'max'
      ),
      120,
      0.01
    );
  });

  it('counts only parts with a mean', () => {
    expect(joinedMean([{ quantiles: FAST }], 'sum')).toBeUndefined();
    expect(joinedMean([{ quantiles: FAST }, { quantiles: SLOW, mean: 9 }], 'sum')).toBe(9);
  });
});
