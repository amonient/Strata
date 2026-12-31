import type { Heightmap } from '../types/terrain.ts'
import type { TerrainFiles, TerrainFilesOptions } from './terrainFiles.ts'
import type { TerrainFilesRequest, TerrainFilesResponse } from './terrainFiles.worker.ts'

/**
 * Make the files of a terrain in a worker, so that the app stays usable. The
 * heights move to the worker: the heightmap cannot be used afterwards.
 */
export function createTerrainFilesInWorker(
  heightmap: Heightmap,
  options: TerrainFilesOptions,
  signal?: AbortSignal,
): Promise<TerrainFiles> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason)
      return
    }
    const worker = new Worker(new URL('./terrainFiles.worker.ts', import.meta.url), {
      type: 'module',
      name: 'strata-files',
    })
    const finish = () => {
      worker.terminate()
      signal?.removeEventListener('abort', handleAbort)
    }
    const fail = (error: unknown) => {
      finish()
      reject(error)
    }
    const handleAbort = () => fail(signal?.reason)
    signal?.addEventListener('abort', handleAbort, { once: true })

    worker.onmessage = ({ data }: MessageEvent<TerrainFilesResponse>) => {
      if (!data.ok) {
        fail(new Error(data.error))
        return
      }
      finish()
      resolve(data.result)
    }
    worker.onerror = (event) => fail(new Error(event.message || 'The files worker failed.'))
    worker.onmessageerror = () => fail(new Error('The files worker returned an unreadable message.'))

    const request: TerrainFilesRequest = { heightmap, options }
    worker.postMessage(request, [heightmap.data.buffer as ArrayBuffer])
  })
}
