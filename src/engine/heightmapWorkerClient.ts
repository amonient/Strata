import type { Heightmap, TerrainParams, WaterData } from '../types/terrain.ts'
import type { CentreRecord } from './generateHeightmap.ts'
import { sampleInParallel } from './samplePool.ts'
import { countHelpers, listSampleAreas } from './sampling.ts'
import type { SampledArea } from './sampling.ts'
import { centreKey, terrainKey } from './terrainKey.ts'
import type {
  GenerateHeightmapRequest,
  GenerateHeightmapResponse,
  GenerateHeightmapSuccess,
  SkiProgress,
} from './workerProtocol.ts'
import { getMapSizeMeters } from './worldScale.ts'

function createAbortError(): DOMException {
  return new DOMException('Heightmap generation was aborted.', 'AbortError')
}

/** The latest centre map's settings, and its record for neighbours. */
let latestCentre: { key: string; centre: CentreRecord } | null = null

/**
 * The latest terrain without ski runs, so that a change to the runs need not
 * make the mountains again. Without runs it is the very map on screen. Only the
 * latest is kept, because it takes 67 MB at 4097x4097.
 */
let latestTerrain: {
  key: string
  data: Float32Array
  centre: CentreRecord
  water?: WaterData
} | null = null

/** Make the small preview of the terrain and all its neighbours in a worker. */
export function generateGridPreviewInWorker(
  params: TerrainParams,
  signal?: AbortSignal,
): Promise<Heightmap> {
  return runWorker({ id: 1, params, kind: 'grid' }, [], signal).then(({ heightmap }) => heightmap)
}

/** Make a small heightmap of a terrain, for the picture of a preset, in a worker. */
export function generateThumbnailInWorker(params: TerrainParams): Promise<Heightmap> {
  return runWorker({ id: 1, params, kind: 'thumbnail' }, []).then(({ heightmap }) => heightmap)
}

/**
 * Generate a heightmap on a dedicated Web Worker so the UI thread stays free.
 *
 * Each call owns its workers and terminates them when the promise settles. Pass an
 * `AbortSignal` to cancel an in-flight job (for example while dragging sliders):
 * the worker is terminated immediately and the promise rejects with an
 * `AbortError`. The returned Float32Array buffer is transferred, not copied.
 * `onProgress` reports how far making the ski runs has come.
 *
 * The slowest part of a large map, sampling the mountains, is shared between
 * helpers on as many cores as the machine has to spare. How many that are, and
 * whether they can be used at all, never changes the result.
 *
 * With `keep` off, the terrain is not remembered for the next change to the ski
 * runs. The caller may then transfer its buffer to somewhere else.
 */
export async function generateHeightmapInWorker(
  params: TerrainParams,
  signal?: AbortSignal,
  onProgress?: (progress: SkiProgress) => void,
  { keep = true }: { keep?: boolean } = {},
): Promise<Heightmap> {
  const key = terrainKey(params)
  const keyOfCentre = centreKey(params)
  const request: GenerateHeightmapRequest = { id: 1, params, kind: 'terrain' }
  const transfer: Transferable[] = []
  if (params.skiSlopesEnabled && latestTerrain?.key === key) {
    request.withoutRuns = {
      data: latestTerrain.data,
      centre: latestTerrain.centre,
      water: latestTerrain.water,
    }
  } else {
    if (latestCentre?.key === keyOfCentre) request.centre = latestCentre.centre
    const samples = await sampleWithHelpers(params, request.centre !== undefined, signal)
    if (samples !== null) {
      request.samples = samples
      for (const { bands } of samples) {
        for (const band of bands) transfer.push(band.buffer as ArrayBuffer)
      }
    }
  }

  const { heightmap, centre, withoutRuns } = await runWorker(request, transfer, signal, onProgress)
  if (centre !== undefined) {
    latestCentre = { key: keyOfCentre, centre }
    if (keep && request.withoutRuns === undefined) {
      latestTerrain = { key, data: withoutRuns ?? heightmap.data, centre, water: heightmap.water }
    }
  }
  return heightmap
}

/** Sample the mountains on several cores, or return null to leave it to the worker. */
async function sampleWithHelpers(
  params: TerrainParams,
  hasCentre: boolean,
  signal?: AbortSignal,
): Promise<SampledArea[] | null> {
  if (signal?.aborted) throw createAbortError()
  const areas = listSampleAreas(params, getMapSizeMeters(params.resolution), hasCentre)
  const samples = areas.reduce((sum, { width, height }) => sum + width * height, 0)
  const helpers = countHelpers(navigator.hardwareConcurrency, samples)
  if (helpers === 0) return null
  const createHelper = () =>
    new Worker(new URL('./sampling.worker.ts', import.meta.url), {
      type: 'module',
      name: 'strata-sampling',
    })
  return sampleInParallel(params, areas, helpers, createHelper, signal)
}

function runWorker(
  request: GenerateHeightmapRequest,
  transfer: Transferable[],
  signal?: AbortSignal,
  onProgress?: (progress: SkiProgress) => void,
): Promise<GenerateHeightmapSuccess> {
  return new Promise((resolve, reject) => {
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

      if (response.id !== request.id) {
        return
      }

      if ('progress' in response) {
        onProgress?.(response.progress)
        return
      }

      cleanup()

      if (response.ok) {
        resolve(response)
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

    worker.postMessage(request, transfer)
  })
}
