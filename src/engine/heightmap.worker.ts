import { generateHeightmap } from './generateHeightmap.ts'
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
  const { id, params } = event.data

  try {
    const heightmap = generateHeightmap(params, (done, total) => {
      workerScope.postMessage({ id, progress: { done, total } })
    })
    const response: GenerateHeightmapResponse = { id, ok: true, heightmap }

    // Transfer the buffer instead of copying ~67 MB at 4097x4097.
    workerScope.postMessage(response, [heightmap.data.buffer as ArrayBuffer])
  } catch (error) {
    const response: GenerateHeightmapResponse = {
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }
    workerScope.postMessage(response)
  }
}
