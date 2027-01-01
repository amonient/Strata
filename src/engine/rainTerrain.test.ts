import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildTerrainParams, TERRAIN_PRESETS } from '../presets.ts'
import type { ShapingParams } from '../presets.ts'
import type { TerrainParams, TerrainTile } from '../types/terrain.ts'
import { generateHeightmap, generateTerrain } from './generateHeightmap.ts'
import { generateGridPreview, generateThumbnail } from './tilePreview.ts'

const RAIN = { rainEnabled: true, rainStrength: 0.25 }
const CENTRE = { x: 0, y: 0 }
const EAST = { x: 1, y: 0 }
const NORTH_EAST = { x: 1, y: -1 }

function paramsFor(
  id: string,
  resolution: number,
  edit: Partial<ShapingParams> = {},
  tile: TerrainTile = CENTRE,
): TerrainParams {
  const preset = TERRAIN_PRESETS.find((candidate) => candidate.id === id)
  assert.ok(preset)
  return buildTerrainParams(
    { ...preset.shaping, skiSlopesEnabled: false, ...RAIN, ...edit },
    resolution,
    1234,
    undefined,
    tile,
  )
}

const heightsOf = (...args: Parameters<typeof paramsFor>) => generateHeightmap(paramsFor(...args)).data

/** The centre, its eastern neighbour and the one north of that; fails where they do not meet. */
function makeCorner(id: string, resolution: number, edit: Partial<ShapingParams> = {}) {
  const first = generateTerrain(paramsFor(id, resolution, edit))
  const [east, northEast] = [EAST, NORTH_EAST].map(
    (tile) =>
      generateTerrain(paramsFor(id, resolution, edit, tile), { centre: first.centre }).heightmap.data,
  )
  const centre = first.heightmap.data
  const last = resolution - 1
  for (let i = 0; i <= last; i++) {
    assert.equal(centre[i * resolution + last], east[i * resolution], `centre and east at ${i}`)
    assert.equal(northEast[last * resolution + i], east[i], `north-east and east at ${i}`)
  }
  for (const data of [centre, east, northEast]) {
    assert.ok(data.every((height) => height >= 0 && height <= 1))
  }
  return { centre, east, northEast }
}

describe('neighbours with rain', () => {
  const cases: [string, number, Partial<ShapingParams>][] = [
    ['ski-resort', 33, {}],
    ['ski-resort', 513, {}],
    ['sharp-alpine', 513, {}],
    ['sharp-alpine', 129, { erosionIterations: 12 }],
    ['ski-resort', 129, { softenMountains: true, erosionIterations: 12 }],
    ['fractured-island-crags', 129, { islandRadius: 1 }],
  ]
  for (const [id, resolution, edit] of cases) {
    it(`meet exactly: ${id} at ${resolution}, ${JSON.stringify(edit)}`, () => {
      const { centre, east } = makeCorner(id, resolution, edit)
      // The smallest maps can be too gentle for rain to cut, but it must not harm them.
      if (resolution === 33) return
      for (const [tile, data] of [[CENTRE, centre], [EAST, east]] as const) {
        assert.notDeepEqual(data, heightsOf(id, resolution, { ...edit, rainEnabled: false }, tile))
      }
    })
  }

  it('meet without a crease', () => {
    const resolution = 513
    const [west, east] = [1, 2].map((x) =>
      heightsOf('sharp-alpine', resolution, { rainStrength: 0.5 }, { x, y: 1 }),
    )
    const at = (row: number, column: number) =>
      column < resolution
        ? west[row * resolution + column]
        : east[row * resolution + column - resolution + 1]
    /** How sharply the ground bends across a column, on average. */
    const bend = (column: number) => {
      let sum = 0
      for (let row = 0; row < resolution; row++) {
        sum += Math.abs(at(row, column - 1) - 2 * at(row, column) + at(row, column + 1))
      }
      return sum / resolution
    }
    const seam = bend(resolution - 1)
    const beside = (bend(resolution - 2) + bend(resolution)) / 2
    assert.ok(seam < beside * 1.5, `bends ${seam} at the seam, ${beside} beside it`)
  })

  it('do not depend on whether the centre was made before', () => {
    const cases: [string, Partial<ShapingParams>][] = [
      ['sharp-alpine', {}],
      ['sharp-alpine', { erosionIterations: 5 }],
      // The centre's coast must not use up random numbers that the neighbour's coast needs.
      ['central-island-peak', {}],
      ['central-island-peak', { rainEnabled: false }],
    ]
    for (const [id, edit] of cases) {
      const params = paramsFor(id, 129, edit, NORTH_EAST)
      const { centre } = generateTerrain(paramsFor(id, 129, edit))
      const reused = generateTerrain(params, { centre: structuredClone(centre) })
      assert.deepEqual(reused.heightmap.data, generateHeightmap(params).data)
    }
  })
})

describe('rain on a terrain', () => {
  for (const [id, strength] of [['stepped-highland', 0.5], ['broad-rolling', 0.25]] as const) {
    it(`leaves no spikes or pits of one sample where blocks or terrains meet: ${id}`, () => {
      const resolution = 513
      const height = 600
      const width = 2 * resolution - 1
      /** The centre and its eastern neighbour side by side. */
      const pair = (rainEnabled: boolean) => {
        const first = generateTerrain(paramsFor(id, resolution, { rainEnabled, rainStrength: strength }))
        const east = generateTerrain(
          paramsFor(id, resolution, { rainEnabled, rainStrength: strength }, EAST),
          { centre: first.centre },
        )
        const both = new Float32Array(width * resolution)
        for (let row = 0; row < resolution; row++) {
          const from = row * resolution
          both.set(first.heightmap.data.subarray(from, from + resolution), row * width)
          both.set(east.heightmap.data.subarray(from, from + resolution), row * width + resolution - 1)
        }
        return both
      }
      const [dry, wet] = [pair(false), pair(true)]
      const around = [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1]
      /** Metres that a sample lies above all its neighbours, or below all of them. */
      const beyond = (data: Float32Array, i: number) => {
        const others = around.map((offset) => data[i + offset])
        return [data[i] - Math.max(...others), Math.min(...others) - data[i]].map((m) => m * height)
      }
      let worst = 0
      for (let row = 1; row < resolution - 1; row++) {
        for (let column = 1; column < width - 1; column++) {
          const i = row * width + column
          const before = beyond(dry, i)
          beyond(wet, i).forEach((metres, side) => {
            worst = Math.max(worst, metres - Math.max(0, before[side]))
          })
        }
      }
      assert.ok(worst <= 1, `${worst} m beyond all neighbours`)
    })
  }

  it('depends on the real height of the mountains', () => {
    assert.notDeepEqual(
      heightsOf('sharp-alpine', 129, { worldHeight: 600 }),
      heightsOf('sharp-alpine', 129, { worldHeight: 1500 }),
    )
  })

  it('has settings that do nothing while it is off', () => {
    assert.deepEqual(
      heightsOf('sharp-alpine', 65, { rainEnabled: false, rainStrength: 1, rainUnevenness: 0 }),
      heightsOf('sharp-alpine', 65, { rainEnabled: false }),
    )
  })

  it('leaves the flat land around an island flat', () => {
    const border = Math.fround(0.1)
    const data = heightsOf('central-island-peak', 129, { islandBorderHeight: 0.1 })
    for (let i = 0; i < 129; i++) {
      for (const index of [i, 128 * 129 + i, i * 129, i * 129 + 128]) assert.equal(data[index], border)
    }
  })

  it('is left out of the small pictures', () => {
    const wet = paramsFor('sharp-alpine', 513)
    const dry = { ...wet, rainEnabled: false }
    assert.deepEqual(generateGridPreview(wet).data, generateGridPreview(dry).data)
    assert.deepEqual(generateThumbnail(wet).data, generateThumbnail(dry).data)
  })
})
