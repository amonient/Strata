import type { Heightmap, Seed, TerrainTile, WaterData } from '../types/terrain.ts'
import { heightToUint16, RAW_HEIGHT_MAX } from './exportRaw.ts'
import { getSamplesPerCell } from './mapCells.ts'
import { createPermutation, gradientNoise2D, mulberry32, seedToUint32 } from './noise.ts'
import { slopeOf } from './skiRules.ts'
import { CENTRE_TILE } from './tiles.ts'
import { getMapSizeMeters } from './worldScale.ts'

/**
 * Areas where forests may grow, as a grid of square cells.
 *
 * Forests only describe the finished terrain and never change it. A cell is
 * forest as a whole or not at all, so it has to meet every rule everywhere.
 */

export interface ForestSettings {
  enabled: boolean
  /** Share of the suitable ground that forests cover. */
  cover: number
  /** Steepest ground forests grow on, in degrees. */
  maxSlope: number
  /** Highest forest as a share of the terrain height; 1 means no tree line. */
  treeLine: number
  /** Open ground beside pistes and hubs, in metres. */
  pisteClearance: number
}

export const DEFAULT_FOREST: Readonly<ForestSettings> = {
  enabled: false,
  cover: 0.6,
  maxSlope: 55,
  treeLine: 0.7,
  pisteClearance: 10,
}

/** Allowed range of every numeric forest setting. */
export const FOREST_RANGES = {
  cover: [0.05, 1],
  maxSlope: [10, 60],
  treeLine: [0.1, 1],
  pisteClearance: [0, 50],
} as const

export interface ForestMap {
  /** 1 where there is forest; row by row from the north-west, like a heightmap. */
  cells: Uint8Array
  /** Cells along each edge of the square map. */
  columns: number
  /** Edge length of a cell in metres. */
  cellSize: number
  /** Share of the map that is forest. */
  share: number
}

/** What a terrain offers to forests, whatever the settings; one value per cell. */
export interface ForestGround {
  columns: number
  cellSize: number
  /** Steepest rise over run; infinite beside water and on the flat land around an island. */
  slope: Float32Array
  /** Highest normalized height. */
  height: Float32Array
  /** Metres between the cell and the nearest piste or hub, up to the largest clearance. */
  clearance: Float32Array
  /** Patch noise. The highest values become forest first. */
  patches: Float32Array
  /** Evenly spread samples of that noise in descending order. */
  ranking: Float32Array
}

export interface ForestGroundOptions {
  /** Elevation in metres of normalized height 1. */
  worldHeight: number
  /** Height of the flat land around an island, or null without Island Mode. */
  islandBorderHeight: number | null
  seed: Seed
  tile?: TerrainTile
}

/** Open ground around the middle of a lift hub, in metres, before the clearance. */
const HUB_RADIUS = 30
/** Open bank beside rivers and lakes, in metres. */
const WATER_BANK = 5
/** Smaller patches are left out, in square metres. */
const MIN_PATCH_AREA = 2500
/** Forests thin out over this share of the terrain height below the tree line. */
const TREE_LINE_FADE = 0.1

/**
 * Unity keeps only every second 16-bit height, which can move a height
 * difference by this many steps. Slopes allow for it, so they hold there too.
 */
const UNITY_ROUNDING = 2

/** Patch size in metres and weight of each layer of patch noise. */
const PATCH_LAYERS = [
  { size: 450, weight: 1 },
  { size: 170, weight: 0.45 },
  { size: 60, weight: 0.2 },
] as const
/** Gives the forests of a seed their own pattern, apart from its mountains. */
const FOREST_SEED = 0x5f0e57
const RANKING_SAMPLES = 8192

/** Smooth noise at a place in metres. `salt` gives each use its own pattern of the same seed. */
export function createPatchNoise(
  seed: Seed,
  salt: number,
  patchLayers: readonly { readonly size: number; readonly weight: number }[],
): (x: number, y: number) => number {
  const patchSeed = (seedToUint32(seed) ^ salt) >>> 0
  const permutation = createPermutation(patchSeed)
  const random = mulberry32(patchSeed)
  const layers = patchLayers.map(({ size, weight }) => ({
    frequency: 1 / size,
    weight,
    offsetX: random() * 256,
    offsetY: random() * 256,
  }))
  return (x, y) => {
    let sum = 0
    for (const { frequency, weight, offsetX, offsetY } of layers) {
      sum += weight * gradientNoise2D(x * frequency + offsetX, y * frequency + offsetY, permutation)
    }
    return sum
  }
}

/** Sampled apart from any tile, so that neighbours agree on where patches end. */
function rankPatchNoise(noise: (x: number, y: number) => number): Float32Array {
  const random = mulberry32(FOREST_SEED)
  const span = PATCH_LAYERS[0].size * 256
  const values = Float32Array.from({ length: RANKING_SAMPLES }, () =>
    noise(random() * span, random() * span),
  )
  return values.sort().reverse()
}

/** Lower `clearance` around a line whose half width is `radius`, in metres. */
function clearAround(
  clearance: Float32Array,
  columns: number,
  cellSize: number,
  from: { x: number; y: number },
  to: { x: number; y: number },
  radius: number,
): void {
  // No point of a cell is further from its middle than half its diagonal.
  const taken = radius + cellSize * Math.SQRT1_2
  const reach = taken + FOREST_RANGES.pisteClearance[1]
  const cellAt = (metres: number) =>
    Math.min(columns - 1, Math.max(0, Math.floor(metres / cellSize)))
  const dx = to.x - from.x
  const dy = to.y - from.y
  const lengthSquared = dx * dx + dy * dy
  const lastRow = cellAt(Math.max(from.y, to.y) + reach)
  const firstColumn = cellAt(Math.min(from.x, to.x) - reach)
  const lastColumn = cellAt(Math.max(from.x, to.x) + reach)
  for (let row = cellAt(Math.min(from.y, to.y) - reach); row <= lastRow; row++) {
    const y = (row + 0.5) * cellSize - from.y
    for (let column = firstColumn; column <= lastColumn; column++) {
      const x = (column + 0.5) * cellSize - from.x
      const along =
        lengthSquared > 0 ? Math.min(1, Math.max(0, (x * dx + y * dy) / lengthSquared)) : 0
      const offX = x - along * dx
      const offY = y - along * dy
      const distance = Math.sqrt(offX * offX + offY * offY) - taken
      const cell = row * columns + column
      if (distance < clearance[cell]) clearance[cell] = distance
    }
  }
}

/** Rule out every cell that touches water or its bank. */
function keepOffWater(
  slope: Float32Array,
  wet: Uint8Array,
  columns: number,
  cellSize: number,
  water: WaterData,
  size: number,
  spacing: number,
): void {
  // Cells are wider than the bank, so the next one is always far enough.
  for (let cell = 0; cell < wet.length; cell++) {
    if (wet[cell] === 0) continue
    const column = cell % columns
    const row = (cell - column) / columns
    for (let r = Math.max(0, row - 1); r <= Math.min(columns - 1, row + 1); r++) {
      for (let c = Math.max(0, column - 1); c <= Math.min(columns - 1, column + 1); c++) {
        slope[r * columns + c] = Infinity
      }
    }
  }
  const distance = new Float32Array(slope.length).fill(Infinity)
  const toMeters = (point: { x: number; y: number }) => ({ x: point.x * size, y: point.y * size })
  for (const { points } of water.rivers) {
    for (let i = 1; i < points.length; i++) {
      // Beds are carved at least this wide.
      const radius = Math.max(points[i - 1].width / 2, points[i].width / 2, spacing * 0.75)
      const [from, to] = [toMeters(points[i - 1]), toMeters(points[i])]
      clearAround(distance, columns, cellSize, from, to, radius)
    }
  }
  for (let cell = 0; cell < slope.length; cell++) {
    if (distance[cell] < WATER_BANK) slope[cell] = Infinity
  }
}

/** Measure a finished terrain, ski runs included. Settings are applied later. */
export function measureForestGround(
  heightmap: Heightmap,
  { worldHeight, islandBorderHeight, seed, tile = CENTRE_TILE }: ForestGroundOptions,
): ForestGround {
  const { data, width: resolution, skiSlopes } = heightmap
  if (heightmap.height !== resolution || data.length !== resolution * resolution) {
    throw new RangeError('Forests need a complete square heightmap.')
  }
  if (!Number.isFinite(worldHeight) || worldHeight <= 0) {
    throw new RangeError('worldHeight must be a finite number > 0.')
  }

  const size = getMapSizeMeters(resolution)
  const spacing = size / (resolution - 1)
  const samples = getSamplesPerCell(resolution, spacing)
  const columns = (resolution - 1) / samples
  const cellSize = size / columns
  const count = columns * columns

  // Slopes come from the 16-bit heights of the .raw file, which Unity shows.
  const steps = new Uint16Array(data.length)
  for (let i = 0; i < data.length; i++) steps[i] = heightToUint16(data[i])
  const slopePerStep = worldHeight / RAW_HEIGHT_MAX / spacing
  const border = islandBorderHeight === null ? NaN : Math.fround(islandBorderHeight)

  const slope = new Float32Array(count)
  const { water } = heightmap
  /** Cells with any lake or sea in them. */
  const wet = new Uint8Array(count)
  const height = new Float32Array(count)
  const patches = new Float32Array(count)
  const noise = createPatchNoise(seed, FOREST_SEED, PATCH_LAYERS)
  for (let row = 0, cell = 0; row < columns; row++) {
    const y = (tile.y * columns + row + 0.5) * cellSize
    for (let column = 0; column < columns; column++, cell++) {
      const first = (row * resolution + column) * samples
      let steepest = 0
      let highest = 0
      let onBorder = false
      for (let r = 0; r <= samples; r++) {
        for (let c = 0; c <= samples; c++) {
          const i = first + r * resolution + c
          if (data[i] > highest) highest = data[i]
          if (data[i] === border) onBorder = true
          if (r === samples || c === samples) continue
          // Either way of splitting the square into triangles stays below this.
          const northWest = steps[i]
          const northEast = steps[i + 1]
          const southWest = steps[i + resolution]
          const southEast = steps[i + resolution + 1]
          const across =
            Math.max(Math.abs(northEast - northWest), Math.abs(southEast - southWest)) +
            UNITY_ROUNDING
          const down =
            Math.max(Math.abs(southWest - northWest), Math.abs(southEast - northEast)) +
            UNITY_ROUNDING
          const squared = across * across + down * down
          if (squared > steepest) steepest = squared
        }
      }
      if (water !== undefined && (onBorder || water.cells[cell] !== 0)) wet[cell] = 1
      slope[cell] = onBorder ? Infinity : Math.sqrt(steepest) * slopePerStep
      height[cell] = highest
      patches[cell] = noise((tile.x * columns + column + 0.5) * cellSize, y)
    }
  }

  const clearance = new Float32Array(count).fill(Infinity)
  const toMeters = (point: { x: number; y: number }) => ({ x: point.x * size, y: point.y * size })
  for (const { points, widths } of skiSlopes?.runs ?? []) {
    for (let i = 1; i < points.length; i++) {
      const radius = Math.max(widths[i - 1], widths[i]) / 2
      const [from, to] = [toMeters(points[i - 1]), toMeters(points[i])]
      clearAround(clearance, columns, cellSize, from, to, radius)
    }
  }
  for (const hub of skiSlopes?.hubs ?? []) {
    const middle = toMeters(hub)
    clearAround(clearance, columns, cellSize, middle, middle, HUB_RADIUS)
  }

  if (water !== undefined) keepOffWater(slope, wet, columns, cellSize, water, size, spacing)

  return { columns, cellSize, slope, height, clearance, patches, ranking: rankPatchNoise(noise) }
}

/** Remove patches below the smallest size. Those on the map edge may go on next door. */
function removeSmallPatches(cells: Uint8Array, columns: number, cellSize: number): void {
  const smallest = MIN_PATCH_AREA / cellSize ** 2
  const last = columns - 1
  const seen = new Uint8Array(cells.length)
  const patch = new Int32Array(cells.length)
  for (let start = 0; start < cells.length; start++) {
    if (cells[start] === 0 || seen[start] === 1) continue
    let found = 0
    let onEdge = false
    const visit = (cell: number) => {
      if (cells[cell] === 0 || seen[cell] === 1) return
      seen[cell] = 1
      patch[found++] = cell
    }
    visit(start)
    for (let i = 0; i < found; i++) {
      const cell = patch[i]
      const column = cell % columns
      const row = (cell - column) / columns
      if (column === 0 || row === 0 || column === last || row === last) onEdge = true
      if (column > 0) visit(cell - 1)
      if (column < last) visit(cell + 1)
      if (row > 0) visit(cell - columns)
      if (row < last) visit(cell + columns)
    }
    if (found < smallest && !onEdge) {
      for (let i = 0; i < found; i++) cells[patch[i]] = 0
    }
  }
}

/** Choose the forest cells. Quick enough to follow a slider. */
export function placeForests(ground: ForestGround, settings: ForestSettings): ForestMap {
  for (const key of Object.keys(FOREST_RANGES) as (keyof typeof FOREST_RANGES)[]) {
    const [min, max] = FOREST_RANGES[key]
    if (!(settings[key] >= min && settings[key] <= max)) {
      throw new RangeError(`Forest ${key} must be between ${min} and ${max}.`)
    }
  }
  const { columns, cellSize, slope, height, clearance, patches, ranking } = ground
  const steepest = slopeOf(settings.maxSlope)
  const { cover, treeLine, pisteClearance } = settings
  const cells = new Uint8Array(columns * columns)
  for (let i = 0; i < cells.length; i++) {
    if (slope[i] > steepest || clearance[i] < pisteClearance) continue
    let local = cover
    if (treeLine < 1) {
      const below = (treeLine - height[i]) / TREE_LINE_FADE
      if (below <= 0) continue
      if (below < 1) local *= below
    }
    // The noise value that this share of all ground exceeds.
    if (local < 1 && patches[i] < ranking[Math.floor(local * ranking.length)]) continue
    cells[i] = 1
  }
  removeSmallPatches(cells, columns, cellSize)
  let count = 0
  for (const cell of cells) count += cell
  return { cells, columns, cellSize, share: count / cells.length }
}
