import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { checkSeparation, checkShape, checkSurface, checkWidths } from './skiChecks.ts'
import { measureRun } from './skiMeasure.ts'
import { resamplePath } from './skiProfile.ts'
import type { SkiLimits, SkiMap, SkiPath } from './skiRules.ts'
import { slopeOf } from './skiRules.ts'

const LIMITS: SkiLimits = {
  width: 45,
  minWidth: 30,
  turnRadius: 40,
  gap: 40,
  sideSlope: slopeOf(8),
  cutFill: 15,
  step: 1,
  steepStep: 2,
}

/** A 1 km map whose height in metres is given by position in metres. */
function createMap(height: (x: number, y: number) => number): SkiMap {
  const resolution = 251
  const cell = 4
  const heightScale = 2000
  const data = new Float32Array(resolution * resolution)
  for (let i = 0; i < data.length; i++) {
    data[i] = height((i % resolution) * cell, Math.floor(i / resolution) * cell) / heightScale
  }
  return { data, resolution, size: 1000, cell, heightScale }
}

const southward = resamplePath([500, 500], [100, 900], 4)
const FULL = new Float64Array(southward.xs.length).fill(45)
/** Height at the start of `southward`, falling by a gradient per position. */
const slopeMap = (degreesAt: (y: number) => number) => {
  const heights = [1000]
  for (let y = 1; y <= 1000; y++) heights.push(heights[y - 1] - slopeOf(degreesAt(y)))
  return createMap((_, y) => heights[Math.min(1000, Math.round(y))])
}

function arc(radius: number, angle: number): SkiPath {
  const steps = 200
  const xs = Array.from({ length: steps + 1 }, (_, i) => 500 + radius * Math.cos((angle * i) / steps))
  const ys = Array.from({ length: steps + 1 }, (_, i) => 500 + radius * Math.sin((angle * i) / steps))
  return resamplePath(xs, ys, 4)
}

describe('gradient limits', () => {
  for (const [difficulty, max] of [
    ['easy', 14],
    ['intermediate', 22],
    ['hard', 35],
  ] as const) {
    it(`accepts ${difficulty} runs up to ${max}° and refuses steeper ones`, () => {
      const below = slopeMap((y) => (y > 400 && y < 500 ? max - 0.5 : 10))
      assert.equal(checkSurface(below, southward, FULL, difficulty, LIMITS), null)
      const above = slopeMap((y) => (y > 400 && y < 500 ? max + 0.5 : 10))
      assert.equal(checkSurface(above, southward, FULL, difficulty, LIMITS)?.code, 'gradient')
    })
  }

  it('averages over exactly 30 m, as the independent measurement does', () => {
    // The steep part is 28 m long, so a window of 32 m would dilute it to 21.7°.
    const map = slopeMap((y) => (y > 400 && y <= 428 ? 23.2 : 10))
    const { maxGradient } = measureRun(
      map,
      Array.from(southward.xs, (x, i) => ({ x, y: southward.ys[i] })),
    )
    assert.ok(maxGradient > 22, `measured ${maxGradient}°`)
    assert.equal(checkSurface(map, southward, FULL, 'intermediate', LIMITS)?.code, 'gradient')
    const figures = { averageSlope: 0, maxSlope: 0, drop: 0 }
    checkSurface(map, southward, FULL, 'hard', LIMITS, figures)
    assert.ok(Math.abs(figures.maxSlope - maxGradient) < 0.05)
  })

  it('applies the maximum beside a hub as well', () => {
    const map = slopeMap((y) => (y < 145 ? 18 : 10))
    assert.equal(checkSurface(map, southward, FULL, 'easy', LIMITS)?.code, 'gradient')
  })
})

describe('flat stretches and climbs', () => {
  it('allows 40 m below 6° but not 70 m', () => {
    // Averaging over 30 m keeps the measured length only between clear slopes.
    const flat = (length: number) => slopeMap((y) => (y > 400 && y < 400 + length ? 3 : 10))
    assert.equal(checkSurface(flat(40), southward, FULL, 'easy', LIMITS), null)
    assert.equal(checkSurface(flat(70), southward, FULL, 'easy', LIMITS)?.code, 'flat_stretch')
  })

  it('allows the first and last 40 m beside a hub to be flat', () => {
    const map = slopeMap((y) => (y < 138 || y > 862 ? 1 : 10))
    assert.equal(checkSurface(map, southward, FULL, 'easy', LIMITS), null)
  })

  it('refuses climbs of more than half a metre', () => {
    const map = slopeMap((y) => (y > 400 && y < 430 ? -3 : 10))
    assert.equal(checkSurface(map, southward, FULL, 'easy', LIMITS)?.code, 'uphill')
  })
})

describe('side tilt', () => {
  it('accepts up to 8° between the piste edges', () => {
    const tilted = (degrees: number) =>
      createMap((x, y) => 1000 - y * slopeOf(10) + x * slopeOf(degrees))
    assert.equal(checkSurface(tilted(7.5), southward, FULL, 'easy', LIMITS), null)
    assert.equal(checkSurface(tilted(-7.5), southward, FULL, 'easy', LIMITS), null)
    assert.equal(checkSurface(tilted(8.5), southward, FULL, 'easy', LIMITS)?.code, 'side_tilt')
    assert.equal(checkSurface(tilted(-8.5), southward, FULL, 'easy', LIMITS)?.code, 'side_tilt')
  })
})

describe('narrowed pistes', () => {
  /** Full width, narrowing to `least` in the middle by `perMetre`. */
  const narrowed = (least: number, perMetre: number) =>
    FULL.map((width, i) =>
      Math.min(width, least + Math.abs(i - FULL.length / 2) * southward.spacing * perMetre),
    )

  it('accepts a smooth change to no less than 30 m', () => {
    assert.equal(checkWidths(FULL, southward.spacing, LIMITS), null)
    assert.equal(checkWidths(narrowed(30, 0.25), southward.spacing, LIMITS), null)
  })

  it('refuses pistes that get too narrow or change suddenly', () => {
    assert.equal(checkWidths(narrowed(29, 0.25), southward.spacing, LIMITS)?.code, 'width')
    assert.equal(checkWidths(narrowed(30, 0.3), southward.spacing, LIMITS)?.code, 'width')
    const fixed = { ...LIMITS, minWidth: 45 }
    assert.equal(checkWidths(narrowed(40, 0.25), southward.spacing, fixed)?.code, 'width')
  })

  it('measures side tilt between the edges of the narrowed piste', () => {
    // Level up to 16 m from the centreline, then a bank 8 m high on one side.
    const bank = createMap((x, y) => 1000 - y * slopeOf(10) + (x > 516 ? 8 : 0))
    assert.equal(checkSurface(bank, southward, FULL, 'easy', LIMITS)?.code, 'side_tilt')
    const narrow = FULL.map(() => 30)
    assert.equal(checkSurface(bank, southward, narrow, 'easy', LIMITS), null)
  })
})

describe('turns and switchbacks', () => {
  it('refuses turns tighter than the minimum radius', () => {
    assert.equal(checkShape(arc(42, 2), LIMITS), null)
    assert.equal(checkShape(arc(37, 2), LIMITS)?.code, 'turn_radius')
    assert.equal(checkShape(arc(42, 2), { ...LIMITS, turnRadius: 60 })?.code, 'turn_radius')
  })

  it('refuses switchbacks whose legs come closer than the gap', () => {
    const switchback = (between: number) => {
      const bend = Array.from({ length: 41 }, (_, i) => (Math.PI * i) / 40)
      const radius = between / 2
      return resamplePath(
        [100, ...bend.map((a) => 600 + radius * Math.sin(a)), 100],
        [300, ...bend.map((a) => 300 + radius - radius * Math.cos(a)), 300 + between],
        4,
      )
    }
    assert.equal(checkShape(switchback(100), LIMITS), null)
    // 82 m between centre lines leaves 37 m between the 45 m wide pistes.
    assert.equal(checkShape(switchback(82), LIMITS)?.code, 'self_intersection')
  })

  it('refuses a run that crosses itself', () => {
    const loop = resamplePath([200, 700, 700, 400, 400], [300, 300, 600, 600, 100], 4)
    assert.equal(checkShape(loop, { ...LIMITS, turnRadius: 0 })?.code, 'self_intersection')
  })
})

describe('separation', () => {
  const beside = (distance: number) => resamplePath([500 + distance, 500 + distance], [100, 900], 4)

  it('needs the gap between piste edges', () => {
    assert.equal(checkSeparation(southward, beside(86), [], LIMITS), null)
    assert.equal(checkSeparation(southward, beside(84), [], LIMITS)?.code, 'separation')
  })

  it('lets runs meet at a shared hub but not elsewhere', () => {
    const branch = resamplePath([500, 700, 700], [100, 300, 900], 4)
    const hub = { x: 500, y: 100 }
    assert.equal(checkSeparation(southward, branch, [hub], LIMITS), null)
    assert.equal(checkSeparation(southward, branch, [], LIMITS)?.code, 'separation')
    const back = resamplePath([500, 700, 500], [100, 400, 800], 4)
    assert.equal(checkSeparation(southward, back, [hub], LIMITS)?.code, 'separation')
  })
})
