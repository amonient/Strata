import type { TerrainParams } from '../types/terrain.ts'

/**
 * Identifies the terrain that ski runs are added to. Two sets of settings with
 * the same key differ at most in things that only matter from then on. Any
 * field not known to be harmless counts, so new settings are safe by default.
 */
export function terrainKey(params: TerrainParams): string {
  const { worldHeight, byteOrder: _byteOrder, flipY: _flipY, ...rest } = params
  const relevant = Object.entries(rest).filter(([name]) => !name.startsWith('ski'))
  // Without ski runs, only softening depends on the real height.
  if (params.softenMountains) relevant.push(['worldHeight', worldHeight])
  return JSON.stringify(Object.fromEntries(relevant))
}

/** Identifies what a `CentreRecord` was made from; the same for all neighbours. */
export function centreKey(params: TerrainParams): string {
  return terrainKey({ ...params, tileX: 0, tileY: 0, edgeFlatten: 0 })
}
