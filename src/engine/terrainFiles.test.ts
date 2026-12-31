import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildTerrainParams, DEFAULT_EXPORT_SETTINGS, TERRAIN_PRESETS } from '../presets.ts'
import type { Heightmap } from '../types/terrain.ts'
import { encodeRawHeightmap } from './exportRaw.ts'
import { createSkiDataDocument } from './exportSkiData.ts'
import { encodeSurfaces } from './exportSurfaces.ts'
import { DEFAULT_FOREST, measureForestGround, placeForests } from './forests.ts'
import { generateHeightmap } from './generateHeightmap.ts'
import { DEFAULT_SURFACES, measureSurfaceGround, placeSurfaces } from './surfaces.ts'
import { createTerrainFiles, estimateTerrainBytes, parseTerrainList } from './terrainFiles.ts'
import type { TerrainList } from './terrainFiles.ts'

const flat: Heightmap = { data: new Float32Array(33 * 33).fill(0.5), width: 33, height: 33 }

const list: TerrainList = {
  format: 'strata-terrains',
  version: 1,
  resolution: 33,
  mapSize: 120,
  worldHeight: 600,
  settings: '{}',
  terrains: [{ x: 0, y: 0, raw: 'terrain.raw', skiData: '', textures: '' }],
}

describe('files of a terrain', () => {
  it('makes the same files as single saves', () => {
    const { shaping } = TERRAIN_PRESETS.find(({ id }) => id === 'ski-resort')!
    const tile = { x: 1, y: -1 }
    const params = buildTerrainParams(
      { ...shaping, waterEnabled: true },
      513,
      1234,
      DEFAULT_EXPORT_SETTINGS,
      tile,
    )
    const map = generateHeightmap(params)
    const { worldHeight } = params
    const forest = { ...DEFAULT_FOREST, enabled: true }
    const textures = { ...DEFAULT_SURFACES, enabled: true }
    const common = { worldHeight, seed: 1234, tile }
    const forestMap = placeForests(
      measureForestGround(map, { ...common, islandBorderHeight: null }),
      forest,
    )
    const surfaces = placeSurfaces(measureSurfaceGround(map, common), textures)

    const { listed, files } = createTerrainFiles(map, {
      ...common,
      islandBorderHeight: null,
      forest,
      textures,
    })
    assert.deepEqual(listed, {
      ...tile,
      raw: 'terrain_tile-e1-n1.raw',
      skiData: 'terrain_tile-e1-n1.json',
      textures: 'terrain_tile-e1-n1.bytes',
    })
    assert.deepEqual(
      files.map(({ name }) => name),
      [listed.raw, listed.skiData, listed.textures],
    )
    const json = JSON.stringify(createSkiDataDocument(map, worldHeight, forestMap))
    assert.ok(Buffer.from(files[0].data).equals(Buffer.from(encodeRawHeightmap(map))))
    assert.equal(Buffer.from(files[1].data).toString('utf8'), json)
    assert.ok(Buffer.from(files[2].data).equals(Buffer.from(encodeSurfaces(surfaces, 2000))))
  })

  it('leaves out what a terrain does not have', () => {
    const { listed, files } = createTerrainFiles(flat, {
      tile: { x: 0, y: 0 },
      seed: 1,
      worldHeight: 600,
      islandBorderHeight: null,
      forest: DEFAULT_FOREST,
      textures: DEFAULT_SURFACES,
    })
    assert.deepEqual(listed, { x: 0, y: 0, raw: 'terrain.raw', skiData: '', textures: '' })
    assert.deepEqual(files.map(({ name }) => name), ['terrain.raw'])
  })

  it('reads only its own lists', () => {
    assert.deepEqual(parseTerrainList(JSON.stringify(list)), list)
    const broken = [
      '{',
      '[]',
      'null',
      JSON.stringify({ ...list, format: 'strata-preset' }),
      JSON.stringify({ ...list, version: 2 }),
      JSON.stringify({ ...list, terrains: undefined }),
      JSON.stringify({ ...list, terrains: [{ x: 0, y: 0, skiData: '', textures: '' }] }),
      JSON.stringify({ ...list, terrains: [{ ...list.terrains[0], x: 3 }] }),
      JSON.stringify({ ...list, settings: undefined }),
    ]
    for (const text of broken) assert.equal(parseTerrainList(text), null, text)
  })

  it('knows the size of the large files', () => {
    assert.equal(estimateTerrainBytes(1025, true), 1025 * 1025 * 2 + 6_291_472)
    assert.equal(estimateTerrainBytes(1025, false), 1025 * 1025 * 2)
  })
})
