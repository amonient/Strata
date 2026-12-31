import type { SkiDifficulty, TerrainParams } from '../types/terrain.ts'

/** Gradient targets along the centreline, in degrees. */
export const SKI_GRADIENTS: Readonly<Record<SkiDifficulty, { target: number; max: number }>> = {
  easy: { target: 10, max: 14 },
  intermediate: { target: 17, max: 22 },
  hard: { target: 27, max: 35 },
}
/** Runs may not stay below this gradient for longer than `MAX_FLAT_LENGTH`. */
export const FLAT_GRADIENT = 6
export const MAX_FLAT_LENGTH = 50
/** Largest climb above any earlier point, in metres. */
export const MAX_RISE = 0.5
/** Length beside each hub that may be flatter than `FLAT_GRADIENT`. */
export const HUB_ALLOWANCE = 40
/** Gradients are averaged over this distance. */
export const GRADIENT_WINDOW = 30
/** Least distance in metres from water to the edge of a piste, and to a lift hub. */
export const WATER_GAP = 10
export const HUB_WATER_GAP = 30
/** Runs that share a hub may come closer than the minimum gap this near to it. */
export const MERGE_RADIUS = 170

/** Allowed range of every numeric ski setting. Run counts are whole numbers. */
export const SKI_RANGES = {
  skiEasyRuns: [0, 100],
  skiIntermediateRuns: [0, 100],
  skiHardRuns: [0, 100],
  skiRunWidth: [30, 60],
  skiMinTurnRadius: [20, 200],
  skiMinGap: [20, 200],
  skiMaxSideTilt: [2, 15],
  skiMaxCutFill: [5, 50],
  skiMaxStep: [0.2, 3],
  skiSteepStep: [0.2, 2],
} as const
export const MAX_TOTAL_RUNS = 100
/** Ground counts as steep where touching pixels differ by more than this, in metres. */
export const STEEP_GROUND_STEP = 2
/** Pistes may narrow to this width, in metres, but never below it. */
export const MIN_NARROW_WIDTH = 30
/** Largest change of piste width per metre along the run. */
export const MAX_WIDTH_CHANGE = 0.25

export const DEGREES = 180 / Math.PI
export const slopeOf = (degrees: number): number => Math.tan(degrees / DEGREES)

/** Every configurable ski limit, in metres unless noted. */
export interface SkiLimits {
  /** Full piste width, and the least it may narrow to. */
  width: number
  minWidth: number
  turnRadius: number
  gap: number
  /** Side slope as rise over run. */
  sideSlope: number
  cutFill: number
  /** Largest difference in change between touching pixels. */
  step: number
  /** The same where the original terrain steps more than `STEEP_GROUND_STEP`. */
  steepStep: number
}

export function getSkiLimits(params: TerrainParams): SkiLimits {
  return {
    width: params.skiRunWidth,
    minWidth: params.skiNarrowRuns
      ? Math.min(params.skiRunWidth, MIN_NARROW_WIDTH)
      : params.skiRunWidth,
    turnRadius: Math.max(params.skiMinTurnRadius, params.skiRunWidth / 2 + 5),
    gap: params.skiMinGap,
    sideSlope: slopeOf(params.skiMaxSideTilt),
    cutFill: params.skiMaxCutFill,
    step: params.skiMaxStep,
    steepStep: Math.max(params.skiMaxStep, params.skiSteepStep),
  }
}

/** The terrain being planned on. Heights are normalised; the rest is metres. */
export interface SkiMap {
  data: Float32Array
  resolution: number
  /** Edge length of the map. */
  size: number
  /** Distance between neighbouring pixels. */
  cell: number
  heightScale: number
}

/** Positions in metres from the west and north edges, evenly spaced. */
export interface SkiPath {
  xs: Float64Array
  ys: Float64Array
  /** Distance between consecutive points. */
  spacing: number
}

/** Bilinear elevation in metres, clamped to the map. */
export function sampleElevation(map: SkiMap, x: number, y: number): number {
  const last = map.resolution - 1
  const column = Math.min(last, Math.max(0, x / map.cell))
  const row = Math.min(last, Math.max(0, y / map.cell))
  const c = Math.min(last - 1, column | 0)
  const r = Math.min(last - 1, row | 0)
  const fx = column - c
  const fy = row - r
  const i = r * map.resolution + c
  const { data, resolution } = map
  const north = data[i] + (data[i + 1] - data[i]) * fx
  const south =
    data[i + resolution] + (data[i + resolution + 1] - data[i + resolution]) * fx
  return (north + (south - north) * fy) * map.heightScale
}
