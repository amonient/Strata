import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { describe, it } from 'node:test'
import { buildTerrainParams, TERRAIN_PRESETS } from '../presets.ts'
import type { ShapingParams } from '../presets.ts'
import type { Heightmap, TerrainTile } from '../types/terrain.ts'
import { heightToUint16 } from './exportRaw.ts'
import { generateHeightmap, generateTerrain } from './generateHeightmap.ts'
import type { CentreRecord } from './generateHeightmap.ts'
import { generateGridPreview, PREVIEW_GRID_SAMPLES, PREVIEW_TILE_SAMPLES } from './tilePreview.ts'
import { describeTile, easeHeight, getTilePosition, listTiles, tileFileSuffix } from './tiles.ts'

const EDITS: Record<string, Partial<ShapingParams>> = {
  plain: {},
  erosion: { erosionIterations: 12 },
  soften: { softenMountains: true },
  both: { erosionIterations: 12, softenMountains: true },
  low: { lowestSummit: 0.3 },
  edge: { edgeFlatten: 0.5 },
  big: { mountainSize: 1500, lowestSummit: 0.4 },
  water: { waterEnabled: true, waterRivers: 1, waterLakes: 1, erosionIterations: 12 },
}

/** Hashes of terrains made before there were neighbours: preset, edit, resolution, seed. */
const CENTRE_HASHES: [string, string, number, string | number, string][] = [
  ['broad-rolling', 'plain', 257, 'alpine', 'deebbebd5dff7412'],
  ['broad-rolling', 'both', 257, 'alpine', '589906b7565992dd'],
  ['broad-rolling', 'edge', 257, 'alpine', '84eb8792eeba3be7'],
  ['central-island-peak', 'plain', 257, 'alpine', 'caef2186e0dd4438'],
  ['central-island-peak', 'both', 257, 'alpine', '013f9d68fad02bbf'],
  ['central-island-peak', 'edge', 257, 'alpine', '298626d6fd66b2ba'],
  ['fractured-island-crags', 'plain', 257, 'alpine', 'aefbb8c3ff628166'],
  ['fractured-island-crags', 'both', 257, 'alpine', 'f07482788700dc4b'],
  ['fractured-island-crags', 'edge', 257, 'alpine', '44f214d2ffa833e7'],
  ['sharp-alpine', 'plain', 257, 'alpine', 'd8ee1795d384b579'],
  ['sharp-alpine', 'both', 257, 'alpine', '60cc36005ff0b701'],
  ['sharp-alpine', 'edge', 257, 'alpine', '5b3db9771690306e'],
  ['ski-resort', 'plain', 257, 'alpine', 'b64a334f460335d6'],
  ['ski-resort', 'both', 257, 'alpine', '93c7fca2ddd13b96'],
  ['ski-resort', 'low', 513, 7, 'b1a8ff68822450f9'],
  ['ski-resort', 'edge', 257, 'alpine', '226a5417819cffb5'],
  ['ski-resort', 'big', 513, 7, '6689e41af8fab84f'],
  ['stepped-highland', 'plain', 257, 'alpine', '27969bcfc5cd7329'],
  ['stepped-highland', 'both', 257, 'alpine', '60ef8789212cd486'],
  ['stepped-highland', 'edge', 257, 'alpine', '5a9bfd6b368fd353'],
]

function paramsFor(
  id: string,
  edit: Partial<ShapingParams>,
  resolution: number,
  tile?: TerrainTile,
  seed: string | number = 1234,
) {
  const preset = TERRAIN_PRESETS.find((candidate) => candidate.id === id)
  assert.ok(preset)
  // The hashes were made with this height; softening depends on it.
  const shaping = { ...preset.shaping, worldHeight: 1500, skiSlopesEnabled: false, ...edit }
  return buildTerrainParams(shaping, resolution, seed, undefined, tile)
}

/** Tiles next to each other: the centre, and the two columns east of it. */
const BLOCK = listTiles().filter(({ x, y }) => x >= 0 && Math.abs(y) <= 1)

/**
 * Lay tiles out on one map. Fails where two tiles that share a sample, on an
 * edge or a corner, do not give it exactly the same height.
 */
function join(
  id: string,
  edit: Partial<ShapingParams>,
  resolution: number,
  tiles: readonly TerrainTile[] = BLOCK,
): Map<string, Heightmap> {
  const seen = new Map<string, number>()
  const maps = new Map<string, Heightmap>()
  const last = resolution - 1
  let centre: CentreRecord | undefined
  let shared = 0
  for (const tile of tiles) {
    const terrain = generateTerrain(paramsFor(id, edit, resolution, tile), { centre })
    centre = terrain.centre
    const { data } = terrain.heightmap
    maps.set(`${tile.x},${tile.y}`, terrain.heightmap)
    for (let row = 0; row <= last; row++) {
      const step = row === 0 || row === last ? 1 : last
      for (let column = 0; column <= last; column += step) {
        const height = data[row * resolution + column]
        const place = `${tile.x * last + column},${tile.y * last + row}`
        const other = seen.get(place)
        if (other === undefined) {
          seen.set(place, height)
          continue
        }
        shared++
        assert.equal(height, other, `${id} ${describeTile(tile)} at ${place}`)
        assert.equal(heightToUint16(height), heightToUint16(other))
      }
    }
    assert.ok(data.every((height) => height >= 0 && height <= 1))
  }
  assert.ok(shared >= resolution)
  return maps
}

describe('tiles', () => {
  it('names and places neighbours', () => {
    assert.equal(listTiles().length, 25)
    assert.deepEqual(listTiles()[0], { x: -2, y: -2 })
    assert.equal(describeTile({ x: 0, y: 0 }), 'Centre')
    assert.equal(describeTile({ x: 2, y: -1 }), '2 east, 1 north')
    assert.equal(tileFileSuffix({ x: 0, y: 0 }), '')
    assert.equal(tileFileSuffix({ x: -1, y: 2 }), 'tile-w1-s2')
    // Row 0 is north, and Unity's z axis points north.
    assert.deepEqual(getTilePosition({ x: 1, y: -2 }, 4000), { x: 4000, z: 8000 })
    assert.deepEqual(getTilePosition({ x: 0, y: 0 }, 4000), { x: 0, z: 0 })
  })

  it('rejects tiles outside the grid', () => {
    const params = paramsFor('sharp-alpine', {}, 33)
    for (const value of [-3, 3, 0.5, Number.NaN]) {
      assert.throws(() => generateHeightmap({ ...params, tileX: value }), RangeError)
      assert.throws(() => generateHeightmap({ ...params, tileY: value }), RangeError)
    }
    const { tileX: _x, tileY: _y, ...without } = params
    assert.deepEqual(generateHeightmap(without).data, generateHeightmap(params).data)
  })

  it('eases heights smoothly and in order, and leaves the border alone', () => {
    for (const height of [0, 0.3, 0.97, 1]) assert.equal(easeHeight(height, 1, 0.5, -0.1, 1.3), height)
    for (const x of [1.02, 1.1, 1.3, 1.8]) {
      let previous = -1
      for (let height = -0.1; height <= 1.3; height += 0.01) {
        const eased = easeHeight(height, x, 0.5, -0.1, 1.3)
        assert.ok(eased >= previous && eased >= 0 && eased <= 1, `${height} at ${x}: ${eased}`)
        previous = eased
      }
    }
    for (const height of [0.1, 0.9, 0.99]) {
      assert.ok(Math.abs(easeHeight(height, 1.001, 0.5, -0.1, 1.3) - height) < 0.001)
    }
  })
})

describe('the centre terrain', () => {
  it('is exactly what it was before there were neighbours', () => {
    for (const [id, edit, resolution, seed, hash] of CENTRE_HASHES) {
      const { data } = generateHeightmap(paramsFor(id, EDITS[edit], resolution, undefined, seed))
      const actual = createHash('sha256').update(new Uint8Array(data.buffer)).digest('hex')
      assert.equal(actual.slice(0, 16), hash, `${id} ${edit} ${resolution}`)
    }
  })
})

describe('neighbouring terrains', () => {
  for (const { id, shaping } of TERRAIN_PRESETS) {
    it(`share their edges exactly over the whole grid: ${id}`, () => {
      const maps = join(id, {}, 65, listTiles())
      for (const [tile, { data }] of maps) {
        // Taller neighbours are eased down, never cut off flat. Island Mode adds
        // the border height on top, which may reach 1 on the centre as well.
        if (tile !== '0,0' && !shaping.islandMode) assert.ok(data.every((height) => height < 1), `${tile} is cut off`)
      }
      assert.notDeepEqual(maps.get('0,0')?.data, maps.get('1,0')?.data)
    })
  }

  for (const id of ['sharp-alpine', 'stepped-highland', 'ski-resort']) {
    for (const edit of ['erosion', 'soften', 'both', 'edge', 'low', 'big']) {
      it(`share their edges exactly: ${id}, ${edit}`, () => {
        join(id, EDITS[edit], 65)
      })
    }
  }

  it('share the edges of islands with erosion and softening', () => {
    const maps = join('fractured-island-crags', { ...EDITS.both, islandRadius: 1 }, 65)
    assert.notDeepEqual(maps.get('1,0')?.data, maps.get('2,0')?.data)
  })

  it('keep their edges when ski runs are made', () => {
    const tiles = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: -1 }]
    const hub = { id: 'a', kind: 'top', x: 0.5, y: 0.5 } as const
    const maps = join(
      'ski-resort',
      { skiSlopesEnabled: true, mountainSize: 1500, worldHeight: 500, skiManualHubs: [hub] },
      513,
      tiles,
    )
    assert.ok([...maps.values()].some(({ skiSlopes }) => (skiSlopes?.runs.length ?? 0) > 0))
    for (const tile of ['1,0', '1,-1']) {
      // Manual hubs are places on the centre map only.
      assert.ok(maps.get(tile)?.skiSlopes?.hubs.every(({ source }) => source === 'auto'))
    }
  })

  for (const edit of ['plain', 'erosion', 'soften', 'both']) {
    for (const id of ['sharp-alpine', 'ski-resort']) {
      it(`meet without a crease: ${id}, ${edit}`, () => {
        const resolution = 257
        const [west, east] = [1, 2].map(
          (x) => generateHeightmap(paramsFor(id, EDITS[edit], resolution, { x, y: 1 })).data,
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
        const others = [-60, -45, -30, 30, 45, 60].map((off) => bend(resolution - 1 + off))
        const typical = others.reduce((sum, value) => sum + value, 0) / others.length
        assert.ok(seam < typical * 2, `bends ${seam} at the seam, ${typical} elsewhere`)
      })
    }
  }

  it('do not depend on whether the centre was made before', () => {
    for (const edit of ['plain', 'both']) {
      const params = paramsFor('sharp-alpine', EDITS[edit], 65, { x: 1, y: 1 })
      const { centre } = generateTerrain(paramsFor('sharp-alpine', EDITS[edit], 65))
      // As it arrives from a worker.
      const reused = generateTerrain(params, { centre: structuredClone(centre) })
      assert.deepEqual(reused.heightmap.data, generateHeightmap(params).data)
    }
  })
})

describe('grid preview', () => {
  it('shows the terrains at a small size', () => {
    for (const id of ['sharp-alpine', 'ski-resort', 'central-island-peak']) {
      const resolution = 1025
      const preview = generateGridPreview(paramsFor(id, EDITS.both, resolution))
      assert.equal(preview.width, PREVIEW_GRID_SAMPLES)
      assert.equal(preview.data.length, PREVIEW_GRID_SAMPLES ** 2)
      const tile = { x: 1, y: -1 }
      const { data } = generateHeightmap(paramsFor(id, {}, resolution, tile))
      const size = PREVIEW_TILE_SAMPLES - 1
      let off = 0
      for (let row = 0; row <= size; row++) {
        for (let column = 0; column <= size; column++) {
          const small =
            preview.data[((tile.y + 2) * size + row) * PREVIEW_GRID_SAMPLES + (tile.x + 2) * size + column]
          const full =
            data[Math.round((row / size) * 1024) * resolution + Math.round((column / size) * 1024)]
          off += Math.abs(small - full)
        }
      }
      assert.ok(off / (size + 1) ** 2 < 0.03, `${id} is off by ${off / (size + 1) ** 2}`)
    }
  })
})

describe('neighbours with water', () => {
  it('meet exactly, because rivers and lakes stay off the edges', () => {
    for (const id of ['broad-rolling', 'central-island-peak', 'ski-resort']) {
      for (const { water } of join(id, EDITS.water, 257).values()) {
        assert.ok(water && water.rivers.length + water.lakes.length > 0)
      }
    }
  })
})
