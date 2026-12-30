import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Heightmap } from '../types/terrain.ts'
import {
  createRawFileName,
  DEFAULT_RAW_EXPORT_OPTIONS,
  downloadRawHeightmap,
  encodeRawHeightmap,
  heightToUint16,
  RAW_HEIGHT_MAX,
} from './exportRaw.ts'

function makeHeightmap(width: number, height: number, values: number[]): Heightmap {
  return { width, height, data: Float32Array.from(values) }
}

describe('heightToUint16', () => {
  it('maps normalized endpoints and clamps out-of-range or non-finite values', () => {
    assert.equal(heightToUint16(0), 0)
    assert.equal(heightToUint16(-0.25), 0)
    assert.equal(heightToUint16(-Infinity), 0)
    assert.equal(heightToUint16(Number.NaN), 0)
    assert.equal(heightToUint16(1), RAW_HEIGHT_MAX)
    assert.equal(heightToUint16(65535), RAW_HEIGHT_MAX)
    assert.equal(heightToUint16(Infinity), RAW_HEIGHT_MAX)
  })

  it('rounds normalized heights to the nearest 16-bit step', () => {
    assert.equal(heightToUint16(0.5), 32768)
    assert.equal(heightToUint16(0.25), 16384)
    assert.equal(heightToUint16(1 / RAW_HEIGHT_MAX), 1)
    assert.equal(heightToUint16(0.123), 8061)
  })
})

describe('encodeRawHeightmap', () => {
  const sample = makeHeightmap(2, 2, [0, 0.123, 1, 0.25])

  it('writes width * height * 2 bytes and defaults to Unity-ready layout', () => {
    assert.deepEqual(DEFAULT_RAW_EXPORT_OPTIONS, { littleEndian: true, flipY: true })

    const buffer = encodeRawHeightmap(sample)
    assert.ok(buffer instanceof ArrayBuffer)
    assert.equal(buffer.byteLength, 8)

    const view = new DataView(buffer)
    // flipY: bottom row first, then top row; little-endian 16-bit values.
    assert.deepEqual(
      [0, 1, 2, 3].map((i) => view.getUint16(i * 2, true)),
      [RAW_HEIGHT_MAX, 16384, 0, 8061],
    )
  })

  it('does not mutate the canonical heightmap', () => {
    const before = Array.from(sample.data)
    encodeRawHeightmap(sample, { flipY: true })
    assert.deepEqual(Array.from(sample.data), before)
  })

  it('supports disabling the vertical flip', () => {
    const buffer = encodeRawHeightmap(sample, { flipY: false })
    const view = new DataView(buffer)

    assert.deepEqual(
      [0, 1, 2, 3].map((i) => view.getUint16(i * 2, true)),
      [0, 8061, RAW_HEIGHT_MAX, 16384],
    )
  })

  it('writes the requested byte order for each 16-bit sample', () => {
    const little = new Uint8Array(encodeRawHeightmap(sample, { littleEndian: true, flipY: false }))
    const big = new Uint8Array(encodeRawHeightmap(sample, { littleEndian: false, flipY: false }))

    // 0.123 -> 8061 -> 0x1F7D.
    assert.deepEqual(Array.from(little.subarray(2, 4)), [0x7d, 0x1f])
    assert.deepEqual(Array.from(big.subarray(2, 4)), [0x1f, 0x7d])

    const littleView = new DataView(little.buffer)
    const bigView = new DataView(big.buffer)
    for (let i = 0; i < 4; i++) {
      assert.equal(littleView.getUint16(i * 2, true), bigView.getUint16(i * 2, false))
    }
  })

  it('clamps out-of-range samples while encoding', () => {
    const map = makeHeightmap(4, 1, [-1, 0.5, 2, Number.NaN])
    const view = new DataView(encodeRawHeightmap(map, { flipY: false }))

    assert.deepEqual(
      [0, 1, 2, 3].map((i) => view.getUint16(i * 2, true)),
      [0, 32768, RAW_HEIGHT_MAX, 0],
    )
  })

  it('handles rectangular heightmaps', () => {
    const map = makeHeightmap(3, 2, [0, 0.25, 0.5, 0.75, 1, 0.125])
    const buffer = encodeRawHeightmap(map, { flipY: false, littleEndian: false })
    const view = new DataView(buffer)

    assert.equal(buffer.byteLength, 3 * 2 * 2)
    assert.deepEqual(
      Array.from({ length: 6 }, (_, i) => view.getUint16(i * 2, false)),
      [0, 16384, 32768, 49151, 65535, 8192],
    )
  })

  it('rejects malformed heightmaps', () => {
    assert.throws(() => encodeRawHeightmap(makeHeightmap(0, 1, [])), RangeError)
    assert.throws(() => encodeRawHeightmap(makeHeightmap(2, 2, [0, 1, 2])), RangeError)
  })
})

describe('RAW filenames and browser download helper', () => {
  it('creates clear filenames with size and seed', () => {
    assert.equal(
      createRawFileName({ width: 2017, height: 2017, seed: 1234 }),
      'mountain_2017x2017_seed-1234.raw',
    )
    assert.equal(
      createRawFileName({ width: 1025, height: 1025, name: 'Alpine Ridge', seed: 'Pass #7' }),
      'alpine-ridge_1025x1025_seed-pass-7.raw',
    )
    assert.equal(
      createRawFileName({ width: 4033, height: 4033, seed: -7 }),
      'mountain_4033x4033_seed--7.raw',
    )
    const neighbour = { width: 1025, height: 1025, tile: { x: 2, y: -1 } }
    assert.equal(
      createRawFileName({ ...neighbour, seed: 1234 }),
      'mountain_1025x1025_seed-1234_tile-e2-n1.raw',
    )
    assert.equal(createRawFileName(neighbour), 'mountain_1025x1025_tile-e2-n1.raw')
    assert.equal(
      createRawFileName({ ...neighbour, tile: { x: 0, y: 0 } }),
      'mountain_1025x1025.raw',
    )
  })

  it('omits the seed suffix when no usable seed is supplied', () => {
    assert.equal(createRawFileName({ width: 513, height: 513 }), 'mountain_513x513.raw')
    assert.equal(
      createRawFileName({ width: 513, height: 513, name: '  ', seed: '   ' }),
      'mountain_513x513.raw',
    )
  })

  it('requires a browser for the download helper', () => {
    assert.equal(typeof document, 'undefined')
    assert.throws(
      () => downloadRawHeightmap(makeHeightmap(2, 2, [0, 0, 0, 0])),
      /browser environment/,
    )
  })
})
