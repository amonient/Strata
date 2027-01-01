import type { Heightmap, TerrainParams, WaterData } from '../types/terrain.ts'
import type { CentreRecord } from './generateHeightmap.ts'
import type { RainChange } from './rain.ts'
import type { SampledArea } from './sampling.ts'

/** Main thread -> worker request. */
export interface GenerateHeightmapRequest {
  id: number
  params: TerrainParams
  /** `grid` makes the small preview of all neighbours, `thumbnail` a small one of the terrain. */
  kind: 'terrain' | 'grid' | 'thumbnail'
  /** Record of the centre map from an earlier response with the same settings. */
  centre?: CentreRecord
  /** Raw heights that helpers have made already. */
  samples?: SampledArea[]
  /** Rain that helpers have made already. */
  rain?: RainChange[]
  /** The same terrain without ski runs, when only those have changed. */
  withoutRuns?: { data: Float32Array; centre: CentreRecord; water?: WaterData }
}

/** Worker -> main thread response on success. */
export interface GenerateHeightmapSuccess {
  id: number
  ok: true
  heightmap: Heightmap
  centre?: CentreRecord
  /** The terrain before ski runs were added, unless the request held it. */
  withoutRuns?: Float32Array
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
