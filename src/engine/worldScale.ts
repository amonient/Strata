/** World metres represented by each unit of the rounded heightmap resolution. */
export const METERS_PER_RESOLUTION_UNIT = 4

/** Default elevation, in world metres, of normalized height 1. */
export const DEFAULT_WORLD_HEIGHT = 1500
export const MIN_WORLD_HEIGHT = 10
export const MAX_WORLD_HEIGHT = 5000

/** Physical size of a generated terrain in world metres. */
export interface MapSize {
  width: number
  depth: number
}

/**
 * Edge length in metres of a square map: the resolution rounded to one
 * significant figure (halves round up), times four. 1025 -> 4000 m.
 */
export function getMapSizeMeters(resolution: number): number {
  if (!Number.isInteger(resolution) || resolution < 2) {
    throw new RangeError('resolution must be an integer >= 2.')
  }
  return Number(resolution.toPrecision(1)) * METERS_PER_RESOLUTION_UNIT
}

/** Width and depth of the map; heightmaps are square, so both are equal. */
export function getMapSize(resolution: number): MapSize {
  const size = getMapSizeMeters(resolution)
  return { width: size, depth: size }
}
