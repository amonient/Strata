import type {
  Heightmap,
  SkiSlopesData,
  TerrainParams,
  TerrainTile,
  WaterData,
} from '../types/terrain.ts'
import { applySkiSlopes, countRequestedRuns } from './generateSkiSlopes.ts'
import { softenMountains } from './softenMountains.ts'
import { MAX_TOTAL_RUNS, SKI_RANGES } from './skiRules.ts'
import {
  MAX_LOWEST_SUMMIT,
  MAX_MOUNTAIN_SIZE,
  MIN_LOWEST_SUMMIT,
  MIN_MOUNTAIN_SIZE,
} from './mountainLayout.ts'
import { gradientNoise2D, seedToUint32 } from './noise.ts'
import {
  addRain,
  listRainBlocks,
  makeRainChange,
  RAIN_RANGES,
  windowOfBlock,
  windowWithRain,
} from './rain.ts'
import type { RainBlock, RainChange } from './rain.ts'
import { createTerrainField, LATTICE_PERIOD } from './terrainField.ts'
import type { TerrainField } from './terrainField.ts'
import {
  cropWindow,
  findSamples,
  marginOfNeighbour,
  measureRange,
  needsSharedEdges,
  sampleWindow,
  windowOfNeighbour,
  windowOfTile,
} from './sampling.ts'
import type { HeightRange, SampledArea, SampleWindow } from './sampling.ts'
import {
  fadeFromEdge,
  moveEdges,
  readEdges,
} from './tileEdges.ts'
import type { MapEdges } from './tileEdges.ts'
import { easeHeight, isCentreTile, isTileIndex, TILE_REACH, TILES_PER_SIDE } from './tiles.ts'
import { applyWater, WATER_RANGES } from './water.ts'
import { getMapSizeMeters, MAX_WORLD_HEIGHT, MIN_WORLD_HEIGHT } from './worldScale.ts'

const EPSILON = 1e-12
/** Low-frequency noise frequency for Island Mode's radial shoreline warp. */
const ISLAND_NOISE_FREQUENCY = 1.6
/** Segments in the Island Mode falloff-curve lookup table. */
const ISLAND_FALLOFF_TABLE_SIZE = 1024
/**
 * Normalized width of the edge band over which shoreline noise fades to zero.
 * This guarantees every boundary sample lands exactly on `islandBorderHeight`.
 */
const ISLAND_EDGE_FADE = 0.14
/** Frequencies (cycles across the grid) for Coast Detail smooth octaves. */
const COAST_SMOOTH_FREQUENCIES = [3.2, 6.7, 14.1, 29] as const
/** Frequencies for Coast Jaggedness ridged octaves. */
const COAST_RIDGE_FREQUENCIES = [2.6, 5.4, 11.3] as const
/** Number of seeded noise fields consumed by the coastline (2 values each). */
const COAST_NOISE_FIELDS = COAST_SMOOTH_FREQUENCIES.length + COAST_RIDGE_FREQUENCIES.length
/** 8-neighbour thermal erosion offsets and inverse-distance weights. */
const TALUS_NEIGHBOR_COUNT = 8
const TALUS_NEIGHBOR_DX = [-1, 0, 1, -1, 1, -1, 0, 1] as const
const TALUS_NEIGHBOR_DY = [0, -1, 0, -1, -1, 0, 1, 1] as const
const TALUS_NEIGHBOR_WEIGHT = [
  1,
  1,
  1,
  Math.SQRT1_2,
  Math.SQRT1_2,
  Math.SQRT1_2,
  1,
  Math.SQRT1_2,
] as const
/**
 * Normalized width of the outer border band softened by `edgeFlatten`, measured
 * inward from each edge (`0.15` = outer 15% of the grid on every side).
 */
const EDGE_FLATTEN_BAND = 0.15
/** Samples per tile edge used to find the height range of the whole grid. */
const RANGE_SAMPLES = 65
function assertFinite(name: string, value: number): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number.`)
  }
}

function assertRange(name: string, value: number, min: number, max: number): void {
  assertFinite(name, value)
  if (value < min || value > max) {
    throw new RangeError(`${name} must be between ${min} and ${max}.`)
  }
}

function validateParams(params: TerrainParams): void {
  const { resolution } = params

  if (!Number.isInteger(resolution) || resolution < 2) {
    throw new RangeError('resolution must be an integer >= 2.')
  }

  for (const name of ['tileX', 'tileY'] as const) {
    if (params[name] !== undefined && !isTileIndex(params[name])) {
      throw new RangeError(`${name} must be an integer between ${-TILE_REACH} and ${TILE_REACH}.`)
    }
  }

  assertRange('worldHeight', params.worldHeight, MIN_WORLD_HEIGHT, MAX_WORLD_HEIGHT)
  if (params.mountainSize !== 0) {
    assertRange('mountainSize', params.mountainSize, MIN_MOUNTAIN_SIZE, MAX_MOUNTAIN_SIZE)
  }

  assertRange('lowestSummit', params.lowestSummit, MIN_LOWEST_SUMMIT, MAX_LOWEST_SUMMIT)

  assertFinite('scale', params.scale)
  if (params.scale <= 0) {
    throw new RangeError('scale must be greater than 0.')
  }

  if (!Number.isInteger(params.octaves) || params.octaves < 1) {
    throw new RangeError('octaves must be an integer >= 1.')
  }

  assertFinite('lacunarity', params.lacunarity)
  if (params.lacunarity <= 0) {
    throw new RangeError('lacunarity must be greater than 0.')
  }

  assertRange('gain', params.gain, 0, 1)

  assertFinite('ridgeSharpness', params.ridgeSharpness)
  if (params.ridgeSharpness < 0) {
    throw new RangeError('ridgeSharpness must be >= 0.')
  }

  assertFinite('warpStrength', params.warpStrength)
  if (params.warpStrength < 0) {
    throw new RangeError('warpStrength must be >= 0.')
  }

  if (params.warpStrength > 0) {
    assertFinite('warpScale', params.warpScale)
    if (params.warpScale <= 0) {
      throw new RangeError('warpScale must be greater than 0 when warpStrength is greater than 0.')
    }
  }

  assertRange('valleyFloor', params.valleyFloor, 0, 1)

  if (!Number.isInteger(params.terraceSteps) || params.terraceSteps < 0) {
    throw new RangeError('terraceSteps must be an integer >= 0.')
  }

  assertRange('terraceStrength', params.terraceStrength, 0, 1)

  assertRange('breakOffStrength', params.breakOffStrength, 0, 1)
  assertRange('breakOffScale', params.breakOffScale, 0.5, 16)
  assertRange('cliffSteepness', params.cliffSteepness, 0, 1)

  if (
    !Number.isInteger(params.erosionIterations) ||
    params.erosionIterations < 0 ||
    params.erosionIterations > 40
  ) {
    throw new RangeError('erosionIterations must be an integer between 0 and 40.')
  }
  assertRange('erosionTalus', params.erosionTalus, 0.0005, 0.02)
  assertRange('erosionStrength', params.erosionStrength, 0, 1)

  if (typeof params.islandMode !== 'boolean') {
    throw new RangeError('islandMode must be a boolean.')
  }
  assertRange('islandBorderHeight', params.islandBorderHeight, 0, 1)
  assertRange('islandRadius', params.islandRadius, 0.1, 1)
  assertRange('islandFalloff', params.islandFalloff, 0.1, 5)
  assertRange('islandNoiseWarp', params.islandNoiseWarp, 0, 0.5)
  assertRange('coastDetail', params.coastDetail, 0, 1)
  assertRange('coastJaggedness', params.coastJaggedness, 0, 1)
  assertRange('coastalShelfWidth', params.coastalShelfWidth, 0, 0.5)
  assertRange('edgeFlatten', params.edgeFlatten, 0, 1)

  if (typeof params.waterEnabled !== 'boolean') {
    throw new RangeError('waterEnabled must be a boolean.')
  }
  if (typeof params.rainEnabled !== 'boolean') {
    throw new RangeError('rainEnabled must be a boolean.')
  }
  for (const name of ['rainStrength', 'rainUnevenness'] as const) {
    assertRange(name, params[name], RAIN_RANGES[name][0], RAIN_RANGES[name][1])
  }
  for (const name of ['waterRivers', 'waterLakes', 'waterRiverWidth'] as const) {
    assertRange(name, params[name], WATER_RANGES[name][0], WATER_RANGES[name][1])
  }

  if (typeof params.skiSlopesEnabled !== 'boolean') {
    throw new RangeError('skiSlopesEnabled must be a boolean.')
  }
  if (
    params.skiHubMode !== 'auto' &&
    params.skiHubMode !== 'manual' &&
    params.skiHubMode !== 'hybrid'
  ) {
    throw new RangeError('skiHubMode must be "auto", "manual", or "hybrid".')
  }
  for (const [name, [min, max]] of Object.entries(SKI_RANGES)) {
    assertRange(name, params[name as keyof typeof SKI_RANGES], min, max)
  }
  for (const name of ['skiEasyRuns', 'skiIntermediateRuns', 'skiHardRuns'] as const) {
    if (!Number.isInteger(params[name])) {
      throw new RangeError(`${name} must be an integer.`)
    }
  }
  const totalRuns = countRequestedRuns(params)
  if (totalRuns < 1 || totalRuns > MAX_TOTAL_RUNS) {
    throw new RangeError(`The number of ski runs must be between 1 and ${MAX_TOTAL_RUNS}.`)
  }
  for (const name of ['skiShowOverlay', 'skiNarrowRuns', 'softenMountains'] as const) {
    if (typeof params[name] !== 'boolean') {
      throw new RangeError(`${name} must be a boolean.`)
    }
  }
  if (!Array.isArray(params.skiManualHubs)) {
    throw new RangeError('skiManualHubs must be an array.')
  }
  for (let i = 0; i < params.skiManualHubs.length; i++) {
    const hub = params.skiManualHubs[i]
    if (typeof hub !== 'object' || hub === null) {
      throw new RangeError(`skiManualHubs[${i}] must be an object.`)
    }
    if (typeof hub.id !== 'string') {
      throw new RangeError(`skiManualHubs[${i}].id must be a string.`)
    }
    if (hub.kind !== 'top' && hub.kind !== 'bottom') {
      throw new RangeError(`skiManualHubs[${i}].kind must be "top" or "bottom".`)
    }
    assertRange(`skiManualHubs[${i}].x`, hub.x, 0, 1)
    assertRange(`skiManualHubs[${i}].y`, hub.y, 0, 1)
  }
}

/** Signed power that preserves sign and keeps values in [-1, 1]. */
function signedPow(value: number, exponent: number): number {
  if (value === 0 || exponent === 1) {
    return value
  }
  const magnitude = Math.pow(Math.abs(value), exponent)
  return value < 0 ? -magnitude : magnitude
}

/**
 * Thermal/talus erosion: relax steep slopes by moving material from each
 * cell to lower 8-neighbours whose height difference exceeds `talus`.
 *
 * Each pass updates `data` in place, alternating forward and reverse row and
 * column sweeps so the relaxation stays symmetric and deterministic. A
 * cell moves at most `strength * 0.5 * maxExcess` of its steepest excess,
 * split among lower neighbours by weighted excess. Because donors always
 * remain above their receivers, heights stay inside the original [0, 1]
 * envelope without renormalization, and the boundary ring acts as a fixed
 * wall (receiving material but never eroding).
 */
function applyThermalErosion(
  data: Float32Array,
  width: number,
  height: number,
  iterations: number,
  talus: number,
  strength: number,
): void {
  if (iterations <= 0 || strength <= 0 || width < 3 || height < 3) {
    return
  }

  const neighborOffsets = new Int32Array(TALUS_NEIGHBOR_COUNT)
  const neighborWeights = new Float64Array(TALUS_NEIGHBOR_COUNT)
  for (let n = 0; n < TALUS_NEIGHBOR_COUNT; n++) {
    neighborOffsets[n] = TALUS_NEIGHBOR_DY[n] * width + TALUS_NEIGHBOR_DX[n]
    neighborWeights[n] = TALUS_NEIGHBOR_WEIGHT[n]
  }

  const shares = new Float64Array(TALUS_NEIGHBOR_COUNT)
  const moveScale = strength * 0.5

  for (let iteration = 0; iteration < iterations; iteration++) {
    const reverse = (iteration & 1) === 1
    const step = reverse ? -1 : 1
    const firstRow = reverse ? height - 2 : 1
    const rowLimit = reverse ? 0 : height - 1
    const firstColumn = reverse ? width - 2 : 1
    const columnLimit = reverse ? 0 : width - 1
    let moved = false

    for (let row = firstRow; row !== rowLimit; row += step) {
      const rowOffset = row * width
      for (let column = firstColumn; column !== columnLimit; column += step) {
        const index = rowOffset + column
        const ground = data[index]
        let maxExcess = 0
        let totalShare = 0

        for (let n = 0; n < TALUS_NEIGHBOR_COUNT; n++) {
          const excess = ground - data[index + neighborOffsets[n]] - talus
          if (excess > 0) {
            const share = excess * neighborWeights[n]
            shares[n] = share
            totalShare += share
            if (excess > maxExcess) {
              maxExcess = excess
            }
          } else {
            shares[n] = 0
          }
        }

        if (maxExcess <= 0) {
          continue
        }

        const move = maxExcess * moveScale
        const shareScale = move / totalShare
        data[index] = ground - move

        for (let n = 0; n < TALUS_NEIGHBOR_COUNT; n++) {
          const share = shares[n]
          if (share > 0) {
            const neighborIndex = index + neighborOffsets[n]
            data[neighborIndex] += share * shareScale
          }
        }
        moved = true
      }
    }

    if (!moved) {
      break
    }
  }
}

/**
 * Edge/seam flattening: blend the outer border band toward `targetHeight`.
 *
 * The edge distance is `min(u, 1 - u, v, 1 - v)` in normalized grid units and
 * the band spans `EDGE_FLATTEN_BAND` inward from every side. The blend weight
 * is `edgeFlatten * (1 - smoothstep(distance / band))`, so the outer border
 * row/column is pinned exactly to `targetHeight` at `edgeFlatten = 1`, while
 * samples at or beyond the band remain untouched. Values stay in [0, 1].
 */
function applyEdgeFlatten(
  data: Float32Array,
  resolution: number,
  edgeFlatten: number,
  targetHeight: number,
): void {
  if (edgeFlatten <= 0 || resolution < 2) {
    return
  }

  const inverseEdge = 1 / (resolution - 1)
  const inverseBand = 1 / EDGE_FLATTEN_BAND
  const columnEdge = new Float64Array(resolution)
  for (let column = 0; column < resolution; column++) {
    const u = column * inverseEdge
    columnEdge[column] = u < 1 - u ? u : 1 - u
  }

  for (let row = 0; row < resolution; row++) {
    const v = row * inverseEdge
    const edgeY = v < 1 - v ? v : 1 - v
    const rowOffset = row * resolution

    for (let column = 0; column < resolution; column++) {
      const edgeX = columnEdge[column]
      const edgeDistance = edgeX < edgeY ? edgeX : edgeY
      const t = edgeDistance * inverseBand
      if (t >= 1) {
        continue
      }

      const weight = edgeFlatten * (1 - t * t * (3 - 2 * t))
      if (weight <= 0) {
        continue
      }

      const index = rowOffset + column
      let height = data[index] + (targetHeight - data[index]) * weight
      if (height < 0) {
        height = 0
      } else if (height > 1) {
        height = 1
      }
      data[index] = height
    }
  }
}

/** What neighbours need to know about the centre map to fit next to it. */
export interface CentreRecord extends HeightRange {
  /** Its edges after erosion and softening. Only when either is on. */
  edges?: MapEdges
  /** How far softening moved it as a whole, in metres; see `softenMountains`. */
  shift?: number
}

export interface GenerateTerrainOptions {
  onSkiProgress?: (done: number, total: number) => void
  /** Record of the centre map from the same settings; saves making it again. */
  centre?: CentreRecord
  /** Edge length of the map in metres, if it does not follow from the resolution. */
  mapSize?: number
  /** Raw heights of `listSampleAreas`, made beforehand; missing ones are made here. */
  samples?: readonly SampledArea[]
  /** Rain on the blocks of `listRainedAreas`, made beforehand; missing ones are made here. */
  rain?: readonly RainChange[]
  /**
   * The finished terrain without ski runs, from settings with the same
   * `terrainKey`. Only runs are added to it then, in place.
   */
  withoutRuns?: { data: Float32Array; centre: CentreRecord; water?: WaterData }
  /** Return a copy of the terrain from before runs were added. */
  keepWithoutRuns?: boolean
}

export interface GeneratedTerrain {
  heightmap: Heightmap
  centre: CentreRecord
  /** Only with `keepWithoutRuns`, and only when ski runs were asked for. */
  withoutRuns?: Float32Array
}

/** Approximate range of the whole grid of tiles; the same for every tile. */
function measureGridRange(field: TerrainField): HeightRange {
  const count = (RANGE_SAMPLES - 1) * TILES_PER_SIDE + 1
  const heights = new Float32Array(count * count)
  const step = field.span / (RANGE_SAMPLES - 1)
  const start = -TILE_REACH * field.span
  for (let i = 0; i < heights.length; i++) {
    heights[i] = field.sample(start + (i % count) * step, start + Math.floor(i / count) * step)
  }
  return measureRange(heights)
}

/** Turn raw heights into normalized ones, in place, sample by sample. */
function shapeHeights(
  data: Float32Array,
  params: TerrainParams,
  reliefScale: number,
  range: HeightRange & { grid?: HeightRange },
  area: SampleWindow,
): void {
  const { resolution } = params
  const rawMin = range.lowest
  const rawSpan = range.highest - rawMin
  const hasRange = rawSpan > EPSILON
  const inverseSpan = hasRange ? 1 / rawSpan : 0

  const terraceStrength = params.terraceStrength
  const useTerrace = params.terraceSteps > 0 && terraceStrength > 0
  const terraceIntervals = params.terraceSteps - 1
  const inverseTerraceIntervals = terraceIntervals > 0 ? 1 / terraceIntervals : 0

  const valleyFloor = params.valleyFloor
  const valleyHeight = 1 - valleyFloor
  const invert = params.invert
  const cliffSteepness = params.cliffSteepness

  const inverseEdge = 1 / (resolution - 1)
  const lowest = hasRange && range.grid ? Math.min(0, (range.grid.lowest - rawMin) * inverseSpan) : 0
  const highest = hasRange && range.grid ? Math.max(1, (range.grid.highest - rawMin) * inverseSpan) : 1
  // Without a range for the whole grid this is the centre, which stays as it is.
  const ease = hasRange && range.grid !== undefined

  for (let i = 0; i < data.length; i++) {
    let height = hasRange ? (data[i] - rawMin) * inverseSpan : 0.5

    if (ease) {
      const x = (area.column + (i % area.width)) * inverseEdge
      const y = (area.row + ((i / area.width) | 0)) * inverseEdge
      height = easeHeight(height, x, y, lowest, highest)
    }

    if (height < 0) {
      height = 0
    } else if (height > 1) {
      height = 1
    }

    if (cliffSteepness > 0) {
      // Double smoothstep keeps 0 and 1 fixed while compressing mid heights
      // toward low basins and high summits, steepening cliff transitions.
      const s = height * height * (3 - 2 * height)
      const cliffHeight = s * s * (3 - 2 * s)
      height += (cliffHeight - height) * cliffSteepness
    }

    if (useTerrace) {
      // Exactly `terraceSteps` levels from 0 to 1; one step is a flat mid-level.
      const stepped =
        terraceIntervals > 0
          ? Math.round(height * terraceIntervals) * inverseTerraceIntervals
          : 0.5
      height += (stepped - height) * terraceStrength
    }

    height *= reliefScale

    // Lowest retained height before optional inversion.
    height = valleyFloor + height * valleyHeight

    if (invert) {
      height = 1 - height
    }

    if (height < 0) {
      height = 0
    } else if (height > 1) {
      height = 1
    }

    data[i] = height
  }
}

/**
 * Lets rain fall on blocks of raw heights. `range` is that of the centre map.
 * The same wherever it runs, so helpers can make blocks for the generator.
 */
export function createRainMaker(
  params: TerrainParams,
  range: HeightRange,
  mapSize = getMapSizeMeters(params.resolution),
  field = createTerrainField(params, mapSize),
  grid = measureGridRange(field),
): (raw: Float32Array, block: RainBlock) => RainChange {
  const settings = {
    strength: params.rainStrength,
    unevenness: params.rainUnevenness,
    seed: seedToUint32(params.seed),
    cell: mapSize / (params.resolution - 1),
    worldHeight: params.worldHeight,
  }
  return (raw, block) => {
    const ground = raw.slice()
    shapeHeights(ground, params, field.reliefScale, { ...range, grid }, windowOfBlock(block))
    return makeRainChange(ground, block, settings)
  }
}

/** Island Mode: shape a coastline and lower everything outside it to flat land. */
function applyIsland(
  data: Float32Array,
  params: TerrainParams,
  { permutation, random }: TerrainField,
  tile: TerrainTile,
): void {
  const { resolution } = params
  const inverseEdge = 1 / (resolution - 1)
  const islandBorderHeight = params.islandBorderHeight
  const islandRadius = params.islandRadius
  const islandNoiseWarp = params.islandNoiseWarp
  const coastDetail = params.coastDetail
  const coastJaggedness = params.coastJaggedness
  const coastalShelfWidth = params.coastalShelfWidth
  const islandOffsetX = random() * LATTICE_PERIOD
  const islandOffsetY = random() * LATTICE_PERIOD
  const coast = new Float64Array(COAST_NOISE_FIELDS * 2)
  for (let i = 0; i < coast.length; i++) {
    coast[i] = random() * LATTICE_PERIOD
  }
  // The falloff curve is read from a small interpolated table instead of
  // calling Math.pow per pixel.
  const falloffTable = new Float64Array(ISLAND_FALLOFF_TABLE_SIZE + 2)
  for (let i = 0; i <= ISLAND_FALLOFF_TABLE_SIZE; i++) {
    falloffTable[i] = Math.pow(i / ISLAND_FALLOFF_TABLE_SIZE, params.islandFalloff)
  }
  falloffTable[ISLAND_FALLOFF_TABLE_SIZE + 1] = 1

  const falloffScale = ISLAND_FALLOFF_TABLE_SIZE
  const inverseEdgeFade = 1 / ISLAND_EDGE_FADE
  const detailExponent = 1 + coastJaggedness * 1.5
  const detailAmplitude = coastDetail * (0.36 + 0.3 * coastJaggedness)
  const ridgeMix = 0.7 * coastJaggedness
  const smoothMix = 1 - ridgeMix
  // Maximum possible radial displacement; lets interior/border pixels skip
  // all coastline noise while the coastline band samples the detail stack.
  const maxWarp = detailAmplitude + islandNoiseWarp * 1.001
  const shelfWidth = coastalShelfWidth
  const fullInlandDistance = islandRadius - shelfWidth
  let index = 0

  for (let row = 0; row < resolution; row++) {
    const v = row * inverseEdge
    // Coastline noise runs on across the grid, so every tile has its own island.
    const noiseV = (row + tile.y * (resolution - 1)) * inverseEdge
    const dy = v - 0.5
    const dy2 = dy * dy
    const edgeY = v < 1 - v ? v : 1 - v

    for (let column = 0; column < resolution; column++, index++) {
      const u = column * inverseEdge
      const noiseU = (column + tile.x * (resolution - 1)) * inverseEdge
      const dx = u - 0.5
      // d = 0 at the center, 1 at the edge midpoints (corners reach sqrt(2)).
      const baseDistance = Math.sqrt(dx * dx + dy2) * 2

      // Fast paths: far outside the coastline is flat border land; far
      // inside is full mountain height with no mask lookup.
      if (baseDistance - maxWarp >= islandRadius) {
        data[index] = islandBorderHeight
        continue
      }
      if (baseDistance + maxWarp < fullInlandDistance) {
        let fullHeight = islandBorderHeight + data[index]
        if (fullHeight < 0) {
          fullHeight = 0
        } else if (fullHeight > 1) {
          fullHeight = 1
        }
        data[index] = fullHeight
        continue
      }

      let distance = baseDistance

      if (maxWarp > 0) {
        const edgeX = u < 1 - u ? u : 1 - u
        const edgeDistance = edgeX < edgeY ? edgeX : edgeY
        let fade = edgeDistance * inverseEdgeFade
        if (fade > 1) {
          fade = 1
        }

        if (fade > 0) {
          if (islandNoiseWarp > 0) {
            const low = gradientNoise2D(
              noiseU * ISLAND_NOISE_FREQUENCY + islandOffsetX,
              noiseV * ISLAND_NOISE_FREQUENCY + islandOffsetY,
              permutation,
            )
            distance += low * islandNoiseWarp * fade
          }

          if (coastDetail > 0) {
            // Multi-octave smooth detail for coves and peninsulas. A slow
            // amplitude falloff keeps mid/high frequencies visible.
            let smooth = 0
            let smoothWeight = 1
            let smoothNorm = 0
            for (let octave = 0; octave < COAST_SMOOTH_FREQUENCIES.length; octave++) {
              const frequency = COAST_SMOOTH_FREQUENCIES[octave]
              smooth +=
                smoothWeight *
                gradientNoise2D(
                  noiseU * frequency + coast[octave * 2],
                  noiseV * frequency + coast[octave * 2 + 1],
                  permutation,
                )
              smoothNorm += smoothWeight
              smoothWeight *= 0.64
            }
            smooth /= smoothNorm

            // Folded ridged noise: zero crossings form sharp headland and
            // inlet creases instead of rounded blobs.
            let ridged = 0
            let ridgeWeight = 1
            let ridgeNorm = 0
            for (let octave = 0; octave < COAST_RIDGE_FREQUENCIES.length; octave++) {
              const frequency = COAST_RIDGE_FREQUENCIES[octave]
              const fieldOffset = (COAST_SMOOTH_FREQUENCIES.length + octave) * 2
              const ridge =
                2 *
                  Math.abs(
                    gradientNoise2D(
                      noiseU * frequency + coast[fieldOffset],
                      noiseV * frequency + coast[fieldOffset + 1],
                      permutation,
                    ),
                  ) -
                1
              ridged += ridge * ridgeWeight
              ridgeNorm += ridgeWeight
              ridgeWeight *= 0.68
            }
            ridged /= ridgeNorm

            const smoothShaped =
              detailExponent === 1 ? smooth : signedPow(smooth, detailExponent)
            // Gain + slight inward bias keeps both bays and headlands
            // pronounced without the whole island ballooning outward.
            let signal = (smoothShaped * smoothMix + ridged * ridgeMix) * 1.5 + 0.22
            if (signal > 1) {
              signal = 1
            } else if (signal < -1) {
              signal = -1
            }

            distance += signal * detailAmplitude * fade
          }
        }
      }

      if (distance < 0) {
        distance = 0
      }

      let mask: number

      if (shelfWidth <= 0) {
        // Sheer coastal edge: full terrain up to the shoreline.
        mask = distance < islandRadius ? 1 : 0
      } else {
        const shelfT = (islandRadius - distance) / shelfWidth
        if (shelfT <= 0) {
          // Flat border land; boundary samples always land here because
          // islandRadius <= 1 and coastline detail fades to zero at edges.
          data[index] = islandBorderHeight
          continue
        }
        if (shelfT >= 1) {
          mask = 1
        } else {
          // Table lookup + linear interpolation approximates t^islandFalloff.
          const position = shelfT * falloffScale
          const lower = position | 0
          const low = falloffTable[lower]
          mask = low + (falloffTable[lower + 1] - low) * (position - lower)
        }
      }

      if (mask <= 0) {
        data[index] = islandBorderHeight
        continue
      }

      let height = islandBorderHeight + data[index] * mask
      if (height < 0) {
        height = 0
      } else if (height > 1) {
        height = 1
      }
      data[index] = height
    }
  }
}

function erode(
  data: Float32Array,
  params: TerrainParams,
  { width, height }: Pick<SampleWindow, 'width' | 'height'>,
): void {
  const { erosionIterations, erosionTalus, erosionStrength } = params
  applyThermalErosion(data, width, height, erosionIterations, erosionTalus, erosionStrength)
}

/** Erosion, Island Mode and softening of one map by itself. Returns the shift. */
function finishAlone(
  data: Float32Array,
  params: TerrainParams,
  field: TerrainField,
  tile: TerrainTile,
  mapSize: number,
): number | undefined {
  const { resolution } = params
  erode(data, params, { width: resolution, height: resolution })
  if (params.islandMode) applyIsland(data, params, field, tile)
  if (!params.softenMountains) return undefined
  const waterLevel = params.islandMode ? params.islandBorderHeight : null
  const cell = mapSize / (resolution - 1)
  return softenMountains(data, resolution, resolution, cell, params.worldHeight, waterLevel)
}

/**
 * Erosion and softening of a neighbour. Both look at the ground around every
 * sample, so they work on a window that reaches beyond the tile. What they make
 * of an edge still depends a little on the window, so tiles agree on a shared
 * edge by taking it from a strip along it, and a corner from a square around it.
 * Edges of the centre are taken from the centre.
 */
function finishNeighbour(
  params: TerrainParams,
  tile: TerrainTile,
  mapSize: number,
  centre: CentreRecord & { edges: MapEdges },
  shapedWindow: (area: SampleWindow) => Float32Array,
): Float32Array {
  const { resolution } = params
  const last = resolution - 1
  const cell = mapSize / last
  const margin = marginOfNeighbour(params, mapSize)
  const finish = (area: SampleWindow): Float32Array => {
    const data = shapedWindow(area)
    erode(data, params, area)
    if (params.softenMountains) {
      const { width, height } = area
      softenMountains(data, width, height, cell, params.worldHeight, null, centre.shift)
    }
    return data
  }
  /** Finish `columns` x `rows` samples together with the margin around them. */
  const finishAround = (column: number, row: number, columns: number, rows: number) => {
    const width = columns + 2 * margin
    const height = rows + 2 * margin
    const data = finish({ column: column - margin, row: row - margin, width, height })
    const result = new Float32Array(columns * rows)
    for (let i = 0; i < rows; i++) {
      const start = (i + margin) * width + margin
      result.set(data.subarray(start, start + columns), i * columns)
    }
    return result
  }

  const { edges } = centre
  /** Agreed height of a tile corner; `x` and `y` count tiles across the grid. */
  const cornerAt = (x: number, y: number): number => {
    const onCentre = (x === 0 || x === 1) && (y === 0 || y === 1)
    if (onCentre) return (y === 0 ? edges.north : edges.south)[x * last]
    return finishAround(x * last, y * last, 1, 1)[0]
  }
  const north = tile.y
  const west = tile.x
  const corners = [0, 1].map((y) => [0, 1].map((x) => cornerAt(west + x, north + y)))
  const reach = Math.min(margin, last / 2)
  const settle = (strip: Float32Array, start: number, end: number): Float32Array => {
    const startShift = start - strip[0]
    const endShift = end - strip[last]
    const settled = strip.map((height, i) => {
      const shift = startShift * fadeFromEdge(i, reach) + endShift * fadeFromEdge(last - i, reach)
      return Math.min(1, Math.max(0, height + shift))
    })
    settled[0] = start
    settled[last] = end
    return settled
  }
  /** Agreed heights along the north edge of tile row `y`. */
  const rowEdge = (y: number, [start, end]: number[]): Float32Array => {
    if (west === 0 && y === 0) return edges.north
    if (west === 0 && y === 1) return edges.south
    return settle(finishAround(west * last, y * last, resolution, 1), start, end)
  }
  /** Agreed heights along the west edge of tile column `x`. */
  const columnEdge = (x: number, start: number, end: number): Float32Array => {
    if (north === 0 && x === 0) return edges.west
    if (north === 0 && x === 1) return edges.east
    return settle(finishAround(x * last, north * last, 1, resolution), start, end)
  }

  const data = finishAround(west * last, north * last, resolution, resolution)
  const agreed: MapEdges = {
    north: rowEdge(north, corners[0]),
    south: rowEdge(north + 1, corners[1]),
    west: columnEdge(west, corners[0][0], corners[1][0]),
    east: columnEdge(west + 1, corners[0][1], corners[1][1]),
  }
  moveEdges(data, resolution, agreed, reach)
  return data
}

/**
 * Generate a deterministic normalized mountain heightmap.
 *
 * Pipeline:
 * 1. Evaluate ridged multifractal gradient noise per sample, optionally after
 *    a two-octave 2D domain warp. When `breakOffStrength > 0`, fracture the
 *    raw field with warped cellular fault blocks, rifts along cell borders,
 *    and ridged fault noise.
 * 2. Normalize the raw field to [0, 1] using its actual min/max, steepen
 *    mid-slopes with `cliffSteepness`, blend in terracing (when enabled), lift
 *    by `valleyFloor`, then optionally invert (`height = 1 - height`).
 *    When `rainEnabled` is true, wear the slopes with rain (see `rain.ts`),
 *    together with the ground beyond the edges.
 * 3. When `erosionIterations > 0` and `erosionStrength > 0`, relax steep
 *    slopes with thermal/talus erosion over the interior cells: material
 *    above `erosionTalus` slides from higher cells toward lower neighbours.
 * 4. When `islandMode` is enabled, perturb radial distance with multi-octave
 *    smooth and folded ridged coastline noise, shape the falloff across
 *    `coastalShelfWidth`, and blend onto flat border land:
 *    `islandBorderHeight + height * mask`. Boundary rows and columns always
 *    equal `islandBorderHeight`.
 * 5. When `edgeFlatten > 0`, smoothly blend the outer border band toward
 *    `islandBorderHeight` (island mode) or `valleyFloor` (otherwise), pinning
 *    the outermost row/column to that target at `edgeFlatten = 1`.
 * 6. When `waterEnabled` is true, fill hollows with lakes and carve river beds
 *    (see `water.ts`). The outermost samples never change.
 * 7. When `skiSlopesEnabled` is true, resolve lift hubs and winding ski runs,
 *    carve/graded corridors into the terrain, and attach the run polylines and
 *    hubs as `skiSlopes` on the returned heightmap. Ski carving skips the
 *    outer border ring, and island-mode flat border land is left untouched.
 *
 * `tileX` and `tileY` choose a neighbour of the terrain instead. It continues
 * the same noise, uses the height range of the centre map, and has exactly the
 * edges of the tiles next to it.
 *
 * The returned buffer is row-major with row 0 at the top. `byteOrder` and
 * `flipY` are serialization-only options and are intentionally ignored here.
 */
export function generateHeightmap(
  params: TerrainParams,
  onSkiProgress?: (done: number, total: number) => void,
): Heightmap {
  return generateTerrain(params, { onSkiProgress }).heightmap
}

/**
 * `generateHeightmap`, plus the record of the centre map that makes the next
 * neighbour faster. The result does not depend on which of the options that
 * save work are given.
 */
export function generateTerrain(
  params: TerrainParams,
  options: GenerateTerrainOptions = {},
): GeneratedTerrain {
  validateParams(params)

  const { resolution } = params
  const tile: TerrainTile = { x: params.tileX ?? 0, y: params.tileY ?? 0 }
  const { data, centre, water } = options.withoutRuns ?? makeTerrain(params, tile, options)
  if (data.length !== resolution * resolution) {
    throw new RangeError('withoutRuns must have the resolution of the terrain.')
  }

  // --- Pass 6: optional ski slopes -----------------------------------------
  // Last on purpose: every run is checked against the terrain that is returned.
  let skiSlopes: SkiSlopesData | undefined
  let withoutRuns: Float32Array | undefined
  if (params.skiSlopesEnabled) {
    if (options.keepWithoutRuns) withoutRuns = data.slice()
    // Manual hubs are places on the centre map.
    const skiParams: TerrainParams = isCentreTile(tile)
      ? params
      : { ...params, skiHubMode: 'auto', skiManualHubs: [] }
    skiSlopes = applySkiSlopes(data, resolution, skiParams, options.onSkiProgress, water)
  }

  const heightmap: Heightmap = {
    data,
    width: resolution,
    height: resolution,
  }
  if (skiSlopes !== undefined) {
    heightmap.skiSlopes = skiSlopes
  }
  if (water !== undefined) {
    heightmap.water = water
  }
  return withoutRuns === undefined ? { heightmap, centre } : { heightmap, centre, withoutRuns }
}

/** Everything up to rivers and lakes: the terrain that ski runs are added to. */
function makeTerrain(
  params: TerrainParams,
  tile: TerrainTile,
  { mapSize = getMapSizeMeters(params.resolution), samples, ...options }: GenerateTerrainOptions,
): { data: Float32Array; centre: CentreRecord; water?: WaterData } {
  const { resolution } = params
  const field = createTerrainField(params, mapSize)
  const sampleRaw = (area: SampleWindow) =>
    findSamples(samples, area) ?? sampleWindow(field, resolution, area)
  const grid = params.rainEnabled || !isCentreTile(tile) ? measureGridRange(field) : undefined
  /** Shaped heights of an area, with rain if there is any. `raw` covers `sampled`. */
  const shapeArea = (
    raw: Float32Array,
    sampled: SampleWindow,
    area: SampleWindow,
    range: HeightRange,
  ): Float32Array => {
    const shape = (window: SampleWindow) => {
      const data = cropWindow(raw, sampled, window)
      shapeHeights(data, params, field.reliefScale, { ...range, grid }, window)
      return data
    }
    if (!params.rainEnabled) return shape(area)
    const rainOn = createRainMaker(params, range, mapSize, field, grid)
    const changes = listRainBlocks([area]).map(
      (block) =>
        options.rain?.find(({ x, y }) => x === block.x && y === block.y) ??
        rainOn(cropWindow(raw, sampled, windowOfBlock(block)), block),
    )
    return addRain(area, changes, shape)
  }
  let data: Float32Array
  let centre: CentreRecord

  const makeCentre = (): { data: Float32Array; centre: CentreRecord } => {
    const area = windowOfTile({ x: 0, y: 0 }, resolution)
    const sampled = params.rainEnabled ? windowWithRain(area) : area
    const raw = sampleRaw(sampled)
    // The range is that of the map alone, also when there is rain around it.
    const range = measureRange(params.rainEnabled ? cropWindow(raw, sampled, area) : raw)
    let data = raw
    if (params.rainEnabled) data = shapeArea(raw, sampled, area, range)
    else shapeHeights(data, params, field.reliefScale, range, area)
    const shift = finishAlone(data, params, field, { x: 0, y: 0 }, mapSize)
    if (!needsSharedEdges(params)) return { data, centre: range }
    return { data, centre: { ...range, edges: readEdges(data, resolution), shift } }
  }

  if (isCentreTile(tile)) {
    ;({ data, centre } = makeCentre())
  } else {
    centre =
      options.centre ??
      (needsSharedEdges(params)
        ? makeCentre().centre
        : measureRange(sampleRaw(windowOfTile({ x: 0, y: 0 }, resolution))))
    const own = windowOfNeighbour(params, tile, mapSize)
    const sampled = params.rainEnabled ? windowWithRain(own) : own
    const shaped = shapeArea(sampleRaw(sampled), sampled, own, centre)
    if (centre.edges === undefined) {
      data = shaped
      finishAlone(data, params, field, tile, mapSize)
    } else {
      data = finishNeighbour(params, tile, mapSize, { ...centre, edges: centre.edges }, (window) =>
        cropWindow(shaped, own, window),
      )
    }
  }

  // --- Pass 5: edge / seam flattening --------------------------------------
  if (params.edgeFlatten > 0) {
    const edgeTarget = params.islandMode ? params.islandBorderHeight : params.valleyFloor
    applyEdgeFlatten(data, resolution, params.edgeFlatten, edgeTarget)
  }
  if (!params.waterEnabled) return { data, centre }

  // --- Rivers and lakes ----------------------------------------------------
  const map = {
    data,
    resolution,
    size: mapSize,
    heightScale: params.worldHeight,
    sea: params.islandMode ? Math.fround(params.islandBorderHeight) : null,
  }
  return { data, centre, water: applyWater(map, params) }
}
