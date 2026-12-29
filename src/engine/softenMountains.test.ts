import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildTerrainParams, TERRAIN_PRESETS } from '../presets.ts'
import type { ShapingParams } from '../presets.ts'
import { generateHeightmap } from './generateHeightmap.ts'
import { measureTerrain } from './skiMeasure.ts'
import { getMapSizeMeters } from './worldScale.ts'

const RESOLUTION = 513
/** Gives this 2 km map the same slopes as an 8 km map that is 1500 m high. */
const WORLD_HEIGHT = 375

function generate(id: string, edit: Partial<ShapingParams> = {}, resolution = RESOLUTION) {
  const preset = TERRAIN_PRESETS.find((candidate) => candidate.id === id)
  assert.ok(preset)
  const shaping = { ...preset.shaping, skiSlopesEnabled: false, worldHeight: WORLD_HEIGHT, ...edit }
  return generateHeightmap(buildTerrainParams(shaping, resolution, 1234)).data
}

const measure = (data: Float32Array) =>
  measureTerrain({
    data,
    resolution: RESOLUTION,
    size: getMapSizeMeters(RESOLUTION),
    heightScale: WORLD_HEIGHT,
  })

/** How well heights go up and down together, from -1 to 1. */
function correlation(a: Float32Array, b: Float32Array): number {
  const mean = (values: Float32Array) => values.reduce((sum, value) => sum + value, 0) / values.length
  const [meanA, meanB] = [mean(a), mean(b)]
  let both = 0
  let onlyA = 0
  let onlyB = 0
  for (let i = 0; i < a.length; i++) {
    both += (a[i] - meanA) * (b[i] - meanB)
    onlyA += (a[i] - meanA) ** 2
    onlyB += (b[i] - meanB) ** 2
  }
  return both / Math.sqrt(onlyA * onlyB)
}

describe('softened mountains', () => {
  for (const { id } of TERRAIN_PRESETS) {
    if (id === 'ski-resort') continue
    it(`makes ${id} gentler and keeps its shape`, () => {
      const plain = generate(id)
      const soft = generate(id, { softenMountains: true })
      const [before, after] = [measure(plain), measure(soft)]
      assert.ok(before.steepShare > 0.1)
      assert.ok(after.steepShare < 0.01, `${after.steepShare} steeper than 45°`)
      assert.ok(soft.every((height) => height >= 0 && height <= 1))
      const alike = correlation(plain, soft)
      assert.ok(alike > 0.8, `correlation ${alike}`)
    })
  }

  it('leaves mountains that are gentle already as they were', () => {
    const plain = generate('ski-resort', { worldHeight: 100 })
    const soft = generate('ski-resort', { worldHeight: 100, softenMountains: true })
    const largest = plain.reduce((most, height, i) => Math.max(most, Math.abs(height - soft[i])), 0)
    assert.ok(largest * 100 < 0.1, `changed by ${largest * 100} m`)
  })

  it('leaves the water around an island exactly as it was', () => {
    const id = 'central-island-peak'
    const edit = { islandBorderHeight: 0.1 }
    const plain = generate(id, edit)
    const soft = generate(id, { ...edit, softenMountains: true })
    const water = Math.fround(0.1)
    let count = 0
    plain.forEach((height, i) => {
      if (height !== water) return
      count++
      assert.equal(soft[i], water)
    })
    assert.ok(count > 1000)
    assert.ok(soft.every((height) => height >= water))
  })

  it('still flattens the edges to their exact target', () => {
    const soft = generate('sharp-alpine', { softenMountains: true, edgeFlatten: 1, valleyFloor: 0.2 })
    for (let i = 0; i < RESOLUTION; i++) {
      assert.equal(soft[i], Math.fround(0.2))
      assert.equal(soft[i * RESOLUTION], Math.fround(0.2))
    }
  })

  it('gives the same result every time, at every size', () => {
    for (const resolution of [2, 3, 33, 100, 257]) {
      const soft = generate('fractured-island-crags', { softenMountains: true }, resolution)
      assert.deepEqual(soft, generate('fractured-island-crags', { softenMountains: true }, resolution))
      assert.ok(soft.every(Number.isFinite))
    }
  })
})
