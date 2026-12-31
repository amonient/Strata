import type { SkiDiagnosticCode, SkiDifficulty } from '../types/terrain.ts'
import {
  DEGREES,
  FLAT_GRADIENT,
  GRADIENT_WINDOW,
  HUB_WATER_GAP,
  HUB_ALLOWANCE,
  MAX_FLAT_LENGTH,
  MAX_RISE,
  MAX_WIDTH_CHANGE,
  MERGE_RADIUS,
  sampleElevation,
  SKI_GRADIENTS,
  WATER_GAP,
} from './skiRules.ts'
import type { SkiLimits, SkiMap, SkiPath } from './skiRules.ts'

/** Bends closer together than this belong to the same turn, not to two legs. */
export const SAME_TURN_LENGTH = 300

/**
 * Runs are sampled every few metres, so a value may be slightly worse between
 * samples. Accepting only runs this far inside the limits covers that.
 */
const ANGLE_MARGIN = 0.15

export interface SkiProblem {
  code: SkiDiagnosticCode
  message: string
  /** Index of the offending path point. */
  index: number
}

export interface RunFigures {
  averageSlope: number
  maxSlope: number
  drop: number
}

/** Values just inside a limit are refused too, so say which side they are on. */
function compareToLimit(value: number, limit: number): string {
  const limitText = `${Number(limit.toFixed(1))}° limit`
  return `about ${value.toFixed(1)}°, ${value > limit ? 'over' : 'too close to'} the ${limitText}`
}

/** Smallest circle through each point and its neighbours `reach` points away. */
export function tightestTurn(path: SkiPath, reach: number): { radius: number; index: number } {
  const { xs, ys } = path
  let radius = Infinity
  let index = 0
  for (let i = reach; i < xs.length - reach; i++) {
    const ax = xs[i] - xs[i - reach]
    const ay = ys[i] - ys[i - reach]
    const bx = xs[i + reach] - xs[i]
    const by = ys[i + reach] - ys[i]
    const twiceArea = Math.abs(ax * by - ay * bx)
    if (twiceArea < 1e-9) continue
    const value =
      (Math.hypot(ax, ay) * Math.hypot(bx, by) * Math.hypot(ax + bx, ay + by)) / (2 * twiceArea)
    if (value < radius) {
      radius = value
      index = i
    }
  }
  return { radius, index }
}

/** Shape rules that do not depend on the finished terrain. */
export function checkShape(path: SkiPath, limits: SkiLimits): SkiProblem | null {
  const { xs, ys, spacing } = path
  const turn = tightestTurn(path, Math.max(1, Math.round(GRADIENT_WINDOW / 2 / spacing)))
  if (turn.radius < limits.turnRadius) {
    return {
      code: 'turn_radius',
      message: `The routes tried need a tighter turn (${turn.radius.toFixed(0)} m) than the ${limits.turnRadius.toFixed(0)} m minimum radius.`,
      index: turn.index,
    }
  }
  const clearance = limits.width + limits.gap
  const stride = Math.max(1, Math.floor(8 / spacing))
  const skip = Math.ceil(SAME_TURN_LENGTH / spacing)
  for (let i = 0; i < xs.length; i += stride) {
    for (let j = i + skip; j < xs.length; j++) {
      const distance = Math.hypot(xs[i] - xs[j], ys[i] - ys[j])
      if (distance < clearance) {
        return {
          code: 'self_intersection',
          message: 'The slope would need switchbacks packed too closely together.',
          index: j,
        }
      }
      // Points further along cannot be closer than the distance allows.
      j += Math.max(0, Math.floor((distance - clearance) / spacing) - 1)
    }
  }
  return null
}

/** Whether a piste keeps its width, or narrows only as far and as fast as allowed. */
export function checkWidths(
  widths: Float64Array,
  spacing: number,
  limits: SkiLimits,
): SkiProblem | null {
  const index = widths.findIndex(
    (width, i) =>
      width < limits.minWidth - 1e-6 ||
      width > limits.width + 1e-6 ||
      (i > 0 && Math.abs(width - widths[i - 1]) > MAX_WIDTH_CHANGE * spacing + 1e-6),
  )
  if (index < 0) return null
  return {
    code: 'width',
    message: `The piste would be narrower than ${limits.minWidth} m or change width too suddenly.`,
    index,
  }
}

/** Room for what lies between two path points, in metres. */
const WATER_MARGIN = 1

/** Whether the piste and the hubs at both ends keep their distance from water. */
export function checkWater(
  { xs, ys }: SkiPath,
  widths: Float64Array,
  distanceTo: (x: number, y: number) => number,
): SkiProblem | null {
  const last = xs.length - 1
  for (let i = 0; i <= last; i++) {
    const distance = distanceTo(xs[i], ys[i]) - WATER_MARGIN
    const isEnd = i === 0 || i === last
    if (distance - widths[i] / 2 < WATER_GAP || (isEnd && distance < HUB_WATER_GAP)) {
      return {
        code: 'water',
        message: 'The routes tried come too close to a river or lake.',
        index: i,
      }
    }
  }
  return null
}

/** Gradient, flat stretches, climbs and side tilt on the finished terrain. */
export function checkSurface(
  map: SkiMap,
  path: SkiPath,
  /** Piste width at every path point. */
  widths: Float64Array,
  difficulty: SkiDifficulty,
  limits: SkiLimits,
  figures?: RunFigures,
): SkiProblem | null {
  const { xs, ys, spacing } = path
  const last = xs.length - 1
  // Sampled twice as densely as the path, to miss little between its points.
  const step = spacing / 2
  const count = 2 * last
  const xAt = (i: number) => (i % 2 === 0 ? xs[i / 2] : (xs[(i - 1) / 2] + xs[(i + 1) / 2]) / 2)
  const yAt = (i: number) => (i % 2 === 0 ? ys[i / 2] : (ys[(i - 1) / 2] + ys[(i + 1) / 2]) / 2)
  const heights = new Float64Array(count + 1)
  for (let i = 0; i <= count; i++) heights[i] = sampleElevation(map, xAt(i), yAt(i))
  const heightAt = (position: number) => {
    const i = Math.min(count - 1, Math.max(0, Math.floor(position)))
    return heights[i] + (heights[i + 1] - heights[i]) * (position - i)
  }

  // The window rarely spans a whole number of samples, so read between them.
  const reach = GRADIENT_WINDOW / 2 / step
  const hub = HUB_ALLOWANCE / step
  const { max } = SKI_GRADIENTS[difficulty]
  let steepest = { angle: 0, index: 0 }
  let flat = 0
  let lowest = Infinity
  for (let i = Math.ceil(reach); i <= count - reach; i++) {
    const angle = Math.atan((heightAt(i - reach) - heightAt(i + reach)) / GRADIENT_WINDOW) * DEGREES
    if (Math.abs(angle) > steepest.angle) steepest = { angle: Math.abs(angle), index: i >> 1 }
    flat = angle < FLAT_GRADIENT + ANGLE_MARGIN && i >= hub && i <= count - hub ? flat + step : 0
    if (flat > MAX_FLAT_LENGTH - spacing) {
      return {
        code: 'flat_stretch',
        message: `The routes tried are too flat to ski (below ${FLAT_GRADIENT}° for more than ${MAX_FLAT_LENGTH} m).`,
        index: i >> 1,
      }
    }
  }
  if (steepest.angle > max - ANGLE_MARGIN) {
    return {
      code: 'gradient',
      message: `The routes tried are too steep in places (${compareToLimit(steepest.angle, max)}).`,
      index: steepest.index,
    }
  }
  for (let i = 0; i <= count; i++) {
    lowest = Math.min(lowest, heights[i])
    // Unaveraged heights make this slightly stricter than the rule itself.
    if (heights[i] - lowest > MAX_RISE) {
      return { code: 'uphill', message: 'The routes tried would have to climb on the way down.', index: i >> 1 }
    }
  }
  const maxTilt = Math.atan(limits.sideSlope) * DEGREES
  for (let i = 0; i <= count; i++) {
    const before = Math.max(0, i - 1)
    const after = Math.min(count, i + 1)
    const dx = xAt(after) - xAt(before)
    const dy = yAt(after) - yAt(before)
    const width = (widths[i >> 1] + widths[(i + 1) >> 1]) / 2
    const half = width / 2 / Math.hypot(dx, dy)
    const rise =
      sampleElevation(map, xAt(i) - dy * half, yAt(i) + dx * half) -
      sampleElevation(map, xAt(i) + dy * half, yAt(i) - dx * half)
    const tilt = Math.atan(Math.abs(rise) / width) * DEGREES
    if (tilt > maxTilt - ANGLE_MARGIN) {
      return {
        code: 'side_tilt',
        message: `The piste would lean too far sideways (${compareToLimit(tilt, maxTilt)}).`,
        index: i >> 1,
      }
    }
  }
  if (figures !== undefined) {
    figures.drop = heights[0] - heights[count]
    figures.averageSlope = Math.atan(figures.drop / (last * spacing)) * DEGREES
    figures.maxSlope = steepest.angle
  }
  return null
}

/** Whether two runs keep their gap everywhere outside the hubs they share. */
export function checkSeparation(
  path: SkiPath,
  other: SkiPath,
  sharedHubs: readonly { x: number; y: number }[],
  limits: SkiLimits,
): SkiProblem | null {
  const clearance = limits.width + limits.gap
  const nearHub = (x: number, y: number) =>
    sharedHubs.some((hub) => Math.hypot(hub.x - x, hub.y - y) < MERGE_RADIUS)
  for (let i = 0; i < path.xs.length; i++) {
    const x = path.xs[i]
    const y = path.ys[i]
    const merged = nearHub(x, y)
    for (let j = 0; j < other.xs.length; j++) {
      const distance = Math.hypot(other.xs[j] - x, other.ys[j] - y)
      if (distance >= clearance) {
        j += Math.max(0, Math.floor((distance - clearance) / other.spacing) - 1)
      } else if (!merged || !nearHub(other.xs[j], other.ys[j])) {
        return {
          code: 'separation',
          message: `The routes tried come too close to another piste (${Math.max(0, distance - limits.width).toFixed(0)} m, minimum ${limits.gap} m).`,
          index: i,
        }
      }
    }
  }
  return null
}
