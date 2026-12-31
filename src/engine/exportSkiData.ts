import type {
  Heightmap,
  Seed,
  SkiDifficulty,
  SkiHubKind,
  SkiPoint,
  TerrainTile,
  WaterData,
} from '../types/terrain.ts'
import { createRawFileName, downloadBlob, heightToUint16, RAW_HEIGHT_MAX } from './exportRaw.ts'
import type { RawFileNameOptions } from './exportRaw.ts'
import type { ForestMap } from './forests.ts'
import { sampleElevation } from './skiRules.ts'
import { SEA_CELL } from './water.ts'
import { getMapSizeMeters } from './worldScale.ts'

/**
 * Ski runs, lift hubs, forest areas and water as JSON for Unity.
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

/** Forest areas as a grid of square cells that covers the whole terrain. */
export interface SkiDataForest {
  /** Edge length of a cell in metres. */
  cellSize: number
  /** Cells from west to east and from south to north. */
  columns: number
  rows: number
  /**
   * Lengths of alternating stretches of open and forest cells, open first (0 if
   * the first cell is forest). Cells count from the south-west corner eastwards,
   * then row by row to the north.
   */
  runs: number[]
}

/** A river from its source to where it ends; `y` is the water surface. */
export interface SkiDataRiver {
  id: string
  /** Lake or river it ends in, or empty for the sea. */
  endId: string
  points: SkiDataRunPoint[]
}

export interface SkiDataLake {
  id: string
  /** Elevation of the flat surface in metres. */
  level: number
  /** Square metres. */
  area: number
}

/** Rivers as lines; lakes and the sea as a grid of cells in the order of `SkiDataForest`. */
export interface SkiDataWater {
  rivers: SkiDataRiver[]
  lakes: SkiDataLake[]
  hasSea: boolean
  /** Elevation of the sea in metres; 0 without one. */
  seaLevel: number
  cellSize: number
  columns: number
  rows: number
  /** Lengths of stretches of equal cells, and what each holds. */
  runs: number[]
  /**
   * 0 for land, -1 for the sea, else the lake's place in `lakes` counted from 1.
   * In a cell with a lake, only ground below its level is under water.
   */
  kinds: number[]
}

export interface SkiDataDocument {
  format: typeof SKI_DATA_FORMAT
  version: typeof SKI_DATA_VERSION
  /** Unity Terrain Size in metres: x = width, z = length, y = height. */
  terrain: { width: number; length: number; height: number }
  hubs: SkiDataHub[]
  runs: SkiDataRun[]
  /** Only when there is any forest. */
  forest?: SkiDataForest
  /** Only when there are any rivers or lakes. */
  water?: SkiDataWater
}

export interface DownloadSkiDataOptions {
  /** Elevation in metres of normalized height 1 that the runs were made for. */
  worldHeight: number
  forest?: ForestMap | null
  /** Same prefix as the .raw export. Defaults to `"mountain"`. */
  name?: string
  /** Same seed and tile as the .raw export. */
  seed?: Seed
  tile?: TerrainTile
}

/** Whether there is any run, hub, forest or water worth exporting. */
export function hasSkiData(
  heightmap: Heightmap | null | undefined,
  forest?: ForestMap | null,
): heightmap is Heightmap {
  if (!heightmap) return false
  const ski = heightmap.skiSlopes
  if (hasForest(forest) || hasWater(heightmap.water)) return true
  return (ski !== undefined && (ski.runs.length > 0 || ski.hubs.length > 0))
}

function hasWater(water: WaterData | undefined): water is WaterData {
  return water !== undefined && water.rivers.length + water.lakes.length > 0
}

function hasForest(forest: ForestMap | null | undefined): forest is ForestMap {
  return forest !== null && forest !== undefined && forest.share > 0
}

/**
 * Lengths of stretches of equal cells, the first of them open ground. Rows run
 * north here but south in a heightmap, so they are read from the last one.
 */
function packCells(cells: ArrayLike<number>, columns: number): { runs: number[]; kinds: number[] } {
  const runs: number[] = []
  const kinds = [0]
  let current = 0
  let length = 0
  for (let row = columns - 1; row >= 0; row--) {
    for (let column = 0; column < columns; column++) {
      const cell = cells[row * columns + column]
      if (cell !== current) {
        runs.push(length)
        kinds.push(cell)
        current = cell
        length = 0
      }
      length++
    }
  }
  runs.push(length)
  return { runs, kinds }
}

function packForest({ cells, columns, cellSize }: ForestMap): SkiDataForest {
  return { cellSize, columns, rows: columns, runs: packCells(cells, columns).runs }
}

/** Millimetres are finer than one 16-bit height step and keep the file small. */
function roundMeters(value: number): number {
  return Math.round(value * 1000) / 1000
}

/** Describe the ski runs, hubs, forests and water of a finished heightmap in Unity terrain space. */
export function createSkiDataDocument(
  heightmap: Heightmap,
  worldHeight: number,
  forest?: ForestMap | null,
): SkiDataDocument {
  if (!hasSkiData(heightmap, forest)) {
    throw new Error('This terrain has no ski runs, lift hubs, forests or water to export.')
  }
  if (!Number.isFinite(worldHeight) || worldHeight <= 0) {
    throw new RangeError('worldHeight must be a finite number > 0.')
  }
  const { data, width: resolution, height, skiSlopes, water } = heightmap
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

  function packWater({ rivers, lakes, cells, columns, cellSize, seaLevel }: WaterData): SkiDataWater {
    const { runs, kinds } = packCells(cells, columns)
    return {
      rivers: rivers.map(({ id, endId, points }) => ({
        id,
        endId: endId ?? '',
        points: points.map((point) => ({
          x: roundMeters(point.x * size),
          y: roundMeters(point.level * worldHeight),
          z: roundMeters(size - point.y * size),
          width: roundMeters(point.width),
        })),
      })),
      lakes: lakes.map(({ id, level, area }) => ({
        id,
        level: roundMeters(level * worldHeight),
        area: Math.round(area),
      })),
      hasSea: seaLevel !== null,
      seaLevel: roundMeters((seaLevel ?? 0) * worldHeight),
      cellSize,
      columns,
      rows: columns,
      runs,
      kinds: kinds.map((kind) => (kind === SEA_CELL ? -1 : kind)),
    }
  }

  return {
    format: SKI_DATA_FORMAT,
    version: SKI_DATA_VERSION,
    terrain: { width: size, length: size, height: worldHeight },
    hubs: (skiSlopes?.hubs ?? []).map((hub) => ({
      id: hub.id,
      kind: hub.kind,
      position: toPosition(hub),
    })),
    runs: (skiSlopes?.runs ?? []).map((run) => ({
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
    ...(hasForest(forest) ? { forest: packForest(forest) } : {}),
    ...(hasWater(water) ? { water: packWater(water) } : {}),
  }
}

/** The .raw filename with a .json ending, e.g. `mountain_2049x2049_seed-1234.json`. */
export function createSkiDataFileName(options: RawFileNameOptions): string {
  return createRawFileName(options).replace(/\.raw$/, '.json')
}

/** Download the ski data as JSON in the browser. Returns the filename used. */
export function downloadSkiData(heightmap: Heightmap, options: DownloadSkiDataOptions): string {
  const json = JSON.stringify(
    createSkiDataDocument(heightmap, options.worldHeight, options.forest),
  )
  const fileName = createSkiDataFileName({
    width: heightmap.width,
    height: heightmap.height,
    name: options.name,
    seed: options.seed,
    tile: options.tile,
  })
  downloadBlob(new Blob([json], { type: 'application/json' }), fileName)
  return fileName
}
