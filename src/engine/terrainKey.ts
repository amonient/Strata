import type { TerrainParams } from '../types/terrain.ts'

/**
 * Identifies the terrain that ski runs are added to. Two sets of settings with
 * the same key differ at most in things that only matter from then on. Any
 * field not known to be harmless counts, so new settings are safe by default.
 */
export function terrainKey(params: TerrainParams): string {
  const { worldHeight, byteOrder: _byteOrder, flipY: _flipY, ...rest } = params
  const relevant = Object.entries(rest).filter(
    ([name]) => !name.startsWith('ski') && (params.rainEnabled || !name.startsWith('rain')),
  )
  // Without ski runs, only rain, softening and water depend on the real height.
  if (params.rainEnabled || params.softenMountains || params.waterEnabled) {
    relevant.push(['worldHeight', worldHeight])
  }
  return JSON.stringify(Object.fromEntries(relevant))
}

/** Identifies what a `CentreRecord` was made from; the same for all neighbours. */
export function centreKey(params: TerrainParams): string {
  // Its record is made before the edges are flattened and before there is water.
  const water = { waterEnabled: false, waterRivers: 0, waterLakes: 0, waterRiverWidth: 1 }
  return terrainKey({ ...params, ...water, tileX: 0, tileY: 0, edgeFlatten: 0 })
}
