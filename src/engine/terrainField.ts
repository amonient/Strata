import type { TerrainParams } from '../types/terrain.ts'
import { createMountainLayout } from './mountainLayout.ts'
import {
  cellularNoise2D,
  createPermutation,
  gradientNoise2D,
  mulberry32,
  seedToUint32,
} from './noise.ts'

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
/** Noise repeats after this many lattice cells. */
export const LATTICE_PERIOD = 256
/**
 * Linear-interpolated lookup table for `signal ^ exponent`. At 4096 segments
 * the absolute error is below 1e-6 for ridgeSharpness in [0, 1], while
 * avoiding tens of millions of Math.pow calls at 4097x4097.
 */
const POWER_TABLE_SIZE = 4096
/** Cell-border rift half-width, in cellular cell units, for break-off rifts. */
const CELL_RIFT_WIDTH = 0.2
/** Fault-noise zero-crossing rift half-width, in noise units. */
const FAULT_RIFT_WIDTH = 0.2
/** Fault-noise frequency multiplier relative to `breakOffScale`. */
const FAULT_FREQUENCY_MULTIPLIER = 1.05
/** Low-frequency warp that bends cellular fault lines so they look natural. */
const CELL_WARP_FREQUENCY = 3.2
const CELL_WARP_AMOUNT = 0.85
/** Share of each metric mountain's height that is modulated by the ridge noise. */
const MOUNTAIN_RIDGE_SHARE = 0.3

/** The mountains of one seed, before heights are fitted into [0, 1]. */
export interface TerrainField {
  /** Shuffled lattice of the seed, for further noise. */
  permutation: Uint8Array
  /** PRNG of the seed, ready for draws after those of the field itself. */
  random: () => number
  /** Edge length of one map in the coordinates of `sample`. */
  span: number
  /** Below 1 on maps smaller than one mountain, whose relief is lower. */
  reliefScale: number
  /** Raw height anywhere; the centre map covers [0, span] on both axes. */
  sample(u: number, v: number): number
}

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
 * Set up the ridged field of a seed, with metric mountains and break-off. All
 * allocations and PRNG draws happen here; sampling does neither. `mapSize` is
 * the edge length of one map in metres, however finely it is sampled.
 */
export function createTerrainField(params: TerrainParams, mapSize: number): TerrainField {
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

  // Metric mountains: noise coordinates count mountains instead of maps. A map
  // smaller than one mountain holds a smaller one, lowered later to keep
  // its slopes. Everything here is 1 when `mountainSize` is 0.
  const mountainsPerMap = params.mountainSize > 0 ? mapSize / params.mountainSize : 1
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

  const sample = (u: number, v: number): number => {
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
    return value
  }

  return { permutation, random, span: noiseSpan, reliefScale, sample }
}
