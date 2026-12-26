import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Heightmap } from '../types/terrain.ts'
import {
  DEFAULT_PREVIEW_OPTIONS,
  renderPreviewPixels,
  type PreviewShadingOptions,
} from './renderPreview.ts'

function makeHeightmap(width: number, height: number, values: number[]): Heightmap {
  return { width, height, data: Float32Array.from(values) }
}

function grayValues(pixels: Uint8ClampedArray): number[] {
  const result: number[] = []
  for (let i = 0; i < pixels.length; i += 4) {
    result.push(pixels[i])
  }
  return result
}

function assertOpaqueGray(pixels: Uint8ClampedArray): void {
  for (let i = 0; i < pixels.length; i += 4) {
    assert.equal(pixels[i], pixels[i + 1])
    assert.equal(pixels[i], pixels[i + 2])
    assert.equal(pixels[i + 3], 255)
  }
}

/** Ramp that rises from west (column 0) to east (last column). */
function eastRisingRamp(size: number, relief = 1): Heightmap {
  const data = new Float32Array(size * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      data[y * size + x] = (x / (size - 1)) * relief
    }
  }
  return { width: size, height: size, data }
}

/** Ramp that rises from south (bottom row) to north (top row). */
function northRisingRamp(size: number): Heightmap {
  const data = new Float32Array(size * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      data[y * size + x] = 1 - y / (size - 1)
    }
  }
  return { width: size, height: size, data }
}

describe('renderPreviewPixels grayscale mode', () => {
  it('maps heights directly to opaque RGBA grayscale in row-major order', () => {
    const map = makeHeightmap(2, 2, [0, 0.5, 1, 0.25])
    const pixels = renderPreviewPixels(map, 2, 2, { mode: 'grayscale' })

    assert.equal(pixels.length, 2 * 2 * 4)
    assert.deepEqual(Array.from(pixels), [
      0, 0, 0, 255,
      128, 128, 128, 255,
      255, 255, 255, 255,
      64, 64, 64, 255,
    ])
  })

  it('clamps out-of-range heights in grayscale mode', () => {
    const map = makeHeightmap(2, 1, [-2, 3])
    const pixels = renderPreviewPixels(map, 2, 1, { mode: 'grayscale' })

    assert.deepEqual(grayValues(pixels), [0, 255])
  })

  it('area-averages fractional footprints when downsampling', () => {
    const map = makeHeightmap(3, 3, [0, 1, 2, 3, 4, 5, 6, 7, 8].map((v) => v / 9))
    const pixels = renderPreviewPixels(map, 2, 2, { mode: 'grayscale' })

    // Exact area means: 3/2.25, 6/2.25, 12/2.25 and 15/2.25 source steps.
    assert.deepEqual(grayValues(pixels), [38, 76, 151, 189])
  })

  it('keeps constant terrain constant after downsampling', () => {
    const map = makeHeightmap(4, 4, new Array<number>(16).fill(0.5))
    const pixels = renderPreviewPixels(map, 2, 2, { mode: 'grayscale' })

    assert.deepEqual(grayValues(pixels), [128, 128, 128, 128])
  })

  it('upsamples small maps with bilinear filtering and preserves orientation', () => {
    const map = makeHeightmap(2, 2, [1, 0, 0, 0])
    const pixels = renderPreviewPixels(map, 4, 4, { mode: 'grayscale' })

    assertOpaqueGray(pixels)
    assert.equal(pixels.length, 4 * 4 * 4)

    const grays = grayValues(pixels)
    assert.ok(grays[0] > 200, 'top-left peak stays bright')
    assert.ok(grays[grays.length - 1] < 50, 'bottom-right corner stays dark')
    assert.ok(grays[0] > grays[1] && grays[1] > grays[2])
  })
})

describe('renderPreviewPixels hillshade mode', () => {
  it('is the default mode and shades flat terrain uniformly', () => {
    const map = makeHeightmap(4, 4, new Array<number>(16).fill(0.5))
    const pixels = renderPreviewPixels(map, 4, 4)

    assert.equal(DEFAULT_PREVIEW_OPTIONS.mode, 'hillshade')
    assertOpaqueGray(pixels)

    // ambient 0.2 + 0.8 * sin(45deg) = 0.7657 -> 195.
    assert.deepEqual(grayValues(pixels), new Array<number>(16).fill(195))
  })

  it('lights west-facing slopes from the north-west and darkens them from the south-east', () => {
    const map = eastRisingRamp(5)
    const northWest = renderPreviewPixels(map, 5, 5, { sunAzimuth: 315 })
    const southEast = renderPreviewPixels(map, 5, 5, { sunAzimuth: 135 })

    assertOpaqueGray(northWest)
    assertOpaqueGray(southEast)

    const lit = grayValues(northWest)
    const shaded = grayValues(southEast)

    for (let i = 0; i < lit.length; i++) {
      assert.ok(lit[i] > shaded[i], `pixel ${i}: ${lit[i]} should be brighter than ${shaded[i]}`)
    }
    assert.ok(lit[0] > 195, 'west-facing slope is brighter than flat ground')
    assert.ok(shaded[0] < 195, 'east-facing slope is darker than flat ground')
  })

  it('respects north/south slope orientation', () => {
    const map = northRisingRamp(5)
    const northWest = renderPreviewPixels(map, 5, 5, { sunAzimuth: 315 })
    const southWest = renderPreviewPixels(map, 5, 5, { sunAzimuth: 225 })

    const northLit = grayValues(northWest)
    const southLit = grayValues(southWest)

    // This ramp faces south, away from the north-west sun.
    assert.ok(southLit[0] > northLit[0])
    assert.ok(northLit[0] < 195)
  })

  it('allows suppressing relief with exaggeration 0 and changing ambient light', () => {
    const map = eastRisingRamp(5)
    const flat = renderPreviewPixels(map, 5, 5, { exaggeration: 0 })
    assert.deepEqual(grayValues(flat), new Array<number>(25).fill(195))

    const bright = renderPreviewPixels(map, 5, 5, {
      exaggeration: 0,
      ambient: 0.5,
      sunAltitude: 90,
    })
    assert.deepEqual(grayValues(bright), new Array<number>(25).fill(255))

    const ambientOnly = renderPreviewPixels(map, 5, 5, {
      exaggeration: 0,
      ambient: 0.3,
      sunAltitude: 0,
    })
    assert.deepEqual(grayValues(ambientOnly), new Array<number>(25).fill(77))
  })

  it('applies exaggeration to the height gradients', () => {
    // Gentle relief keeps the normal in the range where tilting it toward the
    // north-west light increases brightness.
    const map = eastRisingRamp(5, 0.15)
    const normal = grayValues(renderPreviewPixels(map, 5, 5, { exaggeration: 1 }))
    const strong = grayValues(renderPreviewPixels(map, 5, 5, { exaggeration: 3 }))

    assert.ok(normal[0] > 195)
    assert.ok(strong[0] > normal[0], 'stronger exaggeration brightens west-facing slopes')
  })
})

describe('renderPreviewPixels validation and downsampling defaults', () => {
  it('handles large-to-small preview downsampling cleanly', () => {
    const size = 1025
    const data = new Float32Array(size * size)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        data[y * size + x] = (x + y) / (2 * (size - 1))
      }
    }

    const pixels = renderPreviewPixels({ width: size, height: size, data }, 64, 64, {
      mode: 'grayscale',
    })

    assert.equal(pixels.length, 64 * 64 * 4)
    assertOpaqueGray(pixels)

    const grays = grayValues(pixels)
    // The diagonal ramp is darkest at the top-left and brightest at the
    // bottom-right; the other two corners sit halfway between.
    assert.ok(grays[0] <= 3, `top-left ${grays[0]} should be near 0`)
    assert.ok(grays[63] >= 123 && grays[63] <= 131, `top-right ${grays[63]} should be mid-gray`)
    assert.ok(
      grays[63 * 64] >= 123 && grays[63 * 64] <= 131,
      `bottom-left ${grays[63 * 64]} should be mid-gray`,
    )
    const center = grays[32 * 64 + 32]
    assert.ok(center >= 120 && center <= 132, `center ${center} should be near 128`)
    assert.ok(grays[63 * 64 + 63] >= 252, 'bottom-right stays brightest')
  })

  it('rejects invalid preview sizes, modes, options, and heightmaps', () => {
    const map = makeHeightmap(2, 2, [0, 0.5, 1, 0.25])

    assert.throws(() => renderPreviewPixels(map, 0, 2), RangeError)
    assert.throws(() => renderPreviewPixels(map, 2, 2.5), RangeError)
    assert.throws(
      () => renderPreviewPixels(map, 2, 2, { mode: 'contour' as PreviewShadingOptions['mode'] }),
      RangeError,
    )
    assert.throws(() => renderPreviewPixels(map, 2, 2, { exaggeration: Number.NaN }), RangeError)
    assert.throws(
      () => renderPreviewPixels(makeHeightmap(2, 2, [0, 1, 2]), 2, 2),
      RangeError,
    )
  })
})
