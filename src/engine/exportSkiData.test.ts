import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildTerrainParams, TERRAIN_PRESETS } from '../presets.ts'
import type { Heightmap, SkiHub, SkiSlopesData, WaterData } from '../types/terrain.ts'
import { createRawFileName, encodeRawHeightmap, RAW_HEIGHT_MAX } from './exportRaw.ts'
import {
  createSkiDataDocument,
  createSkiDataFileName,
  downloadSkiData,
  hasSkiData,
} from './exportSkiData.ts'
import { SEA_CELL } from './water.ts'
import { generateHeightmap } from './generateHeightmap.ts'

const TOP: SkiHub = { id: 'top-1', kind: 'top', x: 0.25, y: 0.125, source: 'auto' }
const BOTTOM: SkiHub = { id: 'bottom-1', kind: 'bottom', x: 0.75, y: 1, source: 'manual' }

const SKI: SkiSlopesData = {
  hubs: [TOP, BOTTOM],
  topHubs: [TOP],
  bottomHubs: [BOTTOM],
  runs: [
    {
      id: 'run-1',
      topHubId: 'top-1',
      bottomHubId: 'bottom-1',
      difficulty: 'intermediate',
      points: [
        { x: 0.25, y: 0.125 },
        { x: 0.5, y: 0.5 },
        { x: 0.75, y: 1 },
      ],
      width: 45,
      widths: [45, 38.5, 45],
      length: 123.4567,
      drop: 87.6543,
      averageSlope: 15,
      maxSlope: 20,
    },
  ],
}

/** 33 pixels span 120 m (30 rounded, times 4), so pixels are 3.75 m apart. */
const RESOLUTION = 33
const SIZE = 120

function makeHeightmap(
  heightAt: (column: number, row: number) => number,
  skiSlopes: SkiSlopesData | undefined = SKI,
): Heightmap {
  const data = Float32Array.from({ length: RESOLUTION * RESOLUTION }, (_, i) =>
    heightAt(i % RESOLUTION, Math.floor(i / RESOLUTION)),
  )
  return { data, width: RESOLUTION, height: RESOLUTION, skiSlopes }
}

/** Read a default .raw file as Unity does: the first row is the south edge. */
function readUnityTerrain(raw: ArrayBuffer, resolution: number, size: number, height: number) {
  const view = new DataView(raw)
  const sample = (column: number, row: number) =>
    (view.getUint16((row * resolution + column) * 2, true) / RAW_HEIGHT_MAX) * height
  return (x: number, z: number) => {
    const column = Math.min(resolution - 2, Math.floor((x / size) * (resolution - 1)))
    const row = Math.min(resolution - 2, Math.floor((z / size) * (resolution - 1)))
    const fx = (x / size) * (resolution - 1) - column
    const fz = (z / size) * (resolution - 1) - row
    return (
      (sample(column, row) * (1 - fx) + sample(column + 1, row) * fx) * (1 - fz) +
      (sample(column, row + 1) * (1 - fx) + sample(column + 1, row + 1) * fx) * fz
    )
  }
}

describe('ski data coordinates', () => {
  it('puts the origin in the south-west corner with z pointing north', () => {
    const corners: SkiSlopesData = {
      hubs: [
        { id: 'north-west', kind: 'top', x: 0, y: 0, source: 'auto' },
        { id: 'north-east', kind: 'top', x: 1, y: 0, source: 'auto' },
        { id: 'south-west', kind: 'bottom', x: 0, y: 1, source: 'auto' },
        { id: 'south-east', kind: 'bottom', x: 1, y: 1, source: 'auto' },
      ],
      topHubs: [],
      bottomHubs: [],
      runs: [],
    }
    // A different height in every corner, so a mirrored lookup cannot pass.
    const map = makeHeightmap(
      (column, row) => (row === 0 ? 0.8 : 0.2) + (column === 0 ? 0 : 0.2),
      corners,
    )
    const { hubs } = createSkiDataDocument(map, 1000)
    const rounded = hubs.map(({ id, position: { x, y, z } }) => [id, x, Math.round(y), z])
    assert.deepEqual(rounded, [
      ['north-west', 0, 800, SIZE],
      ['north-east', SIZE, 1000, SIZE],
      ['south-west', 0, 200, 0],
      ['south-east', SIZE, 400, 0],
    ])
  })

  it('flips z for run points and keeps them in order from top to bottom', () => {
    const { runs } = createSkiDataDocument(makeHeightmap(() => 0.5), 1000)
    assert.deepEqual(
      runs[0].points.map(({ x, z }) => [x, z]),
      [
        [30, 105],
        [60, 60],
        [90, 0],
      ],
    )
  })
})

describe('ski data elevations', () => {
  it('interpolates between pixels', () => {
    // Between columns 0 and 1 and rows 0 and 1, whose heights are 0, 0.2, 0.4 and 1.
    const point = { x: 0.5 / 32, y: 0.25 / 32 }
    const map = makeHeightmap((column, row) => [[0, 0.2], [0.4, 1]][row]?.[column] ?? 0, {
      ...SKI,
      hubs: [{ ...TOP, ...point }],
      runs: [],
    })
    const expected = (0.1 * 0.75 + 0.7 * 0.25) * 1000
    const [hub] = createSkiDataDocument(map, 1000).hubs
    // 16-bit heights are 15 mm apart here.
    assert.ok(Math.abs(hub.position.y - expected) < 0.02, `${hub.position.y} m`)
  })

  it('uses the 16-bit heights of the .raw file, not the finer ones in memory', () => {
    const { hubs } = createSkiDataDocument(makeHeightmap(() => 0.4 / RAW_HEIGHT_MAX), 5000)
    assert.equal(hubs[0].position.y, 0)
  })

  it('puts every generated run and hub on the exported terrain', () => {
    const resort = TERRAIN_PRESETS.find(({ id }) => id === 'ski-resort')
    assert.ok(resort)
    // One run of each difficulty keeps the test quick.
    const shaping = {
      ...resort.shaping,
      worldHeight: 1500,
      skiEasyRuns: 1,
      skiIntermediateRuns: 1,
      skiHardRuns: 1,
    }
    const params = buildTerrainParams(shaping, 1025, 1234)
    const heightmap = generateHeightmap(params)
    const before = heightmap.data.slice()
    const { terrain, hubs, runs } = createSkiDataDocument(heightmap, params.worldHeight)
    assert.deepEqual(heightmap.data, before)
    assert.deepEqual(terrain, { width: 4000, length: 4000, height: 1500 })
    assert.equal(runs.length, 3)

    const elevationAt = readUnityTerrain(encodeRawHeightmap(heightmap), 1025, 4000, 1500)
    for (const { x, y, z } of [
      ...hubs.map(({ position }) => position),
      ...runs.flatMap(({ points }) => points),
    ]) {
      assert.ok(Math.abs(y - elevationAt(x, z)) < 0.01, `(${x}, ${y}, ${z}) is off the terrain`)
    }
    for (const run of runs) {
      const [first, last] = [run.points[0], run.points[run.points.length - 1]]
      assert.ok(Math.abs(first.y - last.y - run.drop) < 0.1, `${run.id} drop`)
      const top = hubs.find(({ id }) => id === run.topHubId)
      const bottom = hubs.find(({ id }) => id === run.bottomHubId)
      assert.equal(top?.kind, 'top')
      assert.equal(bottom?.kind, 'bottom')
      assert.ok(Math.hypot(first.x - top.position.x, first.z - top.position.z) < 0.01)
      assert.ok(Math.hypot(last.x - bottom.position.x, last.z - bottom.position.z) < 0.01)
    }
  })
})

describe('ski data file', () => {
  it('contains exactly the documented fields', () => {
    const document = createSkiDataDocument(makeHeightmap(() => 1), 1500)
    assert.deepEqual(JSON.parse(JSON.stringify(document)), {
      format: 'strata-ski-data',
      version: 1,
      terrain: { width: SIZE, length: SIZE, height: 1500 },
      hubs: [
        { id: 'top-1', kind: 'top', position: { x: 30, y: 1500, z: 105 } },
        { id: 'bottom-1', kind: 'bottom', position: { x: 90, y: 1500, z: 0 } },
      ],
      runs: [
        {
          id: 'run-1',
          difficulty: 'intermediate',
          topHubId: 'top-1',
          bottomHubId: 'bottom-1',
          length: 123.457,
          drop: 87.654,
          points: [
            { x: 30, y: 1500, z: 105, width: 45 },
            { x: 60, y: 1500, z: 60, width: 38.5 },
            { x: 90, y: 1500, z: 0, width: 45 },
          ],
        },
      ],
    })
  })

  it('is named after the .raw export', () => {
    for (const seed of [1234, -7, 'Pass #7', '   ', undefined]) {
      const options = { width: 2049, height: 2049, seed }
      assert.equal(
        createSkiDataFileName(options),
        createRawFileName(options).replace('.raw', '.json'),
      )
    }
    assert.equal(
      createSkiDataFileName({ width: 2049, height: 2049, seed: 1234 }),
      'mountain_2049x2049_seed-1234.json',
    )
  })

  it('refuses terrain without ski data', () => {
    const without: Heightmap = { ...makeHeightmap(() => 0.5), skiSlopes: undefined }
    const empty = makeHeightmap(() => 0.5, { hubs: [], topHubs: [], bottomHubs: [], runs: [] })
    assert.equal(hasSkiData(null), false)
    assert.equal(hasSkiData(without), false)
    assert.equal(hasSkiData(empty), false)
    assert.equal(hasSkiData(makeHeightmap(() => 0.5)), true)
    assert.throws(() => createSkiDataDocument(without, 1500), /no ski runs/)
    assert.throws(() => createSkiDataDocument(makeHeightmap(() => 0.5), 0), RangeError)
  })

  it('requires a browser for the download helper', () => {
    assert.throws(
      () => downloadSkiData(makeHeightmap(() => 0.5), { worldHeight: 1500 }),
      /browser environment/,
    )
  })
})

describe('water in the ski data', () => {
  const water: WaterData = {
    rivers: [
      {
        id: 'river-1',
        end: 'sea',
        endId: null,
        points: [
          { x: 0.25, y: 0.5, width: 6, level: 0.5 },
          { x: 0.5, y: 0.75, width: 8.25, level: 0.25 },
        ],
      },
    ],
    lakes: [{ id: 'lake-1', x: 0.6, y: 0.1, level: 0.5, area: 900.4 }],
    cells: Uint16Array.from([0, 1, 1, 0, 0, 0, SEA_CELL, SEA_CELL, 0]),
    columns: 3,
    cellSize: 40,
    seaLevel: 0.125,
  }

  it('is in metres, from the south-west corner', () => {
    const map = { ...makeHeightmap(() => 0.5), skiSlopes: undefined, water }
    assert.ok(hasSkiData(map))
    const document = createSkiDataDocument(map, 1000)
    assert.deepEqual([document.hubs, document.runs], [[], []])
    assert.deepEqual(JSON.parse(JSON.stringify(document.water)), {
      rivers: [
        {
          id: 'river-1',
          endId: '',
          points: [
            { x: 30, y: 500, z: 60, width: 6 },
            { x: 60, y: 250, z: 30, width: 8.25 },
          ],
        },
      ],
      lakes: [{ id: 'lake-1', level: 500, area: 900 }],
      hasSea: true,
      seaLevel: 125,
      cellSize: 40,
      columns: 3,
      rows: 3,
      // The southern row comes first.
      runs: [0, 2, 5, 2],
      kinds: [0, -1, 0, 1],
    })
  })

  it('is left out when there is none', () => {
    const none = { ...water, rivers: [], lakes: [] }
    assert.equal('water' in createSkiDataDocument({ ...makeHeightmap(() => 0.5), water: none }, 1000), false)
    assert.equal(hasSkiData({ ...makeHeightmap(() => 0.5), skiSlopes: undefined, water: none }), false)
  })
})
