import type {
  SkiDiagnosticIssue,
  SkiDifficulty,
  SkiHub,
  SkiManualHub,
  SkiRun,
  SkiSlopesData,
  TerrainParams,
  WaterData,
} from '../types/terrain.ts'
import { BLEND_REACH, fadeChange, FIXED, limitChange, SHOULDER } from './skiBlending.ts'
import type { PixelWindow, StepLimits } from './skiBlending.ts'
import { checkSeparation, checkShape, checkSurface, checkWater, checkWidths } from './skiChecks.ts'
import type { RunFigures, SkiProblem } from './skiChecks.ts'
import { gradeProfile, resamplePath, smoothAlong } from './skiProfile.ts'
import {
  ACCESS_BLOCKED,
  ACCESS_FREE,
  createRouteGrid,
  createRoutePlanner,
  MAX_STARTS,
  sampleGrid,
} from './skiRouting.ts'
import type { HubSurface, PlannedRoute, RouteEnd, RouteGrid } from './skiRouting.ts'
import {
  getSkiLimits,
  HUB_ALLOWANCE,
  HUB_WATER_GAP,
  MAX_WIDTH_CHANGE,
  MERGE_RADIUS,
  sampleElevation,
  SKI_GRADIENTS,
  slopeOf,
  STEEP_GROUND_STEP,
  WATER_GAP,
} from './skiRules.ts'
import type { SkiLimits, SkiMap, SkiPath } from './skiRules.ts'
import { createWaterGround } from './waterGround.ts'
import { getMapSizeMeters } from './worldScale.ts'

/** Order in which difficulties take turns, so none is left with only scraps. */
const DIFFICULTIES: readonly SkiDifficulty[] = ['easy', 'intermediate', 'hard']

/** Margins kept from the limits so that later grading cannot cross them. */
const GRADIENT_MARGIN = 0.8
const MIN_GRADIENT = 6.8
const CUT_FILL_SHARE = 0.93
const TILT_SHARE = 0.8
/** Keeps limits intact through rounding to 32-bit heights, in metres. */
const ROUNDING_MARGIN = 0.002

const PATH_SPACING = 4
/** Gaussian smoothing of planned routes, in metres. */
const PATH_SMOOTHING = 18
/** Distance over which a route is bent onto the hub it ends at. */
const END_BEND_LENGTH = 150

/**
 * Automatic top hubs: share of the relief they should reach, the least that
 * will do for runs that cannot start any higher, and spacing.
 */
const TOP_RELIEF_SHARE = 0.5
const LOW_TOP_RELIEF_SHARE = 0.25
const TOP_SPACING = 250
/** High points closer than this, in metres, count as one mountain. */
const MOUNTAIN_SPACING = 1800
/** Elevation a top hub gives up in the ranking for each run it already has. */
const REUSE_HANDICAP = 150
/** Hubs this close to one in use should share it: handicap for not doing so. */
const HUB_NEIGHBOURHOOD = 600
const CROWDING_HANDICAP = 500
/** Automatic bottom hubs: share of the relief and height above the valley. */
const BOTTOM_RELIEF_SHARE = 0.45
const VALLEY_RADIUS = 500
const VALLEY_RISE = 90
/** Final part of a run that is searched for the valley line. */
const VALLEY_STOP_LENGTH = 120
/**
 * Smallest elevation loss of a run, as shares of the relief: long descents are
 * tried from every top before shorter ones. The last resort is in metres.
 */
const DROP_SHARES = [0.45, 0.3, 0.2]
const MIN_DROP = 150
/** Terrain with less relief than this, in metres, has no mountain to ski. */
const MIN_RELIEF = 150
/** Detours a route may take, as a multiple of the drop left, to end lower. */
const DESCENT_REWARD = 2.5
const SHARED_BOTTOM_BONUS = 250
const CROWDING_COST = 500

/** Tops within this distance, in metres, are searched from together. */
const TOP_GROUP_RADIUS = 700
/**
 * How much longer a route may be if its top ranks higher, as a multiple of the
 * length it takes to lose that height. Above 1, high tops are preferred.
 */
const TOP_REWARD = 1.5
/** Attempts per top hub, each steered away from where the last one failed. */
const ATTEMPTS_PER_TOP = 3
const RETRY_RADIUS = 90
const RETRY_PENALTY = 3

interface Hub extends SkiHub {
  /** Position in metres. */
  px: number
  py: number
  access: number
  uses: number
  /** Slope the first run at this hub gave it. */
  surface: HubSurface | null
}

/** A problem with its position in metres, to steer the next attempt away. */
interface LocatedProblem extends SkiProblem {
  x: number
  y: number
}

interface AcceptedRun {
  difficulty: SkiDifficulty
  top: Hub
  bottom: Hub
  path: SkiPath
  widths: Float64Array
  figures: RunFigures
  /** Pixels its blending may have changed. */
  area: PixelWindow
}

function windowsOverlap(a: PixelWindow, b: PixelWindow): boolean {
  return (
    a.column < b.column + b.width && b.column < a.column + a.width &&
    a.row < b.row + b.height && b.row < a.row + a.height
  )
}

export function countRequestedRuns(
  params: Pick<TerrainParams, 'skiEasyRuns' | 'skiIntermediateRuns' | 'skiHardRuns'>,
): number {
  return params.skiEasyRuns + params.skiIntermediateRuns + params.skiHardRuns
}

/** Requested runs in the order they are made, alternating difficulties. */
function listRequests(params: TerrainParams): SkiDifficulty[] {
  const left = {
    easy: params.skiEasyRuns,
    intermediate: params.skiIntermediateRuns,
    hard: params.skiHardRuns,
  }
  const requests: SkiDifficulty[] = []
  while (left.easy + left.intermediate + left.hard > 0) {
    for (const difficulty of DIFFICULTIES) {
      if (left[difficulty] > 0) {
        left[difficulty]--
        requests.push(difficulty)
      }
    }
  }
  return requests
}

/** Smallest value within `radius` cells along rows and columns. */
function minimumAround(values: Float32Array, count: number, radius: number): Float32Array {
  const rows = new Float32Array(values.length)
  const result = new Float32Array(values.length)
  for (const [source, out, along, line] of [
    [values, rows, 1, count],
    [rows, result, count, 1],
  ] as const) {
    for (let a = 0; a < count; a++) {
      for (let b = 0; b < count; b++) {
        let minimum = Infinity
        for (let k = Math.max(0, b - radius); k <= Math.min(count - 1, b + radius); k++) {
          minimum = Math.min(minimum, source[a * line + k * along])
        }
        out[a * line + b * along] = minimum
      }
    }
  }
  return result
}

interface Relief {
  base: number
  range: number
  valley: Float32Array
}

function measureRelief(grid: RouteGrid): Relief {
  const sorted = grid.heights.slice().sort()
  const base = sorted[Math.floor((sorted.length - 1) * 0.01)]
  return {
    base,
    range: sorted[sorted.length - 1] - base,
    valley: minimumAround(
      grid.heights,
      grid.count,
      Math.max(1, Math.round(VALLEY_RADIUS / grid.spacing)),
    ),
  }
}

/** High points spread over the map, highest first. */
function findTopHubs(
  grid: RouteGrid,
  relief: Relief,
  margin: number,
  size: number,
  isLand: (x: number, y: number) => boolean,
  taken: readonly Hub[],
): { px: number; py: number }[] {
  const { count, spacing, heights } = grid
  const threshold = relief.base + relief.range * LOW_TOP_RELIEF_SHARE
  const candidates: number[] = []
  for (let i = 0; i < heights.length; i++) {
    const x = (i % count) * spacing
    const y = Math.floor(i / count) * spacing
    if (heights[i] < threshold || x < margin || y < margin) continue
    if (x > size - margin || y > size - margin || !isLand(x, y)) continue
    candidates.push(i)
  }
  candidates.sort((a, b) => heights[b] - heights[a] || a - b)
  const near = new Uint8Array(heights.length)
  const reach = Math.ceil(TOP_SPACING / spacing)
  const occupy = (px: number, py: number) => {
    const row = Math.round(py / spacing)
    const column = Math.round(px / spacing)
    for (let r = Math.max(0, row - reach); r <= Math.min(count - 1, row + reach); r++) {
      for (let c = Math.max(0, column - reach); c <= Math.min(count - 1, column + reach); c++) {
        if (Math.hypot(c * spacing - px, r * spacing - py) < TOP_SPACING) near[r * count + c] = 1
      }
    }
  }
  for (const hub of taken) occupy(hub.px, hub.py)
  const found: { px: number; py: number }[] = []
  for (const i of candidates) {
    if (near[i] !== 0) continue
    const px = (i % count) * spacing
    const py = Math.floor(i / count) * spacing
    found.push({ px, py })
    occupy(px, py)
  }
  return found
}

interface Mountain {
  px: number
  py: number
  runs: number
}

/** A top hub in use or placed by hand, or a free spot that may become one. */
interface Top {
  px: number
  py: number
  hub: Hub | null
  mountain: Mountain
  /** Difficulties and rounds, see `Round`, that no run could be made for. */
  exhausted: Set<string>
  /** Difficulties a way down has been found for, however short. */
  passable: Set<SkiDifficulty>
}

/** One round of trying all tops for a run. */
interface Round {
  name: string
  minDrop: number
  /** Accept only runs that use a hub placed by hand that has none yet. */
  placedOnly: boolean
}
const keyOf = (difficulty: SkiDifficulty, round: Round) => `${difficulty} ${round.name}`

/** Group top spots into mountains around the highest ones. */
function createTops(
  spots: readonly { px: number; py: number; hub: Hub | null }[],
  heightAt: (x: number, y: number) => number,
): Top[] {
  const mountains: Mountain[] = []
  const found = new Map<(typeof spots)[number], Mountain>()
  const highestFirst = [...spots].sort((a, b) => heightAt(b.px, b.py) - heightAt(a.px, a.py))
  for (const spot of highestFirst) {
    const distance = (mountain: Mountain) =>
      Math.hypot(mountain.px - spot.px, mountain.py - spot.py)
    let nearest: Mountain | null = null
    for (const mountain of mountains) {
      if (nearest === null || distance(mountain) < distance(nearest)) nearest = mountain
    }
    if (nearest === null || distance(nearest) >= MOUNTAIN_SPACING) {
      nearest = { px: spot.px, py: spot.py, runs: 0 }
      mountains.push(nearest)
    }
    found.set(spot, nearest)
  }
  return spots.map((spot) => ({
    ...spot,
    mountain: found.get(spot) as Mountain,
    exhausted: new Set(),
    passable: new Set(),
  }))
}

/** Holds the finished terrain while runs are added to and removed from it. */
class SlopeBuilder {
  readonly map: SkiMap
  /** Terrain including every accepted run. */
  readonly final: SkiMap
  private readonly limits: SkiLimits
  private readonly change: Float32Array
  /** Change prescribed on piste pixels, and the run that prescribes it. */
  private readonly wanted: Float32Array
  // Runs are numbered from 1, so `MAX_TOTAL_RUNS` has to stay below 256.
  private readonly owner: Uint8Array
  private readonly roles: Uint8Array
  private readonly sea: number | null
  /** 1 on samples of rivers and lakes, or null without any. */
  private readonly kept: Uint8Array | null

  constructor(map: SkiMap, limits: SkiLimits, sea: number | null, kept: Uint8Array | null) {
    this.map = map
    this.limits = limits
    this.sea = sea
    this.kept = kept
    this.final = { ...map, data: map.data.slice() }
    this.change = new Float32Array(map.data.length)
    this.wanted = new Float32Array(map.data.length)
    this.owner = new Uint8Array(map.data.length)
    this.roles = new Uint8Array(map.data.length)
  }

  isWater(index: number): boolean {
    return (
      (this.sea !== null && this.map.data[index] === this.sea) ||
      (this.kept !== null && this.kept[index] === 1)
    )
  }

  ownerAt(x: number, y: number): number {
    const { cell, resolution } = this.map
    return this.owner[Math.round(y / cell) * resolution + Math.round(x / cell)]
  }

  /**
   * First and last column of a window that lie near the path, for each row.
   * Runs often cross their window diagonally, leaving most of it untouched.
   */
  spansAround(path: SkiPath, area: PixelWindow): Int32Array {
    const { cell } = this.map
    const reach = Math.ceil((BLEND_REACH + this.limits.width) / cell)
    const spans = new Int32Array(area.height * 2)
    for (let row = 0; row < area.height; row++) spans[row * 2] = area.width
    for (let i = 0; i < path.xs.length; i++) {
      const row = Math.round(path.ys[i] / cell) - area.row
      const column = Math.round(path.xs[i] / cell) - area.column
      for (let r = Math.max(0, row - reach); r <= Math.min(area.height - 1, row + reach); r++) {
        const wide = Math.ceil(Math.sqrt(reach * reach - (r - row) ** 2))
        spans[r * 2] = Math.min(spans[r * 2], column - wide)
        spans[r * 2 + 1] = Math.max(spans[r * 2 + 1], column + wide)
      }
    }
    return spans
  }

  windowAround(path: SkiPath): PixelWindow {
    const { cell, resolution } = this.map
    const reach = BLEND_REACH + this.limits.width
    const low = (values: Float64Array) =>
      Math.max(0, Math.floor((values.reduce((a, b) => Math.min(a, b)) - reach) / cell))
    const high = (values: Float64Array) =>
      Math.min(
        resolution - 1,
        Math.ceil((values.reduce((a, b) => Math.max(a, b)) + reach) / cell),
      )
    const column = low(path.xs)
    const row = low(path.ys)
    return {
      column,
      row,
      width: high(path.xs) - column + 1,
      height: high(path.ys) - row + 1,
    }
  }

  /** Prescribe a graded piste; pixels of earlier runs keep their own. */
  addPiste(id: number, path: SkiPath, { heights, tilts, widths }: GradedPiste): void {
    const { map, limits, owner, wanted, roles } = this
    const { cell, resolution, data, heightScale } = map
    const overhang = cell * 2.25
    const reach = limits.width / 2 + overhang
    const nearest = new Map<number, number>()
    const { xs, ys } = path
    // Pistes end square; a rounded cap would stand out from the slope.
    const nearEnd = Math.ceil(reach / path.spacing) + 1
    const outward = (from: number, to: number) => {
      const length = Math.hypot(xs[to] - xs[from], ys[to] - ys[from])
      return { x: xs[to], y: ys[to], dx: (xs[to] - xs[from]) / length, dy: (ys[to] - ys[from]) / length }
    }
    const start = outward(1, 0)
    const end = outward(xs.length - 2, xs.length - 1)
    const beyond = (tip: typeof start, x: number, y: number) =>
      (x - tip.x) * tip.dx + (y - tip.y) * tip.dy > overhang
    for (let i = 1; i < xs.length; i++) {
      const ax = xs[i - 1]
      const ay = ys[i - 1]
      const dx = xs[i] - ax
      const dy = ys[i] - ay
      const lengthSq = dx * dx + dy * dy
      const length = Math.sqrt(lengthSq)
      const firstRow = Math.max(0, Math.ceil((Math.min(ay, ys[i]) - reach) / cell))
      const lastRow = Math.min(resolution - 1, Math.floor((Math.max(ay, ys[i]) + reach) / cell))
      const firstColumn = Math.max(0, Math.ceil((Math.min(ax, xs[i]) - reach) / cell))
      const lastColumn = Math.min(
        resolution - 1,
        Math.floor((Math.max(ax, xs[i]) + reach) / cell),
      )
      for (let row = firstRow; row <= lastRow; row++) {
        for (let column = firstColumn; column <= lastColumn; column++) {
          const px = column * cell - ax
          const py = row * cell - ay
          const along = (px * dx + py * dy) / lengthSq
          if (i <= nearEnd && beyond(start, column * cell, row * cell)) continue
          if (i >= xs.length - nearEnd && beyond(end, column * cell, row * cell)) continue
          const t = Math.min(1, Math.max(0, along))
          const distance = Math.hypot(px - dx * t, py - dy * t)
          const half = (widths[i - 1] + (widths[i] - widths[i - 1]) * t) / 2
          if (distance > half + overhang) continue
          const index = row * resolution + column
          if (owner[index] !== 0 && owner[index] !== id) continue
          const known = nearest.get(index)
          if (known !== undefined && known <= distance) continue
          nearest.set(index, distance)
          owner[index] = id
          // Edge heights are read between pixels, so keep the next ones out as well.
          roles[index] = distance <= half + cell * 0.75 ? FIXED : SHOULDER
          const across = (dx * py - dy * px) / length
          // Past either end the piste carries on at the same gradient.
          const onLine = (i === 1 && along < 0) || (i === xs.length - 1 && along > 1) ? along : t
          const height = heights[i - 1] + (heights[i] - heights[i - 1]) * onLine
          const tilt = tilts[i - 1] + (tilts[i] - tilts[i - 1]) * t
          wanted[index] = height + tilt * across - data[index] * heightScale
        }
      }
    }
  }

  /** Most the change may differ between two touching pixels. */
  private stepBetween(a: number, b: number): number {
    const { data, heightScale } = this.map
    const natural = Math.abs(data[a] - data[b]) * heightScale
    // Just above the threshold rounding decides, so the smaller step is safe.
    return natural > STEEP_GROUND_STEP + ROUNDING_MARGIN ? this.limits.steepStep : this.limits.step
  }

  /** Copy a window, to put it back exactly if the next run is refused. */
  save(area: PixelWindow): () => void {
    const { change, owner, final } = this
    const rows = Array.from({ length: area.height }, (_, row) => {
      const start = (area.row + row) * this.map.resolution + area.column
      const end = start + area.width
      return {
        start,
        change: change.slice(start, end),
        owner: owner.slice(start, end),
        final: final.data.slice(start, end),
      }
    })
    return () => {
      for (const row of rows) {
        change.set(row.change, row.start)
        owner.set(row.owner, row.start)
        final.data.set(row.final, row.start)
      }
    }
  }

  /** Recompute the change and the finished terrain inside a window. */
  rebuild(area: PixelWindow, spans: Int32Array): void {
    const { map, limits, change, wanted, owner, roles, final } = this
    const { resolution, data, heightScale, cell } = map
    const { width, height } = area
    const local = new Float32Array(width * height)
    const localRoles = new Uint8Array(width * height)
    const lowest = new Float32Array(width * height)
    const highest = new Float32Array(width * height)
    const steps: StepLimits = {
      left: new Float32Array(width * height),
      above: new Float32Array(width * height),
    }
    const limit = limits.cutFill - ROUNDING_MARGIN
    const last = resolution - 1
    for (let row = 0, k = 0; row < height; row++) {
      const mapRow = area.row + row
      for (let column = 0; column < width; column++, k++) {
        const mapColumn = area.column + column
        const i = mapRow * resolution + mapColumn
        local[k] = change[i]
        if (column > 0) steps.left[k] = this.stepBetween(i, i - 1) - ROUNDING_MARGIN
        if (row > 0) steps.above[k] = this.stepBetween(i, i - resolution) - ROUNDING_MARGIN
        // Ground away from the path keeps its change; see `limitChange`.
        const ring =
          row === 0 || column === 0 || row === height - 1 || column === width - 1 ||
          column < spans[row * 2] || column > spans[row * 2 + 1]
        if (ring) {
          localRoles[k] = FIXED
        } else if (owner[i] !== 0) {
          local[k] = wanted[i]
          localRoles[k] = roles[i]
        }
        if (
          mapRow === 0 || mapColumn === 0 || mapRow === last || mapColumn === last ||
          this.isWater(i)
        ) {
          local[k] = 0
          localRoles[k] = FIXED
        } else {
          lowest[k] = -Math.min(limit, data[i] * heightScale)
          highest[k] = Math.min(limit, (1 - data[i]) * heightScale)
        }
      }
    }
    fadeChange(local, localRoles, width, height, cell)
    limitChange(local, lowest, highest, width, height, steps)
    for (let row = 0, k = 0; row < height; row++) {
      let i = (area.row + row) * resolution + area.column
      for (let column = 0; column < width; column++, k++, i++) {
        change[i] = local[k]
        final.data[i] = local[k] === 0 ? data[i] : data[i] + local[k] / heightScale
      }
    }
  }

  /** Whether the blending limits hold for every pixel of the finished terrain. */
  respectsLimits(): boolean {
    const { data, resolution, heightScale } = this.map
    const finished = this.final.data
    const { cutFill } = this.limits
    const changeAt = (i: number) => (finished[i] - data[i]) * heightScale
    for (let row = 0, i = 0; row < resolution; row++) {
      let previous = 0
      for (let column = 0; column < resolution; column++, i++) {
        const value = changeAt(i)
        if (Math.abs(value) > cutFill) return false
        if (column > 0 && Math.abs(value - previous) > this.stepBetween(i, i - 1)) return false
        if (row > 0) {
          const above = i - resolution
          if (Math.abs(value - changeAt(above)) > this.stepBetween(i, above)) return false
        }
        previous = value
      }
    }
    return true
  }
}

/** Turn a planned route into a smooth path that ends exactly at its hub. */
function finishPath(route: PlannedRoute, end: { px: number; py: number } | null): SkiPath {
  const planned = resamplePath(route.xs, route.ys, PATH_SPACING)
  const xs = smoothAlong(planned.xs, PATH_SMOOTHING / PATH_SPACING)
  const ys = smoothAlong(planned.ys, PATH_SMOOTHING / PATH_SPACING)
  if (end !== null) {
    const last = xs.length - 1
    const dx = end.px - xs[last]
    const dy = end.py - ys[last]
    const bend = Math.min(last, Math.round(END_BEND_LENGTH / PATH_SPACING))
    for (let k = 0; k <= bend; k++) {
      const t = 1 - k / bend
      const weight = t * t * (3 - 2 * t)
      xs[last - k] += dx * weight
      ys[last - k] += dy * weight
    }
  }
  return resamplePath(xs, ys, PATH_SPACING)
}

/** Stop a run before the valley line instead of on the slope beyond it. */
function stopBeforeValley(map: SkiMap, path: SkiPath, width: number): SkiPath {
  const { xs, ys, spacing } = path
  const from = Math.max(1, xs.length - 1 - Math.round(VALLEY_STOP_LENGTH / spacing))
  let lowest = from
  for (let i = from; i < xs.length; i++) {
    if (sampleElevation(map, xs[i], ys[i]) < sampleElevation(map, xs[lowest], ys[lowest])) {
      lowest = i
    }
  }
  if (lowest === xs.length - 1) return path
  const end = Math.max(from, lowest - Math.round(width / 2 / spacing)) + 1
  return { xs: xs.slice(0, end), ys: ys.slice(0, end), spacing }
}

/** Leeway in metres where a run meets the surface of an earlier one. */
const JOIN_ROOM = 0.4

/** Slope of a finished run at its first or last point. */
function hubSurface(map: SkiMap, path: SkiPath, index: number, width: number): HubSurface {
  const { xs, ys } = path
  const inner = index === 0 ? Math.min(4, xs.length - 1) : Math.max(0, index - 4)
  const [from, to] = index === 0 ? [index, inner] : [inner, index]
  const dx = xs[to] - xs[from]
  const dy = ys[to] - ys[from]
  const length = Math.hypot(dx, dy)
  const dirX = dx / length
  const dirY = dy / length
  const slope =
    (sampleElevation(map, xs[to], ys[to]) - sampleElevation(map, xs[from], ys[from])) / length
  // Beside the inner point: the outermost edges are partly rounded off.
  const edge = (side: number) =>
    sampleElevation(
      map,
      xs[inner] - (dirY * side * width) / 2,
      ys[inner] + (dirX * side * width) / 2,
    )
  const tilt = (edge(1) - edge(-1)) / width
  return { east: dirX * slope - dirY * tilt, south: dirY * slope + dirX * tilt }
}

interface GradedPiste {
  heights: Float64Array
  /** Slope across the piste, rising to its right-hand side as seen from the top. */
  tilts: Float64Array
  widths: Float64Array
}

/** Room for the height of the centre, in metres, below which a piste narrows. */
const NARROW_ROOM = 5
const WIDTH_STEP = 3
/** Points over which changes of width are rounded off, to each side. */
const WIDTH_ROUNDING = 4

/** Keep widths at or below `wanted` while changing them only gradually. */
function easeWidths(wanted: Float64Array, spacing: number): Float64Array {
  const last = wanted.length - 1
  const around = (values: Float64Array, i: number, combine: (a: number, b: number) => number) => {
    let result = values[i]
    for (let k = 1; k <= WIDTH_ROUNDING; k++) {
      result = combine(result, values[Math.max(0, i - k)])
      result = combine(result, values[Math.min(last, i + k)])
    }
    return result
  }
  const eased = wanted.map((_, i) => around(wanted, i, Math.min))
  const most = MAX_WIDTH_CHANGE * 0.95 * spacing
  for (let i = 1; i <= last; i++) eased[i] = Math.min(eased[i], eased[i - 1] + most)
  for (let i = last - 1; i >= 0; i--) eased[i] = Math.min(eased[i], eased[i + 1] + most)
  return eased.map((_, i) => around(eased, i, (a, b) => a + b) / (2 * WIDTH_ROUNDING + 1))
}

function gradePiste(
  builder: SlopeBuilder,
  path: SkiPath,
  difficulty: SkiDifficulty,
  limits: SkiLimits,
): GradedPiste | SkiProblem {
  const { map, final } = builder
  const { xs, ys, spacing } = path
  const count = xs.length
  const ground = new Float64Array(count)
  const room = new Float64Array(count)
  const natural = new Float64Array(count)
  const maxTilt = limits.sideSlope * TILT_SHARE
  // Where another piste is already graded, follow it instead of the ground.
  const isTaken = (x: number, y: number) => builder.ownerAt(x, y) !== 0
  /** Heights of both piste edges, `half` metres from the centre. */
  const edgesAt = (i: number, half: number) => {
    const before = Math.max(0, i - 1)
    const after = Math.min(count - 1, i + 1)
    const length = Math.hypot(xs[after] - xs[before], ys[after] - ys[before])
    const ax = (-(ys[after] - ys[before]) / length) * half
    const ay = ((xs[after] - xs[before]) / length) * half
    const taken = isTaken(xs[i], ys[i])
    const leftTaken = isTaken(xs[i] - ax, ys[i] - ay)
    const rightTaken = isTaken(xs[i] + ax, ys[i] + ay)
    return {
      taken,
      leftTaken,
      rightTaken,
      left: sampleElevation(taken || leftTaken ? final : map, xs[i] - ax, ys[i] - ay),
      right: sampleElevation(taken || rightTaken ? final : map, xs[i] + ax, ys[i] + ay),
    }
  }
  for (let i = 0; i < count; i++) {
    const half = limits.width / 2
    const { taken, leftTaken, rightTaken, left, right } = edgesAt(i, half)
    ground[i] = sampleElevation(taken ? final : map, xs[i], ys[i])
    natural[i] = (right - left) / limits.width
    if (taken) {
      room[i] = JOIN_ROOM
      // Carry the other piste's side tilt on across the edge between them.
      if (leftTaken && !rightTaken) natural[i] = (ground[i] - left) / half
      else if (rightTaken && !leftTaken) natural[i] = (right - ground[i]) / half
    }
  }
  const smoothed = smoothAlong(natural, 24 / spacing)
  const tilts = smoothed.map((tilt) => Math.min(maxTilt, Math.max(-maxTilt, tilt)))
  const maxChange = limits.cutFill * CUT_FILL_SHARE
  /** How far the centre may leave the ground before an edge needs too much. */
  const roomAt = (i: number, width: number) => {
    const { left, right } = edgesAt(i, width / 2)
    const rise = (tilts[i] * width) / 2
    return maxChange - Math.max(Math.abs(ground[i] + rise - right), Math.abs(ground[i] - rise - left))
  }
  const wanted = Float64Array.from({ length: count }, (_, i) => {
    let width = limits.width
    if (room[i] > 0) return width
    while (width > limits.minWidth && roomAt(i, width) < NARROW_ROOM) {
      width = Math.max(limits.minWidth, width - WIDTH_STEP)
    }
    return width
  })
  const widths = easeWidths(wanted, spacing)
  for (let i = 0; i < count; i++) {
    if (room[i] > 0) continue
    const { leftTaken, rightTaken, left, right } = edgesAt(i, widths[i] / 2)
    if (leftTaken !== rightTaken) {
      // One edge is given, so the side tilt limits how far the centre may be off.
      ground[i] = leftTaken ? left : right
      room[i] = (limits.sideSlope * 0.95 * widths[i]) / 2
      continue
    }
    room[i] = roomAt(i, widths[i])
    if (room[i] <= 0) {
      return {
        code: 'height_limit',
        message: `Levelling the piste would need more than ${limits.cutFill} m of cut or fill.`,
        index: i,
      }
    }
  }
  const heights = gradeProfile(ground, room, spacing, {
    minSlope: slopeOf(MIN_GRADIENT),
    maxSlope: slopeOf(SKI_GRADIENTS[difficulty].max - GRADIENT_MARGIN),
    hubPoints: Math.floor(HUB_ALLOWANCE / spacing) - 1,
  })
  if (typeof heights === 'number') {
    return {
      code: 'height_limit',
      message: `Keeping an even gradient would need more than ${limits.cutFill} m of cut or fill.`,
      index: heights,
    }
  }
  return { heights, tilts, widths }
}

/**
 * Plan, grade and check ski runs, writing accepted ones into `data`.
 *
 * `data` must already include every other terrain pass: nothing may change it
 * afterwards, because each run is checked on exactly this result.
 * `onProgress` is told how many of the requested runs have been dealt with.
 */
export function applySkiSlopes(
  data: Float32Array,
  resolution: number,
  params: TerrainParams,
  onProgress?: (done: number, total: number) => void,
  water?: WaterData,
): SkiSlopesData {
  const issues: SkiDiagnosticIssue[] = []
  const requests = listRequests(params)
  const hubs: Hub[] = []
  const accepted: AcceptedRun[] = []
  const finish = (): SkiSlopesData => describe(hubs, accepted, requests.length, issues, params)

  const size = getMapSizeMeters(resolution)
  const map: SkiMap = {
    data,
    resolution,
    size,
    cell: size / (resolution - 1),
    heightScale: params.worldHeight,
  }
  const limits = getSkiLimits(params)
  const margin = limits.width / 2 + (limits.cutFill / limits.step) * map.cell + 20
  if (size <= 4 * margin || resolution < 33) {
    issues.push({ code: 'no_mountain', message: `A ${size} m map is too small for a ski run.` })
    return finish()
  }
  const sea = params.islandMode ? Math.fround(params.islandBorderHeight) : null
  const grid = createRouteGrid(map)
  const relief = measureRelief(grid)
  if (relief.range < MIN_RELIEF) {
    issues.push({
      code: 'no_mountain',
      message: `The terrain only rises ${relief.range.toFixed(0)} m, which is not enough for a ski run.`,
    })
    return finish()
  }

  const { count, spacing } = grid
  const access = new Uint16Array(count * count)
  if (sea !== null) {
    for (let i = 0; i < access.length; i++) {
      const row = Math.min(resolution - 1, Math.round((Math.floor(i / count) * spacing) / map.cell))
      const column = Math.min(resolution - 1, Math.round(((i % count) * spacing) / map.cell))
      if (data[row * resolution + column] <= sea + 0.002) access[i] = ACCESS_BLOCKED
    }
  }
  const waterGround =
    water === undefined ? null : createWaterGround(data, resolution, size, water)
  if (waterGround !== null) {
    // With some room for smoothing the route.
    const gap = Math.max(limits.width / 2 + WATER_GAP, HUB_WATER_GAP) + 4
    for (let i = 0; i < access.length; i++) {
      const distance = waterGround.distanceTo((i % count) * spacing, Math.floor(i / count) * spacing)
      if (distance < gap) access[i] = ACCESS_BLOCKED
    }
  }
  const nodeAt = (x: number, y: number) =>
    Math.round(y / spacing) * count + Math.round(x / spacing)

  const addHub = (
    kind: SkiHub['kind'],
    source: SkiHub['source'],
    px: number,
    py: number,
    id?: string,
  ): Hub => {
    const number = hubs.filter((hub) => hub.kind === kind && hub.source === source).length + 1
    let name = id?.trim() || `${source}-${kind}-${number}`
    while (hubs.some((hub) => hub.id === name)) name += '-2'
    const hub: Hub = {
      id: name,
      kind,
      source,
      x: px / size,
      y: py / size,
      px,
      py,
      access: 1 + (hubs.length % (ACCESS_BLOCKED - 1)),
      uses: 0,
      surface: null,
    }
    hubs.push(hub)
    return hub
  }

  const manual: readonly SkiManualHub[] = params.skiHubMode === 'auto' ? [] : params.skiManualHubs
  for (const hub of manual) {
    addHub(hub.kind, 'manual', hub.x * size, hub.y * size, hub.id)
  }
  const inWater = new Set<Hub>()
  for (const hub of hubs) {
    if (waterGround === null || waterGround.distanceTo(hub.px, hub.py) >= HUB_WATER_GAP + 1) continue
    inWater.add(hub)
    issues.push({
      code: 'hub_in_water',
      hubId: hub.id,
      message: `A ${hub.kind} hub is in water or less than ${HUB_WATER_GAP} m from it. Place it further away.`,
    })
  }
  const useAuto = params.skiHubMode !== 'manual'
  if (!useAuto) {
    const missing = (['top', 'bottom'] as const).filter(
      (kind) => !hubs.some((hub) => hub.kind === kind && !inWater.has(hub)),
    )
    if (missing.length > 0) {
      issues.push({
        code: 'no_hubs',
        message: `Manual mode needs at least one ${missing.join(' and one ')} hub${inWater.size > 0 ? ' away from water' : ''}.`,
      })
      return finish()
    }
  }

  const spots = useAuto
    ? findTopHubs(grid, relief, margin, size, (x, y) => access[nodeAt(x, y)] === ACCESS_FREE, hubs)
    : []
  const tops = createTops(
    [
      ...hubs
        .filter((hub) => hub.kind === 'top' && !inWater.has(hub))
        .map((hub) => ({ px: hub.px, py: hub.py, hub })),
      ...spots.map((spot) => ({ ...spot, hub: null })),
    ],
    (x, y) => sampleGrid(grid, grid.heights, x, y),
  )
  if (tops.length === 0) {
    issues.push({ code: 'no_mountain', message: 'There is no high ground to start a run from.' })
    return finish()
  }

  const builder = new SlopeBuilder(map, limits, sea, waterGround?.kept ?? null)
  const planner = createRoutePlanner(map, grid, limits)
  /** Why each top was given up, per difficulty; `null` when no route was found. */
  const failures: Record<SkiDifficulty, Map<string, { problem: SkiProblem | null; count: number }>> =
    { easy: new Map(), intermediate: new Map(), hard: new Map() }
  const drops = DROP_SHARES.map((share) => relief.range * share)
  if (drops[drops.length - 1] > MIN_DROP) drops.push(MIN_DROP)
  const shortest = drops[drops.length - 1]
  const rounds: Round[] = [
    { name: 'placed', minDrop: shortest, placedOnly: true },
    ...drops.map((minDrop) => ({ name: String(minDrop), minDrop, placedOnly: false })),
  ]

  const nearUsedTop = (x: number, y: number) =>
    hubs.some(
      (hub) =>
        hub.kind === 'top' &&
        hub.uses > 0 &&
        Math.hypot(hub.px - x, hub.py - y) < HUB_NEIGHBOURHOOD,
    )

  const highestEnd = relief.base + relief.range * BOTTOM_RELIEF_SHARE
  /** Height above the valley of every point a run may end at, else `Infinity`. */
  const endHeights = Float32Array.from(grid.heights, (height, i) => {
    const above = height - relief.valley[i]
    return height > highestEnd || above > VALLEY_RISE ? Infinity : above
  })
  /** Extra cost of ending beside a bottom hub in use instead of at it. */
  const crowding = new Float32Array(count * count)
  function crowd(hub: Hub): void {
    const reach = Math.ceil(HUB_NEIGHBOURHOOD / spacing)
    const column = Math.round(hub.px / spacing)
    const row = Math.round(hub.py / spacing)
    for (let r = Math.max(0, row - reach); r <= Math.min(count - 1, row + reach); r++) {
      for (let c = Math.max(0, column - reach); c <= Math.min(count - 1, column + reach); c++) {
        if (Math.hypot(c * spacing - hub.px, r * spacing - hub.py) < HUB_NEIGHBOURHOOD) {
          crowding[r * count + c] = CROWDING_COST
        }
      }
    }
  }

  const penalty = new Float32Array(count * count)

  function addRun(difficulty: SkiDifficulty): Omit<SkiDiagnosticIssue, 'difficulty'> | null {
    const target = slopeOf(SKI_GRADIENTS[difficulty].target)
    const endCost = useAuto
      ? endHeights.map((above, i) => (DESCENT_REWARD * above) / target + crowding[i])
      : null
    const ends: RouteEnd[] = []
    const endHubs: Hub[] = []
    for (const hub of hubs) {
      if (hub.kind !== 'bottom' || inWater.has(hub)) continue
      endHubs.push(hub)
      const ground = sampleGrid(grid, grid.heights, hub.px, hub.py)
      const above = Math.max(0, ground - sampleGrid(grid, relief.valley, hub.px, hub.py))
      // Hubs placed by hand should be used before any other place to stop.
      const bonus = hub.source === 'manual' && hub.uses === 0 ? 1e6 : SHARED_BOTTOM_BONUS
      ends.push({
        x: hub.px,
        y: hub.py,
        access: hub.access,
        surface: hub.surface,
        cost: (DESCENT_REWARD * above) / target - bonus,
      })
    }
    const heightOf = (top: Top) =>
      sampleGrid(grid, grid.heights, top.px, top.py) - relief.base
    const isLow = (top: Top) =>
      top.hub?.source !== 'manual' && heightOf(top) < relief.range * TOP_RELIEF_SHARE
    const isWaiting = (hub: Hub | null) =>
      hub?.source === 'manual' && hub.uses === 0 && !inWater.has(hub)
    const rank = (top: Top) => {
      return (
        heightOf(top) -
        (top.hub?.uses ?? 0) * REUSE_HANDICAP -
        (top.hub === null && nearUsedTop(top.px, top.py) ? CROWDING_HANDICAP : 0)
      )
    }
    for (const round of rounds) {
      const { minDrop, placedOnly } = round
      if (placedOnly && !hubs.some(isWaiting)) continue
      const key = keyOf(difficulty, round)
      const order = tops
        .filter((top) => heightOf(top) >= minDrop && !top.exhausted.has(key))
        .map((top) => ({ top, rank: rank(top), low: isLow(top) }))
        // Hubs placed by hand go first, then high ground before lower shoulders;
        // among those the mountain with the fewest runs.
        .sort(
          (a, b) =>
            Number(isWaiting(b.top.hub)) - Number(isWaiting(a.top.hub)) ||
            Number(a.low) - Number(b.low) ||
            a.top.mountain.runs - b.top.mountain.runs ||
            b.rank - a.rank,
        )
      for (const { top } of order) {
        const zone = access[nodeAt(top.px, top.py)]
        if (zone !== ACCESS_FREE && zone !== top.hub?.access) giveUp(top, key, difficulty, null)
      }
      for (const first of order) {
        let previous: LocatedProblem | null = null
        for (let attempt = 0; !first.top.exhausted.has(key); attempt++) {
          // Search from this top and its neighbours at once: where no route
          // leaves any of them, one search is enough to know. Hubs placed by
          // hand are searched from alone, because they have to be used.
          const group = order.filter(
            ({ top, low }) =>
              top === first.top ||
              (!isWaiting(first.top.hub) &&
                !isWaiting(top.hub) &&
                low === first.low &&
                !top.exhausted.has(key) &&
                top.mountain === first.top.mountain &&
                Math.hypot(top.px - first.top.px, top.py - first.top.py) < TOP_GROUP_RADIUS),
          )
          group.sort((a, b) => Number(b === first) - Number(a === first) || b.rank - a.rank)
          group.length = Math.min(group.length, MAX_STARTS)
          const bestRank = Math.max(...group.map((entry) => entry.rank))
          const starts = group.map(({ top, rank }) => ({
            x: top.px,
            y: top.py,
            cost: ((bestRank - rank) * TOP_REWARD) / target,
            access: top.hub?.access ?? ACCESS_BLOCKED - 1,
            surface: top.hub?.surface,
          }))
          const search = (leastDrop: number) =>
            planner.find({
              starts,
              ends,
              endCost,
              highestEnd,
              access,
              penalty,
              targetSlope: target,
              maxSlope: slopeOf(SKI_GRADIENTS[difficulty].max - GRADIENT_MARGIN),
              minSlope: slopeOf(MIN_GRADIENT),
              minDrop: leastDrop,
              margin,
            })
          // Where not even a short run finds a way down, no longer one will.
          let route: PlannedRoute | null = null
          if (!group.some(({ top }) => top.passable.has(difficulty))) {
            route = search(shortest)
            if (route === null) {
              for (const every of rounds) {
                for (const { top } of group) giveUp(top, keyOf(difficulty, every), difficulty, null)
              }
              break
            }
            group[route.start].top.passable.add(difficulty)
          }
          if (route === null || route.drop < minDrop) route = search(minDrop)
          const endHub = route !== null && route.end >= 0 ? endHubs[route.end] : null
          if (
            route === null ||
            (placedOnly && !isWaiting(group[route.start].top.hub) && !isWaiting(endHub))
          ) {
            for (const { top } of group) giveUp(top, key, difficulty, null)
            break
          }
          const { top } = group[route.start]
          const problem = tryRun(difficulty, top, route, endHub)
          if (problem === null) {
            penalty.fill(0)
            return null
          }
          // Failing twice in one place, or right at the start, will not improve.
          const stuck = (x: number, y: number) =>
            Math.hypot(problem.x - x, problem.y - y) < RETRY_RADIUS
          if (
            attempt + 1 >= ATTEMPTS_PER_TOP ||
            stuck(top.px, top.py) ||
            (previous !== null && stuck(previous.x, previous.y))
          ) {
            giveUp(top, key, difficulty, problem)
          }
          previous = problem
          discourage(problem)
        }
        penalty.fill(0)
      }
    }
    const [common] = [...failures[difficulty].values()].sort((a, b) => b.count - a.count)
    if (common?.problem) return { code: common.problem.code, message: common.problem.message }
    return {
      code: 'no_route',
      message:
        (!useAuto
          ? 'No way down between your hubs'
          : accepted.length === 0
            ? 'No way down from the high ground'
            : 'No free way down is left that') +
        ` stays under ${SKI_GRADIENTS[difficulty].max}° without breaking the side tilt, cut and fill or blending limits.`,
    }
  }

  /** Later runs only take up more room, so trying a top again is pointless. */
  function giveUp(
    top: Top,
    key: string,
    difficulty: SkiDifficulty,
    problem: SkiProblem | null,
  ): void {
    top.exhausted.add(key)
    const code = problem?.code ?? 'no_route'
    const known = failures[difficulty].get(code)
    if (known === undefined) failures[difficulty].set(code, { problem, count: 1 })
    else known.count++
  }

  function discourage(problem: LocatedProblem): void {
    const reach = Math.ceil(RETRY_RADIUS / spacing)
    const column = Math.round(problem.x / spacing)
    const row = Math.round(problem.y / spacing)
    for (let r = Math.max(0, row - reach); r <= Math.min(count - 1, row + reach); r++) {
      for (let c = Math.max(0, column - reach); c <= Math.min(count - 1, column + reach); c++) {
        const distance = Math.hypot(c - column, r - row) * spacing
        if (distance < RETRY_RADIUS) {
          penalty[r * count + c] += RETRY_PENALTY * (1 - distance / RETRY_RADIUS)
        }
      }
    }
  }

  /** Grade a planned route, keeping it only if everything passes. */
  function tryRun(
    difficulty: SkiDifficulty,
    top: Top,
    route: PlannedRoute,
    endHub: Hub | null,
  ): LocatedProblem | null {
    const finished = finishPath(route, endHub)
    const path = endHub === null ? stopBeforeValley(map, finished, limits.width) : finished
    const fail = (problem: SkiProblem): LocatedProblem => {
      return { ...problem, x: path.xs[problem.index], y: path.ys[problem.index] }
    }
    const shape = checkShape(path, limits)
    if (shape !== null) return fail(shape)
    for (const run of accepted) {
      const shared: { x: number; y: number }[] = []
      if (top.hub !== null && run.top === top.hub) shared.push({ x: top.px, y: top.py })
      if (endHub !== null && run.bottom === endHub) shared.push({ x: endHub.px, y: endHub.py })
      const separation = checkSeparation(path, run.path, shared, limits)
      if (separation !== null) return fail(separation)
    }
    const graded = gradePiste(builder, path, difficulty, limits)
    if ('code' in graded) return fail(graded)

    if (waterGround !== null) {
      const wet = checkWater(path, graded.widths, waterGround.distanceTo)
      if (wet !== null) return fail(wet)
    }

    const id = accepted.length + 1
    const area = builder.windowAround(path)
    const undo = builder.save(area)
    builder.addPiste(id, path, graded)
    builder.rebuild(area, builder.spansAround(path, area))
    const { widths } = graded
    const figures: RunFigures = { averageSlope: 0, maxSlope: 0, drop: 0 }
    let problem =
      checkWidths(widths, path.spacing, limits) ??
      checkSurface(builder.final, path, widths, difficulty, limits, figures)
    if (problem === null) {
      const spoiled = accepted.some(
        (run) =>
          windowsOverlap(run.area, area) &&
          checkSurface(builder.final, run.path, run.widths, run.difficulty, limits) !== null,
      )
      if (spoiled) {
        problem = {
          code: 'separation',
          message: 'The run would disturb the surface of another piste.',
          index: path.xs.length >> 1,
        }
      }
    }
    if (problem !== null) {
      undo()
      return fail(problem)
    }

    const topHub = top.hub ?? addHub('top', 'auto', top.px, top.py)
    top.hub = topHub
    const last = path.xs.length - 1
    const bottomHub = endHub ?? addHub('bottom', 'auto', path.xs[last], path.ys[last])
    topHub.surface ??= hubSurface(builder.final, path, 0, widths[0])
    bottomHub.surface ??= hubSurface(builder.final, path, last, widths[last])
    top.mountain.runs++
    topHub.uses++
    if (bottomHub.uses++ === 0) crowd(bottomHub)
    accepted.push({ difficulty, top: topHub, bottom: bottomHub, path, widths, figures, area })
    reserve(path, topHub, bottomHub)
    return null
  }

  /** Close the ground around a new run to later ones, except beside its hubs. */
  function reserve(path: SkiPath, topHub: Hub, bottomHub: Hub): void {
    const clearance = limits.width + limits.gap + spacing
    const reach = Math.ceil(clearance / spacing)
    for (let i = 0; i < path.xs.length; i += 4) {
      const x = path.xs[i]
      const y = path.ys[i]
      const column = Math.round(x / spacing)
      const row = Math.round(y / spacing)
      for (let r = Math.max(0, row - reach); r <= Math.min(count - 1, row + reach); r++) {
        for (let c = Math.max(0, column - reach); c <= Math.min(count - 1, column + reach); c++) {
          if (Math.hypot(c * spacing - x, r * spacing - y) > clearance) continue
          const node = r * count + c
          const shared = [topHub, bottomHub].find(
            (hub) => Math.hypot(c * spacing - hub.px, r * spacing - hub.py) < MERGE_RADIUS - spacing,
          )
          if (access[node] !== ACCESS_BLOCKED) access[node] = shared?.access ?? ACCESS_BLOCKED
        }
      }
    }
  }

  const refused = new Map<SkiDifficulty, Omit<SkiDiagnosticIssue, 'difficulty'>>()
  for (const [done, difficulty] of requests.entries()) {
    onProgress?.(done, requests.length)
    // Later runs only take up more room, so a refusal stands.
    const problem = refused.get(difficulty) ?? addRun(difficulty)
    if (problem !== null) {
      refused.set(difficulty, problem)
      issues.push({ ...problem, difficulty })
    }
  }

  if (accepted.length > 0) {
    if (!builder.respectsLimits()) {
      // Cannot happen by construction; keep the original terrain if it ever does.
      accepted.length = 0
      issues.push({
        code: 'added_step',
        message: 'The runs were removed because blending them broke a height limit.',
      })
    } else {
      data.set(builder.final.data)
    }
  }
  for (const hub of hubs) {
    if (hub.source === 'manual' && hub.uses === 0 && !inWater.has(hub)) {
      issues.push({
        code: 'hub_unused',
        hubId: hub.id,
        message: `No run could use the ${hub.kind} hub "${hub.id}".`,
      })
    }
  }
  return finish()
}

function describe(
  hubs: readonly Hub[],
  accepted: readonly AcceptedRun[],
  requestedRuns: number,
  issues: SkiDiagnosticIssue[],
  params: TerrainParams,
): SkiSlopesData {
  const publicHubs = hubs.map(({ id, kind, source, x, y }): SkiHub => ({ id, kind, source, x, y }))
  const runs = accepted.map(({ difficulty, top, bottom, path, widths, figures }, i): SkiRun => {
    const size = getMapSizeMeters(params.resolution)
    return {
      id: `run-${i + 1}`,
      topHubId: top.id,
      bottomHubId: bottom.id,
      difficulty,
      points: Array.from(path.xs, (x, k) => ({ x: x / size, y: path.ys[k] / size })),
      width: params.skiRunWidth,
      widths: Array.from(widths),
      length: path.spacing * (path.xs.length - 1),
      ...figures,
    }
  })
  return {
    hubs: publicHubs,
    topHubs: publicHubs.filter(({ kind }) => kind === 'top'),
    bottomHubs: publicHubs.filter(({ kind }) => kind === 'bottom'),
    runs,
    diagnostics: { requestedRuns, acceptedRuns: runs.length, issues },
  }
}
