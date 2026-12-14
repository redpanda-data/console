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

// ============================================================================
// Combining latency percentiles
// ----------------------------------------------------------------------------
// Connect exports timers as summaries, whose quantiles can't be added up. When each batch goes
// through exactly one of several sources (replicas, or the members of a round-robin broker), the
// combined distribution is their mixture: each source's CDF is drawn through its quantiles,
// weighted by the batches it handled, and the combined quantile is read back off the sum.
// ============================================================================

export type QuantileKey = 'p50' | 'p90' | 'p99';
export type Quantiles = Partial<Record<QuantileKey, number>>;

/** One source's quantiles (ns), and how many batches it handled (any unit, compared across sources). */
export type QuantileSource = { quantiles: Quantiles; weight?: number };

export const QUANTILE_LEVELS: readonly (readonly [QuantileKey, number])[] = [
  ['p50', 0.5],
  ['p90', 0.9],
  ['p99', 0.99],
];

// A piecewise-linear CDF: knots `xs` (ascending) with cumulative probabilities `ps`, from (0, 0) to (x, 1).
type Cdf = { xs: number[]; ps: number[] };

// Past the last known quantile, the CDF keeps the slope of the segment before it until it reaches 1.
function tailKnot(xs: number[], ps: number[]): number {
  const [x0 = 0, x1 = 0] = xs.slice(-2);
  const [p0 = 0, p1 = 0] = ps.slice(-2);
  return x1 > x0 ? x1 + ((1 - p1) * (x1 - x0)) / (p1 - p0) : x1;
}

function cdfOf(quantiles: Quantiles): Cdf | undefined {
  const known = QUANTILE_LEVELS.flatMap(([key, level]) => {
    const value = quantiles[key];
    return value !== undefined && Number.isFinite(value) && value >= 0 ? [[value, level] as const] : [];
  });
  if (known.length === 0) {
    return;
  }
  // Averaged quantiles can come out of order; hold each at least at the one before.
  const xs = [0];
  for (const [value] of known) {
    xs.push(Math.max(value, xs.at(-1) ?? 0));
  }
  const ps = [0, ...known.map(([, level]) => level)];
  return { xs: [...xs, tailKnot(xs, ps)], ps: [...ps, 1] };
}

function cdfAt({ xs, ps }: Cdf, x: number): number {
  const i = xs.findIndex((knot) => x < knot);
  if (i < 1) {
    return i === 0 ? 0 : 1;
  }
  const [x0 = 0, x1 = 0] = [xs[i - 1], xs[i]];
  const [p0 = 0, p1 = 0] = [ps[i - 1], ps[i]];
  return p0 + ((p1 - p0) * (x - x0)) / (x1 - x0);
}

type Part = { cdf: Cdf; weight: number; source: QuantileSource };

// Where the combined CDF reaches `level`: it is linear between consecutive knots.
function quantileOf(parts: Part[], knots: number[], level: number): number | undefined {
  const total = parts.reduce((sum, p) => sum + p.weight, 0);
  const values = knots.map((x) => parts.reduce((sum, p) => sum + p.weight * cdfAt(p.cdf, x), 0) / total);
  const i = values.findIndex((p) => p >= level);
  if (i < 1) {
    return knots.at(-1);
  }
  const [x0 = 0, x1 = 0] = [knots[i - 1], knots[i]];
  const [p0 = 0, p1 = 0] = [values[i - 1], values[i]];
  return p1 > p0 ? x0 + ((level - p0) * (x1 - x0)) / (p1 - p0) : x1;
}

// Sources count by the batches they handled; one with no count counts as an average one.
function partsOf(sources: QuantileSource[]): Part[] {
  const drawn = sources.flatMap((source) => {
    const cdf = cdfOf(source.quantiles);
    return cdf ? [{ cdf, source }] : [];
  });
  const counts = drawn.flatMap(({ source }) =>
    source.weight !== undefined && Number.isFinite(source.weight) ? [source.weight] : []
  );
  const average = counts.length > 0 ? counts.reduce((a, b) => a + b, 0) / counts.length : 1;
  return drawn
    .map((p) => ({
      ...p,
      weight: p.source.weight !== undefined && Number.isFinite(p.source.weight) ? p.source.weight : average,
    }))
    .filter((p) => p.weight > 0);
}

/** The quantiles of the mixture of `sources`, for each level any of them reports. */
export function mixQuantiles(sources: QuantileSource[]): Quantiles {
  const parts = partsOf(sources);
  if (parts.length < 2) {
    return { ...parts[0]?.source.quantiles };
  }
  const knots = [...new Set(parts.flatMap((p) => p.cdf.xs))].sort((a, b) => a - b);
  const mixed = QUANTILE_LEVELS.flatMap(([key, level]) => {
    const value = sources.some((s) => s.quantiles[key] !== undefined) ? quantileOf(parts, knots, level) : undefined;
    return value === undefined ? [] : [[key, value] as const];
  });
  return Object.fromEntries(mixed);
}
