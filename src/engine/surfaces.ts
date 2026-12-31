import type { Heightmap, Seed, TerrainTile } from '../types/terrain.ts'
import { createPatchNoise } from './forests.ts'
import { DEGREES, sampleElevation } from './skiRules.ts'
import type { SkiMap } from './skiRules.ts'
import { CENTRE_TILE } from './tiles.ts'
import { forWetSamples } from './waterGround.ts'
import { getMapSizeMeters } from './worldScale.ts'

/**
 * What the ground is made of, as weights for Unity's terrain textures.
 *
 * Like forests, surfaces only describe the finished terrain. They live on a
 * grid of points whose outermost ones lie exactly on the map edge, because that
 * is how Unity's terrain shaders read texture maps.
 */

/** From the highest priority to the lowest; also the order in the exported file. */
export const SURFACES = ['shore', 'piste', 'rock', 'snow', 'scree', 'grass'] as const
export type Surface = (typeof SURFACES)[number]

export interface SurfaceSettings {
  enabled: boolean
  /** Share of the terrain height above which there is snow; 0 is everywhere, 1 is nowhere. */
  snowLine: number
  /** Gentlest rock, in degrees. */
  rockFrom: number
  /** Gentlest scree, in degrees. There is none unless it starts below rock. */
  screeFrom: number
  /** How far surfaces blend into each other; 0 is crisp. */
  softness: number
}

export const DEFAULT_SURFACES: Readonly<SurfaceSettings> = {
  enabled: false,
  snowLine: 0.6,
  rockFrom: 40,
  screeFrom: 32,
  softness: 0.3,
}

/** Allowed range of every numeric surface setting. */
export const SURFACE_RANGES = {
  snowLine: [0, 1],
  rockFrom: [20, 70],
  screeFrom: [10, 60],
  softness: [0, 1],
} as const

/** Unity's texture maps are a power of two wide; these keep them useful and affordable. */
const MIN_SURFACE_COLUMNS = 16
export const MAX_SURFACE_COLUMNS = 2048

/** What a terrain offers to surfaces, whatever the settings; one value per point. */
export interface SurfaceGround {
  /** Points along each edge of the square map. */
  columns: number
  /** Degrees. */
  slope: Float32Array
  /** Normalized height. */
  height: Float32Array
  /** Metres to the nearest edge of a piste, negative on it; infinite when far away. */
  piste: Float32Array
  /** Metres to the nearest water, at most 0 in it; infinite when far away. */
  water: Float32Array
  /** Noise in about [-1, 1] that makes the snow line uneven. */
  ragged: Float32Array
}

export interface SurfaceMap {
  columns: number
  /** One byte per surface, point by point from the north-west; they add up to 255. */
  weights: Uint8Array
  /** Share of the map that each surface covers. */
  shares: Record<Surface, number>
}

export interface SurfaceGroundOptions {
  /** Elevation in metres of normalized height 1. */
  worldHeight: number
  seed: Seed
  tile?: TerrainTile
  /** Most points along an edge. */
  maxColumns?: number
}

/** Shore beside rivers, lakes and the sea, in metres. */
const WATER_BANK = 5
/** Blend widths at the highest softness, in metres, degrees and share of the terrain height. */
const EDGE_BLEND = 20
const SLOPE_BLEND = 10
const SNOW_BLEND = 0.1
/** How far noise moves the snow line, as a share of the terrain height. */
const SNOW_RAGGEDNESS = 0.04
/** Distances beyond this many metres make no difference. */
const REACH = WATER_BANK + EDGE_BLEND

const SNOW_SEED = 0x51303
/** Size in metres and weight of each layer of snow line noise. */
const SNOW_LAYERS = [
  { size: 220, weight: 1 },
  { size: 70, weight: 0.45 },
] as const

/** The largest power of two that the terrain has cells for. */
export function getSurfaceColumns(resolution: number, maxColumns = MAX_SURFACE_COLUMNS): number {
  let columns = MIN_SURFACE_COLUMNS
  while (columns * 2 <= Math.min(resolution - 1, maxColumns)) columns *= 2
  return columns
}

interface LineEnd {
  x: number
  y: number
  /** Half the width of the line here, in metres. */
  half: number
}

/** Lower `distance` to the edge of a line that widens evenly from one end to the other. */
function measureLine(
  distance: Float32Array,
  columns: number,
  spacing: number,
  from: LineEnd,
  to: LineEnd,
): void {
  const reach = Math.max(from.half, to.half) + REACH
  const first = (metres: number) => Math.max(0, Math.ceil((metres - reach) / spacing))
  const last = (metres: number) => Math.min(columns - 1, Math.floor((metres + reach) / spacing))
  const dx = to.x - from.x
  const dy = to.y - from.y
  const lengthSquared = dx * dx + dy * dy
  const lastRow = last(Math.max(from.y, to.y))
  const firstColumn = first(Math.min(from.x, to.x))
  const lastColumn = last(Math.max(from.x, to.x))
  for (let row = first(Math.min(from.y, to.y)); row <= lastRow; row++) {
    const y = row * spacing - from.y
    for (let column = firstColumn; column <= lastColumn; column++) {
      const x = column * spacing - from.x
      const along =
        lengthSquared > 0 ? Math.min(1, Math.max(0, (x * dx + y * dy) / lengthSquared)) : 0
      const offX = x - along * dx
      const offY = y - along * dy
      const beyond =
        Math.sqrt(offX * offX + offY * offY) - (from.half + (to.half - from.half) * along)
      const point = row * columns + column
      if (beyond < distance[point]) distance[point] = beyond
    }
  }
}

/** Turn zeros among infinite values into distances, passing them on from point to point. */
function spreadDistance(distance: Float32Array, columns: number, spacing: number): void {
  const diagonal = spacing * Math.SQRT2
  const last = columns - 1
  // Southwards and eastwards first, then back.
  for (const step of [1, -1]) {
    const start = step === 1 ? 0 : last
    const end = step === 1 ? columns : -1
    for (let row = start; row !== end; row += step) {
      for (let column = start; column !== end; column += step) {
        const point = row * columns + column
        const behind = column !== start
        const ahead = column !== end - step
        let nearest = distance[point]
        if (behind) nearest = Math.min(nearest, distance[point - step] + spacing)
        if (row !== start) {
          const before = point - step * columns
          nearest = Math.min(nearest, distance[before] + spacing)
          if (behind) nearest = Math.min(nearest, distance[before - step] + diagonal)
          if (ahead) nearest = Math.min(nearest, distance[before + step] + diagonal)
        }
        distance[point] = nearest
      }
    }
  }
}

/** Measure a finished terrain, ski runs and water included. Settings are applied later. */
export function measureSurfaceGround(
  heightmap: Heightmap,
  { worldHeight, seed, tile = CENTRE_TILE, maxColumns }: SurfaceGroundOptions,
): SurfaceGround {
  const { data, width: resolution, skiSlopes, water } = heightmap
  if (heightmap.height !== resolution || data.length !== resolution * resolution) {
    throw new RangeError('Surfaces need a complete square heightmap.')
  }
  if (!Number.isFinite(worldHeight) || worldHeight <= 0) {
    throw new RangeError('worldHeight must be a finite number > 0.')
  }

  const size = getMapSizeMeters(resolution)
  const cell = size / (resolution - 1)
  const columns = getSurfaceColumns(resolution, maxColumns)
  const spacing = size / (columns - 1)
  const count = columns * columns
  const map: SkiMap = { data, resolution, size, cell, heightScale: worldHeight }

  const slope = new Float32Array(count)
  const height = new Float32Array(count)
  const ragged = new Float32Array(count)
  const noise = createPatchNoise(seed, SNOW_SEED, SNOW_LAYERS)
  for (let row = 0, point = 0; row < columns; row++) {
    const y = row * spacing
    const north = Math.max(0, y - spacing)
    const south = Math.min(size, y + spacing)
    // Counted in whole maps, both sides of a shared edge are at exactly the same place.
    const noiseY = (tile.y + row / (columns - 1)) * size
    for (let column = 0; column < columns; column++, point++) {
      const x = column * spacing
      const west = Math.max(0, x - spacing)
      const east = Math.min(size, x + spacing)
      const across = (sampleElevation(map, east, y) - sampleElevation(map, west, y)) / (east - west)
      const down =
        (sampleElevation(map, x, south) - sampleElevation(map, x, north)) / (south - north)
      slope[point] = Math.atan(Math.sqrt(across * across + down * down)) * DEGREES
      height[point] = sampleElevation(map, x, y) / worldHeight
      ragged[point] = noise((tile.x + column / (columns - 1)) * size, noiseY)
    }
  }

  const piste = new Float32Array(count).fill(Infinity)
  const wet = new Float32Array(count).fill(Infinity)
  for (const { points, widths } of skiSlopes?.runs ?? []) {
    const ends = points.map(({ x, y }, i) => ({ x: x * size, y: y * size, half: widths[i] / 2 }))
    for (let i = 1; i < ends.length; i++) measureLine(piste, columns, spacing, ends[i - 1], ends[i])
  }

  if (water !== undefined) {
    const under = new Uint8Array(data.length)
    forWetSamples(data, resolution, water, (sample) => {
      under[sample] = 1
    })
    const nearest = (place: number) => Math.round((place * (resolution - 1)) / (columns - 1))
    for (let row = 0, point = 0; row < columns; row++) {
      const first = nearest(row) * resolution
      for (let column = 0; column < columns; column++, point++) {
        if (under[first + nearest(column)] === 1) wet[point] = 0
      }
    }
    spreadDistance(wet, columns, spacing)
    for (const { points } of water.rivers) {
      const ends = points.map(({ x, y, width }) => ({
        x: x * size,
        y: y * size,
        // Beds are carved at least this wide; see `carve` in `water.ts`.
        half: Math.max(width / 2, cell * 0.75),
      }))
      for (let i = 1; i < ends.length; i++) measureLine(wet, columns, spacing, ends[i - 1], ends[i])
    }
  }

  return { columns, slope, height, piste, water: wet, ragged }
}

/** From 0 to 1 as `value` passes 0, over this width. */
function ramp(value: number, width: number): number {
  if (width <= 0) return value >= 0 ? 1 : 0
  const share = value / width + 0.5
  return share <= 0 ? 0 : share >= 1 ? 1 : share
}

/** Choose the surfaces. Quick enough to follow a slider. */
export function placeSurfaces(ground: SurfaceGround, settings: SurfaceSettings): SurfaceMap {
  for (const key of Object.keys(SURFACE_RANGES) as (keyof typeof SURFACE_RANGES)[]) {
    const [min, max] = SURFACE_RANGES[key]
    if (!(settings[key] >= min && settings[key] <= max)) {
      throw new RangeError(`Surface ${key} must be between ${min} and ${max}.`)
    }
  }
  const { columns, slope, height, piste, water, ragged } = ground
  const { snowLine, rockFrom, screeFrom, softness } = settings
  const edgeBlend = softness * EDGE_BLEND
  // Any wider, and the blend would reach into the water and mix the beds with other surfaces.
  const shoreBlend = Math.min(edgeBlend, 2 * WATER_BANK)
  const slopeBlend = softness * SLOPE_BLEND
  const snowBlend = softness * SNOW_BLEND
  const hasScree = screeFrom < rockFrom

  const layers = SURFACES.length
  const weights = new Uint8Array(columns * columns * layers)
  const totals = new Float64Array(layers)
  const covers = new Float64Array(layers - 1)
  for (let point = 0, at = 0; point < slope.length; point++, at += layers) {
    covers[0] = ramp(WATER_BANK - water[point], shoreBlend)
    covers[1] = ramp(-piste[point], edgeBlend)
    covers[2] = ramp(slope[point] - rockFrom, slopeBlend)
    // The ends of the slider mean everywhere and nowhere, without a soft edge.
    covers[3] =
      snowLine <= 0
        ? 1
        : snowLine >= 1
          ? 0
          : ramp(height[point] + ragged[point] * SNOW_RAGGEDNESS - snowLine, snowBlend)
    covers[4] = hasScree ? ramp(slope[point] - screeFrom, slopeBlend) : 0

    // Every surface takes its share of what is left. Rounding the running total
    // instead of the shares keeps the sum at exactly 255.
    let taken = 0
    let start = 0
    for (let s = 0; s < covers.length; s++) {
      taken += (1 - taken) * covers[s]
      const end = Math.round(taken * 255)
      weights[at + s] = end - start
      totals[s] += end - start
      start = end
    }
    weights[at + layers - 1] = 255 - start
    totals[layers - 1] += 255 - start
  }

  const shares = Object.fromEntries(
    SURFACES.map((surface, s) => [surface, totals[s] / (slope.length * 255)]),
  ) as Record<Surface, number>
  return { columns, weights, shares }
}
