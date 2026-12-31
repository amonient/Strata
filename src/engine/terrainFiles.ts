import type { Heightmap, Seed, TerrainTile } from '../types/terrain.ts'
import { encodeRawHeightmap } from './exportRaw.ts'
import { createSkiDataDocument, hasSkiData } from './exportSkiData.ts'
import { encodeSurfaces, getSurfaceFileSize } from './exportSurfaces.ts'
import { measureForestGround, placeForests } from './forests.ts'
import type { ForestSettings } from './forests.ts'
import { measureSurfaceGround, placeSurfaces } from './surfaces.ts'
import type { SurfaceSettings } from './surfaces.ts'
import { isTileIndex, tileFileSuffix } from './tiles.ts'
import { getMapSizeMeters } from './worldScale.ts'

/**
 * The files of one terrain in a set, and the list that `unity/StrataImporter.cs`
 * reads; change both together. Each file is what a single save gives with the
 * default file options. Names leave out the seed, so that a new version of a
 * set replaces the old one in Unity.
 */

export const TERRAIN_LIST_FORMAT = 'strata-terrains'
export const TERRAIN_LIST_VERSION = 1

export interface TerrainFilesOptions {
  tile: TerrainTile
  seed: Seed
  worldHeight: number
  /** Height of the flat land around an island, or null without Island Mode. */
  islandBorderHeight: number | null
  forest: ForestSettings
  textures: SurfaceSettings
}

export interface TerrainFile {
  name: string
  data: ArrayBuffer
}

/** Names are empty where there is no such file, as Unity's `JsonUtility` has no null. */
export interface ListedTerrain {
  /** Place in the grid of neighbours: x east, y south. */
  x: number
  y: number
  raw: string
  skiData: string
  textures: string
}

export interface TerrainFiles {
  listed: ListedTerrain
  files: TerrainFile[]
}

export interface TerrainList {
  format: typeof TERRAIN_LIST_FORMAT
  version: typeof TERRAIN_LIST_VERSION
  resolution: number
  /** Width and length of every terrain in metres. */
  mapSize: number
  worldHeight: number
  /** Identifies the settings that every listed terrain was made with. */
  settings: string
  /** From north to south, then from west to east. */
  terrains: ListedTerrain[]
}

export function createTerrainFiles(
  heightmap: Heightmap,
  { tile, seed, worldHeight, islandBorderHeight, forest, textures }: TerrainFilesOptions,
): TerrainFiles {
  const suffix = tileFileSuffix(tile)
  const name = suffix === '' ? 'terrain' : `terrain_${suffix}`
  const listed: ListedTerrain = {
    x: tile.x,
    y: tile.y,
    raw: `${name}.raw`,
    skiData: '',
    textures: '',
  }
  const files: TerrainFile[] = [{ name: listed.raw, data: encodeRawHeightmap(heightmap) }]

  const forestMap = forest.enabled
    ? placeForests(
        measureForestGround(heightmap, { worldHeight, islandBorderHeight, seed, tile }),
        forest,
      )
    : null
  if (hasSkiData(heightmap, forestMap)) {
    const json = JSON.stringify(createSkiDataDocument(heightmap, worldHeight, forestMap))
    listed.skiData = `${name}.json`
    files.push({ name: listed.skiData, data: new TextEncoder().encode(json).buffer })
  }

  if (textures.enabled) {
    const ground = measureSurfaceGround(heightmap, { worldHeight, seed, tile })
    listed.textures = `${name}.bytes`
    files.push({
      name: listed.textures,
      data: encodeSurfaces(placeSurfaces(ground, textures), getMapSizeMeters(heightmap.width)),
    })
  }
  return { listed, files }
}

/** Bytes of a terrain's `.raw` and textures; ski, forest and water data adds little. */
export function estimateTerrainBytes(resolution: number, withTextures: boolean): number {
  return resolution * resolution * 2 + (withTextures ? getSurfaceFileSize(resolution) : 0)
}

function isListedTerrain(value: unknown): value is ListedTerrain {
  if (typeof value !== 'object' || value === null) return false
  const { x, y, raw, skiData, textures } = value as Record<string, unknown>
  return (
    isTileIndex(x) &&
    isTileIndex(y) &&
    typeof raw === 'string' &&
    raw !== '' &&
    typeof skiData === 'string' &&
    typeof textures === 'string'
  )
}

/** Read a list, or return null when it is not one that this version understands. */
export function parseTerrainList(text: string): TerrainList | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) return null
  const list = value as Partial<Record<keyof TerrainList, unknown>>
  const valid =
    list.format === TERRAIN_LIST_FORMAT &&
    list.version === TERRAIN_LIST_VERSION &&
    typeof list.settings === 'string' &&
    [list.resolution, list.mapSize, list.worldHeight].every(Number.isFinite) &&
    Array.isArray(list.terrains) &&
    list.terrains.every(isListedTerrain)
  return valid ? (value as TerrainList) : null
}
