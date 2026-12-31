import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildTerrainParams, TERRAIN_PRESETS } from '../presets.ts'
import type { ShapingParams } from '../presets.ts'
import type { Heightmap, TerrainParams, WaterData } from '../types/terrain.ts'
import { generateHeightmap } from './generateHeightmap.ts'
import { MAX_LAKE_CUT, MAX_RIVER_CUT, SEA_CELL } from './water.ts'
import { getMapSizeMeters } from './worldScale.ts'

function paramsFor(
  id: string,
  edit: Partial<ShapingParams> = {},
  resolution = 513,
  seed: number | string = 1234,
): TerrainParams {
  const preset = TERRAIN_PRESETS.find((candidate) => candidate.id === id)
  assert.ok(preset)
  const shaping = { ...preset.shaping, skiSlopesEnabled: false, waterEnabled: true, ...edit }
  return buildTerrainParams(shaping, resolution, seed)
}

/** The lake every sample is under water in, counted from 1, found again from the output alone. */
function floodLakes({ data, width }: Heightmap, water: WaterData): Uint16Array {
  const lakeAt = new Uint16Array(data.length)
  water.lakes.forEach(({ x, y, level }, i) => {
    const start = Math.round(y * (width - 1)) * width + Math.round(x * (width - 1))
    assert.ok(data[start] < level, `lake ${i + 1} is under water where it says it is`)
    const samples = [start]
    lakeAt[start] = i + 1
    for (const sample of samples) {
      const column = sample % width
      const row = Math.floor(sample / width)
      for (let r = row - 1; r <= row + 1; r++) {
        for (let c = column - 1; c <= column + 1; c++) {
          assert.ok(r >= 0 && c >= 0 && r < width && c < width, `lake ${i + 1} leaks off the map`)
          const other = r * width + c
          if (lakeAt[other] === i + 1 || data[other] >= level) continue
          assert.equal(lakeAt[other], 0, `lake ${i + 1} runs into lake ${lakeAt[other]}`)
          lakeAt[other] = i + 1
          samples.push(other)
        }
      }
    }
  })
  return lakeAt
}

/** Check every rule about water on a finished terrain. */
function assertWater(params: TerrainParams): Heightmap {
  const { resolution, worldHeight } = params
  const dry = generateHeightmap({ ...params, waterEnabled: false }).data
  const map = generateHeightmap(params)
  const { data, water } = map
  assert.ok(water)
  const size = getMapSizeMeters(resolution)
  const cell = size / (resolution - 1)
  const sea = params.islandMode ? Math.fround(params.islandBorderHeight) : null
  assert.equal(water.seaLevel, sea)

  // Lakes hold their water, and cells say where they are.
  const lakeAt = floodLakes(map, water)
  const samplesPerCell = (resolution - 1) / water.columns
  const found = new Float64Array(water.lakes.length)
  for (let i = 0; i < data.length; i++) {
    if (lakeAt[i] === 0) continue
    found[lakeAt[i] - 1] += cell * cell
    const column = Math.min(water.columns - 1, Math.floor((i % resolution) / samplesPerCell))
    const row = Math.min(
      water.columns - 1,
      Math.floor(Math.floor(i / resolution) / samplesPerCell),
    )
    assert.notEqual(water.cells[row * water.columns + column], 0)
  }
  water.lakes.forEach(({ area, id }, i) => {
    assert.ok(Math.abs(found[i] - area) < 1, `${id} covers ${found[i]}, not ${area}`)
  })

  // Little is dug, nothing is raised, and edges and the sea stay as they were.
  for (let i = 0; i < data.length; i++) {
    const cut = (dry[i] - data[i]) * worldHeight
    assert.ok(cut >= 0, 'no ground is raised')
    assert.ok(cut <= MAX_LAKE_CUT + 1e-3, `dug ${cut} m`)
    const column = i % resolution
    const row = Math.floor(i / resolution)
    const last = resolution - 1
    if (column === 0 || row === 0 || column === last || row === last) assert.equal(data[i], dry[i])
    if (sea !== null) {
      assert.ok(data[i] >= sea)
      assert.equal(data[i] === sea, dry[i] === sea, 'the sea keeps its shore')
    }
  }

  const surfaceAt = (id: string | null) =>
    [...water.lakes, ...water.rivers].find((entry) => entry.id === id)
  for (const { id, end, endId, points } of water.rivers) {
    assert.ok(points.length >= 2)
    for (let i = 0; i < points.length; i++) {
      const { x, y, level, width } = points[i]
      assert.ok(width >= 2 && width <= 50)
      const fromEdge = Math.min(x, y, 1 - x, 1 - y) * size - width / 2
      assert.ok(fromEdge > 0, `${id} touches the map edge`)
      if (i > 0) assert.ok(level <= points[i - 1].level + 1e-9, `${id} climbs`)
      const sample = Math.round(y * (resolution - 1)) * resolution + Math.round(x * (resolution - 1))
      if (lakeAt[sample] === 0 && data[sample] !== sea) {
        const cut = (dry[sample] - data[sample]) * worldHeight
        const byLake: boolean = water.lakes.some(
          (lake) => Math.hypot(lake.x - x, lake.y - y) * size < 250,
        )
        assert.ok(byLake || cut <= MAX_RIVER_CUT + 1e-3, `${id} is cut ${cut} m deep`)
      }
    }
    // Every river arrives somewhere, at water that is no higher.
    const mouth = points[points.length - 1]
    const target = surfaceAt(endId)
    if (end === 'sea') {
      assert.equal(endId, null)
      assert.ok(sea !== null && mouth.level >= sea - 1e-9)
    } else if (end === 'lake') {
      const lake = target && !('points' in target) ? target : assert.fail(`${id} ends nowhere`)
      assert.ok(mouth.level >= lake.level - 1e-9)
      const sample =
        Math.round(mouth.y * (resolution - 1)) * resolution +
        Math.round(mouth.x * (resolution - 1))
      assert.equal(`lake-${lakeAt[sample]}`, endId, `${id} reaches its lake`)
    } else {
      const river = target && 'points' in target ? target : assert.fail(`${id} ends nowhere`)
      assert.notEqual(river.id, id)
      const joint = river.points.find((point) => point.x === mouth.x && point.y === mouth.y)
      assert.ok(joint, `${id} meets ${river.id}`)
      assert.ok(mouth.level >= joint.level - 1e-9)
    }
  }
  return map
}

describe('rivers and lakes', () => {
  for (const { id, shaping } of TERRAIN_PRESETS) {
    it(`keep every rule: ${id}`, () => {
      for (const seed of [1, 7]) assertWater(paramsFor(id, {}, 513, seed))
      const { water } = assertWater(paramsFor(id, {}, 1025))
      assert.ok(water && water.rivers.length >= 3 && water.lakes.length >= 1)
      assert.equal(water.cells.includes(SEA_CELL), shaping.islandMode)
      assert.equal(water.rivers.some(({ end }) => end === 'sea'), shaping.islandMode)
    })
  }

  it('rise from small lakes, with few exceptions', () => {
    let fromLake = 0
    let rivers = 0
    for (const { id } of TERRAIN_PRESETS) {
      const map = generateHeightmap(paramsFor(id, {}, 1025))
      assert.ok(map.water)
      const lakeAt = floodLakes(map, map.water)
      for (const { points } of map.water.rivers) {
        const [{ x, y }] = points
        rivers++
        if (lakeAt[Math.round(y * 1024) * 1025 + Math.round(x * 1024)] > 0) fromLake++
      }
    }
    assert.ok(fromLake >= rivers * 0.9, `only ${fromLake} of ${rivers}`)
  })

  it('keep every rule with unusual settings', () => {
    const edits: Partial<ShapingParams>[] = [
      { waterRivers: 1, waterLakes: 1, waterRiverWidth: 2.5 },
      { waterRivers: 0, waterLakes: 0, waterRiverWidth: 0.5 },
      { worldHeight: 3000 },
      { worldHeight: 50 },
      { erosionIterations: 12, softenMountains: true, edgeFlatten: 1 },
      { islandMode: true, islandBorderHeight: 0.2, islandRadius: 0.95 },
      { valleyFloor: 0.3, terraceEnabled: true, terraceSteps: 5, terraceStrength: 1 },
    ]
    for (const edit of edits) {
      for (const id of ['sharp-alpine', 'ski-resort']) assertWater(paramsFor(id, edit))
    }
    assertWater(paramsFor('sharp-alpine', {}, 257))
    assertWater(paramsFor('sharp-alpine', {}, 300))
  })

  it('are the same every time, and different settings change them', () => {
    const params = paramsFor('broad-rolling')
    const map = generateHeightmap(params)
    assert.deepEqual(generateHeightmap(params), map)
    const more = generateHeightmap({ ...params, waterRivers: 1 }).water
    const wider = generateHeightmap({ ...params, waterRiverWidth: 2 }).water
    const lakes = generateHeightmap({ ...params, waterLakes: 1 }).water
    assert.ok(map.water && more && wider && lakes)
    assert.ok(more.rivers.length > map.water.rivers.length)
    assert.ok(wider.rivers[0].points[0].width > map.water.rivers[0].points[0].width)
    assert.ok(lakes.lakes.length > map.water.lakes.length)
  })

  it('leave maps that are too small alone', () => {
    const map = generateHeightmap(paramsFor('sharp-alpine', {}, 65))
    assert.deepEqual([map.water?.rivers, map.water?.lakes], [[], []])
    assert.equal(map.water?.cells.some(Boolean), false)
  })

  it('refuse settings out of range', () => {
    const params = paramsFor('sharp-alpine', {}, 65)
    for (const edit of [{ waterRivers: 1.1 }, { waterLakes: -0.1 }, { waterRiverWidth: 0.4 }]) {
      assert.throws(() => generateHeightmap({ ...params, ...edit }), RangeError)
    }
  })
})
