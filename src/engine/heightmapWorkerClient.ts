import type { Heightmap, TerrainParams } from '../types/terrain.ts'
import type {
  GenerateHeightmapRequest,
  GenerateHeightmapResponse,
  SkiProgress,
} from './workerProtocol.ts'

function createAbortError(): DOMException {
  return new DOMException('Heightmap generation was aborted.', 'AbortError')
}

/**
 * Generate a heightmap on a dedicated Web Worker so the UI thread stays free.
 *
 * Each call owns its worker and terminates it when the promise settles. Pass an
 * `AbortSignal` to cancel an in-flight job (for example while dragging sliders):
 * the worker is terminated immediately and the promise rejects with an
 * `AbortError`. The returned Float32Array buffer is transferred, not copied.
 * `onProgress` reports how far making the ski runs has come.
 */
export function generateHeightmapInWorker(
  params: TerrainParams,
  signal?: AbortSignal,
  onProgress?: (progress: SkiProgress) => void,
): Promise<Heightmap> {
  return new Promise<Heightmap>((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError())
      return
    }

    const worker = new Worker(new URL('./heightmap.worker.ts', import.meta.url), {
      type: 'module',
      name: 'strata-heightmap',
    })

    const cleanup = () => {
      worker.onmessage = null
      worker.onerror = null
      worker.onmessageerror = null
      worker.terminate()
      signal?.removeEventListener('abort', handleAbort)
    }

    const handleAbort = () => {
      cleanup()
      reject(createAbortError())
    }

    worker.onmessage = (event: MessageEvent<GenerateHeightmapResponse>) => {
      const response = event.data

      if (response.id !== 1) {
        return
      }

      if ('progress' in response) {
        onProgress?.(response.progress)
        return
      }

      cleanup()

      if (response.ok) {
        resolve(response.heightmap)
      } else {
        reject(new Error(response.error))
      }
    }

    worker.onerror = (event) => {
      cleanup()
      reject(new Error(event.message || 'The heightmap worker failed.'))
    }

    worker.onmessageerror = () => {
      cleanup()
      reject(new Error('The heightmap worker returned an unreadable message.'))
    }

    signal?.addEventListener('abort', handleAbort, { once: true })

    const request: GenerateHeightmapRequest = { id: 1, params }
    worker.postMessage(request)
  })
}
