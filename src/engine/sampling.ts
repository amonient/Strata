import type { TerrainParams, TerrainTile } from '../types/terrain.ts'
import { windowWithRain } from './rain.ts'
import type { TerrainField } from './terrainField.ts'
import { isCentreTile } from './tiles.ts'

/**
 * Reading raw heights from the terrain field. Every sample depends only on its
 * own position, so areas can be cut into bands and worked on in any order, by
 * any number of workers, without changing a single bit of the result.
 */

/** A rectangle of samples, numbered across the grid from the centre's north-west corner. */
export interface SampleWindow {
  column: number
  row: number
  width: number
  height: number
}

/** Raw heights of an area, as bands of whole rows from north to south. */
export interface SampledArea {
  area: SampleWindow
  bands: Float32Array[]
}

/** Raw heights that become 0 and 1. */
export interface HeightRange {
  lowest: number
  highest: number
}

/** Ground beyond a tile that softening takes into account, in metres. */
const SOFTENING_MARGIN = 500
/** Ground beyond a tile that erosion takes into account: samples per iteration. */
const EROSION_MARGIN = 2
/** Margins are whole multiples of this, which suits the grids softening uses. */
const MARGIN_STEP = 64

/** Most helpers used at once, however many cores there are. Each needs memory. */
export const MAX_HELPERS = 8
/** Fewer samples than this per helper are not worth starting it for. */
const MIN_HELPER_SAMPLES = 250_000
/**
 * Bands made per helper. They are handed out one at a time, so that fast cores
 * take more of them and slow or busy ones do not hold up the rest.
 */
const BANDS_PER_HELPER = 4

/** Whether a pass is on that treats every map by itself, edges included. */
export function needsSharedEdges(params: TerrainParams): boolean {
  // Islands end in flat land at one height, which both passes leave alone.
  if (params.islandMode) return false
  return params.softenMountains || (params.erosionIterations > 0 && params.erosionStrength > 0)
}

export function windowOfTile(tile: TerrainTile, resolution: number): SampleWindow {
  const last = resolution - 1
  return { column: tile.x * last, row: tile.y * last, width: resolution, height: resolution }
}

/** Samples beyond its own edges that finishing a neighbour looks at. */
export function marginOfNeighbour(params: TerrainParams, mapSize: number): number {
  if (!needsSharedEdges(params)) return 0
  const cell = mapSize / (params.resolution - 1)
  const wanted = Math.max(
    params.softenMountains ? SOFTENING_MARGIN / cell : 0,
    params.erosionStrength > 0 ? params.erosionIterations * EROSION_MARGIN : 0,
  )
  return Math.ceil(wanted / MARGIN_STEP) * MARGIN_STEP
}

/** The ground that finishing the neighbour `tile` starts from, margin included. */
export function windowOfNeighbour(
  params: TerrainParams,
  tile: TerrainTile,
  mapSize: number,
): SampleWindow {
  const margin = marginOfNeighbour(params, mapSize)
  const { column, row, width, height } = windowOfTile(tile, params.resolution)
  return {
    column: column - margin,
    row: row - margin,
    width: width + 2 * margin,
    height: height + 2 * margin,
  }
}

/** The areas `generateTerrain` samples at full resolution for these settings. */
export function listSampleAreas(
  params: TerrainParams,
  mapSize: number,
  hasCentre: boolean,
): SampleWindow[] {
  const tile: TerrainTile = { x: params.tileX ?? 0, y: params.tileY ?? 0 }
  const centre = windowOfTile({ x: 0, y: 0 }, params.resolution)
  const around = (area: SampleWindow) => (params.rainEnabled ? windowWithRain(area) : area)
  if (isCentreTile(tile)) return [around(centre)]
  const own = around(windowOfNeighbour(params, tile, mapSize))
  if (hasCentre) return [own]
  // Without shared edges only the centre's range matters, which rain does not change.
  return [needsSharedEdges(params) ? around(centre) : centre, own]
}

/** The areas that `generateTerrain` lets rain fall on. */
export function listRainedAreas(
  params: TerrainParams,
  mapSize: number,
  hasCentre: boolean,
): SampleWindow[] {
  if (!params.rainEnabled) return []
  const tile: TerrainTile = { x: params.tileX ?? 0, y: params.tileY ?? 0 }
  const centre = windowOfTile({ x: 0, y: 0 }, params.resolution)
  if (isCentreTile(tile)) return [centre]
  const own = windowOfNeighbour(params, tile, mapSize)
  return hasCentre || !needsSharedEdges(params) ? [own] : [centre, own]
}

/** The lowest and highest of some heights. */
export function measureRange(data: Float32Array): HeightRange {
  let lowest = Infinity
  let highest = -Infinity
  for (let i = 0; i < data.length; i++) {
    const height = data[i]
    if (height < lowest) lowest = height
    if (height > highest) highest = height
  }
  return { lowest, highest }
}

/**
 * Raw heights of a window. Positions follow from sample numbers that count on
 * across the grid, so two tiles get exactly the same value on a shared edge.
 */
export function sampleWindow(
  field: TerrainField,
  resolution: number,
  area: SampleWindow,
): Float32Array {
  const inverseEdge = 1 / (resolution - 1)
  const data = new Float32Array(area.width * area.height)
  let index = 0
  for (let row = 0; row < area.height; row++) {
    const v = (area.row + row) * inverseEdge * field.span
    for (let column = 0; column < area.width; column++, index++) {
      data[index] = field.sample((area.column + column) * inverseEdge * field.span, v)
    }
  }
  return data
}

/** Copy the part `area` out of the samples of the larger window `from`. */
export function cropWindow(data: Float32Array, from: SampleWindow, area: SampleWindow): Float32Array {
  const result = new Float32Array(area.width * area.height)
  for (let row = 0; row < area.height; row++) {
    const start = (area.row - from.row + row) * from.width + area.column - from.column
    result.set(data.subarray(start, start + area.width), row * area.width)
  }
  return result
}

/** Copy a window out of an area that holds all of it. */
export function cropSamples({ area, bands }: SampledArea, window: SampleWindow): Float32Array {
  const result = new Float32Array(window.width * window.height)
  const left = window.column - area.column
  const top = window.row - area.row
  let bandTop = 0
  for (const band of bands) {
    const rows = band.length / area.width
    const last = Math.min(bandTop + rows, top + window.height)
    for (let row = Math.max(bandTop, top); row < last; row++) {
      const start = (row - bandTop) * area.width + left
      result.set(band.subarray(start, start + window.width), (row - top) * window.width)
    }
    bandTop += rows
  }
  return result
}

/** Join the bands of `area`, or return null when `samples` does not hold it. */
export function findSamples(
  samples: readonly SampledArea[] | undefined,
  area: SampleWindow,
): Float32Array | null {
  const found = samples?.find(
    ({ area: other }) =>
      other.column === area.column &&
      other.row === area.row &&
      other.width === area.width &&
      other.height === area.height,
  )
  if (found === undefined) return null
  const data = new Float32Array(area.width * area.height)
  let filled = 0
  for (const band of found.bands) {
    data.set(band, filled)
    filled += band.length
  }
  return filled === data.length ? data : null
}

/**
 * How many helpers to share `samples` between on a machine that reports `cores`
 * logical cores, or 0 to do the work without any. One core is left to the rest
 * of the computer when there are more than two. Never affects the result.
 */
export function countHelpers(cores: number | undefined, samples: number): number {
  if (cores === undefined || !Number.isFinite(cores)) return 0
  const available = cores > 2 ? Math.floor(cores) - 1 : Math.floor(cores)
  const helpers = Math.min(available, MAX_HELPERS, Math.floor(samples / MIN_HELPER_SAMPLES))
  return helpers >= 2 ? helpers : 0
}

/** Cut an area into bands of whole rows, from north to south. */
export function splitIntoBands(area: SampleWindow, helpers: number): SampleWindow[] {
  const count = Math.max(1, Math.min(area.height, helpers * BANDS_PER_HELPER))
  return Array.from({ length: count }, (_, i) => {
    const from = Math.floor((area.height * i) / count)
    const to = Math.floor((area.height * (i + 1)) / count)
    return { ...area, row: area.row + from, height: to - from }
  })
}
