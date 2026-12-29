import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { fadeChange, FIXED, limitChange, lowerToSteps, SHOULDER } from './skiBlending.ts'
import type { StepLimits } from './skiBlending.ts'
import { mulberry32 } from './noise.ts'

function largestStep(field: Float32Array, width: number): number {
  let largest = 0
  for (let i = 0; i < field.length; i++) {
    if (i % width > 0) largest = Math.max(largest, Math.abs(field[i] - field[i - 1]))
    if (i >= width) largest = Math.max(largest, Math.abs(field[i] - field[i - width]))
  }
  return largest
}

function constant(size: number, value: number): Float32Array {
  return new Float32Array(size).fill(value)
}

/** The same allowed step between all touching pixels. */
function evenSteps(size: number, step: number): StepLimits {
  return { left: constant(size, step), above: constant(size, step) }
}

describe('limitChange', () => {
  const width = 60
  const height = 45
  const size = width * height

  it('keeps cut, fill and step limits for any input', () => {
    const random = mulberry32(7)
    for (const [cutFill, step] of [
      [15, 1],
      [5, 0.2],
      [50, 3],
    ]) {
      const change = Float32Array.from({ length: size }, () => (random() - 0.5) * 400)
      for (let i = 0; i < size; i++) {
        const edge = i < width || i >= size - width || i % width === 0 || i % width === width - 1
        if (edge) change[i] = 0
      }
      limitChange(change, constant(size, -cutFill), constant(size, cutFill), width, height, evenSteps(size, step))
      assert.ok(change.some((value) => value !== 0))
      assert.ok(change.every((value) => Math.abs(value) <= cutFill))
      assert.ok(largestStep(change, width) <= step + 1e-5)
    }
  })

  it('allows larger steps only between the pixels they are meant for', () => {
    const random = mulberry32(11)
    const pick = () => Float32Array.from({ length: size }, () => (random() < 0.3 ? 2 : 1))
    const steps: StepLimits = { left: pick(), above: pick() }
    const change = Float32Array.from({ length: size }, () => (random() - 0.5) * 400)
    for (let i = 0; i < size; i++) {
      const edge = i < width || i >= size - width || i % width === 0 || i % width === width - 1
      if (edge) change[i] = 0
    }
    limitChange(change, constant(size, -15), constant(size, 15), width, height, steps)
    let largest = 0
    for (let i = 0; i < size; i++) {
      for (const [other, step] of [
        [i % width > 0 ? i - 1 : i, steps.left[i]],
        [i >= width ? i - width : i, steps.above[i]],
      ]) {
        const added = Math.abs(change[i] - change[other])
        assert.ok(added <= step + 1e-5, `${added} m where ${step} m is allowed`)
        largest = Math.max(largest, added)
      }
    }
    assert.ok(largest > 1.5, 'steep pairs use the room they get')
  })

  it('obeys tighter bounds on single pixels', () => {
    const change = constant(size, 0)
    for (let row = 10; row < 35; row++) change.fill(9, row * width + 10, row * width + 50)
    const highest = constant(size, 15)
    const pinned = 22 * width + 30
    highest[pinned] = 0
    limitChange(change, constant(size, -15), highest, width, height, evenSteps(size, 1))
    assert.equal(change[pinned], 0)
    assert.ok(largestStep(change, width) <= 1 + 1e-5)
  })

  it('leaves a field that already complies as it was', () => {
    const change = Float32Array.from({ length: size }, (_, i) => 3 * Math.sin((i % width) / 9))
    const before = change.slice()
    limitChange(change, constant(size, -15), constant(size, 15), width, height, evenSteps(size, 1))
    for (let i = 0; i < size; i++) assert.ok(Math.abs(change[i] - before[i]) < 1e-5)
  })

  it('keeps the outer ring, so a window fits back into its surroundings', () => {
    const change = Float32Array.from({ length: size }, (_, i) => 2 * Math.sin((i % width) / 9))
    const ring = change.slice()
    for (let row = 5; row < 40; row++) change.fill(-80, row * width + 5, row * width + 55)
    limitChange(change, constant(size, -15), constant(size, 15), width, height, evenSteps(size, 1))
    for (let i = 0; i < size; i++) {
      if (i < width || i >= size - width || i % width === 0 || i % width === width - 1) {
        assert.ok(Math.abs(change[i] - ring[i]) < 1e-5)
      }
    }
    assert.ok(largestStep(change, width) <= 1 + 1e-5)
  })
})

describe('lowerToSteps', () => {
  it('only lowers values, and only as far as needed', () => {
    const field = Float32Array.from([10, 0, 10, 10, 10, 10])
    lowerToSteps(field, 6, 1, evenSteps(6, 2))
    assert.deepEqual([...field], [2, 0, 2, 4, 6, 8])
  })

  it('finds the shortest way when it winds between steep pairs', () => {
    // 3 x 3 pixels: steps of 10 except along one winding way of steps of 1.
    const left = Float32Array.from([0, 1, 1, 0, 10, 10, 0, 1, 1])
    const above = Float32Array.from([0, 0, 0, 10, 10, 1, 10, 10, 1])
    const field = Float32Array.from([0, 99, 99, 99, 99, 99, 99, 99, 99])
    lowerToSteps(field, 3, 3, { left, above })
    assert.deepEqual([...field], [0, 1, 2, 10, 11, 3, 6, 5, 4])
  })
})

describe('fadeChange', () => {
  it('fades from the piste to untouched ground without a fixed edge', () => {
    const width = 161
    const height = 41
    const change = new Float32Array(width * height)
    const roles = new Uint8Array(width * height)
    for (let row = 0; row < height; row++) {
      for (let column = 0; column < width; column++) {
        const i = row * width + column
        const distance = Math.abs(column - 80)
        if (row === 0 || column === 0 || row === height - 1 || column === width - 1) {
          roles[i] = FIXED
        }
        if (distance <= 7) {
          change[i] = 6
          roles[i] = distance <= 5 ? FIXED : SHOULDER
        }
      }
    }
    fadeChange(change, roles, width, height, 4)
    const middle = 20 * width
    assert.equal(change[middle + 80], 6)
    for (let column = 85; column < 130; column++) {
      assert.ok(change[middle + column + 1] <= change[middle + column] + 1e-5)
    }
    assert.ok(change[middle + 95] > 0.5 && change[middle + 95] < 5)
    assert.equal(change[middle + 158], 0)
  })
})
