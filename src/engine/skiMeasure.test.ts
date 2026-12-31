import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  elevationAt,
  measureChange,
  measureGap,
  measureRun,
  measureSummits,
  measureTerrain,
  measureWaterGap,
} from './skiMeasure.ts'
import type { MapPoint, MeasuredMap } from './skiMeasure.ts'

const tan = (degrees: number) => Math.tan((degrees * Math.PI) / 180)

function near(actual: number, expected: number, tolerance: number, label: string) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected} ± ${tolerance}, got ${actual}`,
  )
}

/** A 1000 m map with a sample every 10 m; `elevation` takes and returns metres. */
function makeMap(elevation: (x: number, y: number) => number): MeasuredMap {
  const resolution = 101
  const data = Float32Array.from(
    { length: resolution * resolution },
    (_, i) => elevation((i % resolution) * 10, Math.floor(i / resolution) * 10) / 1000,
  )
  return { data, resolution, size: 1000, heightScale: 1000 }
}

/** Straight line with a point every 10 m. */
function line(from: MapPoint, to: MapPoint): MapPoint[] {
  const count = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 10)
  return Array.from({ length: count + 1 }, (_, i) => ({
    x: from.x + ((to.x - from.x) * i) / count,
    y: from.y + ((to.y - from.y) * i) / count,
  }))
}

const southward = line({ x: 500, y: 100 }, { x: 500, y: 900 })

describe('elevationAt', () => {
  it('interpolates between samples and clamps outside the map', () => {
    const map = makeMap((x, y) => x + y / 2)
    near(elevationAt(map, 123, 456), 351, 0.01, 'inside')
    near(elevationAt(map, 1000, 1000), 1500, 0.01, 'corner')
    near(elevationAt(map, -50, 0), 0, 0.01, 'outside')
  })
})

describe('measureTerrain', () => {
  it('reads the angle of an even slope', () => {
    const terrain = measureTerrain(makeMap((x) => x * tan(25)))
    near(terrain.medianSlope, 25, 0.05, 'median slope')
    assert.equal(terrain.steepShare, 0)
    // The base is the lowest 1%, which is the second column here.
    near(terrain.base, 10 * tan(25), 0.01, 'base')
    near(terrain.summit, 990 * tan(25), 0.01, 'summit')
  })

  it('counts only ground more than 150 m above the base', () => {
    // 20 degrees up to x = 500 m, then 50 degrees. Counting starts at x = 430 m
    // and slopes measured over 40 m exceed 45 degrees from x = 520 m.
    const terrain = measureTerrain(
      makeMap((x) => Math.min(x, 500) * tan(20) + Math.max(0, x - 500) * tan(50)),
    )
    near(terrain.medianSlope, 50, 0.05, 'median slope')
    near(terrain.steepShare, 47 / 56, 1e-9, 'share above 45 degrees')
  })

  it('handles terrain with no ground above the base', () => {
    assert.deepEqual(measureTerrain(makeMap(() => 0)), {
      base: 0,
      summit: 0,
      medianSlope: 0,
      steepShare: 0,
    })
  })
})

describe('measureSummits', () => {
  /** Cones of the given heights, 45 degrees steep, on flat ground. */
  const cones = (...tops: [number, number, number][]) =>
    makeMap((x, y) => Math.max(0, ...tops.map(([cx, cy, h]) => h - Math.hypot(x - cx, y - cy))))

  it('finds separate summits with their height, place and prominence', () => {
    const summits = measureSummits(cones([250, 250, 200], [700, 600, 120]), 50)
    assert.deepEqual(
      summits.map(({ x, y, height }) => [x, y, Math.round(height)]),
      [
        [250, 250, 200],
        [700, 600, 120],
      ],
    )
    near(summits[1].prominence, 120, 1, 'prominence')
  })

  it('leaves out bumps on the flank of a higher summit', () => {
    // The bump rises 55 m above the saddle between the two.
    const map = cones([400, 500, 300], [650, 500, 160])
    assert.equal(measureSummits(map, 80).length, 1)
    assert.equal(measureSummits(map, 20).length, 2)
  })
})

describe('measureChange', () => {
  it('finds the largest cut, fill, and step between touching pixels', () => {
    const original = new Float32Array(16).fill(0.5)
    const final = original.slice()
    final[5] = 0.5 + 6 / 1024 // 6 m fill
    final[6] = 0.5 - 4 / 1024 // 4 m cut right beside it
    const change = measureChange(original, final, 4, 1024)
    assert.equal(change.maxFill, 6)
    assert.equal(change.maxCut, 4)
    assert.equal(change.maxAddedStep, 10)
    // Seven distinct pairs touch the two changed pixels.
    assert.equal(change.stepsOverLimit, 7)
  })

  it('ignores steps that were already in the terrain', () => {
    const original = Float32Array.from([0, 1, 0, 1])
    assert.deepEqual(measureChange(original, original.slice(), 2, 1500), {
      maxCut: 0,
      maxFill: 0,
      maxAddedStep: 0,
      maxAddedStepOnSteepGround: 0,
      stepsOverLimit: 0,
    })
  })

  it('allows 2 m only where the original terrain steps more than 2 m', () => {
    const measure = (before: number, added: number, allowed?: { step: number; steepStep: number }) =>
      measureChange(
        Float32Array.from([0, before, 0, before], (height) => height / 1024),
        Float32Array.from([0, before + added, 0, before + added], (height) => height / 1024),
        2,
        1024,
        allowed,
      )
    // Two pairs lie side by side, one above the other.
    assert.equal(measure(2, 1.5).stepsOverLimit, 2)
    assert.equal(measure(2, 1.5).maxAddedStep, 1.5)
    assert.equal(measure(2.5, 1.5).stepsOverLimit, 0)
    assert.equal(measure(2.5, 1.5).maxAddedStepOnSteepGround, 1.5)
    assert.equal(measure(-2.5, 1.5).stepsOverLimit, 0)
    assert.equal(measure(2.5, 2.5).stepsOverLimit, 2)
    // It is the terrain before the change that counts, not after it.
    assert.equal(measure(1.5, 1.5).stepsOverLimit, 2)
    assert.equal(measure(2.5, 1.5, { step: 1, steepStep: 1 }).stepsOverLimit, 2)
  })

  it('does not pair the end of one row with the start of the next', () => {
    const final = new Float32Array(9)
    final[2] = 5
    // Pixel 2 touches pixels 1 and 5 only, not pixel 3.
    assert.equal(measureChange(new Float32Array(9), final, 3, 1).stepsOverLimit, 2)
  })
})

describe('measureRun', () => {
  it('measures a straight run down an even slope', () => {
    const run = measureRun(makeMap((_, y) => 600 - y * tan(20)), southward)
    near(run.length, 800, 1e-6, 'length')
    near(run.drop, 800 * tan(20), 0.01, 'drop')
    near(run.maxGradient, 20, 0.02, 'gradient')
    near(run.maxSideTilt, 0, 1e-6, 'tilt')
    near(run.maxRise, 0, 1e-3, 'rise')
    assert.equal(run.longestFlat, 0)
    assert.equal(run.minTurnRadius, Infinity)
    assert.equal(run.selfCrossing, false)
  })

  it('finds a short steep section', () => {
    // 10 degrees except for 60 m at 38 degrees.
    const map = makeMap(
      (_, y) => 600 - y * tan(10) - Math.min(60, Math.max(0, y - 500)) * (tan(38) - tan(10)),
    )
    near(measureRun(map, southward).maxGradient, 38, 0.05, 'gradient')
  })

  it('measures tilt and flat length on a level traverse', () => {
    const run = measureRun(
      makeMap((_, y) => 600 - y * tan(12)),
      line({ x: 100, y: 500 }, { x: 900, y: 500 }),
    )
    near(run.maxSideTilt, 12, 0.02, 'tilt')
    near(run.maxGradient, 0, 0.01, 'gradient')
    // 800 m less 40 m at each hub.
    near(run.longestFlat, 720, 3, 'flat')
  })

  it('measures a flat stretch but allows one beside a hub', () => {
    const withFlat = (from: number, to: number) =>
      makeMap((_, y) => 600 - (y - Math.min(to - from, Math.max(0, y - from))) * tan(10))
    // The 30 m gradient window reaches about 3 m past each end.
    near(measureRun(withFlat(450, 550), southward).longestFlat, 106, 3, 'mid-run flat')
    assert.equal(measureRun(withFlat(100, 130), southward).longestFlat, 0)
  })

  it('measures how far a run climbs back above its lowest point', () => {
    const run = measureRun(makeMap((_, y) => 100 + Math.abs(y - 500) * tan(10)), southward)
    // Averaging over 30 m lifts the bottom of the V by about 7.5 m of slope.
    near(run.maxRise, 400 * tan(10) - 7.5 * tan(10), 0.3, 'rise')
  })

  it('measures turn radius and self-crossing', () => {
    const map = makeMap(() => 0)
    const arc = Array.from({ length: 48 }, (_, i) => ({
      x: 500 + 60 * Math.cos((i * 4 * Math.PI) / 180),
      y: 500 + 60 * Math.sin((i * 4 * Math.PI) / 180),
    }))
    near(measureRun(map, arc).minTurnRadius, 60, 0.01, 'arc radius')
    assert.equal(measureRun(map, arc).selfCrossing, false)

    const corner = [
      ...line({ x: 300, y: 300 }, { x: 300, y: 500 }),
      ...line({ x: 300, y: 500 }, { x: 500, y: 500 }).slice(1),
    ]
    assert.ok(measureRun(map, corner).minTurnRadius < 15)
    // The same corner drawn with only three points must not look gentle.
    const sparse = [corner[0], { x: 300, y: 500 }, corner[corner.length - 1]]
    assert.ok(measureRun(map, sparse).minTurnRadius < 22)

    const loop = [
      { x: 200, y: 500 },
      { x: 700, y: 500 },
      { x: 700, y: 300 },
      { x: 500, y: 300 },
      { x: 500, y: 700 },
    ]
    assert.equal(measureRun(map, loop).selfCrossing, true)
  })

  it('measures the gap between the legs of a switchback', () => {
    const map = makeMap(() => 0)
    const legs = [
      ...line({ x: 200, y: 400 }, { x: 700, y: 400 }),
      ...line({ x: 700, y: 400 }, { x: 700, y: 500 }).slice(1),
      ...line({ x: 700, y: 500 }, { x: 200, y: 500 }).slice(1),
    ]
    near(measureRun(map, legs, 45).switchbackGap, 55, 0.5, 'gap')
    // On a straight run, legs are never closer than the distance that separates them.
    near(measureRun(map, line({ x: 200, y: 400 }, { x: 700, y: 400 }), 45).switchbackGap, 255, 5, 'straight')
  })
})

describe('narrowed pistes', () => {
  const widths = southward.map((_, i) => 30 + Math.min(15, Math.abs(i - 40) * 2.5))

  it('reports the narrowest place and how fast the width changes', () => {
    const run = measureRun(makeMap(() => 0), southward, widths)
    assert.equal(run.minWidth, 30)
    assert.equal(run.maxWidth, 45)
    near(run.maxWidthChange, 0.25, 1e-9, 'change of width')
    assert.equal(measureRun(makeMap(() => 0), southward, 45).maxWidthChange, 0)
    assert.throws(() => measureRun(makeMap(() => 0), southward, [45]), RangeError)
  })

  it('measures tilt between the edges at that place', () => {
    // A bank from 18 m beside the centreline, only next to the narrow part.
    const map = makeMap((x, y) => (x >= 520 && Math.abs(y - 500) < 25 ? 10 : 0))
    assert.ok(measureRun(map, southward, 45).maxSideTilt > 10)
    assert.ok(measureRun(map, southward, widths).maxSideTilt < measureRun(map, southward, 45).maxSideTilt)
  })

  it('measures gaps between the edges at that place', () => {
    const other = line({ x: 600, y: 100 }, { x: 600, y: 900 })
    near(measureGap(southward, other, [], 45, 45), 55, 1e-6, 'full width')
    near(measureGap(southward, other, [], widths.map(() => 30), 45), 62.5, 1e-6, 'one narrow')
    near(measureGap(southward, other, [], widths, widths), 55, 1e-6, 'widest place counts')
  })
})

describe('measureGap', () => {
  it('measures edge to edge between parallel pistes', () => {
    const other = line({ x: 600, y: 100 }, { x: 600, y: 900 })
    near(measureGap(southward, other, [], 45, 45), 55, 1e-6, 'gap')
  })

  it('ignores the merge area around a shared hub only', () => {
    const hub = southward[0]
    const eastward = line(hub, { x: 900, y: 100 })
    near(measureGap(southward, eastward, [hub], 45), 155, 2, 'gap past the hub')
    near(measureGap(southward, eastward, [], 45), -45, 1e-6, 'overlap')
  })
})

describe('distance to water', () => {
  /** Ground at 500 m with a lake bed west of 300 m and sea east of 700 m. */
  const map = makeMap((x) => (x <= 300 ? 390 : x >= 700 ? 100 : 500))
  const dry = { rivers: [], lakes: [], cells: [0], columns: 1, seaLevel: null }

  it('measures from the piste edge and from both ends', () => {
    const river = { points: [{ x: 0.55, y: 0, width: 10 }, { x: 0.55, y: 1, width: 10 }] }
    const { piste, ends } = measureWaterGap(map, { ...dry, rivers: [river] }, southward, 40)
    near(piste, 25, 0.01, 'piste')
    near(ends, 45, 0.01, 'ends')
  })

  it('finds lakes by their level and the sea by its height', () => {
    const beside = line({ x: 340, y: 100 }, { x: 340, y: 900 })
    near(measureWaterGap(map, { ...dry, lakes: [{ level: 0.4 }], cells: [1] }, beside, 30).piste, 20, 0.01, 'lake')
    const coast = line({ x: 660, y: 100 }, { x: 660, y: 900 })
    near(measureWaterGap(map, { ...dry, seaLevel: Math.fround(0.1) }, coast, 30).ends, 35, 0.01, 'sea')
    assert.equal(measureWaterGap(map, dry, beside).piste, Infinity)
  })
})
