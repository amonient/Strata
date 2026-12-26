import type { Heightmap, TerrainParams } from '../types/terrain.ts'

/** Main thread -> worker request. */
export interface GenerateHeightmapRequest {
  id: number
  params: TerrainParams
}

/** Worker -> main thread response on success. */
export interface GenerateHeightmapSuccess {
  id: number
  ok: true
  heightmap: Heightmap
}

/** Worker -> main thread response on failure. */
export interface GenerateHeightmapFailure {
  id: number
  ok: false
  error: string
}

export type GenerateHeightmapResponse = GenerateHeightmapSuccess | GenerateHeightmapFailure
