import { getMapSizeMeters } from './worldScale.ts'

/** Slopes up to this stay as they are; steeper ones are squeezed below the limit. */
const GENTLE_DEGREES = 18
const STEEPEST_DEGREES = 33
const slopeOf = (degrees: number) => Math.tan((degrees * Math.PI) / 180)
const GENTLE = slopeOf(GENTLE_DEGREES)
const STEEPEST = slopeOf(STEEPEST_DEGREES)

/** Slope between touching pixels above which small cliffs are worn down. */
const CLIFF_DEGREES = 38
const WEAR_ROUNDS = 24

/** Mountains much wider than this, in metres, keep most of their height. */
const KEPT_SCALE = 600

/** Spacing in metres of the grid the new shape is worked out on. */
const GRID_SPACING = 16
/** Each round squeezes what the one before left too steep. */
const ROUNDS = 4
/** Relaxation sweeps on the finest grid; coarser grids get more. */
const SWEEPS = 15
const COARSEST = 17

interface Grid {
  count: number
  heights: Float64Array
  /** Points that must keep their height, such as open water. */
  fixed: Uint8Array
  /** Heights to stay near, and how strongly compared with one wanted step. */
  original: Float64Array
  pull: number
}

/** How much a slope is reduced: 1 when gentle, less the steeper it is. */
function squeeze(slope: number): number {
  if (slope <= GENTLE) return 1
  const range = STEEPEST - GENTLE
  return (GENTLE + range * (1 - Math.exp(-(slope - GENTLE) / range))) / slope
}

/** Reduction factor at every grid point, from the slope around it. */
function measureFactors({ count, heights }: Grid, spacing: number): Float64Array {
  const factors = new Float64Array(count * count)
  for (let row = 0; row < count; row++) {
    const up = Math.max(0, row - 1)
    const down = Math.min(count - 1, row + 1)
    for (let column = 0; column < count; column++) {
      const left = Math.max(0, column - 1)
      const right = Math.min(count - 1, column + 1)
      const east =
        (heights[row * count + right] - heights[row * count + left]) / ((right - left) * spacing)
      const south =
        (heights[down * count + column] - heights[up * count + column]) / ((down - up) * spacing)
      factors[row * count + column] = squeeze(Math.hypot(east, south))
    }
  }
  return factors
}

/**
 * Find heights whose steps come as close as possible to the wanted ones, by
 * red-black over-relaxation. `east[i]` and `south[i]` are the wanted steps from
 * point i to its right and lower neighbour.
 */
function relax(grid: Grid, east: Float64Array, south: Float64Array, sweeps: number): void {
  const { count, heights, fixed, original, pull } = grid
  const weight = 2 / (1 + Math.sin(Math.PI / Math.min(count, sweeps * 2)))
  for (let sweep = 0; sweep < sweeps * 2; sweep++) {
    for (let row = 0; row < count; row++) {
      for (let column = (row + sweep) & 1; column < count; column += 2) {
        const i = row * count + column
        if (fixed[i] !== 0) continue
        let sum = pull * original[i]
        let neighbours = pull
        if (column > 0) {
          sum += heights[i - 1] + east[i - 1]
          neighbours++
        }
        if (column < count - 1) {
          sum += heights[i + 1] - east[i]
          neighbours++
        }
        if (row > 0) {
          sum += heights[i - count] + south[i - count]
          neighbours++
        }
        if (row < count - 1) {
          sum += heights[i + count] - south[i]
          neighbours++
        }
        heights[i] += weight * (sum / neighbours - heights[i])
      }
    }
  }
}

/** Solve on a grid of half the size first, which settles the large shapes fast. */
function solve(grid: Grid, east: Float64Array, south: Float64Array, sweeps: number): void {
  const { count, heights, fixed, original } = grid
  if (count >= COARSEST * 2 - 1 && count % 2 === 1) {
    const half = (count + 1) / 2
    const coarse: Grid = {
      count: half,
      heights: new Float64Array(half * half),
      fixed: new Uint8Array(half * half),
      original: new Float64Array(half * half),
      pull: grid.pull * 4,
    }
    const coarseEast = new Float64Array(half * half)
    const coarseSouth = new Float64Array(half * half)
    for (let row = 0; row < half; row++) {
      for (let column = 0; column < half; column++) {
        const i = row * 2 * count + column * 2
        const to = row * half + column
        coarse.heights[to] = heights[i]
        coarse.fixed[to] = fixed[i]
        coarse.original[to] = original[i]
        if (column < half - 1) coarseEast[to] = east[i] + east[i + 1]
        if (row < half - 1) coarseSouth[to] = south[i] + south[i + count]
      }
    }
    const before = coarse.heights.slice()
    solve(coarse, coarseEast, coarseSouth, sweeps * 1.5)
    // Pass on how far each point moved, so finer shapes are not lost.
    const moved = (row: number, column: number) => {
      const at = row * half + column
      return coarse.heights[at] - before[at]
    }
    for (let row = 0; row < count; row++) {
      const r0 = row >> 1
      const r1 = (row + 1) >> 1
      for (let column = 0; column < count; column++) {
        const i = row * count + column
        if (fixed[i] !== 0) continue
        const c0 = column >> 1
        const c1 = (column + 1) >> 1
        heights[i] += (moved(r0, c0) + moved(r0, c1) + moved(r1, c0) + moved(r1, c1)) / 4
      }
    }
  }
  relax(grid, east, south, Math.round(sweeps))
}

/**
 * Let ground slide down from every pair of touching pixels that is steeper than
 * `steepest`, a height difference per pixel, a little each round. All pairs of a
 * round are worked out from the same heights, so no direction is favoured.
 */
function wearDownCliffs(data: Float32Array, resolution: number, steepest: number): void {
  // Pairs to the right, below, and diagonally below; the row above has done the rest.
  const pairs = [
    { dx: 1, dy: 0, limit: steepest, share: 1 / 6 },
    { dx: 0, dy: 1, limit: steepest, share: 1 / 6 },
    { dx: 1, dy: 1, limit: steepest * Math.SQRT2, share: 1 / 12 },
    { dx: -1, dy: 1, limit: steepest * Math.SQRT2, share: 1 / 12 },
  ]
  let change = new Float64Array(resolution)
  let changeBelow = new Float64Array(resolution)
  for (let round = 0; round < WEAR_ROUNDS; round++) {
    let moved = false
    for (let row = 0; row < resolution; row++) {
      const start = row * resolution
      for (const { dx, dy, limit, share } of pairs) {
        if (row + dy >= resolution) continue
        const other = start + dy * resolution + dx
        const target = dy === 0 ? change : changeBelow
        const end = dx > 0 ? resolution - 1 : resolution
        for (let column = dx < 0 ? 1 : 0; column < end; column++) {
          const step = data[start + column] - data[other + column]
          if (step <= limit && step >= -limit) continue
          const slid = (step > 0 ? step - limit : step + limit) * share
          change[column] -= slid
          target[column + dx] += slid
          moved = true
        }
      }
      for (let column = 0; column < resolution; column++) data[start + column] += change[column]
      const done = change.fill(0)
      change = changeBelow
      changeBelow = done
    }
    if (!moved) return
  }
}

/**
 * Make over-steep mountains gentle enough to ski, in place. Gentle ground keeps
 * its shape, and summits, ridges and valleys keep their position, but steep
 * relief gets lower: a mountain of a given size can only be so high.
 *
 * Pixels at exactly `waterLevel` keep it. Without one, the lowest point stays at
 * the height it has.
 */
export function softenMountains(
  data: Float32Array,
  resolution: number,
  heightScale: number,
  waterLevel: number | null,
): void {
  const cell = getMapSizeMeters(resolution) / (resolution - 1)
  const block = Math.max(1, Math.round(GRID_SPACING / cell))
  const spacing = block * cell
  const last = resolution - 1
  const count = Math.ceil(last / block) + 1
  const water = waterLevel === null ? null : Math.fround(waterLevel)

  const reach = block >> 1
  const original = new Float64Array(count * count)
  const fixed = new Uint8Array(count * count)
  for (let row = 0; row < count; row++) {
    for (let column = 0; column < count; column++) {
      let sum = 0
      for (let dy = -reach; dy <= reach; dy++) {
        const y = Math.min(last, Math.max(0, row * block + dy))
        for (let dx = -reach; dx <= reach; dx++) {
          sum += data[y * resolution + Math.min(last, Math.max(0, column * block + dx))]
        }
      }
      const i = row * count + column
      const pixel = Math.min(last, row * block) * resolution + Math.min(last, column * block)
      if (water !== null && data[pixel] === water) {
        fixed[i] = 1
        original[i] = water * heightScale
      } else {
        original[i] = (sum / (2 * reach + 1) ** 2) * heightScale
      }
    }
  }

  const pull = (spacing / KEPT_SCALE) ** 2
  const grid: Grid = { count, heights: original.slice(), fixed, original, pull }
  const kept = new Float64Array(count * count).fill(1)
  const east = new Float64Array(count * count)
  const south = new Float64Array(count * count)
  for (let round = 0; round < ROUNDS; round++) {
    const factors = measureFactors(grid, spacing)
    const { heights } = grid
    for (let row = 0; row < count; row++) {
      for (let column = 0; column < count; column++) {
        const i = row * count + column
        kept[i] *= factors[i]
        if (column < count - 1) {
          east[i] = ((heights[i + 1] - heights[i]) * (factors[i] + factors[i + 1])) / 2
        }
        if (row < count - 1) {
          south[i] = ((heights[i + count] - heights[i]) * (factors[i] + factors[i + count])) / 2
        }
      }
    }
    solve(grid, east, south, SWEEPS)
  }
  const { heights } = grid
  const lowest = (values: Float64Array) => values.reduce((a, b) => Math.min(a, b))
  const shift = fixed.includes(1) ? 0 : lowest(original) - lowest(heights)

  // The grid holds the large shape; finer detail is squeezed as much as the
  // slope it lies on. Both are read with a smooth curve through three grid
  // points each way, so that the grid leaves no creases.
  const floor = water ?? 0
  const clampToGrid = (i: number) => Math.min(count - 1, Math.max(0, i))
  /** For every pixel of an edge: its three grid points and their weights. */
  const nearby = [-1, 0, 1].map((side) => ({
    points: Int32Array.from({ length: resolution }, (_, i) =>
      clampToGrid(Math.round(i / block) + side),
    ),
    weights: Float64Array.from({ length: resolution }, (_, i) => {
      const t = i / block - Math.round(i / block)
      return side === 0 ? 0.75 - t * t : (0.5 + side * t) ** 2 / 2
    }),
  }))
  /** One pixel row of a grid. */
  const readRow = (grid: Float64Array, row: number, result: Float64Array) => {
    result.fill(0)
    for (const above of nearby) {
      const start = above.points[row] * count
      for (const beside of nearby) {
        for (let column = 0; column < resolution; column++) {
          result[column] +=
            grid[start + beside.points[column]] * above.weights[row] * beside.weights[column]
        }
      }
    }
  }
  const before = new Float64Array(resolution)
  const after = new Float64Array(resolution)
  const share = new Float64Array(resolution)
  for (let row = 0; row < resolution; row++) {
    readRow(original, row, before)
    readRow(heights, row, after)
    readRow(kept, row, share)
    for (let column = 0; column < resolution; column++) {
      const i = row * resolution + column
      if (data[i] === water) continue
      const detail = data[i] * heightScale - before[column]
      const height = after[column] + shift + detail * share[column]
      data[i] = Math.min(1, Math.max(floor, height / heightScale))
    }
  }

  // Small cliffs and terrace edges are narrower than the grid can see.
  const isWater = water === null ? null : data.map((height) => Number(height === water))
  wearDownCliffs(data, resolution, (slopeOf(CLIFF_DEGREES) * cell) / heightScale)
  isWater?.forEach((wet, i) => {
    if (wet !== 0) data[i] = floor
  })
}
