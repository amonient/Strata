import type { Heightmap, TerrainParams } from '../types/terrain.ts'
import { generateTerrain } from './generateHeightmap.ts'
import type { CentreRecord } from './generateHeightmap.ts'
import { listTiles, TILE_REACH, TILES_PER_SIDE } from './tiles.ts'
import { getMapSizeMeters } from './worldScale.ts'

const THUMBNAIL_SAMPLES = 129

/** Samples along each edge of a tile in the grid preview. */
export const PREVIEW_TILE_SAMPLES = 49
export const PREVIEW_GRID_SAMPLES = (PREVIEW_TILE_SAMPLES - 1) * TILES_PER_SIDE + 1

/**
 * A small heightmap of the whole grid of neighbours, north at the top. It leaves
 * out rain, erosion, softening, water and ski runs, which need the full resolution.
 */
export function generateGridPreview(params: TerrainParams): Heightmap {
  const mapSize = getMapSizeMeters(params.resolution)
  const small: TerrainParams = {
    ...params,
    resolution: PREVIEW_TILE_SAMPLES,
    rainEnabled: false,
    erosionIterations: 0,
    softenMountains: false,
    waterEnabled: false,
    skiSlopesEnabled: false,
  }
  const data = new Float32Array(PREVIEW_GRID_SAMPLES ** 2)
  let centre: CentreRecord | undefined
  for (const tile of listTiles()) {
    const terrain = generateTerrain({ ...small, tileX: tile.x, tileY: tile.y }, { mapSize, centre })
    centre = terrain.centre
    const left = (tile.x + TILE_REACH) * (PREVIEW_TILE_SAMPLES - 1)
    const top = (tile.y + TILE_REACH) * (PREVIEW_TILE_SAMPLES - 1)
    for (let row = 0; row < PREVIEW_TILE_SAMPLES; row++) {
      const start = row * PREVIEW_TILE_SAMPLES
      data.set(
        terrain.heightmap.data.subarray(start, start + PREVIEW_TILE_SAMPLES),
        (top + row) * PREVIEW_GRID_SAMPLES + left,
      )
    }
  }
  return { data, width: PREVIEW_GRID_SAMPLES, height: PREVIEW_GRID_SAMPLES }
}

/** A small heightmap of one terrain at its real map size, without rain, water and ski runs. */
export function generateThumbnail(params: TerrainParams): Heightmap {
  const mapSize = getMapSizeMeters(params.resolution)
  return generateTerrain(
    {
      ...params,
      resolution: THUMBNAIL_SAMPLES,
      rainEnabled: false,
      waterEnabled: false,
      skiSlopesEnabled: false,
    },
    { mapSize },
  ).heightmap
}
