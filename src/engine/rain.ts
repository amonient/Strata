import type { SampleWindow } from './sampling.ts'

/**
 * Rain that wears gullies into the slopes and leaves sediment at their feet.
 *
 * The ground is worn in square blocks. They lie on one grid that all terrains
 * share, and each fades into the next. A sample on the edge of two terrains
 * gets the same changes on both, so they meet without being fitted. Everything
 * depends only on the ground, the settings and the place in the grid, so blocks
 * can be made anywhere and in any order.
 */

/** Allowed range of every numeric rain setting. */
export const RAIN_RANGES = {
  rainStrength: [0.05, 1],
  rainUnevenness: [0, 1],
} as const

/** Place of a block in the grid of blocks; `x` counts east and `y` south. */
export interface RainBlock {
  x: number
  y: number
}

/** What rain adds to the normalized heights of a block, faded towards its edges. */
export interface RainChange extends RainBlock {
  change: Float32Array
}

export interface RainSettings {
  strength: number
  unevenness: number
  seed: number
  /** Distance between two samples in metres. */
  cell: number
  worldHeight: number
}

/** Samples between the starts of two blocks. */
const BLOCK_STEP = 512
/** Samples over which two blocks fade into each other. */
const BLOCK_LAP = 128
/** Ground around a block that is worn with it. A multiple of every level. */
const BLOCK_MARGIN = 64
/** Samples along the edge of a block. */
export const BLOCK_SAMPLES = BLOCK_STEP + BLOCK_LAP + 1
const WINDOW_SAMPLES = BLOCK_SAMPLES + 2 * BLOCK_MARGIN

/** Large ravines are worn first, on every 4th and 2nd sample, and small gullies last. */
const LEVELS = [4, 2, 1] as const
const PASSES = 8
/** Drops per sample and level, at full strength. */
const MOST_DROPS = 0.6
/** Samples between the places of one pass where a drop can fall. */
const DROP_SPACING = Math.sqrt(PASSES / MOST_DROPS)
/** Steps of one sample that a drop runs at most. */
const DROP_STEPS = 48
const BRUSH_RADIUS = 3
const INERTIA = 0.08
/** Ground a drop can carry at full strength, per slope, speed and water. */
const CAPACITY = 5
const MAX_SLOPE = 0.7
const MAX_SPEED = 4
/** Share of the room left in a drop that it fills in one step. */
const TAKE = 0.3
/** Share of what is too much for a drop that it leaves in one step. */
const LEAVE = 0.3
const DRYING = 0.02

/** Patches of harder and softer rock: size in metres and weight. */
const ROCK_LAYERS = [
  [420, 0.55],
  [150, 0.3],
  [55, 0.15],
] as const
/** How much softer than even rock the softest is. */
const SOFTEST = 1.9

function smoothstep(t: number): number {
  return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t)
}

/**
 * How much a block counts at one of its samples: 0 at the two outermost on either
 * side, 1 inside. Two rather than one, so that the samples just beyond the edge
 * of a terrain, which `levelSpikes` looks at, need no further blocks.
 */
export function fadeOfBlock(sample: number): number {
  return smoothstep((Math.min(sample, BLOCK_SAMPLES - 1 - sample) - 1) / (BLOCK_LAP - 2))
}

/** The first and last block that count anywhere from sample `from` up to `to`. */
function blockRange(from: number, to: number): [number, number] {
  return [
    Math.floor((from - BLOCK_SAMPLES + 2) / BLOCK_STEP) + 1,
    Math.ceil((to - 1) / BLOCK_STEP) - 1,
  ]
}

/** An area and the samples right next to it. */
function withRing({ column, row, width, height }: SampleWindow): SampleWindow {
  return { column: column - 1, row: row - 1, width: width + 2, height: height + 2 }
}

/** The blocks that count in an area or right next to it. */
function blocksOf(area: SampleWindow) {
  const { column, row, width, height } = withRing(area)
  const [west, east] = blockRange(column, column + width - 1)
  const [north, south] = blockRange(row, row + height - 1)
  return { west, east, north, south }
}

/** All blocks that `addRain` needs for any of the areas: each once, from north to south and west to east. */
export function listRainBlocks(areas: readonly SampleWindow[]): RainBlock[] {
  const blocks = new Map<string, RainBlock>()
  for (const area of areas) {
    const { west, east, north, south } = blocksOf(area)
    for (let y = north; y <= south; y++) {
      for (let x = west; x <= east; x++) blocks.set(`${x},${y}`, { x, y })
    }
  }
  return [...blocks.values()].sort(compareBlocks)
}

const compareBlocks = (a: RainBlock, b: RainBlock) => a.y - b.y || a.x - b.x

/** The ground that a block needs: its own, and the margin around it. */
export function windowOfBlock({ x, y }: RainBlock): SampleWindow {
  return {
    column: x * BLOCK_STEP - BLOCK_MARGIN,
    row: y * BLOCK_STEP - BLOCK_MARGIN,
    width: WINDOW_SAMPLES,
    height: WINDOW_SAMPLES,
  }
}

/** The ground that all blocks of an area need together. */
export function windowWithRain(area: SampleWindow): SampleWindow {
  const { west, east, north, south } = blocksOf(area)
  return {
    ...windowOfBlock({ x: west, y: north }),
    width: (east - west) * BLOCK_STEP + WINDOW_SAMPLES,
    height: (south - north) * BLOCK_STEP + WINDOW_SAMPLES,
  }
}

/**
 * The heights of an area after the rain. `shape` gives the ground without rain of
 * any window, and `changes` holds the blocks of `listRainBlocks` for this area.
 */
export function addRain(
  area: SampleWindow,
  changes: readonly RainChange[],
  shape: (window: SampleWindow) => Float32Array,
): Float32Array {
  const wide = withRing(area)
  const before = shape(wide)
  const heights = before.slice()
  // Sums of rounded numbers depend on their order, so it must never vary.
  for (const block of [...changes].sort(compareBlocks)) {
    const left = block.x * BLOCK_STEP - wide.column
    const top = block.y * BLOCK_STEP - wide.row
    const firstColumn = Math.max(0, -left)
    const lastColumn = Math.min(BLOCK_SAMPLES, wide.width - left)
    const lastRow = Math.min(BLOCK_SAMPLES, wide.height - top)
    for (let row = Math.max(0, -top); row < lastRow; row++) {
      const to = (top + row) * wide.width + left
      const from = row * BLOCK_SAMPLES
      for (let column = firstColumn; column < lastColumn; column++) {
        heights[to + column] += block.change[from + column]
      }
    }
  }
  return levelSpikes(heights, before, area)
}

/**
 * Where several drops fill or dig the same spot, or two blocks fade into each
 * other, a single sample can end up above or below everything around it. Move it
 * back to its neighbours, or to as far beyond them as it was before the rain.
 * It reads only heights that are not levelled yet, so terrains that share a
 * sample agree. Both inputs reach one sample beyond `area` on every side.
 */
function levelSpikes(heights: Float32Array, before: Float32Array, area: SampleWindow): Float32Array {
  const width = area.width + 2
  const result = new Float32Array(area.width * area.height)
  for (let row = 0, to = 0; row < area.height; row++) {
    let i = (row + 1) * width + 1
    for (let column = 0; column < area.width; column++, i++, to++) {
      let height = heights[i]
      const above = height - highestAround(heights, i, width)
      const below = lowestAround(heights, i, width) - height
      if (above > 0) {
        height -= Math.max(0, above - Math.max(0, before[i] - highestAround(before, i, width)))
      } else if (below > 0) {
        height += Math.max(0, below - Math.max(0, lowestAround(before, i, width) - before[i]))
      }
      result[to] = height < 0 ? 0 : height > 1 ? 1 : height
    }
  }
  return result
}

function highestAround(heights: Float32Array, i: number, width: number): number {
  const north = i - width
  const south = i + width
  return Math.max(
    heights[north - 1], heights[north], heights[north + 1], heights[i - 1],
    heights[i + 1], heights[south - 1], heights[south], heights[south + 1],
  )
}

function lowestAround(heights: Float32Array, i: number, width: number): number {
  const north = i - width
  const south = i + width
  return Math.min(
    heights[north - 1], heights[north], heights[north + 1], heights[i - 1],
    heights[i + 1], heights[south - 1], heights[south], heights[south + 1],
  )
}

/** Let rain fall on one block. `ground` holds the normalized heights of its window. */
export function makeRainChange(
  ground: Float32Array,
  { x, y }: RainBlock,
  { strength, unevenness, seed, cell, worldHeight }: RainSettings,
): RainChange {
  if (ground.length !== WINDOW_SAMPLES * WINDOW_SAMPLES) {
    throw new RangeError('ground must hold the window of the block.')
  }
  const { column, row } = windowOfBlock({ x, y })
  const before = ground.map((height) => height * worldHeight)
  const heights = before.slice()
  for (const level of LEVELS) {
    const size = (WINDOW_SAMPLES - 1) / level + 1
    const coarse = level === 1 ? heights : shrink(heights, level, size)
    const unworn = level === 1 ? null : coarse.slice()
    wear(coarse, size, column / level, row / level, {
      strength,
      unevenness,
      seed,
      cell: cell * level,
      level,
    })
    if (unworn === null) continue
    for (let i = 0; i < coarse.length; i++) coarse[i] -= unworn[i]
    addEnlarged(heights, coarse, level, size)
  }

  const fade = Float64Array.from({ length: BLOCK_SAMPLES }, (_, i) => fadeOfBlock(i))
  const change = new Float32Array(BLOCK_SAMPLES * BLOCK_SAMPLES)
  for (let r = 0, i = 0; r < BLOCK_SAMPLES; r++) {
    const start = (r + BLOCK_MARGIN) * WINDOW_SAMPLES + BLOCK_MARGIN
    for (let c = 0; c < BLOCK_SAMPLES; c++, i++) {
      change[i] = ((heights[start + c] - before[start + c]) / worldHeight) * fade[r] * fade[c]
    }
  }
  return { x, y, change }
}

/** Every `level`-th sample of a window, averaged over the ground around it. */
function shrink(heights: Float32Array, level: number, size: number): Float32Array {
  const result = new Float32Array(size * size)
  const half = level / 2
  for (let row = 0; row < size; row++) {
    const top = Math.max(0, row * level - half)
    const bottom = Math.min(WINDOW_SAMPLES - 1, row * level + half)
    for (let column = 0; column < size; column++) {
      const left = Math.max(0, column * level - half)
      const right = Math.min(WINDOW_SAMPLES - 1, column * level + half)
      let sum = 0
      for (let r = top; r <= bottom; r++) {
        for (let c = left; c <= right; c++) sum += heights[r * WINDOW_SAMPLES + c]
      }
      result[row * size + column] = sum / ((bottom - top + 1) * (right - left + 1))
    }
  }
  return result
}

/** Add a change on every `level`-th sample to all samples, through a smooth curve. */
function addEnlarged(heights: Float32Array, change: Float32Array, level: number, size: number): void {
  // Cubic B-spline weights of the four points around each of the places between two points.
  const weights = Array.from({ length: level }, (_, i) => {
    const t = i / level
    const rest = 1 - t
    const first = (rest * rest * rest) / 6
    const last = (t * t * t) / 6
    const second = (3 * t * t * t - 6 * t * t + 4) / 6
    return [first, second, 1 - first - second - last, last]
  })
  const at = (i: number) => Math.min(size - 1, Math.max(0, i))
  const wide = new Float64Array(size * WINDOW_SAMPLES)
  for (let column = 0; column < WINDOW_SAMPLES; column++) {
    const point = Math.floor(column / level)
    const [a, b, c, d] = weights[column % level]
    const [p, q, r, s] = [at(point - 1), at(point), at(point + 1), at(point + 2)]
    for (let row = 0; row < size; row++) {
      const start = row * size
      wide[row * WINDOW_SAMPLES + column] =
        a * change[start + p] + b * change[start + q] + c * change[start + r] + d * change[start + s]
    }
  }
  for (let row = 0; row < WINDOW_SAMPLES; row++) {
    const point = Math.floor(row / level)
    const [a, b, c, d] = weights[row % level]
    const p = at(point - 1) * WINDOW_SAMPLES
    const q = at(point) * WINDOW_SAMPLES
    const r = at(point + 1) * WINDOW_SAMPLES
    const s = at(point + 2) * WINDOW_SAMPLES
    const start = row * WINDOW_SAMPLES
    for (let column = 0; column < WINDOW_SAMPLES; column++) {
      heights[start + column] +=
        a * wide[p + column] + b * wide[q + column] + c * wide[r + column] + d * wide[s + column]
    }
  }
}

/** A number in [0, 1) that depends on nothing but these three. */
function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function smoothNoise(x: number, y: number, seed: number): number {
  const column = Math.floor(x)
  const row = Math.floor(y)
  const u = smoothstep(x - column)
  const v = smoothstep(y - row)
  const north = hash(column, row, seed) * (1 - u) + hash(column + 1, row, seed) * u
  const south = hash(column, row + 1, seed) * (1 - u) + hash(column + 1, row + 1, seed) * u
  return north * (1 - v) + south * v
}

/** How easily rain wears the rock at a place in metres; 1 everywhere without unevenness. */
function softnessAt(x: number, y: number, unevenness: number, seed: number): number {
  if (unevenness === 0) return 1
  let noise = 0
  for (let i = 0; i < ROCK_LAYERS.length; i++) {
    const [size, weight] = ROCK_LAYERS[i]
    noise += weight * smoothNoise(x / size, y / size, seed + 91 + i)
  }
  return 1 - unevenness + unevenness * SOFTEST * smoothstep((noise - 0.3) / 0.4)
}

/**
 * Let drops run over a square of `size` x `size` heights in metres, in place.
 * `left` and `top` are its place in the whole grid, counted in samples of this
 * level. Every drop runs downhill, takes ground where it is fast and has room
 * for more, and leaves it where it slows down or would have to climb.
 */
function wear(
  heights: Float32Array,
  size: number,
  left: number,
  top: number,
  { strength, unevenness, seed, cell, level }: Omit<RainSettings, 'worldHeight'> & { level: number },
): void {
  const offsets: number[] = []
  const shares: number[] = []
  for (let y = -BRUSH_RADIUS; y <= BRUSH_RADIUS; y++) {
    for (let x = -BRUSH_RADIUS; x <= BRUSH_RADIUS; x++) {
      const share = BRUSH_RADIUS - Math.sqrt(x * x + y * y)
      if (share <= 0) continue
      offsets.push(y * size + x)
      shares.push(share)
    }
  }
  const total = shares.reduce((sum, share) => sum + share, 0)
  const brush = Int32Array.from(offsets)
  const brushShares = Float64Array.from(shares, (share) => share / total)

  const firstColumn = Math.floor(left / DROP_SPACING)
  const lastColumn = Math.floor((left + size - 1) / DROP_SPACING)
  const firstRow = Math.floor(top / DROP_SPACING)
  const lastRow = Math.floor((top + size - 1) / DROP_SPACING)
  for (let pass = 0; pass < PASSES; pass++) {
    const passSeed = seed + level * 1000 + pass * 3
    for (let row = firstRow; row <= lastRow; row++) {
      for (let column = firstColumn; column <= lastColumn; column++) {
        // The places never change, so more strength adds drops and moves none.
        if (hash(column, row, passSeed + 2) >= strength) continue
        const x = (column + hash(column, row, passSeed)) * DROP_SPACING
        const y = (row + hash(column, row, passSeed + 1)) * DROP_SPACING
        const softness = softnessAt(x * cell, y * cell, unevenness, seed)
        if (softness < 0.02) continue
        runDrop(heights, size, x - left, y - top, cell, CAPACITY * strength * softness, brush, brushShares)
      }
    }
  }
}

/** One drop from `x`, `y` until it dries up, stands still or leaves the square. */
function runDrop(
  heights: Float32Array,
  size: number,
  x: number,
  y: number,
  cell: number,
  capacity: number,
  brush: Int32Array,
  brushShares: Float64Array,
): void {
  let dx = 0
  let dy = 0
  let speed = 1
  let water = 1
  let load = 0
  for (let step = 0; step < DROP_STEPS; step++) {
    const column = Math.floor(x)
    const row = Math.floor(y)
    if (
      column < BRUSH_RADIUS ||
      row < BRUSH_RADIUS ||
      column >= size - BRUSH_RADIUS - 1 ||
      row >= size - BRUSH_RADIUS - 1
    ) {
      return
    }
    const u = x - column
    const v = y - row
    const i = row * size + column
    const a = heights[i]
    const b = heights[i + 1]
    const c = heights[i + size]
    const d = heights[i + size + 1]
    const slopeX = ((b - a) * (1 - v) + (d - c) * v) / cell
    const slopeY = ((c - a) * (1 - u) + (d - b) * u) / cell
    const here = (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v
    dx = dx * INERTIA - slopeX * (1 - INERTIA)
    dy = dy * INERTIA - slopeY * (1 - INERTIA)
    const length = Math.sqrt(dx * dx + dy * dy)
    if (length < 1e-5) return
    dx /= length
    dy /= length
    x += dx
    y += dy

    // A step is one sample long, so this is still inside the square.
    const nextColumn = Math.floor(x)
    const nextRow = Math.floor(y)
    const s = x - nextColumn
    const t = y - nextRow
    const j = nextRow * size + nextColumn
    const next =
      (heights[j] * (1 - s) + heights[j + 1] * s) * (1 - t) +
      (heights[j + size] * (1 - s) + heights[j + size + 1] * s) * t
    const fall = (here - next) / cell
    if (fall < 0) {
      // Fill the hollow, but no higher than the way out of it.
      const left = Math.min(-fall, load)
      load -= left
      heights[i] += left * cell * (1 - u) * (1 - v)
      heights[i + 1] += left * cell * u * (1 - v)
      heights[i + size] += left * cell * (1 - u) * v
      heights[i + size + 1] += left * cell * u * v
    } else {
      const most = Math.min(MAX_SLOPE, fall) * speed * water * capacity
      const taken = load > most ? (most - load) * LEAVE : Math.min((most - load) * TAKE, fall * 0.5)
      load += taken
      for (let k = 0; k < brush.length; k++) {
        heights[i + brush[k]] -= taken * cell * brushShares[k]
      }
    }
    speed = Math.min(MAX_SPEED, Math.sqrt(Math.max(0, speed * speed + fall * 4)))
    water *= 1 - DRYING
  }
}
