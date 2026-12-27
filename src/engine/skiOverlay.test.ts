import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { SkiSlopesData } from '../types/terrain.ts'
import {
  clientPointToNormalized,
  getSkiDifficultyClass,
  getSkiRunColor,
  normalizedToCanvasPoint,
  renderSkiOverlay,
  SKI_OVERLAY_COLORS,
} from './skiOverlay.ts'

function approx(a: number, b: number, epsilon = 1e-6): boolean {
  return Math.abs(a - b) <= epsilon
}

function createFakeCanvas(width: number, height: number, withContext = true) {
  const calls: string[] = []
  const strokeStyles: string[] = []
  const fillStyles: string[] = []
  const arcs: Array<[number, number, number]> = []
  const moves: Array<[number, number]> = []
  const lines: Array<[number, number]> = []

  const context = {
    lineCap: '',
    lineJoin: '',
    lineWidth: 0,
    strokeStyle: '',
    fillStyle: '',
    save() {
      calls.push('save')
    },
    restore() {
      calls.push('restore')
    },
    beginPath() {
      calls.push('beginPath')
    },
    closePath() {
      calls.push('closePath')
    },
    moveTo(x: number, y: number) {
      calls.push('moveTo')
      moves.push([x, y])
    },
    lineTo(x: number, y: number) {
      calls.push('lineTo')
      lines.push([x, y])
    },
    arc(x: number, y: number, radius: number) {
      calls.push('arc')
      arcs.push([x, y, radius])
    },
    fill() {
      calls.push('fill')
      fillStyles.push(String(this.fillStyle))
    },
    stroke() {
      calls.push('stroke')
      strokeStyles.push(String(this.strokeStyle))
    },
  }

  const canvas = {
    width,
    height,
    getContext(kind: string) {
      return withContext && kind === '2d' ? context : null
    },
  } as unknown as HTMLCanvasElement

  return { canvas, calls, strokeStyles, fillStyles, arcs, moves, lines }
}

const sampleSkiData: SkiSlopesData = {
  topHubs: [{ id: 'top-1', kind: 'top', x: 0.25, y: 0.2, source: 'auto' }],
  bottomHubs: [{ id: 'bottom-1', kind: 'bottom', x: 0.75, y: 0.8, source: 'manual' }],
  hubs: [
    { id: 'top-1', kind: 'top', x: 0.25, y: 0.2, source: 'auto' },
    { id: 'bottom-1', kind: 'bottom', x: 0.75, y: 0.8, source: 'manual' },
  ],
  runs: [
    {
      id: 'run-1',
      topHubId: 'top-1',
      bottomHubId: 'bottom-1',
      points: [
        { x: 0.25, y: 0.2 },
        { x: 0.5, y: 0.5 },
        { x: 0.75, y: 0.8 },
      ],
      steepness: 0.8,
      difficulty: 0.1,
      width: 0.018,
      length: 0.72,
    },
    {
      id: 'run-2',
      topHubId: 'top-1',
      bottomHubId: 'bottom-1',
      points: [
        { x: 0.25, y: 0.2 },
        { x: 0.6, y: 0.4 },
        { x: 0.75, y: 0.8 },
      ],
      steepness: 1.8,
      difficulty: 0.9,
      width: 0.03,
      length: 0.68,
    },
  ],
}

describe('ski overlay helpers', () => {
  it('classifies run difficulty into distinct color bands', () => {
    assert.equal(getSkiDifficultyClass(-1), 'easy')
    assert.equal(getSkiDifficultyClass(0.33), 'easy')
    assert.equal(getSkiDifficultyClass(0.34), 'intermediate')
    assert.equal(getSkiDifficultyClass(0.66), 'intermediate')
    assert.equal(getSkiDifficultyClass(0.67), 'advanced')
    assert.equal(getSkiDifficultyClass(2), 'advanced')
    assert.equal(getSkiRunColor(0.1), SKI_OVERLAY_COLORS.easy)
    assert.equal(getSkiRunColor(0.5), SKI_OVERLAY_COLORS.intermediate)
    assert.equal(getSkiRunColor(0.9), SKI_OVERLAY_COLORS.advanced)
    assert.notEqual(SKI_OVERLAY_COLORS.easy, SKI_OVERLAY_COLORS.intermediate)
    assert.notEqual(SKI_OVERLAY_COLORS.intermediate, SKI_OVERLAY_COLORS.advanced)
    assert.notEqual(SKI_OVERLAY_COLORS.topHub, SKI_OVERLAY_COLORS.bottomHub)
  })

  it('maps normalized points to canvas pixels and pointer positions to normalized coordinates', () => {
    assert.deepEqual(normalizedToCanvasPoint({ x: 0, y: 0 }, 201, 101), { x: 0, y: 0 })
    assert.deepEqual(normalizedToCanvasPoint({ x: 1, y: 1 }, 201, 101), { x: 200, y: 100 })
    assert.deepEqual(normalizedToCanvasPoint({ x: 0.5, y: 0.25 }, 201, 101), {
      x: 100,
      y: 25,
    })
    assert.deepEqual(normalizedToCanvasPoint({ x: -1, y: 2 }, 201, 101), { x: 0, y: 100 })

    const rect = { left: 100, top: 50, width: 400, height: 200 }
    assert.deepEqual(clientPointToNormalized(200, 150, rect), { x: 0.25, y: 0.5 })
    assert.deepEqual(clientPointToNormalized(50, 500, rect), { x: 0, y: 1 })
    assert.deepEqual(clientPointToNormalized(900, -100, rect), { x: 1, y: 0 })
    assert.deepEqual(
      clientPointToNormalized(10, 10, { left: 0, top: 0, width: 0, height: 0 }),
      { x: 0, y: 0 },
    )
  })

  it('draws color-coded run lines and distinct top/bottom hub markers', () => {
    const fake = createFakeCanvas(200, 100)
    renderSkiOverlay(fake.canvas, sampleSkiData, { width: 200, height: 100 })

    assert.ok(fake.calls.includes('save'))
    assert.ok(fake.calls.includes('restore'))
    assert.ok(fake.strokeStyles.includes(SKI_OVERLAY_COLORS.easy))
    assert.ok(fake.strokeStyles.includes(SKI_OVERLAY_COLORS.advanced))
    assert.ok(fake.strokeStyles.includes(SKI_OVERLAY_COLORS.outline))
    assert.ok(fake.strokeStyles.includes(SKI_OVERLAY_COLORS.manualRing))
    assert.ok(fake.fillStyles.includes(SKI_OVERLAY_COLORS.topHub))
    assert.ok(fake.fillStyles.includes(SKI_OVERLAY_COLORS.bottomHub))

    // Run start and midpoints map to the 199 x 99 pixel span.
    assert.ok(fake.moves.some(([x, y]) => approx(x, 0.25 * 199) && approx(y, 0.2 * 99)))
    assert.ok(fake.lines.some(([x, y]) => approx(x, 0.5 * 199) && approx(y, 0.5 * 99)))
    // Bottom hub is drawn as a circle at its normalized position.
    assert.ok(
      fake.arcs.some(
        ([x, y]) => approx(x, 0.75 * 199) && approx(y, 0.8 * 99),
      ),
    )
    // Two runs with three points each => two drawn paths with three points.
    const moveCount = fake.moves.length
    assert.equal(moveCount, 3, 'two run paths plus one triangle top hub')
  })

  it('defaults to canvas backing-store size and validates inputs', () => {
    const fake = createFakeCanvas(200, 100)
    renderSkiOverlay(fake.canvas, sampleSkiData)
    assert.ok(fake.strokeStyles.includes(SKI_OVERLAY_COLORS.easy))

    assert.throws(
      () => renderSkiOverlay(fake.canvas, sampleSkiData, { width: 0, height: 100 }),
      RangeError,
    )
    assert.throws(
      () => renderSkiOverlay(fake.canvas, sampleSkiData, { width: 10, height: 2.5 }),
      RangeError,
    )

    const missingContext = createFakeCanvas(100, 100, false)
    assert.throws(
      () => renderSkiOverlay(missingContext.canvas, sampleSkiData),
      /2D canvas context/,
    )
  })
})
