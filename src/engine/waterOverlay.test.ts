import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Heightmap, WaterData } from '../types/terrain.ts'
import {
  createTerrain3DField,
  createTerrain3DMesh,
  createTerrain3DWater,
  DEFAULT_TERRAIN_3D_VIEW,
  renderTerrain3DFrame,
} from './renderPreview3d.ts'
import { SEA_CELL } from './water.ts'
import {
  blendWater,
  createWaterCover,
  renderRivers,
  WATER_OVERLAY_COLOR,
  WATER_OVERLAY_RGB,
} from './waterOverlay.ts'

/** Four cells of 8 samples each: a lake in the north-west, sea in the south-east. */
const water: WaterData = {
  rivers: [
    {
      id: 'river-1',
      end: 'lake',
      endId: 'lake-1',
      points: [
        { x: 0.9, y: 0.1, width: 5, level: 0.6 },
        { x: 0.6, y: 0.2, width: 5, level: 0.55 },
        { x: 0.3, y: 0.3, width: 5, level: 0.5 },
      ],
    },
  ],
  lakes: [{ id: 'lake-1', x: 0.2, y: 0.2, level: 0.5, area: 100 }],
  cells: Uint16Array.from([1, 0, 0, SEA_CELL]),
  columns: 2,
  cellSize: 32,
  seaLevel: 0.25,
}

const map: Heightmap = {
  data: Float32Array.from({ length: 17 * 17 }, (_, i) => {
    const [column, row] = [i % 17, Math.floor(i / 17)]
    return column < 8 && row < 8 ? 0.4 : column > 8 && row > 8 ? 0.25 : 0.7
  }),
  width: 17,
  height: 17,
  water,
}

describe('water in the views', () => {
  const cover = createWaterCover(map, water)

  it('covers lakes and the sea, but no ground above them', () => {
    assert.equal(cover.columns, 2)
    const [lake, north, west, sea] = cover.cover
    // Samples on the border between cells are above the water here.
    assert.ok(Math.abs(lake - 64 / 81) < 1e-6)
    assert.ok(Math.abs(sea - 64 / 81) < 1e-6)
    assert.deepEqual([north, west], [0, 0])
  })

  it('colors only what is under water on the map', () => {
    const pixels = new Uint8ClampedArray(2 * 2 * 4).fill(255)
    blendWater(pixels, 2, 2, { columns: 2, cover: Float32Array.from([1, 0, 0, 1]) })
    for (const pixel of [0, 3]) {
      for (let channel = 0; channel < 3; channel++) {
        assert.ok(Math.abs(pixels[pixel * 4 + channel] - WATER_OVERLAY_RGB[channel]) < 15)
      }
    }
    assert.deepEqual([...pixels.subarray(4, 12)], Array(8).fill(255))
  })

  it('makes lakes flat in 3D and colors them', () => {
    const field = createTerrain3DField(map)
    assert.equal(field.heights[2 * 17 + 2], 0.5)
    assert.equal(field.heights[2 * 17 + 12], map.data[2 * 17 + 12])
    assert.ok(Math.abs(map.data[2 * 17 + 2] - 0.4) < 1e-6, 'the terrain itself stays as it is')
    const mesh = createTerrain3DMesh(field)
    const plain = renderTerrain3DFrame(mesh, DEFAULT_TERRAIN_3D_VIEW, 120, 120)
    const tinted = renderTerrain3DFrame(mesh, DEFAULT_TERRAIN_3D_VIEW, 120, 120, [
      createTerrain3DWater(cover),
    ])
    const at = plain.project({ x: 0.2, y: 0.2 })
    assert.ok(at)
    const pixel = (Math.floor(at.y) * 120 + Math.floor(at.x)) * 4
    assert.notDeepEqual(
      [...tinted.pixels.subarray(pixel, pixel + 3)],
      [...plain.pixels.subarray(pixel, pixel + 3)],
    )
  })

  it('draws rivers in one color and breaks them where they are hidden', () => {
    const lines: number[][] = []
    let start: number[] = []
    const context = {
      strokeStyle: '',
      lineWidth: 0,
      lineCap: '',
      save() {},
      restore() {},
      beginPath() {},
      moveTo: (x: number, y: number) => (start = [x, y]),
      lineTo: (x: number, y: number) => lines.push([...start, x, y]),
      stroke() {
        assert.equal(this.strokeStyle, WATER_OVERLAY_COLOR)
        assert.ok(this.lineWidth >= 1.5)
      },
    }
    const canvas = { width: 101, height: 101, getContext: () => context } as unknown as HTMLCanvasElement
    renderRivers(canvas, water, 17)
    assert.deepEqual(lines.map((line) => line.map(Math.round)), [
      [90, 10, 60, 20],
      [60, 20, 30, 30],
    ])
    lines.length = 0
    renderRivers(canvas, water, 17, { project: (point) => (point.x > 0.8 ? null : point) })
    assert.equal(lines.length, 1)
  })
})
