import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Heightmap } from '../types/terrain.ts'
import {
  createTerrain3DField,
  createTerrain3DForest,
  createTerrain3DMesh,
  DEFAULT_TERRAIN_3D_VIEW,
  DEFAULT_TERRAIN_HEIGHT_SCALE,
  getTerrain3DPanScale,
  MAX_TERRAIN_3D_PAN,
  MAX_TERRAIN_3D_PITCH,
  MAX_TERRAIN_3D_ZOOM,
  MIN_TERRAIN_3D_PITCH,
  MIN_TERRAIN_3D_ZOOM,
  normalizeTerrain3DView,
  renderTerrain3DFrame,
  renderTerrain3DPixels,
  DEFAULT_TERRAIN_3D_GRID_SIZE,
  TERRAIN_3D_GRID_SIZES,
} from './renderPreview3d.ts'

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1

function makeFlatHeightmap(size: number, value: number): Heightmap {
  return {
    width: size,
    height: size,
    data: new Float32Array(size * size).fill(value),
  }
}

function makeDirectionalRamp(
  size: number,
  valueAt: (column: number, row: number) => number,
): Heightmap {
  const data = new Float32Array(size * size)
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      data[row * size + column] = valueAt(column, row)
    }
  }
  return { width: size, height: size, data }
}

interface Rgb {
  r: number
  g: number
  b: number
}

function channelsOfPacked(packed: number): Rgb {
  if (LITTLE_ENDIAN) {
    return { r: packed & 255, g: (packed >>> 8) & 255, b: (packed >>> 16) & 255 }
  }
  return { r: (packed >>> 24) & 255, g: (packed >>> 16) & 255, b: (packed >>> 8) & 255 }
}

function averageBrightness(mesh: ReturnType<typeof createTerrain3DMesh>): number {
  let total = 0
  for (const color of mesh.triangleColors) {
    const { r, g, b } = channelsOfPacked(color)
    total += r + g + b
  }
  return total / mesh.triangleColors.length
}

function rgbAt(pixels: Uint8ClampedArray, width: number, x: number, y: number): Rgb {
  const index = (y * width + x) * 4
  return { r: pixels[index], g: pixels[index + 1], b: pixels[index + 2] }
}

function countColor(pixels: Uint8ClampedArray, color: Rgb): number {
  let count = 0
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i] === color.r && pixels[i + 1] === color.g && pixels[i + 2] === color.b) {
      count++
    }
  }
  return count
}

function topmostColorRow(pixels: Uint8ClampedArray, width: number, height: number, color: Rgb): number {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = rgbAt(pixels, width, x, y)
      if (pixel.r === color.r && pixel.g === color.g && pixel.b === color.b) {
        return y
      }
    }
  }
  return -1
}

describe('createTerrain3DField', () => {
  it('caps large heightmaps at the preview grid size and keeps small maps intact', () => {
    const large = makeDirectionalRamp(300, (column, row) => (column + row) / 598)
    const field = createTerrain3DField(large)

    assert.equal(DEFAULT_TERRAIN_3D_GRID_SIZE, 128)
    assert.equal(field.width, 128)
    assert.equal(field.height, 128)
    assert.equal(field.heights.length, 128 * 128)

    const small = createTerrain3DField(makeFlatHeightmap(9, 0.5))
    assert.equal(small.width, 9)
    assert.equal(small.height, 9)

    for (const size of TERRAIN_3D_GRID_SIZES) {
      assert.equal(createTerrain3DField(large, size).width, Math.min(300, size))
    }
    assert.equal(Math.max(...TERRAIN_3D_GRID_SIZES), 1025)

    const custom = createTerrain3DField(large, 64)
    assert.equal(custom.width, 64)
    assert.equal(custom.height, 64)

    const tiny = createTerrain3DField(makeFlatHeightmap(1, 0.4))
    assert.equal(tiny.width, 2)
    assert.equal(tiny.height, 2)
  })

  it('preserves north-to-south orientation and clamps or sanitizes heights', () => {
    const northHigh = makeDirectionalRamp(4, (_column, row) => (row === 0 ? 1 : 0))
    const field = createTerrain3DField(northHigh, 2)
    assert.ok(field.heights[0] > field.heights[3], 'north-west stays higher than south-east')

    const dirty: Heightmap = {
      width: 2,
      height: 2,
      data: Float32Array.from([-1, 0.25, 2, Number.NaN]),
    }
    const cleaned = createTerrain3DField(dirty, 2)
    assert.deepEqual(Array.from(cleaned.heights), [0, 0.25, 1, 0])
  })

  it('rejects invalid grid sizes and invalid heightmaps', () => {
    const map = makeFlatHeightmap(4, 0.5)
    assert.throws(() => createTerrain3DField(map, 1), RangeError)
    assert.throws(() => createTerrain3DField(map, 0), RangeError)
    assert.throws(() => createTerrain3DField(map, 12.5), RangeError)
    assert.throws(
      () => createTerrain3DField({ width: 2, height: 2, data: new Float32Array(3) }),
      RangeError,
    )
  })
})

describe('createTerrain3DMesh', () => {
  it('places vertices across unit width and scales vertical relief by terrainHeightScale', () => {
    const peak = makeDirectionalRamp(5, (column, row) => (column === 2 && row === 2 ? 1 : 0))
    const field = createTerrain3DField(peak)
    const low = createTerrain3DMesh(field, { terrainHeightScale: 0.2 })
    const high = createTerrain3DMesh(field, { terrainHeightScale: 0.8 })

    const center = 2 * 5 + 2
    assert.ok(Math.abs(low.positions[center * 3]) < 1e-6, 'center x is 0')
    assert.ok(Math.abs(low.positions[center * 3 + 2]) < 1e-6, 'center z is 0')
    assert.ok(Math.abs(low.positions[center * 3 + 1] - 0.2) < 1e-6)
    assert.ok(Math.abs(high.positions[center * 3 + 1] - 0.8) < 1e-6)

    // Corners span [-0.5, 0.5] in x and z; row 0 is north (negative z).
    assert.ok(Math.abs(low.positions[0] + 0.5) < 1e-6)
    assert.ok(Math.abs(low.positions[2] + 0.5) < 1e-6)
    const southEast = 4 * 5 + 4
    assert.ok(Math.abs(low.positions[southEast * 3] - 0.5) < 1e-6)
    assert.ok(Math.abs(low.positions[southEast * 3 + 2] - 0.5) < 1e-6)
    assert.equal(low.triangleColors.length, 4 * 4 * 2)
  })

  it('applies flat per-triangle shading with a north-west light', () => {
    const flat = makeFlatHeightmap(5, 0.5)
    const flatMesh = createTerrain3DMesh(createTerrain3DField(flat), {
      terrainHeightScale: DEFAULT_TERRAIN_HEIGHT_SCALE,
    })
    const flatFirst = flatMesh.triangleColors[0]
    for (const color of flatMesh.triangleColors) {
      assert.equal(color, flatFirst, 'flat terrain has one uniform triangle color')
    }

    const westFacing = makeDirectionalRamp(9, (column) => column / 8)
    const eastFacing = makeDirectionalRamp(9, (column) => 1 - column / 8)
    const westMesh = createTerrain3DMesh(createTerrain3DField(westFacing), {
      terrainHeightScale: 0.3,
    })
    const eastMesh = createTerrain3DMesh(createTerrain3DField(eastFacing), {
      terrainHeightScale: 0.3,
    })
    assert.ok(
      averageBrightness(westMesh) > averageBrightness(eastMesh),
      'west-facing slopes are lit from the north-west',
    )

    const northFacing = makeDirectionalRamp(9, (_column, row) => row / 8)
    const southFacing = makeDirectionalRamp(9, (_column, row) => 1 - row / 8)
    const northMesh = createTerrain3DMesh(createTerrain3DField(northFacing), {
      terrainHeightScale: 0.3,
    })
    const southMesh = createTerrain3DMesh(createTerrain3DField(southFacing), {
      terrainHeightScale: 0.3,
    })
    assert.ok(
      averageBrightness(northMesh) > averageBrightness(southMesh),
      'north-facing slopes are lit from the north-west',
    )
  })

  it('rejects invalid height scales and malformed fields', () => {
    const field = createTerrain3DField(makeFlatHeightmap(4, 0.5))
    assert.throws(() => createTerrain3DMesh(field, { terrainHeightScale: 0 }), RangeError)
    assert.throws(() => createTerrain3DMesh(field, { terrainHeightScale: -0.2 }), RangeError)
    assert.throws(
      () => createTerrain3DMesh(field, { terrainHeightScale: Number.NaN }),
      RangeError,
    )
    assert.throws(
      () => createTerrain3DMesh({ width: 2, height: 2, heights: new Float32Array(3) }),
      RangeError,
    )
  })
})

describe('3D camera view helpers', () => {
  it('clamps pitch, zoom, and pan while leaving yaw free', () => {
    const clamped = normalizeTerrain3DView({
      yaw: 12.5,
      pitch: 10,
      zoom: 100,
      panX: 3,
      panY: 4,
    })
    assert.equal(clamped.yaw, 12.5)
    assert.equal(clamped.pitch, MAX_TERRAIN_3D_PITCH)
    assert.equal(clamped.zoom, MAX_TERRAIN_3D_ZOOM)
    assert.ok(Math.abs(Math.hypot(clamped.panX, clamped.panY) - MAX_TERRAIN_3D_PAN) < 1e-9)
    assert.ok(clamped.panX > 0 && clamped.panY > 0)

    const low = normalizeTerrain3DView({
      yaw: 0,
      pitch: -4,
      zoom: 0,
      panX: 0,
      panY: 0,
    })
    assert.equal(low.pitch, MIN_TERRAIN_3D_PITCH)
    assert.equal(low.zoom, MIN_TERRAIN_3D_ZOOM)

    assert.throws(
      () => normalizeTerrain3DView({ ...DEFAULT_TERRAIN_3D_VIEW, yaw: Number.NaN }),
      RangeError,
    )
    assert.throws(
      () => normalizeTerrain3DView({ ...DEFAULT_TERRAIN_3D_VIEW, zoom: Number.POSITIVE_INFINITY }),
      RangeError,
    )
  })

  it('scales pan movement with zoom and viewport size', () => {
    const base = getTerrain3DPanScale(1, 512, 512)
    const zoomedIn = getTerrain3DPanScale(1.5, 512, 512)
    assert.ok(base > 0)
    assert.ok(zoomedIn < base, 'higher zoom moves less world distance per pixel')
    assert.ok(Math.abs(zoomedIn - base / 1.5) < 1e-12)
    assert.equal(getTerrain3DPanScale(1, 256, 256), base * 2)
    assert.throws(() => getTerrain3DPanScale(Number.NaN, 512, 512), RangeError)
    assert.throws(() => getTerrain3DPanScale(1, 0, 512), RangeError)
  })
})

describe('renderTerrain3DPixels', () => {
  it('renders opaque deterministic frames that respond to camera controls', () => {
    const size = 160
    const field = createTerrain3DField(makeFlatHeightmap(16, 0.5))
    const mesh = createTerrain3DMesh(field, { terrainHeightScale: 0.3 })

    const baseView = { ...DEFAULT_TERRAIN_3D_VIEW }
    const base = renderTerrain3DPixels(mesh, baseView, size, size)
    assert.equal(base.length, size * size * 4)
    for (let i = 3; i < base.length; i += 4) {
      assert.equal(base[i], 255)
    }
    assert.deepEqual(base, renderTerrain3DPixels(mesh, baseView, size, size))

    const terrainColor = rgbAt(base, size, size / 2, size / 2)
    const baseCount = countColor(base, terrainColor)
    assert.ok(baseCount > 1000, `flat terrain should fill a visible area, got ${baseCount}`)

    const zoomedOut = renderTerrain3DPixels(mesh, { ...baseView, zoom: 0.6 }, size, size)
    const zoomedIn = renderTerrain3DPixels(mesh, { ...baseView, zoom: 1.4 }, size, size)
    assert.ok(
      countColor(zoomedIn, terrainColor) > countColor(zoomedOut, terrainColor),
      'zooming in enlarges the terrain',
    )

    assert.notDeepEqual(renderTerrain3DPixels(mesh, { ...baseView, yaw: 0.9 }, size, size), base)
    assert.notDeepEqual(renderTerrain3DPixels(mesh, { ...baseView, pitch: 1.1 }, size, size), base)
    assert.notDeepEqual(renderTerrain3DPixels(mesh, { ...baseView, panX: 0.2 }, size, size), base)
  })

  it('raises the drawn terrain when terrainHeightScale grows', () => {
    const size = 160
    const field = createTerrain3DField(makeFlatHeightmap(12, 0.5))
    const view = { ...DEFAULT_TERRAIN_3D_VIEW, pitch: 0.4 }
    const lowMesh = createTerrain3DMesh(field, { terrainHeightScale: 0.1 })
    const highMesh = createTerrain3DMesh(field, { terrainHeightScale: 1 })
    const low = renderTerrain3DPixels(lowMesh, view, size, size)
    const high = renderTerrain3DPixels(highMesh, view, size, size)

    // A flat plane keeps the same normal and palette color at any height scale,
    // so its topmost row directly shows the vertical displacement.
    const color = rgbAt(low, size, size / 2, size / 2)
    assert.deepEqual(rgbAt(high, size, size / 2, size / 2), color)
    const lowTop = topmostColorRow(low, size, size, color)
    const highTop = topmostColorRow(high, size, size, color)
    assert.ok(lowTop > 0 && highTop >= 0)
    assert.ok(highTop < lowTop, `higher relief should sit higher: ${highTop} vs ${lowTop}`)
  })

  it('rejects invalid preview sizes and non-finite view values', () => {
    const mesh = createTerrain3DMesh(createTerrain3DField(makeFlatHeightmap(4, 0.5)))
    assert.throws(() => renderTerrain3DPixels(mesh, DEFAULT_TERRAIN_3D_VIEW, 0, 64), RangeError)
    assert.throws(() => renderTerrain3DPixels(mesh, DEFAULT_TERRAIN_3D_VIEW, 64, 12.5), RangeError)
    assert.throws(
      () =>
        renderTerrain3DPixels(
          mesh,
          { ...DEFAULT_TERRAIN_3D_VIEW, yaw: Number.POSITIVE_INFINITY },
          64,
          64,
        ),
      RangeError,
    )
  })
})

describe('ski runs and forests in the 3D preview', () => {
  const size = 200
  const above = { yaw: 0, pitch: MAX_TERRAIN_3D_PITCH, zoom: 1, panX: 0, panY: 0 }
  /** Cells with forest only in the north-east quarter. */
  const northEast = (columns: number) => ({
    cells: Uint8Array.from({ length: columns * columns }, (_, i) =>
      i % columns >= columns / 2 && i < (columns * columns) / 2 ? 1 : 0,
    ),
    columns,
    cellSize: 10,
    share: 0.25,
  })

  it('tints the ground exactly where the forest is, from any side', () => {
    const mesh = createTerrain3DMesh(createTerrain3DField(makeFlatHeightmap(33, 0.5)))
    const forest = createTerrain3DForest(northEast(64))
    for (const yaw of [0, 1, 2.5, -2]) {
      for (const pitch of [0.5, MAX_TERRAIN_3D_PITCH]) {
        const view = { ...above, yaw, pitch, panX: 0.1 }
        const plain = renderTerrain3DFrame(mesh, view, size, size)
        const tinted = renderTerrain3DFrame(mesh, view, size, size, [forest])
        for (const x of [0.1, 0.4, 0.6, 0.9]) {
          for (const y of [0.1, 0.4, 0.6, 0.9]) {
            const point = plain.project({ x, y })
            assert.ok(point)
            const at = [Math.floor(point.x), Math.floor(point.y)] as const
            const before = rgbAt(plain.pixels, size, ...at)
            const after = rgbAt(tinted.pixels, size, ...at)
            const label = `${x}, ${y} at yaw ${yaw}, pitch ${pitch}`
            if (x > 0.5 && y < 0.5) assert.ok(after.r < before.r - 20, label)
            else assert.deepEqual(after, before, label)
          }
        }
      }
    }
  })

  it('never tints the background', () => {
    const mesh = createTerrain3DMesh(createTerrain3DField(makeFlatHeightmap(9, 0.5)))
    const everywhere = { cells: new Uint8Array(16).fill(1), columns: 4, cellSize: 10, share: 1 }
    const view = { ...above, pitch: 0.3 }
    const plain = renderTerrain3DFrame(mesh, view, size, size)
    const tinted = renderTerrain3DFrame(mesh, view, size, size, [createTerrain3DForest(everywhere)])
    assert.deepEqual(rgbAt(tinted.pixels, size, 2, 2), rgbAt(plain.pixels, size, 2, 2))
  })

  it('paints surfaces where they are on the map, and only on the terrain', () => {
    const mesh = createTerrain3DMesh(createTerrain3DField(makeFlatHeightmap(9, 0.5)))
    // Black in the north-east corner, fading to white on the way to the others.
    const colors = new Uint8Array(2 * 2 * 3).fill(255)
    colors.fill(0, 3, 6)
    const plain = renderTerrain3DFrame(mesh, above, size, size)
    const painted = renderTerrain3DFrame(mesh, above, size, size, [], { size: 2, colors })
    const redAt = (x: number, y: number) => {
      const point = painted.project({ x, y })
      assert.ok(point)
      return rgbAt(painted.pixels, size, Math.floor(point.x), Math.floor(point.y)).r
    }
    assert.ok(redAt(0.95, 0.05) < 60)
    for (const [x, y] of [[0.05, 0.05], [0.05, 0.95], [0.95, 0.95]]) assert.ok(redAt(x, y) > 150)
    assert.deepEqual(rgbAt(painted.pixels, size, 1, 1), rgbAt(plain.pixels, size, 1, 1))
  })

  it('finds every point of open ground, and hides points behind a mountain', () => {
    // A wall from west to east across the middle.
    const wall = makeDirectionalRamp(65, (_, row) => Math.max(0, 1 - Math.abs(row - 32) / 6))
    const mesh = createTerrain3DMesh(createTerrain3DField(wall), { terrainHeightScale: 0.4 })
    const north = { x: 0.5, y: 0.3 }
    const south = { x: 0.5, y: 0.7 }
    const fromSouth = renderTerrain3DFrame(mesh, { ...above, pitch: 0.2 }, size, size)
    assert.equal(fromSouth.project(north), null)
    assert.ok(fromSouth.project(south))
    const fromNorth = renderTerrain3DFrame(mesh, { ...above, yaw: Math.PI, pitch: 0.2 }, size, size)
    assert.ok(fromNorth.project(north))
    assert.equal(fromNorth.project(south), null)

    const bumpy = makeDirectionalRamp(
      65,
      (column, row) => 0.5 + 0.2 * Math.sin(column / 3) * Math.cos(row / 4),
    )
    const top = renderTerrain3DFrame(createTerrain3DMesh(createTerrain3DField(bumpy)), above, size, size)
    for (let i = 1; i < 400; i++) {
      const point = { x: (i % 20) / 20 + 0.02, y: Math.floor(i / 20) / 20 + 0.02 }
      assert.ok(top.project(point), `${point.x}, ${point.y}`)
    }
  })
})

describe('3D mesh detail', () => {
  it('shows the same terrain without gaps on the finest mesh', () => {
    const heightmap = makeDirectionalRamp(1025, (column) => column / 1024)
    const view = { ...DEFAULT_TERRAIN_3D_VIEW, pitch: 1 }
    const [coarse, fine] = [128, 1025].map((size) =>
      renderTerrain3DFrame(createTerrain3DMesh(createTerrain3DField(heightmap, size)), view, 200, 200),
    )
    let different = 0
    for (let i = 0; i < coarse.pixels.length; i++) {
      if (Math.abs(coarse.pixels[i] - fine.pixels[i]) > 12) different++
    }
    // Only a few pixels along the outline may differ.
    assert.ok(different / coarse.pixels.length < 0.01, `${different} values differ`)
    const at = [coarse, fine].map(({ project }) => project({ x: 0.4, y: 0.6 }))
    assert.ok(at[0] && at[1] && Math.hypot(at[0].x - at[1].x, at[0].y - at[1].y) < 1)
  })
})
