import { STEEP_GROUND_STEP } from './skiRules.ts'
import type { SkiLimits, SkiMap } from './skiRules.ts'

/** Approximate spacing in metres of the smoothed grid routes are planned on. */
const GRID_SPACING = 16
const GRID_BLUR_PASSES = 2
/** Compass directions a route may travel in. */
const HEADINGS = 24
const HEADING_ANGLE = (2 * Math.PI) / HEADINGS
/** Heading change per step: straight on, a gentle bend, or the tightest turn. */
const TURNS = [0, -1, 1, -2, 2] as const
const TURN_COSTS = [0, 0.15, 0.15, 2.5, 2.5] as const
/** Extra cost of bending one way right after the other. */
const SWING_COST = 1.5
/** Routes are planned with wider turns than required, leaving room to smooth. */
const TURN_RADIUS_MARGIN = 1.12
/** Farthest a run may end from its top hub, along either axis. */
const SEARCH_REACH = 2600
/** Search areas start at multiples of this, in metres, so searches share them. */
const AREA_STEP = 1700
/** Ends are told apart by height in steps of this, in metres, when estimating. */
const ESTIMATE_HEIGHT_STEP = 600
/** Most estimates kept at once. */
const MAX_ESTIMATES = 60
/** Share of the cut/fill and step limits that planning may use up. */
const CUT_FILL_SHARE = 0.85
const CENTRE_CHANGE_SHARE = 0.7
const STEP_SHARE = 0.95
const SIDE_SLOPE_SHARE = 0.9
/** How much small cliffs in the ground narrow the range of slopes. */
const CLIFF_WEIGHT = 5
/** Cost per metre of using up the step limit, which leaves nothing for bumps. */
const STEP_COST = 1.5
/** Pistes deeper in the ground than this, in metres, are a state of their own. */
const DUG_IN = 2.5
/** Extra cost per metre where the piste has to be narrower than asked for. */
const NARROW_COST = 0.6

/** Terrain averaged over about 40 m, plus the cost of revisiting bad spots. */
export interface RouteGrid {
  count: number
  spacing: number
  heights: Float32Array
}

const blockSize = (map: SkiMap) => Math.max(1, Math.round(GRID_SPACING / map.cell))

/** Average the ground around each grid point, then smooth it. */
export function createRouteGrid(map: SkiMap): RouteGrid {
  const { data, resolution, cell, heightScale } = map
  const block = blockSize(map)
  const count = Math.floor((resolution - 1) / block) + 1
  let values = new Float32Array(count * count)
  const reach = block >> 1
  for (let row = 0; row < count; row++) {
    const firstY = Math.max(0, row * block - reach)
    const lastY = Math.min(resolution - 1, row * block + reach)
    for (let column = 0; column < count; column++) {
      const firstX = Math.max(0, column * block - reach)
      const lastX = Math.min(resolution - 1, column * block + reach)
      let sum = 0
      for (let y = firstY; y <= lastY; y++) {
        for (let x = firstX; x <= lastX; x++) sum += data[y * resolution + x] * heightScale
      }
      values[row * count + column] = sum / ((lastY - firstY + 1) * (lastX - firstX + 1))
    }
  }
  for (let pass = 0; pass < GRID_BLUR_PASSES; pass++) {
    const blurred = new Float32Array(values.length)
    for (let row = 0; row < count; row++) {
      const up = Math.max(0, row - 1) * count
      const down = Math.min(count - 1, row + 1) * count
      for (let column = 0; column < count; column++) {
        const left = Math.max(0, column - 1)
        const right = Math.min(count - 1, column + 1)
        const line = (offset: number) =>
          values[offset + left] + 2 * values[offset + column] + values[offset + right]
        blurred[row * count + column] = (line(up) + 2 * line(row * count) + line(down)) / 16
      }
    }
    values = blurred
  }
  return { count, spacing: block * cell, heights: values }
}

/** Slopes a piste may have at each grid point, as rise per metre. */
interface SlopeRange {
  low: Float32Array
  high: Float32Array
}

/**
 * Slopes the added step allows along rows (`stride` 1) or columns (`stride` =
 * resolution): each pixel may be graded that much steeper or gentler than it
 * is. Averaged only over the pixels around each grid point, because a strip of
 * ground just below `STEEP_GROUND_STEP` stops a piste however steep it is
 * further on. Small cliffs that the added step cannot smooth out remain in the
 * piste, so they take away from the slopes left to choose from.
 */
function measureSlopeRange(map: SkiMap, limits: SkiLimits, stride: number): SlopeRange {
  const { data, resolution, cell, heightScale } = map
  const block = blockSize(map)
  const count = Math.floor((resolution - 1) / block) + 1
  const reach = block >> 1
  const slope = new Float32Array(count * count)
  const step = new Float32Array(count * count)
  const cliffs = new Float32Array(count * count)
  const gentleStep = limits.step * STEP_SHARE
  const steepStep = limits.steepStep * STEP_SHARE
  // Every pixel of the map is read twice here, so this makes no calls per pixel.
  for (let row = 0, node = 0; row < count; row++) {
    const firstY = Math.max(0, row * block - reach)
    const lastY = Math.min(resolution - 1, row * block + reach)
    for (let column = 0; column < count; column++, node++) {
      const firstX = Math.max(0, column * block - reach)
      const lastX = Math.min(resolution - 1, column * block + reach)
      const samples = (lastY - firstY + 1) * (lastX - firstX + 1)
      let slopeSum = 0
      let stepSum = 0
      for (let y = firstY; y <= lastY; y++) {
        for (let x = firstX; x <= lastX; x++) {
          const i = y * resolution + x
          const before = (stride === 1 ? x : y) > 0 ? i - stride : i
          const natural = (data[i] - data[before]) * heightScale
          slopeSum += natural
          stepSum += Math.abs(natural) > STEEP_GROUND_STEP ? steepStep : gentleStep
        }
      }
      slope[node] = slopeSum / samples
      step[node] = stepSum / samples
      const middle = slope[node]
      let cliffSum = 0
      for (let y = firstY; y <= lastY; y++) {
        for (let x = firstX; x <= lastX; x++) {
          const i = y * resolution + x
          const before = (stride === 1 ? x : y) > 0 ? i - stride : i
          const natural = (data[i] - data[before]) * heightScale
          const allowed = Math.abs(natural) > STEEP_GROUND_STEP ? steepStep : gentleStep
          const beyond = Math.abs(natural - middle) - allowed
          if (beyond > 0) cliffSum += beyond
        }
      }
      cliffs[node] = cliffSum / samples
    }
  }
  const room = step.map((allowed, i) => Math.max(0, allowed - CLIFF_WEIGHT * cliffs[i]) / cell)
  return {
    low: slope.map((middle, i) => middle / cell - room[i]),
    high: slope.map((middle, i) => middle / cell + room[i]),
  }
}

export function sampleGrid(grid: RouteGrid, values: Float32Array, x: number, y: number): number {
  const last = grid.count - 1
  const column = Math.min(last, Math.max(0, x / grid.spacing))
  const row = Math.min(last, Math.max(0, y / grid.spacing))
  const c = Math.min(last - 1, column | 0)
  const r = Math.min(last - 1, row | 0)
  const fx = column - c
  const fy = row - r
  const i = r * grid.count + c
  const north = values[i] + (values[i + 1] - values[i]) * fx
  const south =
    values[i + grid.count] + (values[i + grid.count + 1] - values[i + grid.count]) * fx
  return north + (south - north) * fy
}

/** Values of `RouteRequest.access` other than a hub number. */
export const ACCESS_FREE = 0
export const ACCESS_BLOCKED = 65535

/** Slope of an already graded hub: rise per metre eastwards and southwards. */
export interface HubSurface {
  east: number
  south: number
}

export interface RouteEnd {
  x: number
  y: number
  /** Extra cost of ending here; lower is preferred. */
  cost: number
  /** `access` value this hub's surroundings carry. */
  access: number
  /** Set when an earlier run has shaped the ground here. */
  surface?: HubSurface | null
}

export interface RouteStart {
  x: number
  y: number
  /** Cost of starting here instead of at the best place; at least 0. */
  cost: number
  /** `access` value this hub's surroundings carry. */
  access: number
  surface?: HubSurface | null
}

export interface RouteRequest {
  /** Places the route may start from. They should lie close together. */
  starts: readonly RouteStart[]
  /** Hubs the route may end at exactly. */
  ends: readonly RouteEnd[]
  /** Cost of ending at any point of the grid, or `Infinity` where not allowed. */
  endCost: Float32Array | null
  /** Highest ground `endCost` allows ending on. */
  highestEnd: number
  /** Per grid point: free, blocked, or usable only by runs of one hub. */
  access: Uint16Array
  /** Per grid point: extra cost per metre, used to steer retries elsewhere. */
  penalty: Float32Array
  targetSlope: number
  maxSlope: number
  minSlope: number
  /** Smallest elevation loss from start to end. */
  minDrop: number
  /** Distance to keep from the map edge. */
  margin: number
}

export interface PlannedRoute {
  xs: number[]
  ys: number[]
  /** Index into `starts`. */
  start: number
  /** Index into `ends`, or -1 when it ends on open ground. */
  end: number
  /** Elevation of the ground lost from start to end. */
  drop: number
  cost: number
}

/** How far from an exact end hub a route may stop before being bent onto it. */
const END_TOLERANCE = 12

/** Most places one search may start from. */
export const MAX_STARTS = 255

/**
 * Weight of the cost still to come. On an even slope thousands of routes cost
 * the same; above 1 the search follows one of them instead of trying them all.
 */
const HASTE = 1.1

/** Stop searching once no other route can be cheaper by more than this. */
const GOOD_ENOUGH = 400

/** Smallest value first; equal values come out in a fixed order. */
class MinHeap {
  size = 0
  private values = new Float64Array(1 << 14)
  private items = new Int32Array(1 << 14)

  push(value: number, item: number): void {
    if (this.size === this.values.length) {
      const values = new Float64Array(this.size * 2)
      values.set(this.values)
      this.values = values
      const items = new Int32Array(this.size * 2)
      items.set(this.items)
      this.items = items
    }
    const { values, items } = this
    let i = this.size++
    while (i > 0) {
      const above = (i - 1) >> 1
      if (values[above] <= value) break
      values[i] = values[above]
      items[i] = items[above]
      i = above
    }
    values[i] = value
    items[i] = item
  }

  /** Smallest value; the heap must not be empty. */
  peek(): number {
    return this.values[0]
  }

  pop(): number {
    const { values, items } = this
    const result = items[0]
    const size = --this.size
    const value = values[size]
    const item = items[size]
    let i = 0
    for (;;) {
      let child = 2 * i + 1
      if (child >= size) break
      if (child + 1 < size && values[child + 1] < values[child]) child++
      if (values[child] >= value) break
      values[i] = values[child]
      items[i] = items[child]
      i = child
    }
    values[i] = value
    items[i] = item
    return result
  }
}

/**
 * States reached by a search, in the order they were found. Only a few percent
 * of all states ever are, so `slots` points from a state to its entry here.
 */
class ReachedStates {
  count = 0
  state = new Int32Array(1 << 17)
  cost = new Float64Array(1 << 17)
  /** Entry this one was reached from, or -1 at a start. */
  parent = new Int32Array(1 << 17)
  x = new Float32Array(1 << 17)
  y = new Float32Array(1 << 17)
  /** Height of the piste above the ground. */
  offset = new Float32Array(1 << 17)
  turn = new Int8Array(1 << 17)
  /** Index into `starts`. */
  origin = new Uint8Array(1 << 17)
  closed = new Uint8Array(1 << 17)
  /** Entry of every state plus 1, or 0 when it has not been reached. */
  readonly slots: Int32Array

  constructor(stateCount: number) {
    this.slots = new Int32Array(stateCount)
  }

  clear(): void {
    for (let i = 0; i < this.count; i++) this.slots[this.state[i]] = 0
    this.count = 0
  }

  /** Entry for a state reached for the first time. */
  add(state: number): number {
    if (this.count === this.state.length) this.grow()
    const entry = this.count++
    this.slots[state] = entry + 1
    this.state[entry] = state
    this.closed[entry] = 0
    return entry
  }

  private grow(): void {
    const longer = <T extends { set(values: T): void; length: number }>(
      values: T,
      create: (length: number) => T,
    ): T => {
      const result = create(values.length * 2)
      result.set(values)
      return result
    }
    this.state = longer(this.state, (n) => new Int32Array(n))
    this.cost = longer(this.cost, (n) => new Float64Array(n))
    this.parent = longer(this.parent, (n) => new Int32Array(n))
    this.x = longer(this.x, (n) => new Float32Array(n))
    this.y = longer(this.y, (n) => new Float32Array(n))
    this.offset = longer(this.offset, (n) => new Float32Array(n))
    this.turn = longer(this.turn, (n) => new Int8Array(n))
    this.origin = longer(this.origin, (n) => new Uint8Array(n))
    this.closed = longer(this.closed, (n) => new Uint8Array(n))
  }
}

/** Finds routes that respect gradient, turn radius, side slope and cut/fill. */
export interface RoutePlanner {
  grid: RouteGrid
  find(request: RouteRequest): PlannedRoute | null
}

/**
 * About the least cost of finishing a run from each grid point of an area, or
 * `Infinity` where no end can be reached from.
 */
interface CostEstimate {
  left: number
  top: number
  maxSlope: number
  /** Highest ground a run may end on. */
  ceiling: number
  firstColumn: number
  firstRow: number
  columns: number
  costs: Float32Array
}

/** Cost per metre of a gradient: 1 at the target, more towards either limit. */
function gradientCost(slope: number, request: RouteRequest): number {
  const { targetSlope, maxSlope, minSlope } = request
  const off =
    slope > targetSlope
      ? (slope - targetSlope) / (maxSlope - targetSlope)
      : (targetSlope - slope) / (targetSlope - minSlope)
  return 1 + 1.2 * off * off
}

export function createRoutePlanner(map: SkiMap, grid: RouteGrid, limits: SkiLimits): RoutePlanner {
  const radius = limits.turnRadius * TURN_RADIUS_MARGIN
  const stepLength = radius * 2 * HEADING_ANGLE
  const cellSize = stepLength * 0.8
  /** Cells across the whole map, and across the area one search covers. */
  const mapColumns = Math.ceil(map.size / cellSize) + 1
  const columns = Math.min(
    mapColumns,
    Math.ceil((2 * SEARCH_REACH + AREA_STEP) / cellSize) + 1,
  )
  const areaSize = columns * cellSize
  // A position, a heading, and whether the piste is dug into the ground: only
  // from there can it cross the fall line of a slope steeper than itself.
  const stateCount = columns * columns * HEADINGS * 2
  let known: ReachedStates | null = null
  const heap = new MinHeap()
  // Kept while runs are added: those only close ground, which cannot make
  // finishing cheaper. A new bottom hub can, but only a little, so an estimate
  // that does not know it yet still guides well.
  const estimates: CostEstimate[] = []

  // Displacement of each step, and the direction across the piste at its end.
  const stepX = new Float64Array(HEADINGS * TURNS.length)
  const stepY = new Float64Array(HEADINGS * TURNS.length)
  for (let heading = 0; heading < HEADINGS; heading++) {
    TURNS.forEach((turn, t) => {
      const bend = turn * HEADING_ANGLE
      const chord = bend === 0 ? stepLength : (stepLength * Math.sin(bend / 2)) / (bend / 2)
      const direction = heading * HEADING_ANGLE + bend / 2
      stepX[heading * TURNS.length + t] = Math.cos(direction) * chord
      stepY[heading * TURNS.length + t] = Math.sin(direction) * chord
    })
  }
  const reach = limits.width / 2 + 4
  const narrowReach = limits.minWidth / 2 + 4
  /** Where the slope is checked beside the centre. */
  const inner = limits.minWidth / 2
  const acrossX = Float64Array.from({ length: HEADINGS }, (_, h) => -Math.sin(h * HEADING_ANGLE))
  const acrossY = Float64Array.from({ length: HEADINGS }, (_, h) => Math.cos(h * HEADING_ANGLE))
  // The added step applies along rows and columns, so both limit the slope.
  const east = measureSlopeRange(map, limits, 1)
  const south = measureSlopeRange(map, limits, map.resolution)
  /** `east.low`, `east.high`, `south.low` and `south.high` of each point side by side. */
  const slopeRanges = new Float32Array(grid.heights.length * 4)
  for (let i = 0; i < grid.heights.length; i++) {
    slopeRanges[i * 4] = east.low[i]
    slopeRanges[i * 4 + 1] = east.high[i]
    slopeRanges[i * 4 + 2] = south.low[i]
    slopeRanges[i * 4 + 3] = south.high[i]
  }
  const middleOf = ({ low, high }: SlopeRange, i: number) => (low[i] + high[i]) / 2
  const roomOf = ({ low, high }: SlopeRange, i: number) => (high[i] - low[i]) / 2
  /** Steepest climb of the ground a piste can level out, a little generous. */
  const mostClimb = grid.heights.map((_, i) => Math.max(roomOf(east, i), roomOf(south, i)) * 1.5)
  const sideSlope = limits.sideSlope * SIDE_SLOPE_SHARE
  const maxEdge = limits.cutFill * CUT_FILL_SHARE
  const maxCentre = limits.cutFill * CENTRE_CHANGE_SHARE

  /** What a piste with certain gradients can do at each grid point. */
  interface Terrain {
    /** Whether it can cross the point at all. */
    crossable: Uint8Array
    /** Whether the ground is so steep that turning needs digging in first. */
    steep: Uint8Array
    /**
     * Cells and headings of the whole map found to leave no gradient at all
     * within the step limit, so that later searches need not work it out again.
     */
    blocked: Uint8Array
  }
  const terrains = new Map<number, Terrain>()
  function findTerrain({ minSlope, maxSlope }: RouteRequest): Terrain {
    const found = terrains.get(maxSlope)
    if (found !== undefined) return found
    const crossable = Uint8Array.from(grid.heights, (_, i) => {
      const groundEast = middleOf(east, i)
      const groundSouth = middleOf(south, i)
      // A little generous, because routes pass between the grid points too.
      const roomEast = roomOf(east, i) * 1.1
      const roomSouth = roomOf(south, i) * 1.1
      for (let h = 0; h < HEADINGS; h++) {
        const across = groundEast * acrossX[h] + groundSouth * acrossY[h]
        const tilt = Math.min(sideSlope, Math.max(-sideSlope, across))
        const descent = groundSouth * acrossX[h] - groundEast * acrossY[h]
        const slope = Math.min(maxSlope, Math.max(minSlope, descent))
        const offEast = tilt * acrossX[h] - slope * acrossY[h] - groundEast
        const offSouth = tilt * acrossY[h] + slope * acrossX[h] - groundSouth
        if (Math.abs(offEast) <= roomEast && Math.abs(offSouth) <= roomSouth) return 1
      }
      return 0
    })
    // A half turn is pi / 2 times as long as the ground it crosses.
    const steep = Uint8Array.from(grid.heights, (_, i) =>
      Number(Math.hypot(middleOf(east, i), middleOf(south, i)) > (maxSlope * Math.PI) / 2),
    )
    const blocked = new Uint8Array(mapColumns * mapColumns * HEADINGS)
    const terrain = { crossable, steep, blocked }
    terrains.set(maxSlope, terrain)
    return terrain
  }

  /**
   * Every metre costs at least 1 and every metre of height at least
   * `costPerDrop`. Penalties are left out, so that attempts share an estimate.
   */
  function estimateCosts(
    request: RouteRequest,
    left: number,
    top: number,
    lowest: number,
    costPerDrop: number,
  ): CostEstimate {
    const { access, endCost, ends, maxSlope } = request
    // Beyond the highest end, a higher ceiling makes no difference.
    let ceiling = endCost === null ? -Infinity : request.highestEnd
    for (const { x, y } of ends) ceiling = Math.max(ceiling, sampleGrid(grid, grid.heights, x, y))
    ceiling = Math.min(ceiling, Math.ceil(lowest / ESTIMATE_HEIGHT_STEP) * ESTIMATE_HEIGHT_STEP)
    const known = estimates.find(
      (other) =>
        other.left === left &&
        other.top === top &&
        other.maxSlope === maxSlope &&
        other.ceiling === ceiling,
    )
    if (known !== undefined) return known
    const { count, spacing, heights } = grid
    const { crossable } = findTerrain(request)
    const firstColumn = Math.max(0, Math.floor(left / spacing))
    const firstRow = Math.max(0, Math.floor(top / spacing))
    const width = Math.min(count - 1, Math.ceil((left + areaSize) / spacing)) - firstColumn + 1
    const height = Math.min(count - 1, Math.ceil((top + areaSize) / spacing)) - firstRow + 1
    const costs = new Float64Array(width * height).fill(Infinity)
    const finishAt = (column: number, row: number, cost: number) => {
      if (column < 0 || row < 0 || column >= width || row >= height) return
      const at = row * width + column
      costs[at] = Math.min(costs[at], cost)
    }
    if (endCost !== null) {
      for (let row = 0; row < height; row++) {
        for (let column = 0; column < width; column++) {
          const node = (firstRow + row) * count + firstColumn + column
          if (heights[node] - END_TOLERANCE <= ceiling && access[node] === ACCESS_FREE) {
            finishAt(column, row, endCost[node])
          }
        }
      }
    }
    for (const end of ends) {
      if (sampleGrid(grid, heights, end.x, end.y) - END_TOLERANCE > ceiling) continue
      const reach = Math.ceil(END_TOLERANCE / spacing)
      const column = Math.round(end.x / spacing) - firstColumn
      const row = Math.round(end.y / spacing) - firstRow
      for (let r = row - reach; r <= row + reach; r++) {
        for (let c = column - reach; c <= column + reach; c++) finishAt(c, r, end.cost)
      }
    }

    // Straight lines on the grid are up to 8% longer than in reality.
    const straight = 0.92 * spacing
    // No step costs less than the width of a bucket, so the points in one can
    // be settled in any order. That is much faster than sorting them.
    let cheapest = Infinity
    for (let at = 0; at < costs.length; at++) cheapest = Math.min(cheapest, costs[at])
    const perBucket = 1 / (straight * 0.999)
    /** Buckets as linked lists: the first point in each, and the one after each point. */
    const firstIn: number[] = []
    const nextIn = new Int32Array(costs.length)
    const bucketOf = new Int32Array(costs.length).fill(-1)
    const previousIn = new Int32Array(costs.length)
    /** Move a point to the bucket its cost belongs in. */
    const file = (at: number) => {
      const bucket = Math.floor((costs[at] - cheapest) * perBucket)
      const old = bucketOf[at]
      if (old === bucket) return
      if (old >= 0) {
        if (previousIn[at] >= 0) nextIn[previousIn[at]] = nextIn[at]
        else firstIn[old] = nextIn[at]
        if (nextIn[at] >= 0) previousIn[nextIn[at]] = previousIn[at]
      }
      while (firstIn.length <= bucket) firstIn.push(-1)
      nextIn[at] = firstIn[bucket]
      previousIn[at] = -1
      if (firstIn[bucket] >= 0) previousIn[firstIn[bucket]] = at
      firstIn[bucket] = at
      bucketOf[at] = bucket
    }
    for (let at = 0; at < costs.length; at++) if (costs[at] < Infinity) file(at)
    for (let b = 0; b < firstIn.length; b++) {
      for (let at = firstIn[b]; at >= 0; at = nextIn[at]) {
        const cost = costs[at]
        const row = Math.floor(at / width)
        const column = at % width
        const groundHeight = heights[(firstRow + row) * count + firstColumn + column]
        for (let dy = -1; dy <= 1; dy++) {
          const r = row + dy
          if (r < 0 || r >= height) continue
          for (let dx = -1; dx <= 1; dx++) {
            const c = column + dx
            if (c < 0 || c >= width) continue
            const next = r * width + c
            const diagonal = dx !== 0 && dy !== 0
            const least = cost + (diagonal ? Math.SQRT2 * straight : straight)
            if (least >= costs[next]) continue
            const above = (firstRow + r) * count + firstColumn + c
            if (crossable[above] === 0 || access[above] === ACCESS_BLOCKED) continue
            const drop = heights[above] - groundHeight
            const length = diagonal ? Math.SQRT2 * spacing : spacing
            if (-drop > mostClimb[above] * length) continue
            const total = Math.max(least, cost + costPerDrop * drop)
            if (total >= costs[next]) continue
            costs[next] = total
            file(next)
          }
        }
      }
    }
    const estimate = {
      left, top, maxSlope, ceiling, firstColumn, firstRow, columns: width,
      costs: Float32Array.from(costs),
    }
    if (estimates.length >= MAX_ESTIMATES) estimates.shift()
    estimates.push(estimate)
    return estimate
  }

  /** What stays the same during one search. */
  interface Search {
    request: RouteRequest
    reached: ReachedStates
    estimate: CostEstimate
    terrain: Terrain
    /** North-west corner of the area searched, in cells. */
    leftCell: number
    topCell: number
    startAccess: readonly number[]
    /** `access` values of the hubs that can be reached. */
    endZones: ReadonlySet<number>
    costPerDrop: number
  }

  const { heights } = grid
  const perSpacing = 1 / grid.spacing
  const nodeAt = (px: number, py: number) =>
    Math.round(py * perSpacing) * grid.count + Math.round(px * perSpacing)
  const costToGo = (estimate: CostEstimate, px: number, py: number) =>
    estimate.costs[
      (((py * perSpacing + 0.5) | 0) - estimate.firstRow) * estimate.columns +
        ((px * perSpacing + 0.5) | 0) -
        estimate.firstColumn
    ]

  /**
   * Take every step a route may take next from a state. This runs millions of
   * times. It is a function of its own, outside `find`, because JavaScript
   * engines keep functions fast that are called often, but kept giving up on
   * one long loop holding all of this.
   */
  function expand(search: Search, entry: number, ground: number): void {
    const { request, reached, estimate, leftCell, topCell, startAccess, endZones, costPerDrop } =
      search
    const { steep, blocked } = search.terrain
    const { access, penalty, maxSlope, minSlope } = request
    const lowEdge = request.margin
    const highEdge = map.size - request.margin
    const here = reached.cost[entry]
    const heading = (reached.state[entry] >> 1) % HEADINGS
    const px = reached.x[entry]
    const py = reached.y[entry]
    const pisteOffset = reached.offset[entry]
    const lastTurn = reached.turn[entry]
    const from = reached.origin[entry]

    for (let t = 0; t < TURNS.length; t++) {
      const nx = px + stepX[heading * TURNS.length + t]
      const ny = py + stepY[heading * TURNS.length + t]
      if (nx < lowEdge || ny < lowEdge || nx > highEdge || ny > highEdge) continue
      const column = ((nx / cellSize) | 0) - leftCell
      const row = ((ny / cellSize) | 0) - topCell
      if (column < 0 || row < 0 || column >= columns || row >= columns) continue
      const nextHeading = (heading + TURNS[t] + HEADINGS) % HEADINGS
      const place =
        ((row + topCell) * mapColumns + column + leftCell) * HEADINGS + nextHeading
      if (blocked[place] !== 0) continue
      const next = ((row * columns + column) * HEADINGS + nextHeading) * 2
      // The two entries of the place this step leads to: on it, or dug in.
      const onto = reached.slots[next] - 1
      const into = reached.slots[next + 1] - 1
      const node =
        ((ny * perSpacing + 0.5) | 0) * grid.count + ((nx * perSpacing + 0.5) | 0)
      const zone = access[node]
      if (zone !== ACCESS_FREE && zone !== startAccess[from] && !endZones.has(zone)) continue
      const toGo = costToGo(estimate, nx, ny)
      if (toGo === Infinity) continue

      const swing = TURNS[t] * lastTurn < 0 ? SWING_COST : 0
      // The terrain can only add to this, so skip sampling it when that is
      // already no better than a known way here or a finished route.
      const least = here + stepLength * (1 + TURN_COSTS[t] + swing + penalty[node])
      if (onto >= 0 && least >= reached.cost[onto] && into >= 0 && least >= reached.cost[into]) {
        continue
      }

      const nextGround = sampleGrid(grid, heights, nx, ny)
      const ax = acrossX[nextHeading]
      const ay = acrossY[nextHeading]
      const first = sampleGrid(grid, heights, nx + ax * reach, ny + ay * reach) - nextGround
      const second = sampleGrid(grid, heights, nx - ax * reach, ny - ay * reach) - nextGround
      const natural = (first - second) / (2 * reach)
      const tilt = natural > sideSlope ? sideSlope : natural < -sideSlope ? -sideSlope : natural

      // The step limit only allows certain slopes along rows and columns. At
      // the centre and near both edges, that leaves a range of gradients.
      const alongEast = ay
      const alongSouth = -ax
      const tiltEast = tilt * ax
      const tiltSouth = tilt * ay
      let gentlest = minSlope
      let steepest = maxSlope
      // The end of the range that bounds the gentlest gradient, by direction.
      const eastFirst = alongEast > 0 ? 1 : 0
      const southFirst = alongSouth > 0 ? 3 : 2
      for (let side = -1; side <= 1; side++) {
        const at =
          4 * (side === 0 ? node : nodeAt(nx + side * ax * inner, ny + side * ay * inner))
        if (alongEast > 0.05 || alongEast < -0.05) {
          const low = (tiltEast - slopeRanges[at + eastFirst]) / alongEast
          const high = (tiltEast - slopeRanges[at + 1 - eastFirst]) / alongEast
          if (low > gentlest) gentlest = low
          if (high < steepest) steepest = high
        } else if (tiltEast > slopeRanges[at + 1] || tiltEast < slopeRanges[at]) {
          gentlest = Infinity
        }
        if (alongSouth > 0.05 || alongSouth < -0.05) {
          const low = (tiltSouth - slopeRanges[at + southFirst]) / alongSouth
          const high = (tiltSouth - slopeRanges[at + 5 - southFirst]) / alongSouth
          if (low > gentlest) gentlest = low
          if (high < steepest) steepest = high
        } else if (tiltSouth > slopeRanges[at + 3] || tiltSouth < slopeRanges[at + 2]) {
          gentlest = Infinity
        }
        // Neither limit can recover, so the other places need not be looked at.
        if (gentlest > steepest) break
      }
      if (gentlest > steepest) {
        blocked[place] = 1
        continue
      }

      const drop = ground - nextGround
      // Grade the piste towards the ground without leaving the allowed band.
      const wanted = (drop + pisteOffset * 0.35) / stepLength
      const graded = wanted < gentlest ? gentlest : wanted > steepest ? steepest : wanted
      // On steep ground, also try to dig in ahead of a turn.
      const choices = steep[node] !== 0 && steepest > graded ? 2 : 1
      for (let choice = 0; choice < choices; choice++) {
        const slope = choice === 0 ? graded : steepest
        const nextOffset = pisteOffset + drop - slope * stepLength
        if (nextOffset > maxCentre || nextOffset < -maxCentre) continue
        const dug = nextOffset < -DUG_IN
        let target = reached.slots[dug ? next + 1 : next] - 1
        if (target >= 0 && reached.closed[target] !== 0) continue

        // Change needed at both piste edges to keep the side slope allowed.
        let edge = Math.max(
          Math.abs(tilt * reach - first + nextOffset),
          Math.abs(-tilt * reach - second + nextOffset),
        )
        let narrow = 0
        if (edge > maxEdge) {
          if (narrowReach >= reach) continue
          const dx = ax * narrowReach
          const dy = ay * narrowReach
          const middle = nextGround + nextOffset
          edge = Math.max(
            Math.abs(tilt * narrowReach + middle - sampleGrid(grid, heights, nx + dx, ny + dy)),
            Math.abs(middle - tilt * narrowReach - sampleGrid(grid, heights, nx - dx, ny - dy)),
          )
          if (edge > maxEdge) continue
          narrow = NARROW_COST
        }
        const used = Math.max(
          Math.abs(tiltEast - slope * alongEast - middleOf(east, node)) /
            Math.max(1e-6, roomOf(east, node)),
          Math.abs(tiltSouth - slope * alongSouth - middleOf(south, node)) /
            Math.max(1e-6, roomOf(south, node)),
        )
        const total =
          here +
          stepLength *
            (gradientCost(slope, request) +
              (nextOffset / maxCentre) ** 2 +
              STEP_COST * used ** 4 +
              narrow +
              TURN_COSTS[t] +
              swing +
              penalty[node])
        if (target < 0) target = reached.add(dug ? next + 1 : next)
        else if (total >= reached.cost[target]) continue
        reached.cost[target] = total
        reached.parent[target] = entry
        reached.x[target] = nx
        reached.y[target] = ny
        reached.offset[target] = nextOffset
        reached.turn[target] = TURNS[t]
        reached.origin[target] = from
        // A piste above the ground has that much more height to lose.
        heap.push(total + HASTE * (toGo + costPerDrop * nextOffset), target)
      }
    }
  }

  function find(request: RouteRequest): PlannedRoute | null {
    known ??= new ReachedStates(stateCount)
    const reached = known
    reached.clear()
    const { starts, access, endCost, ends } = request
    const [centre] = starts
    const areaCells = Math.round(AREA_STEP / cellSize)
    const firstCell = (middle: number) =>
      Math.max(
        0,
        Math.min(
          mapColumns - columns,
          Math.floor((middle - SEARCH_REACH) / cellSize / areaCells) * areaCells,
        ),
      )
    const leftCell = firstCell(centre.x)
    const topCell = firstCell(centre.y)
    const left = leftCell * cellSize
    const top = topCell * cellSize
    const { maxSlope, minSlope } = request
    const terrain = findTerrain(request)
    const startHeights = starts.map((start) => sampleGrid(grid, heights, start.x, start.y))
    const startAccess = starts.map((start) => start.access)
    const highest = Math.max(...startHeights)

    const stateAt = (px: number, py: number, heading: number) =>
      ((((py / cellSize) | 0) - topCell) * columns + ((px / cellSize) | 0) - leftCell) *
        HEADINGS * 2 +
      heading * 2

    // Smallest cost of losing one metre of height, at whichever gradient that is.
    let costPerDrop = Infinity
    for (let i = 0; i <= 50; i++) {
      const slope = minSlope + ((maxSlope - minSlope) * i) / 50
      costPerDrop = Math.min(costPerDrop, (0.999 * gradientCost(slope, request)) / slope)
    }
    // A shared hub is already graded, so runs must cross it in a direction
    // that keeps their own side tilt and gradient there.
    const suits = (surface: HubSurface | null | undefined, heading: number) => {
      if (surface === null || surface === undefined) return true
      const dirX = acrossY[heading]
      const dirY = -acrossX[heading]
      const tilt = surface.east * acrossX[heading] + surface.south * acrossY[heading]
      const descent = -(surface.east * dirX + surface.south * dirY)
      return Math.abs(tilt) <= sideSlope && descent >= 0 && descent <= maxSlope
    }
    const reachable: (RouteEnd & { index: number })[] = []
    const lowest = highest - request.minDrop
    ends.forEach((end, index) => {
      const inside = (value: number, from: number) =>
        value > from - END_TOLERANCE && value < from + areaSize + END_TOLERANCE
      if (sampleGrid(grid, heights, end.x, end.y) - END_TOLERANCE > lowest) return
      if (inside(end.x, left) && inside(end.y, top)) reachable.push({ ...end, index })
    })
    const endZones = new Set(reachable.map((end) => end.access))
    const estimate = estimateCosts(request, left, top, lowest, costPerDrop)
    const search: Search = {
      request, reached, estimate, terrain, leftCell, topCell, startAccess, endZones, costPerDrop,
    }
    heap.size = 0
    starts.forEach((start, index) => {
      const toGo = costToGo(estimate, start.x, start.y)
      if (toGo === Infinity) return
      for (let heading = 0; heading < HEADINGS; heading++) {
        if (!suits(start.surface, heading)) continue
        const state = stateAt(start.x, start.y, heading)
        // Two starts may share a cell; the first is the better one.
        if (reached.slots[state] !== 0) continue
        const entry = reached.add(state)
        reached.cost[entry] = start.cost
        reached.parent[entry] = -1
        reached.x[entry] = start.x
        reached.y[entry] = start.y
        reached.offset[entry] = 0
        reached.turn[entry] = 0
        reached.origin[entry] = index
        heap.push(start.cost + HASTE * toGo, entry)
      }
    })

    let best = Infinity
    let bestEntry = -1
    let bestEnd = -1
    while (heap.size > 0) {
      if (heap.peek() >= best - GOOD_ENOUGH) break
      const entry = heap.pop()
      if (reached.closed[entry] !== 0) continue
      reached.closed[entry] = 1
      const here = reached.cost[entry]
      const heading = (reached.state[entry] >> 1) % HEADINGS
      const px = reached.x[entry]
      const py = reached.y[entry]
      const ground = sampleGrid(grid, heights, px, py)
      const from = reached.origin[entry]

      if (startHeights[from] - ground >= request.minDrop) {
        const node = nodeAt(px, py)
        const zone = access[node]
        for (let e = 0; e < reachable.length; e++) {
          const end = reachable[e]
          const dx = end.x - px
          const dy = end.y - py
          if (
            here + end.cost < best &&
            dx * dx + dy * dy <= END_TOLERANCE ** 2 &&
            suits(end.surface, heading)
          ) {
            best = here + end.cost
            bestEntry = entry
            bestEnd = end.index
          }
        }
        if (endCost !== null && zone === ACCESS_FREE) {
          const total = here + endCost[node]
          if (total < best) {
            best = total
            bestEntry = entry
            bestEnd = -1
          }
        }
      }

      expand(search, entry, ground)
    }
    if (bestEntry < 0) return null

    const entries: number[] = []
    for (let entry = bestEntry; entry >= 0; entry = reached.parent[entry]) entries.push(entry)
    entries.reverse()
    const xs: number[] = [reached.x[entries[0]]]
    const ys: number[] = [reached.y[entries[0]]]
    // Follow the arcs rather than their chords.
    const parts = 4
    for (let i = 1; i < entries.length; i++) {
      const heading = (reached.state[entries[i - 1]] >> 1) % HEADINGS
      const bend = reached.turn[entries[i]] * HEADING_ANGLE
      let px = reached.x[entries[i - 1]]
      let py = reached.y[entries[i - 1]]
      for (let part = 0; part < parts; part++) {
        const direction = heading * HEADING_ANGLE + (bend * (part + 0.5)) / parts
        const inner = bend / parts / 2
        const length = (stepLength / parts) * (inner === 0 ? 1 : Math.sin(inner) / inner)
        px += Math.cos(direction) * length
        py += Math.sin(direction) * length
        xs.push(px)
        ys.push(py)
      }
    }
    const start = reached.origin[bestEntry]
    const drop = startHeights[start] - sampleGrid(grid, heights, reached.x[bestEntry], reached.y[bestEntry])
    return { xs, ys, start, end: bestEnd, drop, cost: best }
  }

  return { grid, find }
}
