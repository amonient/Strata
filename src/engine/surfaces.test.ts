import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildTerrainParams, TERRAIN_PRESETS } from '../presets.ts'
import type { Heightmap, SkiSlopesData, WaterData } from '../types/terrain.ts'
import { generateHeightmap } from './generateHeightmap.ts'
import { blendSurfaces, createSurfacePaint, SURFACE_COLORS } from './surfaceOverlay.ts'
import {
  DEFAULT_SURFACES,
  getSurfaceColumns,
  measureSurfaceGround,
  placeSurfaces,
  SURFACE_RANGES,
  SURFACES,
} from './surfaces.ts'
import type { Surface, SurfaceMap, SurfaceSettings } from './surfaces.ts'

/** A map of 400 m with 128 points along an edge, so about 3.1 m apart. */
const RESOLUTION = 129
const SPACING = 400 / 128
const CRISP: SurfaceSettings = { ...DEFAULT_SURFACES, enabled: true, softness: 0 }

function makeHeightmap(heightAt: (column: number, row: number) => number): Heightmap {
  const data = Float32Array.from({ length: RESOLUTION * RESOLUTION }, (_, i) =>
    heightAt(i % RESOLUTION, Math.floor(i / RESOLUTION)),
  )
  return { data, width: RESOLUTION, height: RESOLUTION }
}

const flat = (height: number) => makeHeightmap(() => height)
/** Rises evenly to the east, at this angle when the terrain is 1000 m high. */
const ramp = (degrees: number) =>
  makeHeightmap((column) => (column * SPACING * Math.tan((degrees * Math.PI) / 180)) / 1000)

function place(heightmap: Heightmap, settings: SurfaceSettings, worldHeight = 1000): SurfaceMap {
  return placeSurfaces(measureSurfaceGround(heightmap, { worldHeight, seed: 1 }), settings)
}

function weight({ columns, weights }: SurfaceMap, surface: Surface, column: number, row: number) {
  return weights[(row * columns + column) * SURFACES.length + SURFACES.indexOf(surface)] / 255
}

/** Along the middle from west to east, 40 m wide and 30 m at its end. */
const skiSlopes: SkiSlopesData = {
  hubs: [],
  topHubs: [],
  bottomHubs: [],
  runs: [
    {
      id: 'run-1',
      topHubId: 'top-1',
      bottomHubId: 'bottom-1',
      difficulty: 'easy',
      points: [
        { x: 0.25, y: 0.5 },
        { x: 0.75, y: 0.5 },
      ],
      width: 40,
      widths: [40, 30],
      length: 200,
      drop: 0,
      averageSlope: 0,
      maxSlope: 0,
    },
  ],
}

/** A river 20 m wide on the same line, and a lake in one cell of 4 samples. */
const water: WaterData = {
  rivers: [
    {
      id: 'river-1',
      end: 'lake',
      endId: 'lake-1',
      points: [
        { x: 0.25, y: 0.5, width: 20, level: 0.2 },
        { x: 0.75, y: 0.5, width: 20, level: 0.2 },
      ],
    },
  ],
  lakes: [{ id: 'lake-1', x: 0.14, y: 0.14, level: 0.25, area: 156 }],
  cells: Uint16Array.from({ length: 32 * 32 }, (_, i) => (i === 4 * 32 + 4 ? 1 : 0)),
  columns: 32,
  cellSize: 12.5,
  seaLevel: null,
}

describe('ground surfaces', () => {
  it('has a power of two points along an edge', () => {
    assert.deepEqual(
      [33, 1025, 2049, 4097].map((resolution) => getSurfaceColumns(resolution)),
      [32, 1024, 2048, 2048],
    )
    assert.equal(getSurfaceColumns(4097, 1024), 1024)
  })

  it('puts rock, scree and grass by slope', () => {
    const noSnow = { ...CRISP, snowLine: 1 }
    for (const [degrees, surface] of [
      [45, 'rock'],
      [36, 'scree'],
      [20, 'grass'],
    ] as const) {
      const map = place(ramp(degrees), noSnow)
      // The first and last points only know the slope on one side.
      for (const column of [0, 64, 127]) assert.equal(weight(map, surface, column, 64), 1)
    }
  })

  it('leaves out scree when it would start above rock', () => {
    const map = place(ramp(50), { ...CRISP, snowLine: 1, rockFrom: 55, screeFrom: 60, softness: 1 })
    assert.equal(map.shares.scree, 0)
  })

  it('covers everything but rock at a snow line of 0, also with soft edges', () => {
    assert.equal(place(flat(0), { ...CRISP, softness: 1, snowLine: 0 }).shares.snow, 1)
    assert.equal(weight(place(ramp(45), { ...CRISP, snowLine: 0 }), 'rock', 64, 64), 1)
  })

  it('has no snow at a snow line of 1, also with soft edges', () => {
    assert.equal(place(flat(1), { ...CRISP, softness: 1, snowLine: 1 }).shares.snow, 0)
  })

  it('puts snow above the snow line', () => {
    assert.equal(place(flat(0.7), CRISP).shares.snow, 1)
    assert.equal(place(flat(0.5), CRISP).shares.snow, 0)
  })

  it('follows the real width of a run', () => {
    const map = place({ ...flat(0.2), skiSlopes }, CRISP)
    assert.equal(weight(map, 'piste', 34, 64), 1)
    // About 17 m off the middle, where the run is 20 m and then 15 m to a side.
    assert.equal(weight(map, 'piste', 34, 69), 1)
    assert.equal(weight(map, 'piste', 93, 69), 0)
  })

  it('puts shore on water and 5 m beside it, above every other surface', () => {
    const map = place({ ...flat(0.2), skiSlopes, water }, { ...CRISP, snowLine: 0 })
    assert.equal(weight(map, 'shore', 64, 64), 1)
    // About 14 m off the middle, and then about 20 m.
    assert.equal(weight(map, 'shore', 64, 68), 1)
    assert.equal(weight(map, 'shore', 64, 70), 0)
    assert.equal(weight(map, 'shore', 18, 18), 1)
    // One point and then several beyond the lake, which ends at sample 20.
    assert.equal(weight(map, 'shore', 21, 18), 1)
    assert.equal(weight(map, 'shore', 24, 18), 0)
  })

  it('puts shore on the sea floor', () => {
    const island = makeHeightmap((column) => (column < 64 ? 0.1 : 0.2))
    const sea = { ...water, rivers: [], lakes: [], cells: new Uint16Array(32 * 32), seaLevel: Math.fround(0.1) }
    const map = place({ ...island, water: sea }, CRISP)
    assert.equal(weight(map, 'shore', 10, 64), 1)
    assert.equal(weight(map, 'shore', 100, 64), 0)
  })

  it('keeps beds fully shore however soft the edges are', () => {
    const seaLevel = Math.fround(0.1)
    const island = makeHeightmap((column) => (column < 20 ? 0.1 : 0.2))
    for (const softness of [0.3, 0.75, 1]) {
      const map = place({ ...island, water: { ...water, seaLevel } }, { ...CRISP, softness })
      assert.equal(weight(map, 'shore', 10, 100), 1, `sea at ${softness}`)
      assert.equal(weight(map, 'shore', 64, 63), 1, `river at ${softness}`)
      assert.equal(weight(map, 'shore', 100, 100), 0, `land at ${softness}`)
    }
    const lake = place({ ...flat(0.2), water }, { ...CRISP, softness: 1 })
    assert.equal(weight(lake, 'shore', 18, 18), 1)
  })

  it('has no piste or shore without runs and water', () => {
    const { shares } = place(flat(0.2), CRISP)
    assert.deepEqual([shares.piste, shares.shore, shares.grass], [0, 0, 1])
  })

  it('follows the height of the terrain', () => {
    // 45 degrees at 1000 m are about 27 degrees at 500 m.
    const noSnow = { ...CRISP, snowLine: 1 }
    assert.equal(place(ramp(45), noSnow, 1000).shares.rock, 1)
    assert.equal(place(ramp(45), noSnow, 500).shares.rock, 0)
  })

  it('adds up to 255 at every point', () => {
    const preset = TERRAIN_PRESETS.find(({ id }) => id === 'ski-resort')
    assert.ok(preset)
    for (const resolution of [33, 513]) {
      const heightmap = generateHeightmap({
        ...buildTerrainParams(preset.shaping, resolution, 1234),
        waterEnabled: true,
      })
      const ground = measureSurfaceGround(heightmap, { worldHeight: 600, seed: 1234 })
      for (const softness of [0, 0.3, 1]) {
        const { weights, shares } = placeSurfaces(ground, { ...CRISP, softness })
        let wrong = 0
        for (let at = 0; at < weights.length; at += SURFACES.length) {
          let sum = 0
          for (let s = 0; s < SURFACES.length; s++) sum += weights[at + s]
          if (sum !== 255) wrong++
        }
        assert.equal(wrong, 0)
        const total = Object.values(shares).reduce((sum, share) => sum + share, 0)
        assert.ok(Math.abs(total - 1) < 1e-6)
      }
    }
  })

  it('meets the snow line of the next terrain', () => {
    // Gentle hills that run on across the border, so that only snow and grass matter.
    const hills = (first: number) =>
      makeHeightmap((column, row) => 0.6 + 0.08 * Math.sin((column + first) / 20 + row / 9))
    const settings = { ...CRISP, softness: 0.3 }
    const [west, east] = [0, 1].map((x) =>
      placeSurfaces(
        measureSurfaceGround(hills(x * 128), { worldHeight: 100, seed: 1, tile: { x, y: 0 } }),
        settings,
      ),
    )
    const rows = Array.from({ length: 128 }, (_, row) => row)
    const edge = rows.map((row) => weight(west, 'snow', 127, row))
    assert.deepEqual(edge, rows.map((row) => weight(east, 'snow', 0, row)))
    assert.ok(new Set(edge).size > 5)
  })

  it('changes nothing and repeats exactly', () => {
    const heightmap = { ...ramp(30), skiSlopes, water }
    const before = heightmap.data.slice()
    const first = place(heightmap, CRISP)
    assert.deepEqual(place(heightmap, CRISP).weights, first.weights)
    assert.deepEqual(heightmap.data, before)
  })

  it('refuses settings out of range', () => {
    const ground = measureSurfaceGround(flat(0), { worldHeight: 1000, seed: 1 })
    for (const key of Object.keys(SURFACE_RANGES) as (keyof typeof SURFACE_RANGES)[]) {
      const [min, max] = SURFACE_RANGES[key]
      for (const value of [min - 0.01, max + 0.01, NaN]) {
        assert.throws(() => placeSurfaces(ground, { ...CRISP, [key]: value }), RangeError)
      }
    }
    assert.throws(() => place(flat(0), CRISP, 0), RangeError)
  })
})

describe('surface colors', () => {
  /** Two by two points that all have these weights. */
  const paintOf = (weights: number[]) =>
    createSurfacePaint({
      columns: 2,
      weights: Uint8Array.from([...weights, ...weights, ...weights, ...weights]),
      shares: { shore: 0, piste: 0, rock: 0, snow: 0, scree: 0, grass: 0 },
    })
  const near = (actual: ArrayLike<number>, expected: readonly number[]) => {
    for (let i = 0; i < expected.length; i++) {
      assert.ok(Math.abs(actual[i] - expected[i]) <= 1, `${actual[i]} is not ${expected[i]}`)
    }
  }

  it('paint a surface in its color and keep shadows', () => {
    const pixels = Uint8ClampedArray.from([230, 230, 230, 255, 115, 115, 115, 255])
    blendSurfaces(pixels, 2, 1, paintOf([0, 0, 255, 0, 0, 0]))
    near(pixels.subarray(0, 4), [...SURFACE_COLORS.rock, 255])
    near(pixels.subarray(4, 8), [...SURFACE_COLORS.rock.map((channel) => channel / 2), 255])
  })

  it('mix by weight', () => {
    const { colors } = paintOf([0, 0, 0, 128, 0, 127])
    near(
      colors,
      SURFACE_COLORS.snow.map((snow, i) => (snow * 128 + SURFACE_COLORS.grass[i] * 127) / 255),
    )
  })

  it('reach the edges of the map', () => {
    const rock = SURFACE_COLORS.rock
    const colors = new Uint8Array(3 * 3 * 3).fill(255)
    colors.set(rock, 0) // north-west
    colors.set(rock, 8 * 3) // south-east
    const pixels = new Uint8ClampedArray(5 * 5 * 4).fill(255)
    blendSurfaces(pixels, 5, 5, { size: 3, colors })
    near(pixels.subarray(0, 3), rock)
    near(pixels.subarray(24 * 4), rock)
    near(pixels.subarray(12 * 4), [255, 255, 255])
  })
})
