import type {
  Heightmap,
  Seed,
  SkiDifficulty,
  SkiHubKind,
  SkiPoint,
  SkiSlopesData,
} from '../types/terrain.ts'
import { createRawFileName, downloadBlob, heightToUint16, RAW_HEIGHT_MAX } from './exportRaw.ts'
import type { RawFileNameOptions } from './exportRaw.ts'
import { sampleElevation } from './skiRules.ts'
import { getMapSizeMeters } from './worldScale.ts'

/**
 * Ski runs and lift hubs as JSON for Unity.
 *
 * Positions are metres in Unity terrain space, relative to the terrain's
 * south-west corner (its Transform position): x east, y up, z north. Row 0 of a
 * heightmap is north, so z runs against the normalized y. The file only uses
 * objects, arrays, strings and numbers that Unity's `JsonUtility` can read.
 */

export const SKI_DATA_FORMAT = 'strata-ski-data'
export const SKI_DATA_VERSION = 1

export interface SkiDataPosition {
  x: number
  y: number
  z: number
}

export interface SkiDataHub {
  id: string
  kind: SkiHubKind
  position: SkiDataPosition
}

/** A centreline point with the piste width there, in metres. */
export interface SkiDataRunPoint extends SkiDataPosition {
  width: number
}

export interface SkiDataRun {
  id: string
  difficulty: SkiDifficulty
  topHubId: string
  bottomHubId: string
  /** Horizontal length of the centreline in metres. */
  length: number
  /** Elevation lost from the first point to the last in metres. */
  drop: number
  /** Centreline from top to bottom. */
  points: SkiDataRunPoint[]
}

export interface SkiDataDocument {
  format: typeof SKI_DATA_FORMAT
  version: typeof SKI_DATA_VERSION
  /** Unity Terrain Size in metres: x = width, z = length, y = height. */
  terrain: { width: number; length: number; height: number }
  hubs: SkiDataHub[]
  runs: SkiDataRun[]
}

export interface DownloadSkiDataOptions {
  /** Elevation in metres of normalized height 1 that the runs were made for. */
  worldHeight: number
  /** Same prefix as the .raw export. Defaults to `"mountain"`. */
  name?: string
  /** Same seed as the .raw export. */
  seed?: Seed
}

/** Whether a heightmap carries any run or hub worth exporting. */
export function hasSkiData(
  heightmap: Heightmap | null | undefined,
): heightmap is Heightmap & { skiSlopes: SkiSlopesData } {
  const ski = heightmap?.skiSlopes
  return ski !== undefined && (ski.runs.length > 0 || ski.hubs.length > 0)
}

/** Millimetres are finer than one 16-bit height step and keep the file small. */
function roundMeters(value: number): number {
  return Math.round(value * 1000) / 1000
}

/** Describe the ski runs and hubs of a finished heightmap in Unity terrain space. */
export function createSkiDataDocument(heightmap: Heightmap, worldHeight: number): SkiDataDocument {
  if (!hasSkiData(heightmap)) {
    throw new Error('This terrain has no ski runs or lift hubs to export.')
  }
  if (!Number.isFinite(worldHeight) || worldHeight <= 0) {
    throw new RangeError('worldHeight must be a finite number > 0.')
  }
  const { data, width: resolution, height, skiSlopes } = heightmap
  if (height !== resolution || data.length !== resolution * resolution) {
    throw new RangeError('Ski data needs a complete square heightmap.')
  }

  const size = getMapSizeMeters(resolution)
  const cell = size / (resolution - 1)

  /** Elevation of the exported terrain, from the 16-bit heights the .raw file holds. */
  function elevationAt(x: number, y: number): number {
    const column = Math.min(resolution - 2, Math.max(0, Math.floor(x / cell)))
    const row = Math.min(resolution - 2, Math.max(0, Math.floor(y / cell)))
    const corner = row * resolution + column
    const heights = [corner, corner + 1, corner + resolution, corner + resolution + 1].map(
      (index) => heightToUint16(data[index]),
    )
    return sampleElevation(
      {
        data: Float32Array.from(heights),
        resolution: 2,
        size: cell,
        cell,
        heightScale: worldHeight / RAW_HEIGHT_MAX,
      },
      x - column * cell,
      y - row * cell,
    )
  }

  function toPosition(point: SkiPoint): SkiDataPosition {
    const x = point.x * size
    const y = point.y * size
    return {
      x: roundMeters(x),
      y: roundMeters(elevationAt(x, y)),
      z: roundMeters(size - y),
    }
  }

  return {
    format: SKI_DATA_FORMAT,
    version: SKI_DATA_VERSION,
    terrain: { width: size, length: size, height: worldHeight },
    hubs: skiSlopes.hubs.map((hub) => ({
      id: hub.id,
      kind: hub.kind,
      position: toPosition(hub),
    })),
    runs: skiSlopes.runs.map((run) => ({
      id: run.id,
      difficulty: run.difficulty,
      topHubId: run.topHubId,
      bottomHubId: run.bottomHubId,
      length: roundMeters(run.length),
      drop: roundMeters(run.drop),
      points: run.points.map((point, i) => ({
        ...toPosition(point),
        width: roundMeters(run.widths[i]),
      })),
    })),
  }
}

/** The .raw filename with a .json ending, e.g. `mountain_2049x2049_seed-1234.json`. */
export function createSkiDataFileName(options: RawFileNameOptions): string {
  return createRawFileName(options).replace(/\.raw$/, '.json')
}

/** Download the ski data as JSON in the browser. Returns the filename used. */
export function downloadSkiData(heightmap: Heightmap, options: DownloadSkiDataOptions): string {
  const json = JSON.stringify(createSkiDataDocument(heightmap, options.worldHeight))
  const fileName = createSkiDataFileName({
    width: heightmap.width,
    height: heightmap.height,
    name: options.name,
    seed: options.seed,
  })
  downloadBlob(new Blob([json], { type: 'application/json' }), fileName)
  return fileName
}
