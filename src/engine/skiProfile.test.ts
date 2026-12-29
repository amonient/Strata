import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { gradeProfile, resamplePath, smoothAlong } from './skiProfile.ts'

const LIMITS = { minSlope: 0.12, maxSlope: 0.25, hubPoints: 9 }
const SPACING = 4

describe('gradeProfile', () => {
  it('stays within reach of the ground and between the two slopes', () => {
    const ground = Float64Array.from(
      { length: 200 },
      (_, i) => 500 - i * SPACING * 0.18 + 5 * Math.sin(i / 6),
    )
    const room = new Float64Array(200).fill(9)
    const heights = gradeProfile(ground, room, SPACING, LIMITS)
    assert.ok(typeof heights !== 'number')
    for (let i = 0; i < 200; i++) {
      assert.ok(Math.abs(heights[i] - ground[i]) <= 9 + 1e-9)
      if (i === 0) continue
      const slope: number = (heights[i - 1] - heights[i]) / SPACING
      assert.ok(slope <= LIMITS.maxSlope + 1e-9)
      assert.ok(slope >= (i <= 9 || i > 190 ? 0 : LIMITS.minSlope) - 1e-9)
    }
  })

  it('names the spot when the ground is too steep to grade', () => {
    const ground = Float64Array.from({ length: 100 }, (_, i) =>
      i < 50 ? 500 - i * 0.6 : 400 - i * 0.6,
    )
    const failure = gradeProfile(ground, new Float64Array(100).fill(9), SPACING, LIMITS)
    assert.ok(typeof failure === 'number' && failure > 30 && failure <= 50)
  })
})

describe('path helpers', () => {
  it('spaces points evenly and keeps the ends', () => {
    const path = resamplePath([0, 30, 30], [0, 0, 50], 4)
    assert.equal(path.spacing, 4)
    assert.equal(path.xs.length, 21)
    assert.deepEqual([path.xs[20], path.ys[20]], [30, 50])
  })

  it('smooths corners but not straight lines', () => {
    const line = Float64Array.from({ length: 40 }, (_, i) => 3 * i)
    smoothAlong(line, 3).forEach((value, i) => assert.ok(Math.abs(value - line[i]) < 1e-9))
    const corner = Float64Array.from({ length: 40 }, (_, i) => Math.abs(i - 20))
    assert.ok(smoothAlong(corner, 3)[20] > 1)
  })
})
