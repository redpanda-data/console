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
// Connect exports timers as summaries, whose quantiles can't be added up. Each source's CDF is
// drawn through its quantiles, and sources combine by how a batch meets them:
// - one of several (replicas, a round-robin broker's members): their mixture, by batches handled;
// - one after another, or all at once (a chain of steps, a fan-out): the sum, or the slowest, of
//   one independent draw from each.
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

// Below the median, the CDF mirrors its upper half, down to 0 at the latest.
function lowerKnots(xs: number[], ps: number[]): Cdf {
  if (ps[1] !== 0.5) {
    return { xs: [0], ps: [0] };
  }
  const median = xs[1] ?? 0;
  const lower: Cdf = { xs: [], ps: [] };
  for (let i = xs.length - 1; i > 1; i -= 1) {
    const x = 2 * median - (xs[i] ?? 0);
    if (x > (lower.xs.at(-1) ?? 0)) {
      lower.xs.push(x);
      lower.ps.push(1 - (ps[i] ?? 1));
    }
  }
  return lower.ps[0] === 0 ? lower : { xs: [0, ...lower.xs], ps: [0, ...lower.ps] };
}

// From (0, 0) through the known quantiles to the tail. Averaged quantiles can come out of order;
// each is held at least at the one before.
function upperKnots(known: (readonly [number, number])[]): Cdf {
  const xs = [0];
  for (const [value] of known) {
    xs.push(Math.max(value, xs.at(-1) ?? 0));
  }
  const ps = [0, ...known.map(([, level]) => level)];
  return { xs: [...xs, tailKnot(xs, ps)], ps: [...ps, 1] };
}

function cdfOf(quantiles: Quantiles): Cdf | undefined {
  const known = QUANTILE_LEVELS.flatMap(([key, level]) => {
    const value = quantiles[key];
    return value !== undefined && Number.isFinite(value) && value >= 0 ? [[value, level] as const] : [];
  });
  if (known.length === 0) {
    return;
  }
  const { xs, ps } = upperKnots(known);
  const lower = lowerKnots(xs, ps);
  return { xs: [...lower.xs, ...xs.slice(1)], ps: [...lower.ps, ...ps.slice(1)] };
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
  return drawn.flatMap((p) => {
    const weight = p.source.weight !== undefined && Number.isFinite(p.source.weight) ? p.source.weight : average;
    return weight > 0 ? [{ ...p, weight }] : [];
  });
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

// ── Independent draws ────────────────────────────────────────────────────

/** How independent latencies join: one after another (they add up) or at once (the slowest counts). */
export type QuantileJoin = 'sum' | 'max';

// Equally likely values a distribution is reduced to between joins.
const SAMPLES = 200;

// Where the CDF reaches `p`.
function inverseAt({ xs, ps }: Cdf, p: number): number {
  const i = ps.findIndex((q) => q >= p);
  if (i < 1) {
    return xs[0] ?? 0;
  }
  const [x0 = 0, x1 = 0] = [xs[i - 1], xs[i]];
  const [p0 = 0, p1 = 0] = [ps[i - 1], ps[i]];
  return p1 > p0 ? x0 + ((p - p0) * (x1 - x0)) / (p1 - p0) : x1;
}

const samplesOf = (cdf: Cdf): Float64Array =>
  Float64Array.from({ length: SAMPLES }, (_, i) => inverseAt(cdf, (i + 0.5) / SAMPLES));

// Every pairing of a value of `a` with one of `b`, joined, in ascending order.
function pairUp(a: Float64Array, b: Float64Array, join: QuantileJoin): Float64Array {
  const out = new Float64Array(a.length * b.length);
  let k = 0;
  for (const x of a) {
    for (const y of b) {
      out[k] = join === 'sum' ? x + y : Math.max(x, y);
      k += 1;
    }
  }
  return out.sort();
}

// Where equally likely values in ascending order reach `level`: each sits at the middle of its share.
function valueAt(sorted: Float64Array, level: number): number {
  const at = Math.min(Math.max(level * sorted.length - 0.5, 0), sorted.length - 1);
  const i = Math.floor(at);
  const low = sorted[i] ?? 0;
  return low + ((sorted[i + 1] ?? low) - low) * (at - i);
}

const thin = (sorted: Float64Array): Float64Array =>
  Float64Array.from({ length: SAMPLES }, (_, i) => valueAt(sorted, (i + 0.5) / SAMPLES));

// The joined values of one draw from each CDF, in ascending order.
function joinedDraws(cdfs: Cdf[], join: QuantileJoin): Float64Array {
  const [first, ...rest] = cdfs.map(samplesOf);
  let joined = first ?? new Float64Array();
  for (const next of rest) {
    joined = pairUp(joined.length > SAMPLES ? thin(joined) : joined, next, join);
  }
  return joined;
}

const drawable = (sources: Quantiles[]): Cdf[] => sources.flatMap((q) => cdfOf(q) ?? []);

/** The quantiles of the sum (or the slowest) of one independent draw from each source. */
export function joinQuantiles(sources: Quantiles[], join: QuantileJoin): Quantiles {
  const cdfs = drawable(sources);
  if (cdfs.length < 2) {
    return { ...sources.find((q) => cdfOf(q)) };
  }
  const joined = joinedDraws(cdfs, join);
  const levels = QUANTILE_LEVELS.filter(([key]) => sources.some((q) => q[key] !== undefined));
  return Object.fromEntries(levels.map(([key, level]) => [key, valueAt(joined, level)]));
}

const average = (values: Float64Array): number => values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);

/**
 * The mean of the joined latency. A sum's is exact: the parts' means add up. The slowest's is the
 * slowest part's mean, plus how much longer the slowest of all of them takes, as their quantiles model it.
 */
export function joinedMean(parts: { quantiles: Quantiles; mean?: number }[], join: QuantileJoin): number | undefined {
  const means = parts.flatMap((p) => (p.mean === undefined ? [] : [p.mean]));
  if (means.length === 0) {
    return;
  }
  if (join === 'sum') {
    return means.reduce((a, b) => a + b, 0);
  }
  const cdfs = drawable(parts.map((p) => p.quantiles));
  const slowest = Math.max(0, ...cdfs.map((cdf) => average(samplesOf(cdf))));
  const excess = cdfs.length > 1 ? average(joinedDraws(cdfs, 'max')) - slowest : 0;
  return Math.max(...means) + Math.max(0, excess);
}
