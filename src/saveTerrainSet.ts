import {
  parseTerrainList,
  TERRAIN_LIST_FORMAT,
  TERRAIN_LIST_VERSION,
} from './engine/terrainFiles.ts'
import type {
  ListedTerrain,
  TerrainFiles,
  TerrainFilesOptions,
  TerrainList,
} from './engine/terrainFiles.ts'
import { CENTRE_TILE, isCentreTile } from './engine/tiles.ts'
import { getMapSizeMeters } from './engine/worldScale.ts'
import { serializePresetJson } from './presetFile.ts'
import type { PresetFileState } from './presetFile.ts'
import { buildTerrainParams, DEFAULT_EXPORT_SETTINGS, parseSeedInput } from './presets.ts'
import type { Heightmap, TerrainParams, TerrainTile } from './types/terrain.ts'

/** The list Unity reads. While it is there, every file it names is complete and fits the others. */
export const LIST_FILE = 'strata-terrains.json'
/** The settings of the set, which Strata can open. */
export const SETTINGS_FILE = 'strata-settings.json'
/** Finished terrains of a set that is still being saved, so that it can be continued. */
export const UNFINISHED_FILE = 'strata-unfinished.json'

/** The folder a set is saved in. */
export interface Folder {
  has(name: string): Promise<boolean>
  /** Null when there is no such file. */
  read(name: string): Promise<string | null>
  /** Replaces a file only once all of it is written. */
  write(name: string, data: ArrayBuffer | string): Promise<void>
  /** Fine when there is no such file. */
  remove(name: string): Promise<void>
}

export interface SaveTerrainSetOptions {
  state: PresetFileState
  tiles: readonly TerrainTile[]
  folder: Folder
  generate: (params: TerrainParams, signal?: AbortSignal) => Promise<Heightmap>
  /** May make the heightmap unusable. */
  createFiles: (
    heightmap: Heightmap,
    options: TerrainFilesOptions,
    signal?: AbortSignal,
  ) => Promise<TerrainFiles>
  /** Called before each terrain with how many are finished. */
  onProgress?: (done: number, total: number) => void
  signal?: AbortSignal
}

/** JSON with the fields of every object in alphabetical order. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item === 'object' && item !== null && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  )
}

/** Equal for settings that give the same files. The place, view and file options do not count. */
export function settingsKey({
  resolution,
  seedInput,
  shaping,
  forest,
  textures,
}: PresetFileState): string {
  const { skiShowOverlay: _skiShowOverlay, rainEnabled, rainStrength, rainUnevenness, ...dry } = shaping
  // Left out while there is none, so that sets from before there was rain still fit.
  const terrain = rainEnabled ? { ...dry, rainEnabled, rainStrength, rainUnevenness } : dry
  return stableJson({ resolution, seed: parseSeedInput(seedInput), shaping: terrain, forest, textures })
}

/** Whether saving would replace a set made with other settings. */
export async function holdsOtherSet(folder: Folder, state: PresetFileState): Promise<boolean> {
  const text = await folder.read(LIST_FILE)
  return text !== null && parseTerrainList(text)?.settings !== settingsKey(state)
}

const placeOf = ({ x, y }: TerrainTile) => `${x},${y}`

/**
 * Make terrains one after another and save their files, then the list that
 * Unity reads. The list is taken away first, so a set that is not finished can
 * never be imported. With the same settings as the set in the folder, terrains
 * are added to it, and a set that stopped early is continued.
 */
export async function saveTerrainSet({
  state: currentState,
  tiles,
  folder,
  generate,
  createFiles,
  onProgress,
  signal,
}: SaveTerrainSetOptions): Promise<TerrainList> {
  // The app may change its settings while this runs.
  const state = structuredClone(currentState)
  const { resolution, shaping, forest, textures } = state
  const seed = parseSeedInput(state.seedInput)
  const settings = settingsKey(state)
  const order = [...tiles].sort((a, b) => Number(isCentreTile(b)) - Number(isCentreTile(a)))

  /** The text and terrains of a list with these settings, or null. */
  async function readOwn(name: string) {
    const text = await folder.read(name)
    const list = text === null ? null : parseTerrainList(text)
    return text !== null && list?.settings === settings ? { text, terrains: list.terrains } : null
  }
  const describe = (terrains: Iterable<ListedTerrain>): TerrainList => ({
    format: TERRAIN_LIST_FORMAT,
    version: TERRAIN_LIST_VERSION,
    resolution,
    mapSize: getMapSizeMeters(resolution),
    worldHeight: shaping.worldHeight,
    settings,
    terrains: [...terrains].sort((a, b) => a.y - b.y || a.x - b.x),
  })

  /** The terrains by their place, without those whose files are gone. */
  async function findComplete(terrains: readonly ListedTerrain[] = []) {
    const complete = new Map<string, ListedTerrain>()
    for (const terrain of terrains) {
      const names = [terrain.raw, terrain.skiData, terrain.textures].filter((name) => name !== '')
      const present = await Promise.all(names.map((name) => folder.has(name)))
      if (present.every(Boolean)) complete.set(placeOf(terrain), terrain)
    }
    return complete
  }

  const earlier = await readOwn(LIST_FILE)
  const unfinished = await findComplete((await readOwn(UNFINISHED_FILE))?.terrains)
  const finished = new Map([...(await findComplete(earlier?.terrains)), ...unfinished])

  signal?.throwIfAborted()
  try {
    // Before the list goes, so that closing the app now does not lose what is there.
    await folder.write(UNFINISHED_FILE, JSON.stringify(describe(finished.values())))
    await folder.remove(LIST_FILE)
    for (const [done, tile] of order.entries()) {
      onProgress?.(done, order.length)
      if (unfinished.has(placeOf(tile))) continue
      signal?.throwIfAborted()
      const params = buildTerrainParams(shaping, resolution, seed, DEFAULT_EXPORT_SETTINGS, tile)
      const heightmap = await generate(params, signal)
      signal?.throwIfAborted()
      const { listed, files } = await createFiles(
        heightmap,
        {
          tile,
          seed,
          worldHeight: shaping.worldHeight,
          islandBorderHeight: shaping.islandMode ? shaping.islandBorderHeight : null,
          forest,
          textures,
        },
        signal,
      )
      for (const { name, data } of files) {
        signal?.throwIfAborted()
        await folder.write(name, data)
      }
      finished.set(placeOf(tile), listed)
      await folder.write(UNFINISHED_FILE, JSON.stringify(describe(finished.values())))
    }
    signal?.throwIfAborted()
    await folder.write(SETTINGS_FILE, serializePresetJson({ ...state, tile: { ...CENTRE_TILE } }))
    const list = describe(finished.values())
    await folder.write(LIST_FILE, `${JSON.stringify(list, null, 2)}\n`)
    // The set is complete by now, whether this works or not.
    await folder.remove(UNFINISHED_FILE).catch(() => {})
    return list
  } catch (error) {
    // Files of the same settings are the same, so the earlier set is still right.
    if (earlier !== null) await folder.write(LIST_FILE, earlier.text).catch(() => {})
    throw error
  }
}
