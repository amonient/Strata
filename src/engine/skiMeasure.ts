/**
 * Measures terrain and ski runs against SKI_SPEC.md.
 *
 * This module deliberately shares no code with the generator's own validation
 * (`skiChecks.ts`), so a mistake there cannot hide itself here. Everything is
 * in metres and degrees; heightmaps are square, row-major, with 0-1 heights.
 */

/** Limits from SKI_SPEC.md at default settings. */
export const SKI_RULES = {
  pisteWidth: 45,
  minTurnRadius: 40,
  minPisteGap: 40,
  maxSideTilt: 8,
  maxCutFill: 15,
  maxAddedStep: 1,
  /** Where the original terrain already steps more than `steepGroundStep`. */
  steepGroundStep: 2,
  maxAddedStepOnSteepGround: 2,
  /** Pistes may narrow to this width, by at most `maxWidthChange` per metre. */
  minPisteWidth: 30,
  maxWidthChange: 0.25,
  maxGradient: { easy: 14, intermediate: 22, hard: 35 },
  flatGradient: 6,
  maxFlatLength: 50,
  maxRise: 0.5,
  hubAllowance: 40,
  gradientWindow: 30,
  minWaterGap: 10,
  minHubWaterGap: 30,
} as const

/** Tallest summit in metres at which the spec measures its terrain and run targets. */
export const TARGET_WORLD_HEIGHT = 1500

/** Ski Resort terrain targets from SKI_SPEC.md. */
export const TERRAIN_RULES = {
  minSummit: 1400,
  slopeAboveBase: 150,
  slopeWindow: 45,
  minMedianSlope: 18,
  maxMedianSlope: 30,
  steepSlope: 45,
  maxSteepShare: 0.1,
} as const

/**
 * Radius around a shared hub in which two runs may be closer than the minimum
 * gap. The spec allows merging "near" hubs without giving a distance.
 */
export const HUB_MERGE_RADIUS = 200

/**
 * Allowance for Float32 rounding when a change sits exactly on a limit, in
 * metres. RAW export itself rounds a 1500 m terrain to steps of 0.023 m.
 */
export const ROUNDING_TOLERANCE = 0.001

/** Distance between centreline samples. */
const SAMPLE_STEP = 2
const DEGREES = 180 / Math.PI

export interface MeasuredMap {
  data: Float32Array
  /** Samples per edge. */
  resolution: number
  /** Edge length in metres. */
  size: number
  /** Metres of elevation at height 1. */
  heightScale: number
}

/** Water in the form the generator returns it, with normalized positions and heights. */
export interface MeasuredWater {
  rivers: readonly { points: readonly { x: number; y: number; width: number }[] }[]
  lakes: readonly { level: number }[]
  /** Lake number per cell, counted from 1; 0 and unknown numbers hold no lake. */
  cells: ArrayLike<number>
  columns: number
  seaLevel: number | null
}

/** A position in metres from the west and north edges. */
export interface MapPoint {
  x: number
  y: number
}

/** Bilinear elevation in metres; positions outside the map use its edge. */
export function elevationAt(map: MeasuredMap, x: number, y: number): number {
  const last = map.resolution - 1
  const column = Math.min(last, Math.max(0, (x / map.size) * last))
  const row = Math.min(last, Math.max(0, (y / map.size) * last))
  const c0 = Math.min(last - 1, Math.floor(column))
  const r0 = Math.min(last - 1, Math.floor(row))
  const fx = column - c0
  const fy = row - r0
  const i = r0 * map.resolution + c0
  const north = map.data[i] * (1 - fx) + map.data[i + 1] * fx
  const south =
    map.data[i + map.resolution] * (1 - fx) + map.data[i + map.resolution + 1] * fx
  return (north * (1 - fy) + south * fy) * map.heightScale
}

export interface TerrainMeasurement {
  /** Elevation of the map's lowest 1%, used as the base. */
  base: number
  /** Highest point above the base. */
  summit: number
  /** Median slope of ground more than `slopeAboveBase` above the base. */
  medianSlope: number
  /** Share of that ground steeper than `steepSlope`. */
  steepShare: number
}

/** Measure relief and slope, with slopes taken across about 45 m. */
export function measureTerrain(map: MeasuredMap): TerrainMeasurement {
  const { data, resolution, size, heightScale } = map
  const sorted = Float32Array.from(data).sort()
  const base = sorted[Math.floor((sorted.length - 1) * 0.01)] * heightScale
  const summit = sorted[sorted.length - 1] * heightScale - base

  const cell = size / (resolution - 1)
  const reach = Math.max(1, Math.round(TERRAIN_RULES.slopeWindow / 2 / cell))
  const span = 2 * reach * cell
  const minimum = (base + TERRAIN_RULES.slopeAboveBase) / heightScale
  const slopes = new Float32Array(data.length)
  let count = 0
  let steep = 0
  for (let row = reach; row < resolution - reach; row++) {
    for (let column = reach; column < resolution - reach; column++) {
      const i = row * resolution + column
      if (data[i] <= minimum) {
        continue
      }
      const east = ((data[i + reach] - data[i - reach]) * heightScale) / span
      const south =
        ((data[i + reach * resolution] - data[i - reach * resolution]) * heightScale) / span
      const slope = Math.atan(Math.hypot(east, south)) * DEGREES
      slopes[count++] = slope
      if (slope > TERRAIN_RULES.steepSlope) {
        steep++
      }
    }
  }
  const ranked = slopes.subarray(0, count).sort()
  return {
    base,
    summit,
    medianSlope: count > 0 ? ranked[Math.floor((count - 1) / 2)] : 0,
    steepShare: count > 0 ? steep / count : 0,
  }
}

export interface ChangeMeasurement {
  /** Deepest cut and highest fill, both as positive metres. */
  maxCut: number
  maxFill: number
  /**
   * Largest difference in change between two pixels that touch side by side,
   * where the original terrain steps at most `steepGroundStep` between them.
   */
  maxAddedStep: number
  /** The same where the original terrain steps more than that. */
  maxAddedStepOnSteepGround: number
  /** Number of neighbouring pairs of either kind above their allowed step. */
  stepsOverLimit: number
}

/** Compare the final terrain with the same terrain generated without ski slopes. */
export function measureChange(
  original: Float32Array,
  final: Float32Array,
  resolution: number,
  heightScale: number,
  allowed: { step: number; steepStep: number } = {
    step: SKI_RULES.maxAddedStep,
    steepStep: SKI_RULES.maxAddedStepOnSteepGround,
  },
): ChangeMeasurement {
  const result: ChangeMeasurement = {
    maxCut: 0,
    maxFill: 0,
    maxAddedStep: 0,
    maxAddedStepOnSteepGround: 0,
    stepsOverLimit: 0,
  }
  const compare = (a: number, b: number) => {
    const before = (original[a] - original[b]) * heightScale
    const added = Math.abs((final[a] - final[b]) * heightScale - before)
    if (Math.abs(before) > SKI_RULES.steepGroundStep) {
      result.maxAddedStepOnSteepGround = Math.max(result.maxAddedStepOnSteepGround, added)
      if (added > allowed.steepStep + ROUNDING_TOLERANCE) result.stepsOverLimit++
    } else {
      result.maxAddedStep = Math.max(result.maxAddedStep, added)
      if (added > allowed.step + ROUNDING_TOLERANCE) result.stepsOverLimit++
    }
  }
  for (let row = 0; row < resolution; row++) {
    for (let column = 0; column < resolution; column++) {
      const i = row * resolution + column
      const change = (final[i] - original[i]) * heightScale
      if (change > result.maxFill) result.maxFill = change
      if (-change > result.maxCut) result.maxCut = -change
      if (column > 0) compare(i, i - 1)
      if (row > 0) compare(i, i - resolution)
    }
  }
  return result
}

/** Piste width: the same everywhere, or one value per centreline point. */
export type PisteWidth = number | readonly number[]

interface Path {
  points: readonly MapPoint[]
  width: PisteWidth
  /** Distance along the path at each point. */
  distances: Float64Array
  length: number
}

function createPath(points: readonly MapPoint[], width: PisteWidth): Path {
  if (typeof width !== 'number' && width.length !== points.length) {
    throw new RangeError('Every centreline point needs a width.')
  }
  const distances = new Float64Array(points.length)
  for (let i = 1; i < points.length; i++) {
    distances[i] =
      distances[i - 1] +
      Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
  }
  return { points, width, distances, length: distances[points.length - 1] ?? 0 }
}

/** Position and piste width at a distance along the path. */
function pointAt(path: Path, distance: number): MapPoint & { width: number } {
  const { points, distances, width } = path
  let low = 0
  let high = points.length - 1
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if (distances[middle] <= distance) low = middle
    else high = middle
  }
  const span = distances[high] - distances[low]
  const t = span > 0 ? Math.min(1, Math.max(0, (distance - distances[low]) / span)) : 0
  return {
    x: points[low].x + (points[high].x - points[low].x) * t,
    y: points[low].y + (points[high].y - points[low].y) * t,
    width: typeof width === 'number' ? width : width[low] + (width[high] - width[low]) * t,
  }
}

export interface RunMeasurement {
  /** Horizontal length of the centreline. */
  length: number
  /** Elevation lost from start to end. */
  drop: number
  /** Steepest descent or climb over any 30 m. */
  maxGradient: number
  /** Longest continuous stretch below 6 degrees, outside the hub allowances. */
  longestFlat: number
  /** Largest climb above any earlier point, with heights averaged over 30 m. */
  maxRise: number
  /** Steepest angle between the two piste edges, square to the centreline. */
  maxSideTilt: number
  minTurnRadius: number
  selfCrossing: boolean
  /** Smallest edge-to-edge gap between two legs of the run, or Infinity. */
  switchbackGap: number
  minWidth: number
  maxWidth: number
  /** Largest change of width per metre along the run. */
  maxWidthChange: number
}

/** Measure one centreline (top first) on the final terrain. */
export function measureRun(
  map: MeasuredMap,
  points: readonly MapPoint[],
  width: PisteWidth = SKI_RULES.pisteWidth,
): RunMeasurement {
  const path = createPath(points, width)
  const { length } = path
  const count = Math.max(1, Math.ceil(length / SAMPLE_STEP))
  const step = length / count
  const heights = new Float64Array(count + 1)
  for (let i = 0; i <= count; i++) {
    const point = pointAt(path, i * step)
    heights[i] = elevationAt(map, point.x, point.y)
  }
  const heightAt = (distance: number) => {
    const position = Math.min(count, Math.max(0, distance / step))
    const i = Math.min(count - 1, Math.floor(position))
    return heights[i] + (heights[i + 1] - heights[i]) * (position - i)
  }

  const halfWindow = Math.min(SKI_RULES.gradientWindow, length) / 2
  let maxGradient = 0
  let flat = 0
  let longestFlat = 0
  for (let i = 0; i <= count; i++) {
    const distance = i * step
    if (distance < halfWindow - 1e-6 || distance > length - halfWindow + 1e-6) {
      continue
    }
    const drop = heightAt(distance - halfWindow) - heightAt(distance + halfWindow)
    const angle = Math.atan2(drop, 2 * halfWindow) * DEGREES
    maxGradient = Math.max(maxGradient, Math.abs(angle))
    const nearHub =
      distance < SKI_RULES.hubAllowance || distance > length - SKI_RULES.hubAllowance
    flat = angle < SKI_RULES.flatGradient && !nearHub ? flat + step : 0
    longestFlat = Math.max(longestFlat, flat)
  }

  // Averages shrink towards the ends so they stay centred on each sample.
  const cumulative = new Float64Array(count + 2)
  for (let i = 0; i <= count; i++) cumulative[i + 1] = cumulative[i] + heights[i]
  let lowest = Infinity
  let maxRise = 0
  for (let i = 0; i <= count; i++) {
    const reach = Math.min(Math.round(halfWindow / step), i, count - i)
    const average = (cumulative[i + reach + 1] - cumulative[i - reach]) / (2 * reach + 1)
    lowest = Math.min(lowest, average)
    maxRise = Math.max(maxRise, average - lowest)
  }

  let maxSideTilt = 0
  for (let i = 0; i <= count; i++) {
    const distance = i * step
    const before = pointAt(path, Math.max(0, distance - SAMPLE_STEP))
    const after = pointAt(path, Math.min(length, distance + SAMPLE_STEP))
    const along = Math.hypot(after.x - before.x, after.y - before.y)
    if (along === 0) {
      continue
    }
    const centre = pointAt(path, distance)
    const acrossX = (-(after.y - before.y) / along) * (centre.width / 2)
    const acrossY = ((after.x - before.x) / along) * (centre.width / 2)
    const rise =
      elevationAt(map, centre.x + acrossX, centre.y + acrossY) -
      elevationAt(map, centre.x - acrossX, centre.y - acrossY)
    maxSideTilt = Math.max(maxSideTilt, Math.atan2(Math.abs(rise), centre.width) * DEGREES)
  }

  const widths = typeof width === 'number' ? [width] : width
  let maxWidthChange = 0
  for (let i = 1; i < widths.length; i++) {
    const along = path.distances[i] - path.distances[i - 1]
    const change = Math.abs(widths[i] - widths[i - 1])
    if (change > 0) maxWidthChange = Math.max(maxWidthChange, change / along)
  }

  return {
    length,
    drop: heights[0] - heights[count],
    maxGradient,
    longestFlat,
    maxRise,
    maxSideTilt,
    minTurnRadius: measureTurnRadius(path),
    selfCrossing: crossesItself(points),
    switchbackGap: measureSwitchbackGap(path),
    minWidth: widths.reduce((a, b) => Math.min(a, b)),
    maxWidth: widths.reduce((a, b) => Math.max(a, b)),
    maxWidthChange,
  }
}

/**
 * Parts of one run at least this far apart along it count as separate legs;
 * anything closer belongs to the same bend.
 */
export const LEG_DISTANCE = 300

/** Smallest edge-to-edge gap between separate legs of the same run. */
function measureSwitchbackGap(path: Path): number {
  const count = Math.ceil(path.length / 5)
  const samples = Array.from({ length: count + 1 }, (_, i) =>
    pointAt(path, (path.length * i) / count),
  )
  const apart = Math.ceil((LEG_DISTANCE * count) / path.length)
  let gap = Infinity
  for (let i = 0; i < samples.length; i++) {
    for (let j = i + apart; j < samples.length; j++) {
      const [a, b] = [samples[i], samples[j]]
      gap = Math.min(gap, Math.hypot(a.x - b.x, a.y - b.y) - (a.width + b.width) / 2)
    }
  }
  return gap
}

/**
 * Smallest circle through a point of the path and its neighbours about 15 m
 * away on each side. Using the path's own points avoids flattening a sampled
 * curve between them; neighbours are capped at 30 m so that a sharp corner
 * between two long segments still measures as a sharp corner.
 */
function measureTurnRadius(path: Path): number {
  const { points, distances, length } = path
  const near = SKI_RULES.gradientWindow / 2
  const far = SKI_RULES.gradientWindow
  let minimum = Infinity
  for (let i = 1; i < points.length - 1; i++) {
    const distance = distances[i]
    if (distance < near || length - distance < near) {
      continue
    }
    let before = i - 1
    while (distance - distances[before] < near) before--
    let after = i + 1
    while (distances[after] - distance < near) after++
    const a = pointAt(path, Math.max(distances[before], distance - far))
    const b = points[i]
    const c = pointAt(path, Math.min(distances[after], distance + far))
    const twiceArea = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x))
    const sides =
      Math.hypot(b.x - a.x, b.y - a.y) *
      Math.hypot(c.x - b.x, c.y - b.y) *
      Math.hypot(c.x - a.x, c.y - a.y)
    if (twiceArea > 1e-6) {
      minimum = Math.min(minimum, sides / (2 * twiceArea))
    } else if (sides <= 1e-6) {
      minimum = 0
    }
  }
  return minimum
}

function side(a: MapPoint, b: MapPoint, p: MapPoint): number {
  return Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x))
}

function crossesItself(points: readonly MapPoint[]): boolean {
  for (let i = 1; i < points.length; i++) {
    for (let j = i + 2; j < points.length; j++) {
      const [a, b, c, d] = [points[i - 1], points[i], points[j - 1], points[j]]
      if (side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0) {
        // Collinear segments pass the test above without necessarily touching.
        const overlap =
          Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) <=
            Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) &&
          Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) <=
            Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y))
        if (overlap) return true
      }
    }
  }
  return false
}

/** Distance from `p` to a segment, and how far along it the nearest point is. */
function nearestOnSegment(p: MapPoint, a: MapPoint, b: MapPoint): { distance: number; t: number } {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSq = dx * dx + dy * dy
  const t =
    lengthSq > 0
      ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq))
      : 0
  return { distance: Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t), t }
}

/**
 * Smallest edge-to-edge gap between two pistes, ignoring the part of `first`
 * within `HUB_MERGE_RADIUS` of a shared hub. Negative means they overlap;
 * `Infinity` means only the hub areas could be compared.
 */
export function measureGap(
  first: readonly MapPoint[],
  second: readonly MapPoint[],
  sharedHubs: readonly MapPoint[],
  width: PisteWidth = SKI_RULES.pisteWidth,
  secondWidth: PisteWidth = SKI_RULES.pisteWidth,
): number {
  const path = createPath(first, width)
  const widthOfSecond = (i: number) =>
    typeof secondWidth === 'number' ? secondWidth : secondWidth[i]
  const count = Math.max(1, Math.ceil(path.length / SAMPLE_STEP))
  let minimum = Infinity
  for (let i = 0; i <= count; i++) {
    const point = pointAt(path, (i / count) * path.length)
    if (sharedHubs.some((hub) => Math.hypot(hub.x - point.x, hub.y - point.y) < HUB_MERGE_RADIUS)) {
      continue
    }
    for (let j = 1; j < second.length; j++) {
      const { distance, t } = nearestOnSegment(point, second[j - 1], second[j])
      const other = widthOfSecond(j - 1) + (widthOfSecond(j) - widthOfSecond(j - 1)) * t
      minimum = Math.min(minimum, distance - (point.width + other) / 2)
    }
  }
  return minimum
}

/** Lakes and the sea further than this from a run are not looked at, in metres. */
const WATER_SEARCH = 70

/**
 * Smallest distance from the edges of a piste to any water, and from its two
 * ends. Lakes and the sea reach half a sample past every sample under water.
 */
export function measureWaterGap(
  map: MeasuredMap,
  water: MeasuredWater,
  points: readonly MapPoint[],
  width: PisteWidth = SKI_RULES.pisteWidth,
): { piste: number; ends: number } {
  const { data, resolution, size } = map
  const cell = size / (resolution - 1)
  const isWet = (column: number, row: number) => {
    const height = data[row * resolution + column]
    if (height === water.seaLevel) return true
    const place = (index: number) =>
      Math.min(water.columns - 1, Math.floor((index / (resolution - 1)) * water.columns))
    const lake = water.lakes[water.cells[place(row) * water.columns + place(column)] - 1]
    return lake !== undefined && height < lake.level
  }
  const distanceFrom = (point: MapPoint) => {
    let nearest = Infinity
    for (const river of water.rivers) {
      for (let i = 1; i < river.points.length; i++) {
        const [a, b] = [river.points[i - 1], river.points[i]]
        const { distance, t } = nearestOnSegment(
          point,
          { x: a.x * size, y: a.y * size },
          { x: b.x * size, y: b.y * size },
        )
        nearest = Math.min(nearest, distance - (a.width + (b.width - a.width) * t) / 2)
      }
    }
    const last = resolution - 1
    const from = (metres: number) => Math.max(0, Math.ceil((metres - WATER_SEARCH) / cell))
    const to = (metres: number) => Math.min(last, Math.floor((metres + WATER_SEARCH) / cell))
    for (let row = from(point.y); row <= to(point.y); row++) {
      for (let column = from(point.x); column <= to(point.x); column++) {
        const distance = Math.hypot(column * cell - point.x, row * cell - point.y) - cell / 2
        if (distance < nearest && isWet(column, row)) nearest = distance
      }
    }
    return nearest
  }
  const path = createPath(points, width)
  const count = Math.max(1, Math.ceil(path.length / SAMPLE_STEP))
  let piste = Infinity
  let ends = Infinity
  for (let i = 0; i <= count; i++) {
    const point = pointAt(path, (i / count) * path.length)
    const distance = distanceFrom(point)
    piste = Math.min(piste, distance - point.width / 2)
    if (i === 0 || i === count) ends = Math.min(ends, distance)
  }
  return { piste, ends }
}

export interface Summit {
  x: number
  y: number
  /** Metres above the terrain base. */
  height: number
  /** Metres to climb back up after leaving this summit for a higher one. */
  prominence: number
}

/** Spacing in metres of the grid summits are looked for on. */
const SUMMIT_GRID = 32

/**
 * Every summit at least `minProminence` metres prominent, highest first. The
 * ground is flooded from the top down: where two rising islands meet, the lower
 * one's summit has its prominence.
 */
export function measureSummits(map: MeasuredMap, minProminence: number): Summit[] {
  const block = Math.max(1, Math.round((SUMMIT_GRID * (map.resolution - 1)) / map.size))
  const count = Math.ceil(map.resolution / block)
  const heights = new Float32Array(count * count).fill(-Infinity)
  const highest = new Int32Array(count * count)
  for (let i = 0; i < map.data.length; i++) {
    const node =
      Math.floor(Math.floor(i / map.resolution) / block) * count +
      Math.floor((i % map.resolution) / block)
    if (map.data[i] > heights[node]) {
      heights[node] = map.data[i]
      highest[node] = i
    }
  }
  const order = Array.from(heights.keys()).sort((a, b) => heights[b] - heights[a] || a - b)
  /** Island each point belongs to, named after its summit; -1 is under water. */
  const island = new Int32Array(count * count).fill(-1)
  const find = (node: number): number => {
    while (island[node] !== node) node = island[node] = island[island[node]]
    return node
  }
  const cell = map.size / (map.resolution - 1)
  const summits: Summit[] = []
  const finish = (top: number, saddle: number) => {
    const prominence = (heights[top] - saddle) * map.heightScale
    if (prominence < minProminence) return
    summits.push({
      x: (highest[top] % map.resolution) * cell,
      y: Math.floor(highest[top] / map.resolution) * cell,
      height: heights[top] * map.heightScale,
      prominence,
    })
  }
  for (const node of order) {
    island[node] = node
    const column = node % count
    const row = (node - column) / count
    for (let r = Math.max(0, row - 1); r <= Math.min(count - 1, row + 1); r++) {
      for (let c = Math.max(0, column - 1); c <= Math.min(count - 1, column + 1); c++) {
        const other = r * count + c
        if (island[other] < 0) continue
        const a = find(node)
        const b = find(other)
        if (a === b) continue
        const [keep, lose] = heights[a] >= heights[b] ? [a, b] : [b, a]
        if (lose !== node) finish(lose, heights[node])
        island[lose] = keep
      }
    }
  }
  finish(find(order[0]), heights[order[order.length - 1]])
  return summits.sort((a, b) => b.height - a.height)
}
