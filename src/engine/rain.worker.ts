import { createRainMaker } from './generateHeightmap.ts'
import type { RainBlockRequest } from './samplePool.ts'

interface WorkerScope {
  onmessage: ((event: MessageEvent<RainBlockRequest>) => void) | null
  postMessage(message: Float32Array, transfer: Transferable[]): void
}

const workerScope = self as unknown as WorkerScope

/** A helper only ever works for one terrain, so it prepares for it once. */
let rainOn: ReturnType<typeof createRainMaker> | null = null

// Errors are left uncaught: the pool then does without helpers.
workerScope.onmessage = ({ data: { params, range, block, raw } }) => {
  rainOn ??= createRainMaker(params, range)
  const { change } = rainOn(raw, block)
  workerScope.postMessage(change, [change.buffer as ArrayBuffer])
}
