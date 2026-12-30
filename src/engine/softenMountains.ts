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
  columns: number
  rows: number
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
function measureFactors({ columns, rows, heights }: Grid, spacing: number): Float64Array {
  const factors = new Float64Array(columns * rows)
  for (let row = 0; row < rows; row++) {
    const up = Math.max(0, row - 1)
    const down = Math.min(rows - 1, row + 1)
    for (let column = 0; column < columns; column++) {
      const left = Math.max(0, column - 1)
      const right = Math.min(columns - 1, column + 1)
      const east =
        (heights[row * columns + right] - heights[row * columns + left]) / ((right - left) * spacing)
      const south =
        (heights[down * columns + column] - heights[up * columns + column]) / ((down - up) * spacing)
      factors[row * columns + column] = squeeze(Math.hypot(east, south))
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
  const { columns, rows, heights, fixed, original, pull } = grid
  const weight = 2 / (1 + Math.sin(Math.PI / Math.min(Math.max(columns, rows), sweeps * 2)))
  for (let sweep = 0; sweep < sweeps * 2; sweep++) {
    for (let row = 0; row < rows; row++) {
      for (let column = (row + sweep) & 1; column < columns; column += 2) {
        const i = row * columns + column
        if (fixed[i] !== 0) continue
        let sum = pull * original[i]
        let neighbours = pull
        if (column > 0) {
          sum += heights[i - 1] + east[i - 1]
          neighbours++
        }
        if (column < columns - 1) {
          sum += heights[i + 1] - east[i]
          neighbours++
        }
        if (row > 0) {
          sum += heights[i - columns] + south[i - columns]
          neighbours++
        }
        if (row < rows - 1) {
          sum += heights[i + columns] - south[i]
          neighbours++
        }
        heights[i] += weight * (sum / neighbours - heights[i])
      }
    }
  }
}

/** Solve on a grid of half the size first, which settles the large shapes fast. */
function solve(grid: Grid, east: Float64Array, south: Float64Array, sweeps: number): void {
  const { columns, rows, heights, fixed, original } = grid
  const canHalve = (count: number) => count >= COARSEST * 2 - 1 && count % 2 === 1
  if (canHalve(columns) && canHalve(rows)) {
    const halfColumns = (columns + 1) / 2
    const halfRows = (rows + 1) / 2
    const size = halfColumns * halfRows
    const coarse: Grid = {
      columns: halfColumns,
      rows: halfRows,
      heights: new Float64Array(size),
      fixed: new Uint8Array(size),
      original: new Float64Array(size),
      pull: grid.pull * 4,
    }
    const coarseEast = new Float64Array(size)
    const coarseSouth = new Float64Array(size)
    for (let row = 0; row < halfRows; row++) {
      for (let column = 0; column < halfColumns; column++) {
        const i = row * 2 * columns + column * 2
        const to = row * halfColumns + column
        coarse.heights[to] = heights[i]
        coarse.fixed[to] = fixed[i]
        coarse.original[to] = original[i]
        if (column < halfColumns - 1) coarseEast[to] = east[i] + east[i + 1]
        if (row < halfRows - 1) coarseSouth[to] = south[i] + south[i + columns]
      }
    }
    const before = coarse.heights.slice()
    solve(coarse, coarseEast, coarseSouth, sweeps * 1.5)
    // Pass on how far each point moved, so finer shapes are not lost.
    const moved = (row: number, column: number) => {
      const at = row * halfColumns + column
      return coarse.heights[at] - before[at]
    }
    for (let row = 0; row < rows; row++) {
      const r0 = row >> 1
      const r1 = (row + 1) >> 1
      for (let column = 0; column < columns; column++) {
        const i = row * columns + column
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
function wearDownCliffs(
  data: Float32Array,
  width: number,
  height: number,
  steepest: number,
): void {
  // Pairs to the right, below, and diagonally below; the row above has done the rest.
  const pairs = [
    { dx: 1, dy: 0, limit: steepest, share: 1 / 6 },
    { dx: 0, dy: 1, limit: steepest, share: 1 / 6 },
    { dx: 1, dy: 1, limit: steepest * Math.SQRT2, share: 1 / 12 },
    { dx: -1, dy: 1, limit: steepest * Math.SQRT2, share: 1 / 12 },
  ]
  let change = new Float64Array(width)
  let changeBelow = new Float64Array(width)
  for (let round = 0; round < WEAR_ROUNDS; round++) {
    let moved = false
    for (let row = 0; row < height; row++) {
      const start = row * width
      for (const { dx, dy, limit, share } of pairs) {
        if (row + dy >= height) continue
        const other = start + dy * width + dx
        const target = dy === 0 ? change : changeBelow
        const end = dx > 0 ? width - 1 : width
        for (let column = dx < 0 ? 1 : 0; column < end; column++) {
          const step = data[start + column] - data[other + column]
          if (step <= limit && step >= -limit) continue
          const slid = (step > 0 ? step - limit : step + limit) * share
          change[column] -= slid
          target[column + dx] += slid
          moved = true
        }
      }
      for (let column = 0; column < width; column++) data[start + column] += change[column]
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
 * the height it has, unless `shift` gives how far to move everything instead:
 * the result of an earlier call, so that parts of one landscape fit together.
 * `cell` is the distance between samples in metres.
 */
export function softenMountains(
  data: Float32Array,
  width: number,
  height: number,
  cell: number,
  heightScale: number,
  waterLevel: number | null,
  shift?: number,
): number {
  const block = Math.max(1, Math.round(GRID_SPACING / cell))
  const spacing = block * cell
  const lastColumn = width - 1
  const lastRow = height - 1
  const columns = Math.ceil(lastColumn / block) + 1
  const rows = Math.ceil(lastRow / block) + 1
  const size = columns * rows
  const water = waterLevel === null ? null : Math.fround(waterLevel)

  const reach = block >> 1
  const original = new Float64Array(size)
  const fixed = new Uint8Array(size)
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      let sum = 0
      for (let dy = -reach; dy <= reach; dy++) {
        const y = Math.min(lastRow, Math.max(0, row * block + dy))
        for (let dx = -reach; dx <= reach; dx++) {
          sum += data[y * width + Math.min(lastColumn, Math.max(0, column * block + dx))]
        }
      }
      const i = row * columns + column
      const pixel = Math.min(lastRow, row * block) * width + Math.min(lastColumn, column * block)
      if (water !== null && data[pixel] === water) {
        fixed[i] = 1
        original[i] = water * heightScale
      } else {
        original[i] = (sum / (2 * reach + 1) ** 2) * heightScale
      }
    }
  }

  const pull = (spacing / KEPT_SCALE) ** 2
  const grid: Grid = { columns, rows, heights: original.slice(), fixed, original, pull }
  const kept = new Float64Array(size).fill(1)
  const east = new Float64Array(size)
  const south = new Float64Array(size)
  for (let round = 0; round < ROUNDS; round++) {
    const factors = measureFactors(grid, spacing)
    const { heights } = grid
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const i = row * columns + column
        kept[i] *= factors[i]
        if (column < columns - 1) {
          east[i] = ((heights[i + 1] - heights[i]) * (factors[i] + factors[i + 1])) / 2
        }
        if (row < rows - 1) {
          south[i] = ((heights[i + columns] - heights[i]) * (factors[i] + factors[i + columns])) / 2
        }
      }
    }
    solve(grid, east, south, SWEEPS)
  }
  const { heights } = grid
  const lowest = (values: Float64Array) => values.reduce((a, b) => Math.min(a, b))
  const moved = shift ?? (fixed.includes(1) ? 0 : lowest(original) - lowest(heights))

  // The grid holds the large shape; finer detail is squeezed as much as the
  // slope it lies on. Both are read with a smooth curve through three grid
  // points each way, so that the grid leaves no creases.
  const floor = water ?? 0
  /** For every pixel of an edge: its three grid points and their weights. */
  const findNearby = (length: number, count: number) =>
    [-1, 0, 1].map((side) => ({
      points: Int32Array.from({ length }, (_, i) =>
        Math.min(count - 1, Math.max(0, Math.round(i / block) + side)),
      ),
      weights: Float64Array.from({ length }, (_, i) => {
        const t = i / block - Math.round(i / block)
        return side === 0 ? 0.75 - t * t : (0.5 + side * t) ** 2 / 2
      }),
    }))
  const nearbyColumns = findNearby(width, columns)
  const nearbyRows = findNearby(height, rows)
  /** One pixel row of a grid. */
  const readRow = (grid: Float64Array, row: number, result: Float64Array) => {
    result.fill(0)
    for (const above of nearbyRows) {
      const start = above.points[row] * columns
      for (const beside of nearbyColumns) {
        for (let column = 0; column < width; column++) {
          result[column] +=
            grid[start + beside.points[column]] * above.weights[row] * beside.weights[column]
        }
      }
    }
  }
  const before = new Float64Array(width)
  const after = new Float64Array(width)
  const share = new Float64Array(width)
  for (let row = 0; row < height; row++) {
    readRow(original, row, before)
    readRow(heights, row, after)
    readRow(kept, row, share)
    for (let column = 0; column < width; column++) {
      const i = row * width + column
      if (data[i] === water) continue
      const detail = data[i] * heightScale - before[column]
      const softened = after[column] + moved + detail * share[column]
      data[i] = Math.min(1, Math.max(floor, softened / heightScale))
    }
  }

  // Small cliffs and terrace edges are narrower than the grid can see.
  const isWater = water === null ? null : data.map((value) => Number(value === water))
  wearDownCliffs(data, width, height, (slopeOf(CLIFF_DEGREES) * cell) / heightScale)
  isWater?.forEach((wet, i) => {
    if (wet !== 0) data[i] = floor
  })
  return moved
}
