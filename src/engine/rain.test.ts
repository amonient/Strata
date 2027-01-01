import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  addRain,
  BLOCK_SAMPLES,
  fadeOfBlock,
  listRainBlocks,
  makeRainChange,
  windowOfBlock,
  windowWithRain,
} from './rain.ts'
import type { RainSettings } from './rain.ts'
import { cropWindow } from './sampling.ts'
import type { SampleWindow } from './sampling.ts'

const CELL = 4
const HEIGHT = 600
const ORIGIN = { x: 0, y: 0 }
const SETTINGS: RainSettings = { strength: 0.25, unevenness: 0.9, seed: 7, cell: CELL, worldHeight: HEIGHT }
/** Samples between the starts of two blocks. */
const STEP = 512

/** Heights in metres at whole samples of the grid, as normalized ones. */
function makeGround(area: SampleWindow, metres: (column: number, row: number) => number) {
  return Float32Array.from(
    { length: area.width * area.height },
    (_, i) => metres(area.column + (i % area.width), area.row + Math.floor(i / area.width)) / HEIGHT,
  )
}

/** A mountain of 400 m, 900 m in radius, in the middle of the first block, on flat land at 50 m. */
const MIDDLE = (BLOCK_SAMPLES - 1) / 2
const CONE_RADIUS = 225
const fromMiddle = (column: number, row: number) => Math.hypot(column - MIDDLE, row - MIDDLE)
const cone = (column: number, row: number) =>
  50 + 400 * Math.max(0, 1 - fromMiddle(column, row) / CONE_RADIUS)
const AREA = windowOfBlock(ORIGIN)
const CONE = makeGround(AREA, cone)

const rainOnCone = (patch: Partial<RainSettings> = {}) =>
  makeRainChange(CONE, ORIGIN, { ...SETTINGS, ...patch }).change
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
const size = (change: Float32Array) => change.reduce((sum, value) => sum + Math.abs(value), 0)
const columnOf = (i: number) => i % BLOCK_SAMPLES
const rowOf = (i: number) => Math.floor(i / BLOCK_SAMPLES)

describe('blocks of rain', () => {
  it('covers every sample once', () => {
    for (let position = -500; position < 1500; position++) {
      let sum = 0
      for (let block = -3; block <= 4; block++) sum += fadeOfBlock(position - block * STEP)
      assert.ok(Math.abs(sum - 1) < 1e-12, `${sum} at ${position}`)
    }
  })

  it('lists blocks once, in a fixed order', () => {
    const tile = { column: 0, row: 0, width: 1025, height: 1025 }
    const expected = [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((x) => ({ x, y })))
    assert.deepEqual(listRainBlocks([tile]), expected)
    assert.deepEqual(listRainBlocks([{ ...tile, width: 300 }, tile, { ...tile, column: 200 }]), [
      ...[-1, 0, 1].flatMap((y) => [-1, 0, 1, 2].map((x) => ({ x, y }))),
    ])
  })

  it('reads all ground of the blocks that touch an area', () => {
    const area = { column: 1024, row: -1024, width: 1025, height: 65 }
    const all = windowWithRain(area)
    for (const block of listRainBlocks([area])) {
      const { column, row, width, height } = windowOfBlock(block)
      assert.ok(column >= all.column && column + width <= all.column + all.width)
      assert.ok(row >= all.row && row + height <= all.row + all.height)
    }
  })

  it('agrees where two areas meet', () => {
    const hills = (column: number, row: number) =>
      300 + 300 * Math.sin(column / 90) * Math.cos(row / 70 + column / 400)
    const rained = (area: SampleWindow) => {
      const around = windowWithRain(area)
      const ground = makeGround(around, hills)
      const changes = listRainBlocks([area]).map((block) =>
        makeRainChange(cropWindow(ground, around, windowOfBlock(block)), block, SETTINGS),
      )
      return addRain(area, changes, (window) => cropWindow(ground, around, window))
    }
    // Where two rows of blocks overlap, and the eastern area needs a block more.
    const west = rained({ column: 964, row: 500, width: 61, height: 100 })
    const east = rained({ column: 1024, row: 500, width: 61, height: 100 })
    for (let row = 0; row < 100; row++) {
      assert.equal(west[row * 61 + 60], east[row * 61], `row ${row}`)
    }
    for (const height of west) assert.ok(height >= 0 && height <= 1)
  })
})

describe('rain', () => {
  it('does not change flat ground', () => {
    const { change } = makeRainChange(makeGround(AREA, () => 120), ORIGIN, { ...SETTINGS, strength: 1 })
    assert.ok(change.every((value) => value === 0))
  })

  it('gives the same change every time', () => {
    const ground = CONE.slice()
    const change = rainOnCone()
    assert.deepEqual(rainOnCone(), change)
    assert.notDeepEqual(rainOnCone({ seed: 8 }), change)
    assert.deepEqual(CONE, ground, 'the ground it reads stays as it is')
  })

  it('cuts slopes and leaves sediment lower down', () => {
    const change = rainOnCone()
    const cut: number[] = []
    const left: number[] = []
    let lostOnCone = 0
    let lostOnPlane = 0
    change.forEach((value, i) => {
      const height = cone(columnOf(i), rowOf(i))
      if (value < 0) cut.push(height)
      if (value > 0) left.push(height)
      if (value < 0 && height > 50) lostOnCone -= value
      else if (value < 0) lostOnPlane -= value
    })
    assert.ok(mean(cut) > mean(left), `${mean(cut)} m cut, ${mean(left)} m filled`)
    assert.ok(lostOnCone > 10 * lostOnPlane, `${lostOnCone} against ${lostOnPlane}`)
  })

  /** How far a sample lies from the mean of its neighbours, and beyond all of them, at worst. */
  const measureRoughness = (change: Float32Array) => {
    const block = { ...AREA, column: 0, row: 0, width: BLOCK_SAMPLES, height: BLOCK_SAMPLES }
    const rained = addRain(block, [{ ...ORIGIN, change }], (window) => makeGround(window, cone))
    const height = (i: number) => rained[i] * HEIGHT
    let fromMean = 0
    let beyondAll = 0
    for (let row = 1; row < BLOCK_SAMPLES - 1; row++) {
      for (let column = 1; column < BLOCK_SAMPLES - 1; column++) {
        // The top of the cone is a spike of its own.
        if (fromMiddle(column, row) < 2) continue
        const i = row * BLOCK_SAMPLES + column
        let sum = 0
        let lowest = Infinity
        let highest = -Infinity
        for (let y = -1; y <= 1; y++) {
          for (let x = -1; x <= 1; x++) {
            if (x === 0 && y === 0) continue
            const other = height(i + y * BLOCK_SAMPLES + x)
            sum += other
            lowest = Math.min(lowest, other)
            highest = Math.max(highest, other)
          }
        }
        fromMean = Math.max(fromMean, Math.abs(height(i) - sum / 8))
        beyondAll = Math.max(beyondAll, lowest - height(i), height(i) - highest)
      }
    }
    return { fromMean, beyondAll }
  }

  it('leaves no spikes or pits', () => {
    // At full strength the floors of ravines lie far below their walls, but not below each other.
    for (const strength of [0.5, 1]) {
      const { fromMean, beyondAll } = measureRoughness(rainOnCone({ strength }))
      assert.ok(beyondAll <= CELL / 4, `${beyondAll} m beyond all neighbours at ${strength}`)
      if (strength === 0.5) assert.ok(fromMean <= 1.5 * CELL, `${fromMean} m from the mean`)
    }
  })

  it('cuts deeper with more strength', () => {
    const [weak, light, medium] = [0.05, 0.25, 0.5].map((strength) => size(rainOnCone({ strength })))
    assert.ok(weak > 0 && weak < light && light < medium, `${weak}, ${light}, ${medium}`)
  })

  it('grows steadily with strength', () => {
    const [low, next, full] = [0.65, 0.66, 1].map((strength) => size(rainOnCone({ strength })))
    assert.ok(next - low < (full - low) / 5, `${low} at 65%, ${next} at 66%, ${full} at 100%`)
  })

  it('spreads unevenly', () => {
    const spread = (change: Float32Array) => {
      const squares = new Map<string, number>()
      change.forEach((value, i) => {
        const distance = fromMiddle(columnOf(i), rowOf(i))
        if (distance < 75 || distance > 175) return
        const key = `${Math.floor(columnOf(i) / 25)},${Math.floor(rowOf(i) / 25)}`
        squares.set(key, (squares.get(key) ?? 0) + Math.abs(value))
      })
      const values = [...squares.values()]
      return Math.sqrt(mean(values.map((value) => (value - mean(values)) ** 2))) / mean(values)
    }
    const even = spread(rainOnCone({ unevenness: 0 }))
    const uneven = spread(rainOnCone({ unevenness: 0.9 }))
    assert.ok(uneven > even, `${uneven} against ${even}`)
  })
})
