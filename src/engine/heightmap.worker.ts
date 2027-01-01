import { generateTerrain } from './generateHeightmap.ts'
import { generateGridPreview, generateThumbnail } from './tilePreview.ts'
import type {
  GenerateHeightmapRequest,
  GenerateHeightmapResponse,
} from './workerProtocol.ts'

interface WorkerScope {
  onmessage: ((event: MessageEvent<GenerateHeightmapRequest>) => void) | null
  postMessage(message: GenerateHeightmapResponse, transfer?: Transferable[]): void
}

const workerScope = self as unknown as WorkerScope

workerScope.onmessage = (event) => {
  const { id, params, kind, centre, samples, rain, withoutRuns } = event.data

  try {
    const { heightmap, ...rest } =
      kind === 'grid'
        ? { heightmap: generateGridPreview(params) }
        : kind === 'thumbnail'
          ? { heightmap: generateThumbnail(params) }
          : generateTerrain(params, {
              centre,
              samples,
              rain,
              withoutRuns,
              keepWithoutRuns: withoutRuns === undefined,
              onSkiProgress: (done, total) => {
                workerScope.postMessage({ id, progress: { done, total } })
              },
            })
    const response: GenerateHeightmapResponse = { id, ok: true, heightmap, ...rest }

    // Transfer the buffers instead of copying ~67 MB each at 4097x4097.
    const buffers = [heightmap.data.buffer as ArrayBuffer]
    if (response.withoutRuns !== undefined) {
      buffers.push(response.withoutRuns.buffer as ArrayBuffer)
    }
    workerScope.postMessage(response, buffers)
  } catch (error) {
    const response: GenerateHeightmapResponse = {
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }
    workerScope.postMessage(response)
  }
}
