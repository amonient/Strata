import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildTerrainParams, TERRAIN_PRESETS } from '../presets.ts'
import type { Heightmap, SkiSlopesData, TerrainParams } from '../types/terrain.ts'
import { encodeRawHeightmap } from './exportRaw.ts'
import { createSkiDataDocument, hasSkiData } from './exportSkiData.ts'
import type { SkiDataForest } from './exportSkiData.ts'
import { blendForest, FOREST_OVERLAY_RGB } from './forestOverlay.ts'
import { DEFAULT_FOREST, FOREST_RANGES, measureForestGround, placeForests } from './forests.ts'
import type { ForestMap, ForestSettings } from './forests.ts'
import { generateHeightmap } from './generateHeightmap.ts'

const EVERYWHERE: ForestSettings = {
  enabled: true,
  cover: 1,
  maxSlope: 60,
  treeLine: 1,
  pisteClearance: 0,
}

function presetParams(id: string, resolution: number, changes: Partial<TerrainParams> = {}) {
  const preset = TERRAIN_PRESETS.find((candidate) => candidate.id === id)
  assert.ok(preset)
  return { ...buildTerrainParams(preset.shaping, resolution, 1234), worldHeight: 1500, ...changes }
}

function groundOf(heightmap: Heightmap, params: TerrainParams) {
  return measureForestGround(heightmap, {
    worldHeight: params.worldHeight,
    islandBorderHeight: params.islandMode ? params.islandBorderHeight : null,
    seed: params.seed,
    tile: { x: params.tileX ?? 0, y: params.tileY ?? 0 },
  })
}

function makeHeightmap(
  resolution: number,
  heightAt: (column: number, row: number) => number,
  skiSlopes?: SkiSlopesData,
): Heightmap {
  const data = Float32Array.from({ length: resolution * resolution }, (_, i) =>
    heightAt(i % resolution, Math.floor(i / resolution)),
  )
  return { data, width: resolution, height: resolution, skiSlopes }
}

const countCells = ({ cells }: ForestMap) => cells.reduce((sum, cell) => sum + cell, 0)
const contains = (large: ForestMap, small: ForestMap) =>
  small.cells.every((cell, i) => cell === 0 || large.cells[i] === 1)

const resortParams = presetParams('ski-resort', 1025)
const resort = generateHeightmap(resortParams)
const resortGround = groundOf(resort, resortParams)

/** Slope of every terrain triangle in degrees, read from the .raw file itself. */
function steepestInForest(heightmap: Heightmap, forest: ForestMap, size: number, height: number) {
  const resolution = heightmap.width
  // Unity keeps these heights in 32,766 steps.
  const raw = new Uint16Array(encodeRawHeightmap(heightmap, { flipY: false })).map((value) =>
    Math.round((value / 65535) * 32766),
  )
  const spacing = size / (resolution - 1)
  let steepest = 0
  const elevation = (column: number, row: number) =>
    (raw[row * resolution + column] / 32766) * height
  for (let row = 0; row < resolution - 1; row++) {
    for (let column = 0; column < resolution - 1; column++) {
      const x = Math.floor(((column + 0.5) * spacing) / forest.cellSize)
      const y = Math.floor(((row + 0.5) * spacing) / forest.cellSize)
      if (forest.cells[y * forest.columns + x] === 0) continue
      const corners = [0, 1].map((r) => [0, 1].map((c) => elevation(column + c, row + r)))
      for (const r of [0, 1]) {
        for (const c of [0, 1]) {
          const rise = Math.hypot(corners[r][1] - corners[r][0], corners[1][c] - corners[0][c])
          steepest = Math.max(steepest, (Math.atan(rise / spacing) * 180) / Math.PI)
        }
      }
    }
  }
  return steepest
}

describe('forest ground rules', () => {
  it('never puts forest on ground steeper than the limit', () => {
    for (const id of ['sharp-alpine', 'fractured-island-crags', 'ski-resort']) {
      const params = presetParams(id, 513, { skiSlopesEnabled: false })
      const heightmap = generateHeightmap(params)
      const ground = groundOf(heightmap, params)
      for (const maxSlope of [20, 55]) {
        const forest = placeForests(ground, { ...EVERYWHERE, maxSlope })
        assert.ok(forest.share > 0.02, `${id} at ${maxSlope} degrees has no forest`)
        const steepest = steepestInForest(heightmap, forest, 2000, params.worldHeight)
        assert.ok(steepest <= maxSlope, `${id}: ${steepest} above ${maxSlope}`)
      }
    }
  })

  it('takes slopes from the real terrain height', () => {
    // 1 pixel is 3.90625 m, so a rise of 3.90625 m between pixels is 45 degrees.
    const map = makeHeightmap(513, (column) => (column * 3.90625) / 4000)
    const at = (worldHeight: number, maxSlope: number) =>
      placeForests(
        measureForestGround(map, { worldHeight, islandBorderHeight: null, seed: 1 }),
        { ...EVERYWHERE, maxSlope },
      ).share
    assert.equal(at(4000, 47), 1)
    assert.equal(at(4000, 44), 0)
    assert.equal(at(2000, 44), 1)
  })

  it('stops at the tree line and thins out below it', () => {
    const settings = { ...DEFAULT_FOREST, treeLine: 0.5 }
    const { cells, columns } = placeForests(resortGround, settings)
    const cover = (from: number, to: number) => {
      let [forest, all] = [0, 0]
      for (let i = 0; i < cells.length; i++) {
        if (resortGround.height[i] < from || resortGround.height[i] >= to) continue
        all++
        forest += cells[i]
      }
      return forest / all
    }
    assert.equal(cover(0.5, 1.1), 0)
    assert.ok(cover(0.45, 0.5) < cover(0.2, 0.4) / 2)
    assert.ok(cover(0.45, 0.5) > 0)
    assert.equal(columns, 512)
    const without = placeForests(resortGround, { ...EVERYWHERE, treeLine: 1 })
    assert.ok(without.cells.some((cell, i) => cell === 1 && resortGround.height[i] > 0.8))
  })

  it('leaves the flat land around an island open', () => {
    const params = presetParams('central-island-peak', 513, { islandBorderHeight: 0.1 })
    const heightmap = generateHeightmap(params)
    const { cells, columns, share } = placeForests(groundOf(heightmap, params), EVERYWHERE)
    const border = Math.fround(0.1)
    assert.ok(share > 0.05)
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] === 0) continue
      const corner = (Math.floor(i / columns) * 513 + (i % columns)) * 2
      assert.notEqual(heightmap.data[corner], border)
    }
    assert.ok(cells.subarray(0, columns).every((cell) => cell === 0))
  })
})

describe('forests and ski runs', () => {
  /** Metres from a point to the nearest piste edge, sampled every half metre. */
  function gapToPistes(x: number, y: number): number {
    let gap = Infinity
    for (const { points, widths } of resort.skiSlopes?.runs ?? []) {
      for (let i = 1; i < points.length; i++) {
        const [a, b] = [points[i - 1], points[i]]
        if (Math.abs(a.x * 4000 - x) > 120 || Math.abs(a.y * 4000 - y) > 120) continue
        for (let t = 0; t <= 1; t += 0.125) {
          const distance = Math.hypot(
            (a.x + (b.x - a.x) * t) * 4000 - x,
            (a.y + (b.y - a.y) * t) * 4000 - y,
          )
          gap = Math.min(gap, distance - (widths[i - 1] + (widths[i] - widths[i - 1]) * t) / 2)
        }
      }
    }
    return gap
  }

  it('keeps every part of a forest cell off the pistes', () => {
    assert.ok((resort.skiSlopes?.runs.length ?? 0) >= 5)
    for (const pisteClearance of [0, 10, 50]) {
      const forest = placeForests(resortGround, { ...EVERYWHERE, pisteClearance })
      const { cells, columns, cellSize } = forest
      let closest = Infinity
      for (let i = 0; i < cells.length; i++) {
        if (cells[i] === 0 || resortGround.clearance[i] > pisteClearance + 30) continue
        const [column, row] = [i % columns, Math.floor(i / columns)]
        for (const [cx, cy] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]]) {
          const gap = gapToPistes((column + cx) * cellSize, (row + cy) * cellSize)
          closest = Math.min(closest, gap)
        }
      }
      assert.ok(closest >= pisteClearance - 1e-3, `${closest} m from a piste`)
      // The gap follows from the setting, not from needless extra space.
      assert.ok(closest < pisteClearance + 3, `${closest} m from the nearest piste`)
    }
  })

  it('clears lift hubs', () => {
    const { cells, columns, cellSize } = placeForests(resortGround, EVERYWHERE)
    for (const hub of resort.skiSlopes?.hubs ?? []) {
      for (let i = 0; i < cells.length; i++) {
        if (cells[i] === 0) continue
        const x = ((i % columns) + 0.5) * cellSize - hub.x * 4000
        const y = (Math.floor(i / columns) + 0.5) * cellSize - hub.y * 4000
        assert.ok(Math.hypot(x, y) > 30)
      }
    }
  })

  it('lets pistes cut through a forest', () => {
    const { cells, columns, cellSize } = placeForests(resortGround, DEFAULT_FOREST)
    const isForest = (x: number, y: number) => {
      const [column, row] = [Math.floor(x / cellSize), Math.floor(y / cellSize)]
      return column >= 0 && row >= 0 && column < columns && row < columns
        ? cells[row * columns + column] === 1
        : false
    }
    let through = 0
    for (const { points, widths } of resort.skiSlopes?.runs ?? []) {
      for (let i = 1; i < points.length; i++) {
        const [a, b] = [points[i - 1], points[i]]
        const [dx, dy] = [b.x - a.x, b.y - a.y]
        const away = (widths[i] / 2 + 30) / Math.hypot(dx, dy)
        const [x, y] = [b.x * 4000, b.y * 4000]
        const [sideX, sideY] = [-dy * away, dx * away]
        if (isForest(x + sideX, y + sideY) && isForest(x - sideX, y - sideY)) through++
      }
    }
    assert.ok(through > 50, `${through} points with forest on both sides`)
  })
})

describe('forest patches', () => {
  it('only gain ground with more cover, and match the chosen share', () => {
    const flat = measureForestGround(makeHeightmap(2049, () => 0.2), {
      worldHeight: 1500,
      islandBorderHeight: null,
      seed: 7,
    })
    let previous = placeForests(flat, { ...DEFAULT_FOREST, cover: 0.05 })
    for (const cover of [0.2, 0.4, 0.6, 0.8, 1]) {
      const next = placeForests(flat, { ...DEFAULT_FOREST, cover })
      assert.ok(contains(next, previous))
      assert.ok(Math.abs(next.share - cover) < 0.08, `${next.share} for ${cover}`)
      previous = next
    }
    assert.equal(previous.share, 1)
  })

  it('are at least 2,500 square metres unless they touch the map edge', () => {
    const { cells, columns, cellSize } = placeForests(resortGround, DEFAULT_FOREST)
    const seen = new Set<number>()
    for (let start = 0; start < cells.length; start++) {
      if (cells[start] === 0 || seen.has(start)) continue
      const patch = [start]
      seen.add(start)
      let onEdge = false
      for (const cell of patch) {
        const [column, row] = [cell % columns, Math.floor(cell / columns)]
        for (const [c, r] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const [x, y] = [column + c, row + r]
          if (x < 0 || y < 0 || x === columns || y === columns) {
            onEdge = true
          } else if (cells[y * columns + x] === 1 && !seen.has(y * columns + x)) {
            seen.add(y * columns + x)
            patch.push(y * columns + x)
          }
        }
      }
      assert.ok(onEdge || patch.length * cellSize ** 2 >= 2500)
    }
  })

  it('are the same every time and differ between seeds', () => {
    const again = placeForests(groundOf(resort, resortParams), DEFAULT_FOREST)
    assert.deepEqual(again, placeForests(resortGround, DEFAULT_FOREST))
    const other = placeForests(
      groundOf(resort, { ...resortParams, seed: 1235 }),
      DEFAULT_FOREST,
    )
    assert.notDeepEqual(other.cells, again.cells)
  })

  it('continue across the edge between neighbours', () => {
    const map = makeHeightmap(1025, () => 0.2)
    const at = (x: number, y: number) =>
      placeForests(
        measureForestGround(map, {
          worldHeight: 1500,
          islandBorderHeight: null,
          seed: 1234,
          tile: { x, y },
        }),
        DEFAULT_FOREST,
      )
    const [centre, east, south] = [at(0, 0), at(1, 0), at(0, 1)]
    const { columns } = centre
    let differentEast = 0
    let differentSouth = 0
    let differentInside = 0
    for (let i = 0; i < columns; i++) {
      const lastColumn = centre.cells[i * columns + columns - 1]
      if (lastColumn !== east.cells[i * columns]) differentEast++
      if (centre.cells[(columns - 1) * columns + i] !== south.cells[i]) differentSouth++
      if (lastColumn !== centre.cells[i * columns + columns - 2]) differentInside++
    }
    // Crossing the edge changes no more than one step inside a map does.
    const allowed = differentInside + columns * 0.05
    assert.ok(differentEast <= allowed, `${differentEast} of ${columns}`)
    assert.ok(differentSouth <= allowed, `${differentSouth} of ${columns}`)
  })

  it('work at every size and refuse settings out of range', () => {
    for (const [resolution, columns] of [[33, 16], [257, 128], [1025, 512], [2049, 1024]]) {
      const ground = measureForestGround(makeHeightmap(resolution, () => 0.1), {
        worldHeight: 1500,
        islandBorderHeight: null,
        seed: 1,
      })
      assert.equal(ground.columns, columns)
      assert.equal(countCells(placeForests(ground, EVERYWHERE)), columns ** 2)
    }
    for (const key of Object.keys(FOREST_RANGES) as (keyof typeof FOREST_RANGES)[]) {
      for (const value of [FOREST_RANGES[key][0] - 1, FOREST_RANGES[key][1] + 1, NaN]) {
        assert.throws(
          () => placeForests(resortGround, { ...DEFAULT_FOREST, [key]: value }),
          RangeError,
        )
      }
    }
  })

  it('leave the terrain as it was', () => {
    const before = resort.data.slice()
    placeForests(groundOf(resort, resortParams), DEFAULT_FOREST)
    assert.deepEqual(resort.data, before)
  })
})

describe('forest export', () => {
  /** Unpack as the Unity script does: from the south-west, east first. */
  function unpack({ columns, rows, runs }: SkiDataForest): Uint8Array {
    const cells = new Uint8Array(columns * rows)
    let cell = 0
    runs.forEach((length, i) => {
      cells.fill(i % 2, cell, cell + length)
      cell += length
    })
    assert.equal(cell, cells.length)
    return cells
  }

  it('unpacks to the same cells with the first row in the south', () => {
    const forest = placeForests(resortGround, DEFAULT_FOREST)
    const document = createSkiDataDocument(resort, 1500, forest)
    assert.ok(document.forest)
    const { cellSize, columns, rows } = document.forest
    assert.deepEqual([cellSize, columns, rows], [7.8125, 512, 512])
    assert.equal(columns * cellSize, document.terrain.width)
    const unpacked = unpack(document.forest)
    for (let row = 0; row < rows; row++) {
      assert.deepEqual(
        unpacked.subarray(row * columns, (row + 1) * columns),
        forest.cells.subarray((rows - 1 - row) * columns, (rows - row) * columns),
      )
    }
  })

  it('starts with an open stretch, even an empty one', () => {
    const forest: ForestMap = {
      cells: Uint8Array.from([0, 0, 1, 0]),
      columns: 2,
      cellSize: 60,
      share: 0.25,
    }
    const document = createSkiDataDocument(makeHeightmap(33, () => 0.5), 1500, forest)
    assert.deepEqual(document.forest, { cellSize: 60, columns: 2, rows: 2, runs: [0, 1, 3] })
    assert.deepEqual([document.hubs, document.runs], [[], []])
  })

  it('leaves files without forests as they were', () => {
    const plain = JSON.stringify(createSkiDataDocument(resort, 1500))
    const empty = { ...placeForests(resortGround, DEFAULT_FOREST), share: 0 }
    assert.equal(JSON.stringify(createSkiDataDocument(resort, 1500, null)), plain)
    assert.equal(JSON.stringify(createSkiDataDocument(resort, 1500, empty)), plain)
    assert.ok(!plain.includes('forest'))
    assert.equal(hasSkiData(makeHeightmap(33, () => 0.5), empty), false)
    assert.equal(hasSkiData(null, empty), false)
  })
})

describe('forest preview', () => {
  it('tints forest pixels only', () => {
    const forest = { cells: Uint8Array.from([1, 0, 0, 0]), columns: 2, cellSize: 1, share: 0.25 }
    const pixels = new Uint8ClampedArray(2 * 2 * 4).fill(200)
    blendForest(pixels, 2, 2, forest)
    for (const channel of [0, 1, 2]) {
      assert.ok(pixels[channel] < 200 && pixels[channel] > FOREST_OVERLAY_RGB[channel])
    }
    assert.ok(pixels.subarray(3).every((value) => value === 200))
  })
})

describe('forests beside water', () => {
  it('stay at least 5 m away from every river, lake and sea', () => {
    for (const [id, resolution] of [['ski-resort', 1025], ['fractured-island-crags', 513]] as const) {
      const params = presetParams(id, resolution, { waterEnabled: true, waterRivers: 1 })
      const heightmap = generateHeightmap(params)
      const { water, data } = heightmap
      assert.ok(water)
      const forest = placeForests(groundOf(heightmap, params), EVERYWHERE)
      assert.ok(forest.share > 0.05)
      const { cells, columns, cellSize } = forest
      const spacing = (columns * cellSize) / (resolution - 1)
      /** Fail if any forest cell reaches within `distance` metres of a place. */
      const assertClear = (x: number, y: number, distance: number) => {
        const from = (value: number) => Math.max(0, Math.floor((value - distance) / cellSize))
        const to = (value: number) =>
          Math.min(columns - 1, Math.floor((value + distance) / cellSize))
        for (let row = from(y); row <= to(y); row++) {
          for (let column = from(x); column <= to(x); column++) {
            if (cells[row * columns + column] === 0) continue
            const dx = Math.max(column * cellSize - x, 0, x - (column + 1) * cellSize)
            const dy = Math.max(row * cellSize - y, 0, y - (row + 1) * cellSize)
            const gap = Math.hypot(dx, dy)
            assert.ok(gap >= distance - 1e-6, `${id}: forest ${gap} m from water at ${x}, ${y}`)
          }
        }
      }
      const samples = (resolution - 1) / water.columns
      for (let i = 0; i < data.length; i++) {
        const row = Math.floor(i / resolution)
        const column = i % resolution
        const place = (index: number) => Math.min(water.columns - 1, Math.floor(index / samples))
        const lake = water.lakes[water.cells[place(row) * water.columns + place(column)] - 1]
        if (data[i] === water.seaLevel || (lake !== undefined && data[i] < lake.level)) {
          assertClear(column * spacing, row * spacing, 5)
        }
      }
      const size = columns * cellSize
      for (const { points } of water.rivers) {
        for (const { x, y, width } of points) assertClear(x * size, y * size, width / 2 + 5)
      }
    }
  })
})
