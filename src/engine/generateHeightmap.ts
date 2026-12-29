import type { Heightmap, SkiSlopesData, TerrainParams } from '../types/terrain.ts'
import { applySkiSlopes, countRequestedRuns } from './generateSkiSlopes.ts'
import { softenMountains } from './softenMountains.ts'
import { MAX_TOTAL_RUNS, SKI_RANGES } from './skiRules.ts'
import {
  createMountainLayout,
  MAX_LOWEST_SUMMIT,
  MAX_MOUNTAIN_SIZE,
  MIN_LOWEST_SUMMIT,
  MIN_MOUNTAIN_SIZE,
} from './mountainLayout.ts'
import {
  cellularNoise2D,
  createPermutation,
  gradientNoise2D,
  mulberry32,
  seedToUint32,
} from './noise.ts'
import { getMapSizeMeters, MAX_WORLD_HEIGHT, MIN_WORLD_HEIGHT } from './worldScale.ts'

/** Two-octave warp noise: amplitude of octave 1 relative to octave 0. */
const WARP_SECOND_AMPLITUDE = 0.5
const WARP_AMPLITUDE_SUM = 1 + WARP_SECOND_AMPLITUDE
/** Gain applied to the running ridge weight (classic ridged multifractal). */
const RIDGE_WEIGHT_GAIN = 2
/** Exponent per unit of `ridgeSharpness`: exponent = 1 + sharpness * 4. */
const RIDGE_SHARPNESS_RANGE = 4
/** Per-octave rotation that keeps ridges from aligning with the noise lattice. */
const OCTAVE_ROTATION = 0.6435011087932844
const TAU = Math.PI * 2
const LATTICE_PERIOD = 256
const EPSILON = 1e-12
/**
 * Linear-interpolated lookup table for `signal ^ exponent`. At 4096 segments
 * the absolute error is below 1e-6 for ridgeSharpness in [0, 1], while
 * avoiding tens of millions of Math.pow calls at 4097x4097.
 */
const POWER_TABLE_SIZE = 4096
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
/** Cell-border rift half-width, in cellular cell units, for break-off rifts. */
const CELL_RIFT_WIDTH = 0.2
/** Fault-noise zero-crossing rift half-width, in noise units. */
const FAULT_RIFT_WIDTH = 0.2
/** Fault-noise frequency multiplier relative to `breakOffScale`. */
const FAULT_FREQUENCY_MULTIPLIER = 1.05
/** Low-frequency warp that bends cellular fault lines so they look natural. */
const CELL_WARP_FREQUENCY = 3.2
const CELL_WARP_AMOUNT = 0.85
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
/** Share of each metric mountain's height that is modulated by the ridge noise. */
const MOUNTAIN_RIDGE_SHARE = 0.3

interface ResolvedWarp {
  enabled: boolean
  scale: number
  lacunarity: number
  displacement: number
  offsetX0: number
  offsetY0: number
  offsetX1: number
  offsetY1: number
  offsetX2: number
  offsetY2: number
  offsetX3: number
  offsetY3: number
}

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

/** Smoothstep over [0, 1], clamping outside. */
function smoothstep01(value: number): number {
  if (value <= 0) {
    return 0
  }
  if (value >= 1) {
    return 1
  }
  return value * value * (3 - 2 * value)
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
  resolution: number,
  iterations: number,
  talus: number,
  strength: number,
): void {
  if (iterations <= 0 || strength <= 0 || resolution < 3) {
    return
  }

  const neighborOffsets = new Int32Array(TALUS_NEIGHBOR_COUNT)
  const neighborWeights = new Float64Array(TALUS_NEIGHBOR_COUNT)
  for (let n = 0; n < TALUS_NEIGHBOR_COUNT; n++) {
    neighborOffsets[n] = TALUS_NEIGHBOR_DY[n] * resolution + TALUS_NEIGHBOR_DX[n]
    neighborWeights[n] = TALUS_NEIGHBOR_WEIGHT[n]
  }

  const shares = new Float64Array(TALUS_NEIGHBOR_COUNT)
  const moveScale = strength * 0.5
  const lastCell = resolution - 1

  for (let iteration = 0; iteration < iterations; iteration++) {
    const reverse = (iteration & 1) === 1
    const first = reverse ? lastCell - 1 : 1
    const limit = reverse ? 0 : lastCell
    const step = reverse ? -1 : 1
    let moved = false

    for (let row = first; row !== limit; row += step) {
      const rowOffset = row * resolution
      for (let column = first; column !== limit; column += step) {
        const index = rowOffset + column
        const height = data[index]
        let maxExcess = 0
        let totalShare = 0

        for (let n = 0; n < TALUS_NEIGHBOR_COUNT; n++) {
          const excess = height - data[index + neighborOffsets[n]] - talus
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
        data[index] = height - move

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

function createWarp(random: () => number, params: TerrainParams): ResolvedWarp {
  const enabled = params.warpStrength > 0

  return {
    enabled,
    scale: params.warpScale,
    lacunarity: params.lacunarity,
    displacement: enabled ? params.warpStrength / WARP_AMPLITUDE_SUM : 0,
    offsetX0: enabled ? random() * LATTICE_PERIOD : 0,
    offsetY0: enabled ? random() * LATTICE_PERIOD : 0,
    offsetX1: enabled ? random() * LATTICE_PERIOD : 0,
    offsetY1: enabled ? random() * LATTICE_PERIOD : 0,
    offsetX2: enabled ? random() * LATTICE_PERIOD : 0,
    offsetY2: enabled ? random() * LATTICE_PERIOD : 0,
    offsetX3: enabled ? random() * LATTICE_PERIOD : 0,
    offsetY3: enabled ? random() * LATTICE_PERIOD : 0,
  }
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
 * 3. When `erosionIterations > 0` and `erosionStrength > 0`, relax steep
 *    slopes with thermal/talus erosion over the interior cells: material
 *    above `erosionTalus` slides from higher cells toward lower neighbours.
 * 4. When `islandMode` is enabled, perturb radial distance with multi-octave
 *    smooth and folded ridged coastline noise, shape the falloff across
 *    `coastalShelfWidth`, and blend onto flat border land:
 *    `islandBorderHeight + height * mask`. Boundary rows and columns always
 *    equal `islandBorderHeight`.
 * 5. When `skiSlopesEnabled` is true, resolve lift hubs and winding ski runs,
 *    carve/graded corridors into the terrain, and attach the run polylines and
 *    hubs as `skiSlopes` on the returned heightmap. Ski carving skips the
 *    outer border ring, and island-mode flat border land is left untouched.
 * 6. When `edgeFlatten > 0`, smoothly blend the outer border band toward
 *    `islandBorderHeight` (island mode) or `valleyFloor` (otherwise), pinning
 *    the outermost row/column to that target at `edgeFlatten = 1`.
 *
 * The returned buffer is row-major with row 0 at the top. `byteOrder` and
 * `flipY` are serialization-only options and are intentionally ignored here.
 */
export function generateHeightmap(
  params: TerrainParams,
  onSkiProgress?: (done: number, total: number) => void,
): Heightmap {
  validateParams(params)

  const resolution = params.resolution
  const data = new Float32Array(resolution * resolution)

  // --- Seeded setup (allocations and PRNG calls happen only here) ---------
  const seed32 = seedToUint32(params.seed)
  const permutation = createPermutation(seed32)
  const random = mulberry32((seed32 ^ 0x9e3779b9) >>> 0)

  // A gain of zero discards every octave after the first, so skip them.
  const octaves = params.gain === 0 ? 1 : params.octaves

  const matrixXX = new Float64Array(octaves)
  const matrixXY = new Float64Array(octaves)
  const matrixYX = new Float64Array(octaves)
  const matrixYY = new Float64Array(octaves)
  const offsetX = new Float64Array(octaves)
  const offsetY = new Float64Array(octaves)
  const amplitudes = new Float64Array(octaves)

  let amplitude = 1
  let amplitudeSum = 0
  let frequency = params.scale
  const baseRotation = random() * TAU

  for (let octave = 0; octave < octaves; octave++) {
    // Fold frequency and rotation into one 2x2 matrix per octave:
    // [rx] = [matrixXX matrixXY] [px] + [offsetX]
    // [ry]   [matrixYX matrixYY] [py]   [offsetY]
    const angle = baseRotation + octave * OCTAVE_ROTATION
    const cosine = Math.cos(angle)
    const sine = Math.sin(angle)

    matrixXX[octave] = frequency * cosine
    matrixXY[octave] = -frequency * sine
    matrixYX[octave] = frequency * sine
    matrixYY[octave] = frequency * cosine
    offsetX[octave] = random() * LATTICE_PERIOD
    offsetY[octave] = random() * LATTICE_PERIOD
    amplitudes[octave] = amplitude

    amplitudeSum += amplitude
    frequency *= params.lacunarity
    amplitude *= params.gain
  }

  const warp = createWarp(random, params)

  // Break-off offsets are drawn before Island Mode so the fracture pattern
  // stays identical whether or not the island mask is enabled.
  const breakOffOffsetX = random() * LATTICE_PERIOD
  const breakOffOffsetY = random() * LATTICE_PERIOD
  const faultOffsetX = random() * LATTICE_PERIOD
  const faultOffsetY = random() * LATTICE_PERIOD
  const cellWarpOffsetX0 = random() * LATTICE_PERIOD
  const cellWarpOffsetY0 = random() * LATTICE_PERIOD
  const cellWarpOffsetX1 = random() * LATTICE_PERIOD
  const cellWarpOffsetY1 = random() * LATTICE_PERIOD
  const breakOffStrength = params.breakOffStrength
  const cellularOut = breakOffStrength > 0 ? new Float64Array(3) : null

  // Island Mode setup happens after the existing draws. The radial falloff
  // curve is sampled through a small linear-interpolated table instead of
  // Math.pow per pixel.
  const islandBorderHeight = params.islandBorderHeight
  const islandRadius = params.islandRadius
  const islandNoiseWarp = params.islandNoiseWarp
  const coastDetail = params.coastDetail
  const coastJaggedness = params.coastJaggedness
  const coastalShelfWidth = params.coastalShelfWidth
  let islandOffsetX = 0
  let islandOffsetY = 0
  let coastOffsets: Float64Array | null = null
  let islandFalloffTable: Float64Array | null = null

  if (params.islandMode) {
    islandOffsetX = random() * LATTICE_PERIOD
    islandOffsetY = random() * LATTICE_PERIOD
    coastOffsets = new Float64Array(COAST_NOISE_FIELDS * 2)
    for (let i = 0; i < coastOffsets.length; i++) {
      coastOffsets[i] = random() * LATTICE_PERIOD
    }
    islandFalloffTable = new Float64Array(ISLAND_FALLOFF_TABLE_SIZE + 2)
    for (let i = 0; i <= ISLAND_FALLOFF_TABLE_SIZE; i++) {
      islandFalloffTable[i] = Math.pow(i / ISLAND_FALLOFF_TABLE_SIZE, params.islandFalloff)
    }
    islandFalloffTable[ISLAND_FALLOFF_TABLE_SIZE + 1] = 1
  }

  const inverseAmplitudeSum = 1 / amplitudeSum
  const sharpnessExponent = 1 + params.ridgeSharpness * RIDGE_SHARPNESS_RANGE
  const sharpen = sharpnessExponent !== 1

  let powerTable: Float64Array | null = null
  if (sharpen) {
    powerTable = new Float64Array(POWER_TABLE_SIZE + 2)
    for (let i = 0; i <= POWER_TABLE_SIZE; i++) {
      powerTable[i] = Math.pow(i / POWER_TABLE_SIZE, sharpnessExponent)
    }
    powerTable[POWER_TABLE_SIZE + 1] = 1
  }

  // --- Pass 1: raw ridged multifractal field + observed range --------------
  const inverseEdge = 1 / (resolution - 1)
  // Metric mountains: noise coordinates count mountains instead of maps. A map
  // smaller than one mountain holds a smaller one, lowered in Pass 2 to keep
  // its slopes. Everything here is 1 when `mountainSize` is 0.
  const mountainsPerMap =
    params.mountainSize > 0 ? getMapSizeMeters(resolution) / params.mountainSize : 1
  const noiseSpan = Math.max(1, mountainsPerMap)
  const reliefScale = Math.min(1, mountainsPerMap)

  /** Write the position the domain warp moves (u, v) to into `out`. */
  const warpPoint = (u: number, v: number, out: Float64Array): void => {
    out[0] = u
    out[1] = v
    if (!warp.enabled) return
    const warpU = u * warp.scale
    const warpV = v * warp.scale
    const warpU2 = warpU * warp.lacunarity
    const warpV2 = warpV * warp.lacunarity

    // Two-octave fBm, one seeded field for each displacement axis.
    const displacementX =
      gradientNoise2D(warpU + warp.offsetX0, warpV + warp.offsetY0, permutation) +
      WARP_SECOND_AMPLITUDE *
        gradientNoise2D(warpU2 + warp.offsetX1, warpV2 + warp.offsetY1, permutation)
    const displacementY =
      gradientNoise2D(warpU + warp.offsetX2, warpV + warp.offsetY2, permutation) +
      WARP_SECOND_AMPLITUDE *
        gradientNoise2D(warpU2 + warp.offsetX3, warpV2 + warp.offsetY3, permutation)
    out[0] += displacementX * warp.displacement
    out[1] += displacementY * warp.displacement
  }

  /** Ridged multifractal noise in [0, 1] at a warped position. */
  const ridgesAt = (sampleX: number, sampleY: number): number => {
    let ridgeSum = 0
    let weight = 1

    for (let octave = 0; octave < octaves; octave++) {
      const noise = gradientNoise2D(
        sampleX * matrixXX[octave] + sampleY * matrixXY[octave] + offsetX[octave],
        sampleX * matrixYX[octave] + sampleY * matrixYY[octave] + offsetY[octave],
        permutation,
      )

      let signal = 1 - Math.abs(noise)
      if (signal < 0) {
        signal = 0
      }
      if (powerTable !== null) {
        // Table lookup + linear interpolation approximates signal^exponent.
        const position = signal * POWER_TABLE_SIZE
        const lower = position | 0
        const low = powerTable[lower]
        signal = low + (powerTable[lower + 1] - low) * (position - lower)
      }

      signal *= weight
      weight = signal * RIDGE_WEIGHT_GAIN
      if (weight > 1) {
        weight = 1
      }

      ridgeSum += signal * amplitudes[octave]
    }
    return ridgeSum * inverseAmplitudeSum
  }
  const mountainRelief = (ridges: number) => 1 - MOUNTAIN_RIDGE_SHARE + MOUNTAIN_RIDGE_SHARE * ridges

  const mountainLayout =
    params.mountainSize > 0
      ? createMountainLayout(seed32, params.lowestSummit, {
          size: noiseSpan,
          warp: warpPoint,
          relief: (x, y) => mountainRelief(ridgesAt(x, y)),
        })
      : null
  const warped = new Float64Array(2)
  let rawMin = Infinity
  let rawMax = -Infinity
  let index = 0

  for (let row = 0; row < resolution; row++) {
    const v = row * inverseEdge * noiseSpan

    for (let column = 0; column < resolution; column++, index++) {
      const u = column * inverseEdge * noiseSpan
      warpPoint(u, v, warped)
      const sampleX = warped[0]
      const sampleY = warped[1]
      let value = ridgesAt(sampleX, sampleY)

      if (mountainLayout !== null) {
        // Sampling the layout through the domain warp bends ridges and valleys.
        value = mountainLayout(sampleX, sampleY) * mountainRelief(value)
      }

      if (cellularOut !== null) {
        // Low-frequency warp bends the Voronoi edges into organic fault lines.
        const warpX = gradientNoise2D(
          u * CELL_WARP_FREQUENCY + cellWarpOffsetX0,
          v * CELL_WARP_FREQUENCY + cellWarpOffsetY0,
          permutation,
        )
        const warpY = gradientNoise2D(
          u * CELL_WARP_FREQUENCY + cellWarpOffsetX1,
          v * CELL_WARP_FREQUENCY + cellWarpOffsetY1,
          permutation,
        )

        // Cellular fault blocks: offset each block's height and carve rifts
        // along the warped Voronoi cell borders.
        cellularNoise2D(
          u * params.breakOffScale + breakOffOffsetX + warpX * CELL_WARP_AMOUNT,
          v * params.breakOffScale + breakOffOffsetY + warpY * CELL_WARP_AMOUNT,
          permutation,
          cellularOut,
        )
        const edge = cellularOut[1]
        const block = cellularOut[2]
        const cellRift = smoothstep01(edge / CELL_RIFT_WIDTH)

        // A ridged fault noise adds sharp secondary rifts inside blocks.
        const faultScale = params.breakOffScale * FAULT_FREQUENCY_MULTIPLIER
        const fault = Math.abs(
          gradientNoise2D(
            u * faultScale + faultOffsetX,
            v * faultScale + faultOffsetY,
            permutation,
          ),
        )
        const faultRift = smoothstep01(fault / FAULT_RIFT_WIDTH)

        // Fault offsets hit high ridges harder than low valleys, so lowlands
        // stay coherent while peaks break into separate massifs.
        let elevationWeight = value * 1.6
        if (elevationWeight > 1) {
          elevationWeight = 1
        }
        const blockFactor =
          1 +
          (block - 0.5) * 1.25 * breakOffStrength * (0.2 + 0.8 * elevationWeight)
        const riftFactor =
          (1 - breakOffStrength * 0.8 * (1 - cellRift)) *
          (1 - breakOffStrength * 0.45 * (1 - faultRift))
        value *= blockFactor * riftFactor
        if (value < 0) {
          value = 0
        }
      }

      const stored = Math.fround(value)
      data[index] = stored
      if (stored < rawMin) {
        rawMin = stored
      }
      if (stored > rawMax) {
        rawMax = stored
      }
    }
  }

  // --- Pass 2: normalize, terrace, apply valley floor, invert --------------
  const rawSpan = rawMax - rawMin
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

  for (let i = 0; i < data.length; i++) {
    let height = hasRange ? (data[i] - rawMin) * inverseSpan : 0.5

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

  // --- Pass 3: thermal / talus erosion -------------------------------------
  applyThermalErosion(
    data,
    resolution,
    params.erosionIterations,
    params.erosionTalus,
    params.erosionStrength,
  )

  // --- Pass 4: Island Mode coastline + shelf mask --------------------------
  if (islandFalloffTable !== null && coastOffsets !== null) {
    const falloffTable = islandFalloffTable
    const falloffScale = ISLAND_FALLOFF_TABLE_SIZE
    const inverseEdgeFade = 1 / ISLAND_EDGE_FADE
    const coast = coastOffsets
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
      const dy = v - 0.5
      const dy2 = dy * dy
      const edgeY = v < 1 - v ? v : 1 - v

      for (let column = 0; column < resolution; column++, index++) {
        const u = column * inverseEdge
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
                u * ISLAND_NOISE_FREQUENCY + islandOffsetX,
                v * ISLAND_NOISE_FREQUENCY + islandOffsetY,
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
                    u * frequency + coast[octave * 2],
                    v * frequency + coast[octave * 2 + 1],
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
                        u * frequency + coast[fieldOffset],
                        v * frequency + coast[fieldOffset + 1],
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

  // --- Optional: soften over-steep mountains -------------------------------
  // Before the edges are flattened, so they still end exactly at their target.
  if (params.softenMountains) {
    const waterLevel = params.islandMode ? islandBorderHeight : null
    softenMountains(data, resolution, params.worldHeight, waterLevel)
  }

  // --- Pass 5: edge / seam flattening --------------------------------------
  if (params.edgeFlatten > 0) {
    const edgeTarget = params.islandMode ? islandBorderHeight : valleyFloor
    applyEdgeFlatten(data, resolution, params.edgeFlatten, edgeTarget)
  }

  // --- Pass 6: optional ski slopes -----------------------------------------
  // Last on purpose: every run is checked against the terrain that is returned.
  let skiSlopes: SkiSlopesData | undefined
  if (params.skiSlopesEnabled) {
    skiSlopes = applySkiSlopes(data, resolution, params, onSkiProgress)
  }

  const result: Heightmap = {
    data,
    width: resolution,
    height: resolution,
  }
  if (skiSlopes !== undefined) {
    result.skiSlopes = skiSlopes
  }
  return result
}
