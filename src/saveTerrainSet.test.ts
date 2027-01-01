import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { describe, it } from 'node:test'
import { generateHeightmap } from './engine/generateHeightmap.ts'
import { DEFAULT_SURFACES } from './engine/surfaces.ts'
import { createTerrainFiles, parseTerrainList } from './engine/terrainFiles.ts'
import { createDefaultPresetFileState, parsePresetJson } from './presetFile.ts'
import type { PresetFileState } from './presetFile.ts'
import {
  holdsOtherSet,
  LIST_FILE,
  saveTerrainSet,
  SETTINGS_FILE,
  settingsKey,
  UNFINISHED_FILE,
} from './saveTerrainSet.ts'
import type { Folder, SaveTerrainSetOptions } from './saveTerrainSet.ts'
import type { TerrainParams, TerrainTile } from './types/terrain.ts'

const at = (x: number, y: number): TerrainTile => ({ x, y })

function makeState(patch: Partial<PresetFileState> = {}): PresetFileState {
  return { ...createDefaultPresetFileState(), resolution: 33, ...patch }
}

class MemoryFolder implements Folder {
  files = new Map<string, string>()
  calls: string[] = []
  async has(name: string) {
    return this.files.has(name)
  }
  async read(name: string) {
    return this.files.get(name) ?? null
  }
  async write(name: string, data: ArrayBuffer | string) {
    this.calls.push(`write ${name}`)
    this.files.set(name, typeof data === 'string' ? data : Buffer.from(data).toString('latin1'))
  }
  async remove(name: string) {
    this.calls.push(`remove ${name}`)
    this.files.delete(name)
  }
  get list() {
    const text = this.files.get(LIST_FILE)
    return text === undefined ? null : parseTerrainList(text)
  }
  get places() {
    return this.list?.terrains.map(({ x, y }) => [x, y]) ?? null
  }
}

/** Saves a set, and notes which terrains were made. */
function save(
  folder: Folder,
  tiles: TerrainTile[],
  state = makeState(),
  options: Partial<SaveTerrainSetOptions> = {},
) {
  const made: TerrainParams[] = []
  const saving = saveTerrainSet({
    state,
    tiles,
    folder,
    generate: async (params) => {
      made.push(params)
      return generateHeightmap(params)
    },
    createFiles: async (heightmap, fileOptions) => createTerrainFiles(heightmap, fileOptions),
    ...options,
  })
  return { saving, made }
}

/** Makes terrains until the given number, then fails. */
function failAfter(count: number): SaveTerrainSetOptions['generate'] {
  let made = 0
  return async (params) => {
    if (made++ === count) throw new Error('disk full')
    return generateHeightmap(params)
  }
}

describe('saving a set of terrains', () => {
  it('lists every terrain once the files are there', async () => {
    const folder = new MemoryFolder()
    const progress: number[][] = []
    const { saving, made } = save(folder, [at(1, 0), at(0, 0), at(0, -1)], makeState(), {
      onProgress: (done, total) => progress.push([done, total]),
    })
    assert.deepEqual(await saving, folder.list)
    assert.deepEqual(folder.places, [[0, -1], [0, 0], [1, 0]])
    for (const { raw } of folder.list!.terrains) assert.ok(folder.files.has(raw), raw)
    const { calls } = folder
    const firstFile = calls.findIndex((call) => call.endsWith('.raw'))
    assert.ok(calls.indexOf(`remove ${LIST_FILE}`) < firstFile)
    assert.ok(calls.indexOf(`write ${LIST_FILE}`) > calls.indexOf(`write ${SETTINGS_FILE}`))
    assert.ok(calls.slice(calls.indexOf(`write ${LIST_FILE}`)).every((call) => !call.endsWith('.raw')))
    assert.ok(!folder.files.has(UNFINISHED_FILE))
    assert.deepEqual([made[0].tileX, made[0].tileY], [0, 0], 'the centre comes first')
    assert.deepEqual(progress, [[0, 3], [1, 3], [2, 3]])
    const { resolution, mapSize, worldHeight } = folder.list!
    assert.deepEqual([resolution, mapSize, worldHeight], [33, 120, 600])
  })

  it('adds to a set with the same settings', async () => {
    const folder = new MemoryFolder()
    await save(folder, [at(0, 0)]).saving
    assert.equal(await holdsOtherSet(folder, makeState()), false)
    await save(folder, [at(1, 0)]).saving
    assert.deepEqual(folder.places, [[0, 0], [1, 0]])
  })

  it('makes a finished terrain again when asked to', async () => {
    const folder = new MemoryFolder()
    await save(folder, [at(0, 0)]).saving
    const again = save(folder, [at(0, 0)])
    await again.saving
    assert.equal(again.made.length, 1)
    assert.deepEqual(folder.places, [[0, 0]])
  })

  it('does not list an earlier terrain whose files are gone', async () => {
    const folder = new MemoryFolder()
    await save(folder, [at(0, 0), at(1, 0)]).saving
    folder.files.delete('terrain_tile-e1.raw')
    await save(folder, [at(0, 0)]).saving
    assert.deepEqual(folder.places, [[0, 0]])
  })

  it('starts again with other settings', async () => {
    const folder = new MemoryFolder()
    const textured = makeState({ textures: { ...DEFAULT_SURFACES, enabled: true } })
    await save(folder, [at(0, 0)], textured).saving
    assert.equal(await holdsOtherSet(folder, makeState()), true)
    await save(folder, [at(1, 0)]).saving
    assert.deepEqual(folder.list?.terrains, [
      { x: 1, y: 0, raw: 'terrain_tile-e1.raw', skiData: '', textures: '' },
    ])
    assert.ok(folder.files.has('terrain.raw') && folder.files.has('terrain.bytes'))
  })

  it('asks before replacing a list it cannot read, but not in an empty folder', async () => {
    const folder = new MemoryFolder()
    assert.equal(await holdsOtherSet(folder, makeState()), false)
    folder.files.set(LIST_FILE, '{"version": 2}')
    assert.equal(await holdsOtherSet(folder, makeState()), true)
  })

  it('does not mind the view, tile, file options or order of fields', () => {
    const state = makeState()
    const { skiShowOverlay, ...shaping } = state.shaping
    const reordered = Object.fromEntries(Object.entries(shaping).reverse())
    const other = makeState({
      tile: at(2, 1),
      shaping: { skiShowOverlay: !skiShowOverlay, ...reordered } as typeof state.shaping,
      exportSettings: { byteOrder: 'big', flipY: false },
      preview: { ...state.preview, kind: '3d' },
    })
    assert.equal(settingsKey(state), settingsKey(other))
    assert.notEqual(settingsKey(state), settingsKey(makeState({ seedInput: '99' })))
  })

  it('keeps the key of sets saved before there was rain', () => {
    const state = createDefaultPresetFileState()
    const withRain = (patch: Partial<typeof state.shaping>) =>
      settingsKey({ ...state, shaping: { ...state.shaping, ...patch } })
    const hash = createHash('sha256').update(settingsKey(state)).digest('hex')
    assert.equal(hash, '1df00d560765d1f2ccfd2a508f61ed7735e72fdd667d92c0ce48600fe84ac04e')
    assert.equal(withRain({ rainStrength: 0.5, rainUnevenness: 0 }), settingsKey(state))
    assert.notEqual(withRain({ rainEnabled: true }), settingsKey(state))
    assert.notEqual(withRain({ rainEnabled: true, rainStrength: 0.5 }), withRain({ rainEnabled: true }))
  })

  it('leaves no list when a new set stops early', async () => {
    const folder = new MemoryFolder()
    await save(folder, [at(0, 0)], makeState({ seedInput: '99' })).saving
    const tiles = [at(0, 0), at(1, 0)]
    const { saving } = save(folder, tiles, makeState(), { generate: failAfter(1) })
    await assert.rejects(saving, /disk full/)
    assert.equal(folder.list, null)
  })

  it('continues a set that stopped early', async () => {
    const folder = new MemoryFolder()
    const tiles = [at(0, 0), at(1, 0), at(2, 0)]
    await assert.rejects(save(folder, tiles, makeState(), { generate: failAfter(2) }).saving)
    folder.files.delete('terrain_tile-e1.raw')
    const { saving, made } = save(folder, tiles)
    await saving
    assert.deepEqual(made.map(({ tileX }) => tileX), [1, 2], 'only what is not there')
    assert.deepEqual(folder.places, [[0, 0], [1, 0], [2, 0]])
    assert.ok(!folder.files.has(UNFINISHED_FILE))
  })

  it('does not continue a set with other settings', async () => {
    const folder = new MemoryFolder()
    const tiles = [at(0, 0), at(1, 0)]
    const first = makeState({ seedInput: '99' })
    await assert.rejects(save(folder, tiles, first, { generate: failAfter(1) }).saving)
    // Files of both sets have the same names, so going back must not trust them.
    await assert.rejects(save(folder, tiles, makeState(), { generate: failAfter(1) }).saving)
    const { saving, made } = save(folder, tiles, first)
    await saving
    assert.equal(made.length, 2)
  })

  it('puts the list back when the same set stops early', async () => {
    const folder = new MemoryFolder()
    await save(folder, [at(0, 0)]).saving
    const before = folder.files.get(LIST_FILE)
    await assert.rejects(
      save(folder, [at(1, 0)], makeState(), { generate: failAfter(0) }).saving,
      /disk full/,
    )
    assert.equal(folder.files.get(LIST_FILE), before)

    const controller = new AbortController()
    const generate: SaveTerrainSetOptions['generate'] = async (params) => {
      controller.abort()
      return generateHeightmap(params)
    }
    const { signal } = controller
    await assert.rejects(save(folder, [at(1, 0)], makeState(), { generate, signal }).saving, {
      name: 'AbortError',
    })
    assert.equal(folder.files.get(LIST_FILE), before)
  })

  it('reports the first error when the list cannot be put back', async () => {
    const folder = new MemoryFolder()
    await save(folder, [at(0, 0)]).saving
    const write = folder.write.bind(folder)
    folder.write = async (name, data) => {
      if (name.endsWith('.raw')) throw new Error('disk full')
      if (name === LIST_FILE) throw new Error('second error')
      return write(name, data)
    }
    await assert.rejects(save(folder, [at(1, 0)]).saving, /disk full/)
  })

  it('keeps the settings from the start', async () => {
    const state = makeState()
    const { scale } = state.shaping
    const scales: number[] = []
    const generate: SaveTerrainSetOptions['generate'] = async (params) => {
      state.shaping.scale = 9
      scales.push(params.scale)
      return generateHeightmap(params)
    }
    await save(new MemoryFolder(), [at(0, 0), at(1, 0)], state, { generate }).saving
    assert.deepEqual(scales, [scale, scale])
  })

  it('gives settings that Strata can open', async () => {
    const folder = new MemoryFolder()
    const state = makeState({ tile: at(1, 1) })
    await save(folder, [at(1, 1)], state).saving
    const opened = parsePresetJson(folder.files.get(SETTINGS_FILE)!)
    assert.deepEqual(opened.issues, [])
    assert.deepEqual(opened.state.shaping, state.shaping)
    assert.deepEqual(opened.state.tile, at(0, 0))
  })
})
