import { sampleWindow } from './sampling.ts'
import type { SampleBandRequest } from './samplePool.ts'
import { createTerrainField } from './terrainField.ts'
import type { TerrainField } from './terrainField.ts'
import { getMapSizeMeters } from './worldScale.ts'

interface WorkerScope {
  onmessage: ((event: MessageEvent<SampleBandRequest>) => void) | null
  postMessage(message: Float32Array, transfer: Transferable[]): void
}

const workerScope = self as unknown as WorkerScope

/** A helper only ever works for one terrain, so it sets up the field once. */
let field: TerrainField | null = null

// Errors are left uncaught: the pool then does without helpers.
workerScope.onmessage = ({ data: { params, band } }) => {
  field ??= createTerrainField(params, getMapSizeMeters(params.resolution))
  const heights = sampleWindow(field, params.resolution, band)
  workerScope.postMessage(heights, [heights.buffer as ArrayBuffer])
}
