import type { SkiPath } from './skiRules.ts'

const RELAXATION_SWEEPS = 400
/** Bumps shorter than about this many metres are graded away. */
const GRADING_LENGTH = 55

/** Gaussian smoothing along a line; the first and last values stay put. */
export function smoothAlong(values: Float64Array, sigma: number): Float64Array {
  const reach = Math.ceil(sigma * 3)
  if (reach < 1) return values.slice()
  const weights = Float64Array.from({ length: reach + 1 }, (_, i) => Math.exp(-0.5 * (i / sigma) ** 2))
  const last = values.length - 1
  const result = new Float64Array(values.length)
  for (let i = 0; i <= last; i++) {
    // Point reflection past the ends keeps straight lines straight.
    let sum = values[i] * weights[0]
    let total = weights[0]
    for (let k = 1; k <= reach; k++) {
      const before = i - k >= 0 ? values[i - k] : 2 * values[0] - values[Math.min(last, k - i)]
      const after =
        i + k <= last ? values[i + k] : 2 * values[last] - values[Math.max(0, 2 * last - i - k)]
      sum += (before + after) * weights[k]
      total += 2 * weights[k]
    }
    result[i] = sum / total
  }
  return result
}

/** Replace a polyline with evenly spaced points about `spacing` apart. */
export function resamplePath(xs: ArrayLike<number>, ys: ArrayLike<number>, spacing: number): SkiPath {
  const distances = new Float64Array(xs.length)
  for (let i = 1; i < xs.length; i++) {
    distances[i] = distances[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1])
  }
  const length = distances[xs.length - 1]
  const count = Math.max(2, Math.round(length / spacing) + 1)
  const path = { xs: new Float64Array(count), ys: new Float64Array(count), spacing: length / (count - 1) }
  for (let i = 0, j = 1; i < count; i++) {
    const distance = (length * i) / (count - 1)
    while (j < xs.length - 1 && distances[j] < distance) j++
    const span = distances[j] - distances[j - 1]
    const t = span > 0 ? Math.min(1, Math.max(0, (distance - distances[j - 1]) / span)) : 0
    path.xs[i] = xs[j - 1] + (xs[j] - xs[j - 1]) * t
    path.ys[i] = ys[j - 1] + (ys[j] - ys[j - 1]) * t
  }
  return path
}

export interface ProfileLimits {
  /** Smallest and largest drop per metre between consecutive points. */
  minSlope: number
  maxSlope: number
  /** Points at each end that may be flatter than `minSlope` (but never rise). */
  hubPoints: number
}

/**
 * Smooth piste elevations that stay within `room[i]` metres of `ground[i]` and
 * descend between the two slopes everywhere. Returns the index where it became
 * impossible instead when there is no such profile.
 */
export function gradeProfile(
  ground: Float64Array,
  room: Float64Array,
  spacing: number,
  limits: ProfileLimits,
): Float64Array | number {
  const last = ground.length - 1
  const maxDrop = limits.maxSlope * spacing
  const minDrop = (i: number) =>
    i < limits.hubPoints || i >= last - limits.hubPoints ? 0 : limits.minSlope * spacing

  // Heights at i from which the rest of the run can still be completed.
  const low = new Float64Array(last + 1)
  const high = new Float64Array(last + 1)
  low[last] = ground[last] - room[last]
  high[last] = ground[last] + room[last]
  for (let i = last - 1; i >= 0; i--) {
    low[i] = Math.max(ground[i] - room[i], low[i + 1] + minDrop(i))
    high[i] = Math.min(ground[i] + room[i], high[i + 1] + maxDrop)
    if (low[i] > high[i]) return i
  }
  const clampStep = (value: number, from: number, to: number) => Math.min(to, Math.max(from, value))
  const heights = new Float64Array(last + 1)
  heights[0] = clampStep(ground[0], low[0], high[0])
  for (let i = 1; i <= last; i++) {
    const from = Math.max(low[i], heights[i - 1] - maxDrop)
    const to = Math.min(high[i], heights[i - 1] - minDrop(i - 1))
    if (from > to + 1e-9) return i
    heights[i] = clampStep(ground[i], from, to)
  }

  // Straighten the profile while keeping every constraint satisfied.
  const pull = Math.min(1, (spacing / GRADING_LENGTH) ** 2 / 2)
  for (let sweep = 0; sweep < RELAXATION_SWEEPS; sweep++) {
    for (let k = 0; k <= last; k++) {
      const i = sweep % 2 === 0 ? k : last - k
      let from = ground[i] - room[i]
      let to = ground[i] + room[i]
      let wanted = ground[i]
      if (i > 0) {
        from = Math.max(from, heights[i - 1] - maxDrop)
        to = Math.min(to, heights[i - 1] - minDrop(i - 1))
      }
      if (i < last) {
        from = Math.max(from, heights[i + 1] + minDrop(i))
        to = Math.min(to, heights[i + 1] + maxDrop)
      }
      if (i > 0 && i < last) {
        const between = (heights[i - 1] + heights[i + 1]) / 2
        wanted = between + (ground[i] - between) * pull
      }
      if (from <= to) heights[i] = clampStep(wanted, from, to)
    }
  }
  return heights
}
