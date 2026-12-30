import type { TerrainTile } from '../types/terrain.ts'

/** Neighbours reach this many tiles from the centre, which makes a 5x5 grid. */
export const TILE_REACH = 2
export const TILES_PER_SIDE = TILE_REACH * 2 + 1
export const CENTRE_TILE: Readonly<TerrainTile> = { x: 0, y: 0 }

/** Distance from the centre map, in tiles, over which the height range widens. */
const RANGE_BLEND = 0.5
/** Distance over which the soft limits near 0 and 1 reach full strength. */
const LIMIT_BLEND = 0.15
/** Most of the height range the soft limits may round off. */
const MAX_ROUNDING = 0.15
/** What they round off anyway, because the range is measured on a coarse grid. */
const MIN_ROUNDING = 0.03

export function isTileIndex(value: unknown): value is number {
  return Number.isInteger(value) && Math.abs(value as number) <= TILE_REACH
}

export function isCentreTile({ x, y }: TerrainTile): boolean {
  return x === 0 && y === 0
}

/** Every tile of the grid, row by row from the north-west. */
export function listTiles(): TerrainTile[] {
  return Array.from({ length: TILES_PER_SIDE ** 2 }, (_, i) => ({
    x: (i % TILES_PER_SIDE) - TILE_REACH,
    y: Math.floor(i / TILES_PER_SIDE) - TILE_REACH,
  }))
}

/** Position in plain words, e.g. `2 east, 1 north`. */
export function describeTile(tile: TerrainTile): string {
  if (isCentreTile(tile)) return 'Centre'
  const parts: string[] = []
  if (tile.x !== 0) parts.push(`${Math.abs(tile.x)} ${tile.x > 0 ? 'east' : 'west'}`)
  if (tile.y !== 0) parts.push(`${Math.abs(tile.y)} ${tile.y > 0 ? 'south' : 'north'}`)
  return parts.join(', ')
}

/** Filename part such as `tile-e2-n1`; empty for the centre. */
export function tileFileSuffix({ x, y }: TerrainTile): string {
  const parts: string[] = []
  if (x !== 0) parts.push(`${x > 0 ? 'e' : 'w'}${Math.abs(x)}`)
  if (y !== 0) parts.push(`${y > 0 ? 's' : 'n'}${Math.abs(y)}`)
  return parts.length === 0 ? '' : `tile-${parts.join('-')}`
}

/** Unity Transform position relative to the centre terrain: x east, z north. */
export function getTilePosition({ x, y }: TerrainTile, mapSize: number): { x: number; z: number } {
  return { x: x * mapSize, z: y === 0 ? 0 : -y * mapSize }
}

function smoothstep(value: number): number {
  const t = Math.min(1, Math.max(0, value))
  return t * t * (3 - 2 * t)
}

/** Bend values that come within `rounding` of 1 so that they never reach it. */
function limitBelowOne(value: number, rounding: number): number {
  const start = 1 - rounding
  if (rounding <= 0 || value <= start) return Math.min(1, value)
  return 1 - rounding * Math.exp(-(value - start) / rounding)
}

/**
 * Fit heights outside the centre map into [0, 1]. `height` is relative to the
 * centre's own range, as are `lowest` and `highest` of the whole grid. `x` and
 * `y` count tiles from the centre's north-west corner.
 *
 * On the centre's border this changes nothing, so the centre can stay as it is.
 * Further out the range widens smoothly to that of the whole grid. Until it has,
 * high peaks are rounded off below 1 rather than cut flat.
 */
export function easeHeight(
  height: number,
  x: number,
  y: number,
  lowest: number,
  highest: number,
): number {
  const distance = Math.hypot(Math.max(0, -x, x - 1), Math.max(0, -y, y - 1))
  if (distance === 0) return Math.min(1, Math.max(0, height))
  const widened = smoothstep(distance / RANGE_BLEND)
  const strength = smoothstep(distance / LIMIT_BLEND)
  const eased = height + ((height - lowest) / (highest - lowest) - height) * widened
  const above = Math.max(MIN_ROUNDING, Math.min(MAX_ROUNDING, highest - 1))
  const below = Math.min(MAX_ROUNDING, -lowest)
  const limited = limitBelowOne(
    eased,
    strength * (above + (MIN_ROUNDING - above) * widened),
  )
  return Math.max(0, 1 - limitBelowOne(1 - limited, strength * below * (1 - widened)))
}
