import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { checkShape } from './skiChecks.ts'
import { resamplePath, smoothAlong } from './skiProfile.ts'
import { ACCESS_BLOCKED, createRouteGrid, createRoutePlanner } from './skiRouting.ts'
import type { RouteRequest } from './skiRouting.ts'
import type { SkiLimits, SkiMap } from './skiRules.ts'
import { slopeOf } from './skiRules.ts'

const LIMITS: SkiLimits = {
  width: 45,
  minWidth: 45,
  turnRadius: 40,
  gap: 40,
  sideSlope: slopeOf(8),
  cutFill: 15,
  step: 1,
  steepStep: 1,
}
const SIZE = 2000

/** An even slope falling to the south. */
function createSlope(degrees: number): SkiMap {
  const resolution = 513
  const cell = SIZE / (resolution - 1)
  const heightScale = 2000
  const data = new Float32Array(resolution * resolution)
  for (let i = 0; i < data.length; i++) {
    data[i] = (1900 - Math.floor(i / resolution) * cell * slopeOf(degrees)) / heightScale
  }
  return { data, resolution, size: SIZE, cell, heightScale }
}

function findRoute(
  degrees: number,
  target: number,
  max: number,
  edit?: (request: RouteRequest) => void,
  limits = LIMITS,
) {
  const map = createSlope(degrees)
  const grid = createRouteGrid(map)
  const lowest = 1900 - 1500 * slopeOf(degrees)
  const request: RouteRequest = {
    starts: [{ x: 1000, y: 300, cost: 0, access: ACCESS_BLOCKED - 1 }],
    ends: [],
    endCost: Float32Array.from(grid.heights, (height) => (height <= lowest ? 0 : Infinity)),
    highestEnd: lowest,
    access: new Uint16Array(grid.heights.length),
    penalty: new Float32Array(grid.heights.length),
    targetSlope: slopeOf(target),
    maxSlope: slopeOf(max),
    minSlope: slopeOf(6.8),
    minDrop: 100,
    margin: 60,
  }
  edit?.(request)
  const route = createRoutePlanner(map, grid, limits).find(request)
  if (route === null) return null
  const path = resamplePath(route.xs, route.ys, 4)
  return { path, length: path.spacing * (path.xs.length - 1), route }
}

describe('createRoutePlanner', () => {
  it('follows the fall line where the slope suits the difficulty', () => {
    const found = findRoute(10, 10, 13.2)
    assert.ok(found)
    assert.ok(found.length < 1200 * 1.03, `${found.length} m for a 1200 m descent`)
  })

  it('traverses and switches back where straight down is too steep', () => {
    const found = findRoute(20, 10, 13.2)
    assert.ok(found)
    const drop = (found.path.ys.at(-1)! - 300) * slopeOf(20)
    const average = (Math.atan(drop / found.length) * 180) / Math.PI
    assert.ok(average < 13.2 && average > 7, `average ${average}°`)
  })

  it('winds down steeper ground where a larger added step is allowed', () => {
    // 28° drops 2.1 m per pixel here, so it counts as steep ground.
    const steep: SkiLimits = { ...LIMITS, minWidth: 30, steepStep: 2 }
    assert.equal(findRoute(28, 18, 21.2), null)
    const found = findRoute(28, 18, 21.2, undefined, steep)
    assert.ok(found)
    const straight = found.path.ys.at(-1)! - 300
    assert.ok(found.length > straight * 1.35, `${found.length} m for ${straight} m of fall line`)
    const smooth = resamplePath(smoothAlong(found.path.xs, 4.5), smoothAlong(found.path.ys, 4.5), 4)
    assert.equal(checkShape(smooth, steep), null)
  })

  it('leaves room in every turn and between switchbacks', () => {
    const found = findRoute(20, 10, 13.2)
    assert.ok(found)
    const { xs, ys } = found.path
    const smooth = resamplePath(smoothAlong(xs, 4.5), smoothAlong(ys, 4.5), 4)
    assert.equal(checkShape(smooth, LIMITS), null)
  })

  it('finds nothing on slopes that grading cannot tame', () => {
    assert.equal(findRoute(42, 27, 34.2), null)
  })

  it('stays out of blocked ground', () => {
    const count = createRouteGrid(createSlope(10)).count
    const spacing = SIZE / (count - 1)
    const found = findRoute(10, 10, 13.2, ({ access }) => {
      for (let i = 0; i < access.length; i++) {
        const x = (i % count) * spacing
        const y = Math.floor(i / count) * spacing
        if (Math.abs(x - 1000) < 150 && Math.abs(y - 800) < 50) access[i] = ACCESS_BLOCKED
      }
    })
    assert.ok(found)
    found.path.xs.forEach((x, i) => {
      assert.ok(Math.abs(x - 1000) > 130 || Math.abs(found.path.ys[i] - 800) > 40)
    })
  })

  it('searches from several places at once and says which it used', () => {
    const found = findRoute(10, 10, 13.2, (request) => {
      const [near] = request.starts
      request.starts = [{ ...near, x: 600, cost: 500 }, near, { ...near, x: 1400, cost: 500 }]
    })
    assert.equal(found?.route.start, 1)
    assert.ok(Math.abs(found.path.xs[0] - 1000) < 1)
    assert.ok(Math.abs(found.route.drop - (found.path.ys.at(-1)! - 300) * slopeOf(10)) < 5)
  })

  it('returns the same route every time', () => {
    assert.deepEqual(findRoute(20, 10, 13.2)?.path, findRoute(20, 10, 13.2)?.path)
  })
})
