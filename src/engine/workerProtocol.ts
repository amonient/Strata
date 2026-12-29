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

/** Requested ski runs dealt with so far. */
export interface SkiProgress {
  done: number
  total: number
}

/** Worker -> main thread message while ski runs are being made. */
export interface GenerateHeightmapProgress {
  id: number
  progress: SkiProgress
}

export type GenerateHeightmapResponse =
  | GenerateHeightmapSuccess
  | GenerateHeightmapFailure
  | GenerateHeightmapProgress
