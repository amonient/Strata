import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { SUPPORTED_RESOLUTIONS } from '../types/terrain.ts'
import { DEFAULT_WORLD_HEIGHT, getMapSize, getMapSizeMeters } from './worldScale.ts'

describe('map scale', () => {
  it('derives the size of every supported resolution', () => {
    assert.deepEqual(
      SUPPORTED_RESOLUTIONS.map((resolution) => [resolution, getMapSizeMeters(resolution)]),
      [
        [33, 120],
        [65, 280],
        [129, 400],
        [257, 1200],
        [513, 2000],
        [1025, 4000],
        [2049, 8000],
        [4097, 16000],
      ],
    )
  })

  it('rounds custom resolutions to one significant figure', () => {
    assert.equal(getMapSizeMeters(2), 8)
    assert.equal(getMapSizeMeters(1000), 4000)
    assert.equal(getMapSizeMeters(1499), 4000)
    assert.equal(getMapSizeMeters(1500), 8000)
    assert.equal(getMapSizeMeters(3000), 12000)
    assert.equal(getMapSizeMeters(949), 3600)
    assert.equal(getMapSizeMeters(950), 4000)
  })

  it('gives square maps and a 1500 m default height', () => {
    assert.deepEqual(getMapSize(2049), { width: 8000, depth: 8000 })
    assert.equal(DEFAULT_WORLD_HEIGHT, 1500)
  })

  it('rejects resolutions the generator rejects', () => {
    for (const resolution of [1, 0, -5, 512.5, Number.NaN, Infinity]) {
      assert.throws(() => getMapSizeMeters(resolution), RangeError)
    }
  })
})
