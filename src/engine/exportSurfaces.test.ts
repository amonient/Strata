import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createRawFileName } from './exportRaw.ts'
import {
  createSurfaceFileName,
  encodeSurfaces,
  getSurfaceFileSize,
  SURFACE_HEADER_BYTES,
} from './exportSurfaces.ts'
import type { SurfaceMap } from './surfaces.ts'

/** Snow along the northern edge and grass everywhere else. */
const map: SurfaceMap = {
  columns: 16,
  weights: Uint8Array.from({ length: 16 * 16 * 6 }, (_, i) =>
    i % 6 === (i < 16 * 6 ? 3 : 5) ? 255 : 0,
  ),
  shares: { shore: 0, piste: 0, rock: 0, snow: 1 / 16, scree: 0, grass: 15 / 16 },
}

describe('surface export', () => {
  it('writes the header and the southern row first', () => {
    const buffer = encodeSurfaces(map, 4000)
    const view = new DataView(buffer)
    assert.equal(SURFACE_HEADER_BYTES, 16)
    assert.equal(buffer.byteLength, 16 + 16 * 16 * 6)
    assert.equal(String.fromCharCode(...new Uint8Array(buffer, 0, 4)), 'STEX')
    assert.deepEqual([view.getUint16(4, true), view.getUint16(6, true)], [1, 6])
    assert.deepEqual([view.getUint32(8, true), view.getFloat32(12, true)], [16, 4000])
    assert.deepEqual([...new Uint8Array(buffer, 16, 6)], [0, 0, 0, 0, 0, 255])
    assert.deepEqual([...new Uint8Array(buffer, 16 + 15 * 16 * 6, 6)], [0, 0, 0, 255, 0, 0])
  })

  it('keeps west to the left', () => {
    const weights = map.weights.slice()
    weights.set([255, 0, 0, 0, 0, 0], 15 * 16 * 6) // south-west corner
    const bytes = new Uint8Array(encodeSurfaces({ ...map, weights }, 4000), 16)
    assert.deepEqual([...bytes.subarray(0, 12)], [255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255])
  })

  it('is named like the terrain file', () => {
    const file = { width: 1025, height: 1025, seed: 7, tile: { x: 1, y: 0 } }
    assert.equal(createSurfaceFileName(file), createRawFileName(file).replace('.raw', '.bytes'))
  })

  it('knows the size of the file beforehand', () => {
    assert.equal(getSurfaceFileSize(17), encodeSurfaces(map, 4000).byteLength)
    assert.equal(getSurfaceFileSize(1025), 6_291_472)
  })

  it('refuses incomplete maps', () => {
    assert.throws(() => encodeSurfaces({ ...map, columns: 32 }, 4000), RangeError)
  })
})
