import type { Heightmap } from '../types/terrain.ts'
import { createTerrainFiles } from './terrainFiles.ts'
import type { TerrainFiles, TerrainFilesOptions } from './terrainFiles.ts'

export interface TerrainFilesRequest {
  heightmap: Heightmap
  options: TerrainFilesOptions
}

export type TerrainFilesResponse = { ok: true; result: TerrainFiles } | { ok: false; error: string }

interface WorkerScope {
  onmessage: ((event: MessageEvent<TerrainFilesRequest>) => void) | null
  postMessage(message: TerrainFilesResponse, transfer?: Transferable[]): void
}

const workerScope = self as unknown as WorkerScope

workerScope.onmessage = ({ data: { heightmap, options } }) => {
  try {
    const result = createTerrainFiles(heightmap, options)
    workerScope.postMessage(
      { ok: true, result },
      result.files.map(({ data }) => data),
    )
  } catch (error) {
    workerScope.postMessage({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
