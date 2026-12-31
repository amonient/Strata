import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { describe, it } from 'node:test'
import { buildTerrainParams, TERRAIN_PRESETS } from '../presets.ts'
import { generateHeightmap } from './generateHeightmap.ts'
import { createMountainLayout } from './mountainLayout.ts'
import { measureSummits, measureTerrain, TARGET_WORLD_HEIGHT, TERRAIN_RULES } from './skiMeasure.ts'
import { getMapSizeMeters } from './worldScale.ts'

const skiResort = TERRAIN_PRESETS.find((preset) => preset.id === 'ski-resort')
assert.ok(skiResort)
const terrainOnly = {
  ...skiResort.shaping,
  worldHeight: TARGET_WORLD_HEIGHT,
  skiSlopesEnabled: false,
}

describe('mountain layout', () => {
  it('is deterministic, seed dependent, and continuous', () => {
    const first = createMountainLayout(1)
    const again = createMountainLayout(1)
    const other = createMountainLayout(2)
    let differs = false
    for (let i = 0; i < 400; i++) {
      const x = (i % 20) * 0.21
      const y = Math.floor(i / 20) * 0.21
      const value = first(x, y)
      assert.ok(Number.isFinite(value) && value >= 0)
      assert.equal(again(x, y), value)
      assert.ok(Math.abs(first(x + 1e-4, y) - value) < 0.01, `jump at ${x}, ${y}`)
      differs ||= other(x, y) !== value
    }
    assert.ok(differs)
  })
})

describe('Ski Resort terrain', () => {
  it('meets the slope figures for the reference seeds on a 4 km map', () => {
    for (const seed of [1, 42, 1234]) {
      const params = buildTerrainParams(terrainOnly, 1025, seed)
      const { data } = generateHeightmap(params)
      const terrain = measureTerrain({
        data,
        resolution: 1025,
        size: getMapSizeMeters(1025),
        heightScale: params.worldHeight,
      })
      const label = `seed ${seed}: ${JSON.stringify(terrain)}`
      assert.ok(terrain.summit >= TERRAIN_RULES.minSummit, label)
      assert.ok(terrain.medianSlope >= TERRAIN_RULES.minMedianSlope, label)
      assert.ok(terrain.medianSlope <= TERRAIN_RULES.maxMedianSlope, label)
      assert.ok(terrain.steepShare <= TERRAIN_RULES.maxSteepShare, label)
    }
  })

  it('lowers the relief on maps smaller than one mountain', () => {
    const peak = (resolution: number) =>
      generateHeightmap(buildTerrainParams(terrainOnly, resolution, 1)).data.reduce(
        (highest, height) => Math.max(highest, height),
      )
    assert.equal(peak(129), Math.fround(400 / 4000))
    assert.equal(peak(1025), 1)
  })

  it('rejects mountain sizes outside its range but allows 0 for off', () => {
    const params = buildTerrainParams(terrainOnly, 33, 1)
    assert.doesNotThrow(() => generateHeightmap({ ...params, mountainSize: 0 }))
    for (const mountainSize of [-1, 999, 16001, Number.NaN]) {
      assert.throws(() => generateHeightmap({ ...params, mountainSize }), RangeError)
    }
  })
})

describe('summit height range', () => {
  /** Heights of clear summits well inside an 8 km map, in metres, tallest first. */
  function summitHeights(seed: number, lowestSummit: number, edits = {}): number[] {
    const resolution = 513
    const size = getMapSizeMeters(resolution)
    const params = buildTerrainParams(
      // Mountains of 1 km on a 2 km map have the layout of 4 km ones on 8 km.
      { ...terrainOnly, mountainSize: 1000, worldHeight: 375, lowestSummit, ...edits },
      resolution,
      seed,
    )
    const { data } = generateHeightmap(params)
    return measureSummits({ data, resolution, size, heightScale: params.worldHeight }, 15)
      .filter(({ x, y }) => Math.min(x, y, size - x, size - y) > 0.06 * 1000)
      .map(({ height }) => height)
  }

  it('spreads summits over the whole range, however wide', () => {
    for (const seed of [1, 7, 1234]) {
      for (const lowest of [0.3, 0.6]) {
        const heights = summitHeights(seed, lowest)
        const label = `seed ${seed}, ${lowest}: ${heights.map(Math.round).join(' ')}`
        assert.equal(heights[0], 375, label)
        const range = 375 * (1 - lowest)
        for (const wanted of [375 * lowest, 375 - range / 2]) {
          const off = Math.min(...heights.map((height) => Math.abs(height - wanted)))
          assert.ok(off < range * (wanted === 375 * lowest ? 0.12 : 0.25), label)
        }
      }
    }
  })

  it('makes all summits about equal at 100%', () => {
    for (const seed of [7, 1234]) {
      const heights = summitHeights(seed, 1).slice(0, 4)
      assert.ok(heights[3] > 375 * 0.95, `seed ${seed}: ${heights.join(' ')}`)
    }
  })

  it('is deterministic and changes nothing at the default or without real sizes', () => {
    const bytes = (edits: object) =>
      generateHeightmap(buildTerrainParams({ ...terrainOnly, ...edits }, 257, 1)).data
    assert.deepEqual(bytes({ lowestSummit: 0.3 }), bytes({ lowestSummit: 0.3 }))
    assert.notDeepEqual(bytes({ mountainSize: 1000, lowestSummit: 0.3 }), bytes({ mountainSize: 1000 }))
    assert.deepEqual(bytes({ mountainSize: 0, lowestSummit: 0.3 }), bytes({ mountainSize: 0 }))
    // Hash of the terrain made before the range could be set.
    const hash = createHash('sha1')
      .update(new Uint8Array(generateHeightmap(buildTerrainParams(terrainOnly, 513, 42)).data.buffer))
      .digest('hex')
    assert.equal(hash.slice(0, 12), 'e17c6f6f93fd')
  })

  it('rejects a range outside 30-100%', () => {
    for (const lowestSummit of [0.29, 1.01, Number.NaN]) {
      const params = { ...buildTerrainParams(terrainOnly, 33, 1), lowestSummit }
      assert.throws(() => generateHeightmap(params), RangeError)
    }
  })
})
