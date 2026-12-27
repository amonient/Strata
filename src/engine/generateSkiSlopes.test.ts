import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  buildTerrainParams,
  DEFAULT_SHAPING,
  DEFAULT_SKI,
} from '../presets.ts'
import type { ShapingParams } from '../presets.ts'
import type { SkiHub, SkiManualHub, TerrainParams } from '../types/terrain.ts'
import { generateHeightmap } from './generateHeightmap.ts'
import {
  estimateSkiCounts,
  getSkiHubTargets,
  getSkiRunTarget,
  SKI_MAX_HUBS_PER_KIND,
  SKI_MAX_RUNS,
  SKI_MIN_HUBS_PER_KIND,
  SKI_MIN_RUNS,
} from './generateSkiSlopes.ts'

function makeParams(
  overrides: Partial<ShapingParams> = {},
  resolution = 129,
  seed: string | number = 'ski-test',
): TerrainParams {
  return buildTerrainParams(
    { ...DEFAULT_SHAPING, ...overrides },
    resolution,
    seed,
  )
}

function skiParams(
  overrides: Partial<ShapingParams> = {},
  resolution = 129,
  seed: string | number = 'ski-test',
): TerrainParams {
  return makeParams({ skiSlopesEnabled: true, ...overrides }, resolution, seed)
}

const manualPair: SkiManualHub[] = [
  { id: 'top-a', kind: 'top', x: 0.42, y: 0.2 },
  { id: 'bottom-a', kind: 'bottom', x: 0.58, y: 0.82 },
]

function hubDistance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function sampleNearest(data: Float32Array, size: number, x: number, y: number): number {
  const col = Math.min(size - 1, Math.max(0, Math.round(x * (size - 1))))
  const row = Math.min(size - 1, Math.max(0, Math.round(y * (size - 1))))
  return data[row * size + col]
}

describe('ski layout count helpers', () => {
  it('scales hub and run targets from small to huge mountains', () => {
    assert.equal(SKI_MIN_HUBS_PER_KIND, 2)
    assert.equal(SKI_MAX_HUBS_PER_KIND, 6)
    assert.equal(SKI_MIN_RUNS, 6)
    assert.equal(SKI_MAX_RUNS, 26)

    assert.deepEqual(getSkiHubTargets(0), { top: 2, bottom: 2 })
    assert.deepEqual(getSkiHubTargets(0.5), { top: 4, bottom: 4 })
    assert.deepEqual(getSkiHubTargets(1), { top: 6, bottom: 6 })
    assert.deepEqual(getSkiHubTargets(-1), { top: 2, bottom: 2 })
    assert.deepEqual(getSkiHubTargets(2), { top: 6, bottom: 6 })

    assert.equal(getSkiRunTarget(0, 2, 2), 6)
    assert.equal(getSkiRunTarget(0.5, 4, 4), 16)
    assert.equal(getSkiRunTarget(1, 6, 6), 26)
    assert.equal(getSkiRunTarget(0.5, 0, 4), 0)
    assert.equal(getSkiRunTarget(0.5, 4, 0), 0)
    assert.equal(getSkiRunTarget(0.5, 1, 1), 7)
    assert.equal(getSkiRunTarget(1, 1, 1), 9)
  })

  it('estimates resolved counts for auto, manual, and hybrid modes', () => {
    assert.deepEqual(
      estimateSkiCounts({ skiHubMode: 'auto', skiMountainScale: 0.5, skiManualHubs: [] }),
      { topHubs: 4, bottomHubs: 4, runs: 16, manualTop: 0, manualBottom: 0 },
    )
    assert.deepEqual(
      estimateSkiCounts({
        skiHubMode: 'manual',
        skiMountainScale: 0.5,
        skiManualHubs: manualPair,
      }),
      { topHubs: 1, bottomHubs: 1, runs: 7, manualTop: 1, manualBottom: 1 },
    )
    assert.deepEqual(
      estimateSkiCounts({
        skiHubMode: 'manual',
        skiMountainScale: 0.5,
        skiManualHubs: [manualPair[0]],
      }),
      { topHubs: 1, bottomHubs: 0, runs: 0, manualTop: 1, manualBottom: 0 },
    )
    assert.deepEqual(
      estimateSkiCounts({
        skiHubMode: 'hybrid',
        skiMountainScale: 0.5,
        skiManualHubs: [manualPair[0], manualPair[1]],
      }),
      { topHubs: 4, bottomHubs: 4, runs: 16, manualTop: 1, manualBottom: 1 },
    )
    assert.deepEqual(
      estimateSkiCounts({
        skiHubMode: 'hybrid',
        skiMountainScale: 0.5,
        skiManualHubs: [
          { id: 't1', kind: 'top', x: 0.2, y: 0.2 },
          { id: 't2', kind: 'top', x: 0.4, y: 0.2 },
          { id: 't3', kind: 'top', x: 0.6, y: 0.2 },
          { id: 't4', kind: 'top', x: 0.8, y: 0.2 },
          { id: 't5', kind: 'top', x: 0.5, y: 0.3 },
        ],
      }),
      { topHubs: 5, bottomHubs: 4, runs: 16, manualTop: 5, manualBottom: 0 },
    )
  })
})

describe('ski slope generation', () => {
  it('leaves the terrain untouched and omits ski data when disabled', () => {
    const off = generateHeightmap(makeParams())
    assert.equal(off.skiSlopes, undefined)
    assert.equal('skiSlopes' in off, false)

    const offWithValues = generateHeightmap(
      makeParams({
        skiHubMode: 'manual',
        skiMountainScale: 1,
        skiRunWidth: 0.06,
        skiBaseSteepness: 2.5,
        skiSteepnessVariation: 1,
        skiWinding: 1,
        skiCarveDepth: 1,
        skiShowOverlay: false,
        skiManualHubs: manualPair,
      }),
    )
    assert.deepEqual(offWithValues.data, off.data)
    assert.equal(offWithValues.skiSlopes, undefined)
  })

  it('scales auto hubs and runs, links endpoints, and is deterministic', () => {
    const small = generateHeightmap(
      skiParams({ skiHubMode: 'auto', skiMountainScale: 0 }),
    )
    const mid = generateHeightmap(
      skiParams({ skiHubMode: 'auto', skiMountainScale: 0.5 }),
    )
    const large = generateHeightmap(
      skiParams({ skiHubMode: 'auto', skiMountainScale: 1 }),
    )

    const expectations = [
      { map: small, hubs: 2, runs: 6 },
      { map: mid, hubs: 4, runs: 16 },
      { map: large, hubs: 6, runs: 26 },
    ] as const

    for (const { map, hubs, runs } of expectations) {
      const data = map.skiSlopes
      assert.ok(data, 'skiSlopes should be attached when enabled')
      assert.equal(data.topHubs.length, hubs)
      assert.equal(data.bottomHubs.length, hubs)
      assert.equal(data.hubs.length, hubs * 2)
      assert.equal(data.runs.length, runs)
      assert.equal(data.topHubs.every((hub) => hub.kind === 'top' && hub.source === 'auto'), true)
      assert.equal(
        data.bottomHubs.every((hub) => hub.kind === 'bottom' && hub.source === 'auto'),
        true,
      )
      assert.equal(new Set(data.hubs.map((hub) => hub.id)).size, data.hubs.length)

      const hubById = new Map(data.hubs.map((hub) => [hub.id, hub]))
      for (const hub of data.hubs) {
        assert.ok(hub.x >= 0.08 - 1e-9 && hub.x <= 0.92 + 1e-9)
        assert.ok(hub.y >= 0.08 - 1e-9 && hub.y <= 0.92 + 1e-9)
      }

      for (const run of data.runs) {
        const top = hubById.get(run.topHubId)
        const bottom = hubById.get(run.bottomHubId)
        assert.ok(top && top.kind === 'top')
        assert.ok(bottom && bottom.kind === 'bottom')
        assert.equal(run.points.length, 72)
        const first = run.points[0]
        const last = run.points[run.points.length - 1]
        assert.ok(Math.abs(first.x - top.x) < 1e-12 && Math.abs(first.y - top.y) < 1e-12)
        assert.ok(Math.abs(last.x - bottom.x) < 1e-12 && Math.abs(last.y - bottom.y) < 1e-12)
        assert.ok(run.steepness >= 0.1 && run.steepness <= 3.5)
        assert.ok(run.difficulty >= 0 && run.difficulty <= 1)
        assert.equal(run.width, TOTAL_SKI_WIDTH)
        assert.ok(run.length > 0)
        assert.ok(
          run.length >= hubDistance(top, bottom) - 1e-9,
          'polyline length should be at least the straight hub distance',
        )
        for (const point of run.points) {
          assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y))
          assert.ok(point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1)
        }
      }
    }

    const midAgain = generateHeightmap(
      skiParams({ skiHubMode: 'auto', skiMountainScale: 0.5 }),
    )
    assert.deepEqual(midAgain.data, mid.data)
    assert.deepEqual(midAgain.skiSlopes, mid.skiSlopes)

    const otherSeed = generateHeightmap(
      skiParams({ skiHubMode: 'auto', skiMountainScale: 0.5 }, 129, 'ski-other'),
    )
    assert.notDeepEqual(otherSeed.skiSlopes, mid.skiSlopes)
    assert.notDeepEqual(otherSeed.data, mid.data)

    // Auto hubs prefer high ridge/peak sites for tops and low sites for bottoms.
    const uncarved = generateHeightmap(
      skiParams({ skiHubMode: 'auto', skiMountainScale: 0.5, skiCarveDepth: 0 }),
    )
    const uncarvedData = uncarved.skiSlopes
    assert.ok(uncarvedData)
    const meanHeights = (hubs: SkiHub[]) => {
      let sum = 0
      for (const hub of hubs) {
        sum += sampleNearest(uncarved.data, uncarved.width, hub.x, hub.y)
      }
      return sum / hubs.length
    }
    assert.ok(meanHeights(uncarvedData.topHubs) > meanHeights(uncarvedData.bottomHubs))
  })

  it('uses only manual hubs in manual mode and converges runs at them', () => {
    const map = generateHeightmap(
      skiParams({
        skiHubMode: 'manual',
        skiManualHubs: manualPair,
        skiMountainScale: 0.5,
      }),
    )
    const data = map.skiSlopes
    assert.ok(data)
    assert.equal(data.hubs.length, 2)
    assert.equal(data.topHubs.length, 1)
    assert.equal(data.bottomHubs.length, 1)
    assert.equal(data.topHubs[0].id, 'top-a')
    assert.equal(data.topHubs[0].source, 'manual')
    assert.equal(data.topHubs[0].x, manualPair[0].x)
    assert.equal(data.topHubs[0].y, manualPair[0].y)
    assert.equal(data.bottomHubs[0].id, 'bottom-a')
    assert.equal(data.bottomHubs[0].source, 'manual')
    assert.equal(data.bottomHubs[0].x, manualPair[1].x)
    assert.equal(data.bottomHubs[0].y, manualPair[1].y)
    assert.equal(data.runs.length, 7)

    for (const run of data.runs) {
      assert.equal(run.topHubId, 'top-a')
      assert.equal(run.bottomHubId, 'bottom-a')
      assert.deepEqual(run.points[0], { x: manualPair[0].x, y: manualPair[0].y })
      assert.deepEqual(run.points[run.points.length - 1], {
        x: manualPair[1].x,
        y: manualPair[1].y,
      })
    }

    const emptyManual = generateHeightmap(
      skiParams({ skiHubMode: 'manual', skiManualHubs: [] }),
    )
    assert.deepEqual(emptyManual.skiSlopes, {
      hubs: [],
      topHubs: [],
      bottomHubs: [],
      runs: [],
    })
    const off = generateHeightmap(makeParams())
    assert.deepEqual(emptyManual.data, off.data)

    const sanitized = generateHeightmap(
      skiParams({
        skiHubMode: 'manual',
        skiManualHubs: [
          { id: '', kind: 'top', x: 0.3, y: 0.2 },
          { id: '', kind: 'top', x: 0.5, y: 0.2 },
          { id: 'dup', kind: 'bottom', x: 0.4, y: 0.8 },
          { id: 'dup', kind: 'bottom', x: 0.6, y: 0.8 },
        ],
        skiCarveDepth: 0,
      }),
    )
    const sanitizedData = sanitized.skiSlopes
    assert.ok(sanitizedData)
    assert.equal(sanitizedData.hubs.length, 4)
    assert.equal(new Set(sanitizedData.hubs.map((hub) => hub.id)).size, 4)
    assert.ok(sanitizedData.hubs.every((hub) => hub.id.trim() !== ''))
  })

  it('combines manual and auto hubs in hybrid mode and ignores manual hubs in auto mode', () => {
    const manualTop: SkiManualHub = { id: 'my-top', kind: 'top', x: 0.3, y: 0.22 }
    const manualBottom: SkiManualHub = { id: 'my-bottom', kind: 'bottom', x: 0.68, y: 0.8 }
    const manualHubs = [manualTop, manualBottom]

    const hybrid = generateHeightmap(
      skiParams({ skiHubMode: 'hybrid', skiManualHubs: manualHubs, skiMountainScale: 0.5 }),
    )
    const data = hybrid.skiSlopes
    assert.ok(data)
    assert.equal(data.topHubs.length, 4)
    assert.equal(data.bottomHubs.length, 4)
    assert.equal(data.hubs.length, 8)
    assert.equal(data.runs.length, 16)

    const topManual = data.topHubs.filter((hub) => hub.source === 'manual')
    const topAuto = data.topHubs.filter((hub) => hub.source === 'auto')
    const bottomManual = data.bottomHubs.filter((hub) => hub.source === 'manual')
    const bottomAuto = data.bottomHubs.filter((hub) => hub.source === 'auto')
    assert.equal(topManual.length, 1)
    assert.equal(topAuto.length, 3)
    assert.equal(bottomManual.length, 1)
    assert.equal(bottomAuto.length, 3)
    assert.equal(topManual[0].id, 'my-top')
    assert.equal(topManual[0].x, manualTop.x)
    assert.equal(topManual[0].y, manualTop.y)
    assert.equal(bottomManual[0].id, 'my-bottom')
    assert.equal(bottomManual[0].x, manualBottom.x)
    assert.equal(bottomManual[0].y, manualBottom.y)

    assert.ok(data.runs.some((run) => run.topHubId === 'my-top'))
    assert.ok(data.runs.some((run) => run.bottomHubId === 'my-bottom'))
    for (const hub of [...topAuto, ...bottomAuto]) {
      for (const manual of data.hubs.filter((entry) => entry.source === 'manual')) {
        assert.ok(
          hubDistance(hub, manual) > 0.05,
          'auto hubs should keep clear of manual hubs',
        )
      }
    }

    const autoWithManual = generateHeightmap(
      skiParams({ skiHubMode: 'auto', skiManualHubs: manualHubs }),
    )
    const autoWithout = generateHeightmap(skiParams({ skiHubMode: 'auto' }))
    assert.deepEqual(autoWithManual.data, autoWithout.data)
    assert.deepEqual(autoWithManual.skiSlopes, autoWithout.skiSlopes)
    assert.ok(autoWithManual.skiSlopes?.hubs.every((hub) => hub.source === 'auto'))

    const extraManualTops = Array.from({ length: 5 }, (_, index) => ({
      id: `extra-top-${index + 1}`,
      kind: 'top' as const,
      x: 0.2 + index * 0.15,
      y: 0.2,
    }))
    const overTarget = generateHeightmap(
      skiParams({
        skiHubMode: 'hybrid',
        skiMountainScale: 0,
        skiManualHubs: [
          ...extraManualTops,
          { id: 'only-bottom', kind: 'bottom', x: 0.5, y: 0.85 },
        ],
      }),
    )
    const overData = overTarget.skiSlopes
    assert.ok(overData)
    assert.equal(overData.topHubs.length, 5)
    assert.equal(overData.bottomHubs.length, 2)
    assert.equal(overData.runs.length, 6)
  })

  it('controls winding, steepness variation, width, and reported difficulty', () => {
    const manual: SkiManualHub[] = [
      { id: 't', kind: 'top', x: 0.4, y: 0.2 },
      { id: 'b', kind: 'bottom', x: 0.45, y: 0.8 },
    ]
    const straight = generateHeightmap(
      skiParams({
        skiHubMode: 'manual',
        skiManualHubs: manual,
        skiWinding: 0,
        skiCarveDepth: 0,
      }),
    )
    const curvy = generateHeightmap(
      skiParams({
        skiHubMode: 'manual',
        skiManualHubs: manual,
        skiWinding: 1,
        skiCarveDepth: 0,
      }),
    )
    assert.ok(straight.skiSlopes && curvy.skiSlopes)
    for (const run of straight.skiSlopes.runs) {
      assert.deepEqual(run.points[0], { x: 0.4, y: 0.2 })
      assert.deepEqual(run.points[run.points.length - 1], { x: 0.45, y: 0.8 })
      assert.ok(run.points.every((point) =>
        Number.isFinite(point.x) && Number.isFinite(point.y) &&
        point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1
      ))
    }
    let maxWindingDifference = 0
    for (let runIndex = 0; runIndex < curvy.skiSlopes.runs.length; runIndex++) {
      const run = curvy.skiSlopes.runs[runIndex]
      const baseline = straight.skiSlopes.runs[runIndex]
      for (let i = 1; i < run.points.length - 1; i++) {
        maxWindingDifference = Math.max(
          maxWindingDifference,
          Math.hypot(run.points[i].x - baseline.points[i].x, run.points[i].y - baseline.points[i].y),
        )
      }
    }
    assert.ok(maxWindingDifference > 0.02, 'winding should change terrain-aware paths')
    assert.notDeepEqual(straight.skiSlopes, curvy.skiSlopes)

    const uniform = generateHeightmap(
      skiParams({
        skiHubMode: 'manual',
        skiManualHubs: manual,
        skiBaseSteepness: 1.4,
        skiSteepnessVariation: 0,
        skiCarveDepth: 0,
      }),
    )
    assert.ok(uniform.skiSlopes)
    assert.ok(
      uniform.skiSlopes.runs.every((run) => Math.abs(run.steepness - 1.4) < 1e-12),
    )
    const uniformDifficulty = uniform.skiSlopes.runs[0].difficulty
    assert.ok(uniformDifficulty > 0 && uniformDifficulty < 1)
    assert.ok(
      uniform.skiSlopes.runs.every((run) => run.difficulty === uniformDifficulty),
      'zero variation should give every run the same difficulty',
    )

    const varied = generateHeightmap(
      skiParams({
        skiHubMode: 'manual',
        skiManualHubs: manual,
        skiBaseSteepness: 1.4,
        skiSteepnessVariation: 1,
        skiCarveDepth: 0,
      }),
    )
    assert.ok(varied.skiSlopes)
    const steepnesses = varied.skiSlopes.runs.map((run) => run.steepness)
    assert.ok(Math.max(...steepnesses) - Math.min(...steepnesses) > 0.2)
    assert.ok(varied.skiSlopes.runs.every((run) => run.difficulty >= 0 && run.difficulty <= 1))

    const gentleBase = generateHeightmap(
      skiParams({
        skiHubMode: 'manual',
        skiManualHubs: manual,
        skiBaseSteepness: 0.3,
        skiSteepnessVariation: 0,
        skiCarveDepth: 0,
      }),
    )
    const steepBase = generateHeightmap(
      skiParams({
        skiHubMode: 'manual',
        skiManualHubs: manual,
        skiBaseSteepness: 2.3,
        skiSteepnessVariation: 0,
        skiCarveDepth: 0,
      }),
    )
    assert.ok(gentleBase.skiSlopes && steepBase.skiSlopes)
    assert.ok(
      steepBase.skiSlopes.runs[0].difficulty > gentleBase.skiSlopes.runs[0].difficulty,
    )

    const narrow = generateHeightmap(
      skiParams({
        skiHubMode: 'manual',
        skiManualHubs: manual,
        skiWinding: 0,
        skiRunWidth: 0.008,
        skiCarveDepth: 0.75,
      }),
    )
    const wide = generateHeightmap(
      skiParams({
        skiHubMode: 'manual',
        skiManualHubs: manual,
        skiWinding: 0,
        skiRunWidth: 0.05,
        skiCarveDepth: 0.75,
      }),
    )
    assert.ok(narrow.skiSlopes && wide.skiSlopes)
    assert.equal(narrow.skiSlopes.runs[0].width, 0.008)
    assert.equal(wide.skiSlopes.runs[0].width, 0.05)
    const off = generateHeightmap(
      makeParams({ skiHubMode: 'manual', skiManualHubs: manual }),
    )
    const changedCells = (map: Float32Array) => {
      let count = 0
      for (let i = 0; i < map.length; i++) {
        if (map[i] !== off.data[i]) count++
      }
      return count
    }
    assert.ok(changedCells(wide.data) > changedCells(narrow.data))
  })

  it('carves graded corridors that scale with carve depth while preserving the border', () => {
    const manual: SkiManualHub[] = [
      { id: 't', kind: 'top', x: 0.45, y: 0.2 },
      { id: 'b', kind: 'bottom', x: 0.55, y: 0.82 },
    ]
    const off = generateHeightmap(
      makeParams({ skiHubMode: 'manual', skiManualHubs: manual }),
    )
    const overlayOnly = generateHeightmap(
      skiParams({ skiHubMode: 'manual', skiManualHubs: manual, skiCarveDepth: 0 }),
    )
    assert.deepEqual(overlayOnly.data, off.data)
    assert.ok((overlayOnly.skiSlopes?.runs.length ?? 0) > 0)

    const shallow = generateHeightmap(
      skiParams({ skiHubMode: 'manual', skiManualHubs: manual, skiCarveDepth: 0.2 }),
    )
    const deep = generateHeightmap(
      skiParams({ skiHubMode: 'manual', skiManualHubs: manual, skiCarveDepth: 0.9 }),
    )
    const diffStats = (data: Float32Array) => {
      let sum = 0
      let max = 0
      let changed = 0
      for (let i = 0; i < data.length; i++) {
        const delta = Math.abs(data[i] - off.data[i])
        sum += delta
        if (delta > max) max = delta
        if (delta > 0) changed++
      }
      return { sum, max, changed }
    }
    const shallowStats = diffStats(shallow.data)
    const deepStats = diffStats(deep.data)

    assert.ok(shallowStats.changed > 0)
    assert.ok(deepStats.sum > shallowStats.sum * 1.25)
    assert.ok(deepStats.max >= shallowStats.max)
    assert.ok(
      deepStats.changed < deep.data.length * 0.25,
      'ski carving should blend with the mountain rather than replace it',
    )
    for (const map of [shallow, deep]) {
      for (let i = 0; i < map.data.length; i++) {
        assert.ok(Number.isFinite(map.data[i]))
        assert.ok(map.data[i] >= 0 && map.data[i] <= 1)
      }
    }

    const size = shallow.width
    const storedBorder = (data: Float32Array, row: number, col: number) =>
      data[row * size + col]
    for (let col = 0; col < size; col++) {
      assert.equal(storedBorder(deep.data, 0, col), storedBorder(off.data, 0, col))
      assert.equal(
        storedBorder(deep.data, size - 1, col),
        storedBorder(off.data, size - 1, col),
      )
    }
    for (let row = 0; row < size; row++) {
      assert.equal(storedBorder(deep.data, row, 0), storedBorder(off.data, row, 0))
      assert.equal(
        storedBorder(deep.data, row, size - 1),
        storedBorder(off.data, row, size - 1),
      )
    }
  })

  it('respects island land and keeps borders and flat coastal land pinned', () => {
    const params = skiParams({
      islandMode: true,
      islandBorderHeight: 0.08,
      islandRadius: 0.78,
      islandFalloff: 2.2,
      islandNoiseWarp: 0.18,
      coastDetail: 0.65,
      coastJaggedness: 0.5,
      coastalShelfWidth: 0.12,
      skiHubMode: 'auto',
      skiMountainScale: 0.5,
      skiCarveDepth: 0.8,
      skiWinding: 0.8,
    })
    const off = generateHeightmap({ ...params, skiSlopesEnabled: false })
    const on = generateHeightmap(params)
    const ski = on.skiSlopes
    assert.ok(ski)
    assert.equal(ski.runs.length, 16)

    const border = Math.fround(params.islandBorderHeight)
    for (let column = 0; column < on.width; column++) {
      assert.equal(on.data[column], border)
      assert.equal(on.data[(on.height - 1) * on.width + column], border)
    }
    for (let row = 0; row < on.height; row++) {
      assert.equal(on.data[row * on.width], border)
      assert.equal(on.data[row * on.width + on.width - 1], border)
    }

    let changed = 0
    for (let i = 0; i < on.data.length; i++) {
      if (off.data[i] === border) {
        assert.equal(on.data[i], border, 'flat island border land should not be carved')
      }
      if (on.data[i] !== off.data[i]) {
        changed++
      }
    }
    assert.ok(changed > 50)

    for (const hub of ski.hubs) {
      const radialDistance = 2 * Math.hypot(hub.x - 0.5, hub.y - 0.5)
      assert.ok(
        radialDistance <= params.islandRadius,
        `${hub.kind} hub should sit within the island footprint (radial ${radialDistance})`,
      )
      assert.ok(
        sampleNearest(off.data, off.width, hub.x, hub.y) > border + 1e-5,
        `${hub.kind} hub should sit on raised island land, not flat border`,
      )
    }
  })

  it('works with edge flattening after carving', () => {
    const params = skiParams({
      skiHubMode: 'manual',
      skiManualHubs: manualPair,
      edgeFlatten: 1,
      valleyFloor: 0.1,
      skiCarveDepth: 0.8,
    })
    const map = generateHeightmap(params)
    const target = Math.fround(params.valleyFloor)
    const size = map.width
    for (let column = 0; column < size; column++) {
      assert.equal(map.data[column], target)
      assert.equal(map.data[(size - 1) * size + column], target)
    }
    for (let row = 0; row < size; row++) {
      assert.equal(map.data[row * size], target)
      assert.equal(map.data[row * size + size - 1], target)
    }
    assert.ok(map.skiSlopes && map.skiSlopes.runs.length > 0)
  })

  it('rejects invalid ski parameters and manual hubs', () => {
    const base = skiParams()
    assert.doesNotThrow(() => generateHeightmap(base))

    const invalid: Partial<TerrainParams>[] = [
      { skiSlopesEnabled: 'yes' as unknown as boolean },
      { skiHubMode: 'custom' as unknown as TerrainParams['skiHubMode'] },
      { skiMountainScale: -0.1 },
      { skiMountainScale: 1.1 },
      { skiMountainScale: Number.NaN },
      { skiRunWidth: 0.004 },
      { skiRunWidth: 0.061 },
      { skiBaseSteepness: 0.09 },
      { skiBaseSteepness: 2.6 },
      { skiSteepnessVariation: -0.1 },
      { skiSteepnessVariation: 1.1 },
      { skiWinding: -0.1 },
      { skiWinding: 1.1 },
      { skiCarveDepth: -0.1 },
      { skiCarveDepth: 1.1 },
      { skiShowOverlay: 'yes' as unknown as boolean },
      { skiManualHubs: 'nope' as unknown as SkiManualHub[] },
      { skiManualHubs: [null as unknown as SkiManualHub] },
      {
        skiManualHubs: [
          { id: 42 as unknown as string, kind: 'top', x: 0.5, y: 0.5 },
        ],
      },
      {
        skiManualHubs: [
          { id: 'a', kind: 'side' as unknown as 'top', x: 0.5, y: 0.5 },
        ],
      },
      { skiManualHubs: [{ id: 'a', kind: 'top', x: 1.2, y: 0.5 }] },
      { skiManualHubs: [{ id: 'a', kind: 'bottom', x: 0.5, y: -0.1 }] },
      { skiManualHubs: [{ id: 'a', kind: 'top', x: 0.5, y: Number.NaN }] },
    ]
    for (const override of invalid) {
      assert.throws(
        () => generateHeightmap({ ...base, ...override }),
        RangeError,
        JSON.stringify(override),
      )
    }

    assert.doesNotThrow(() =>
      generateHeightmap({
        ...base,
        skiMountainScale: 0,
        skiRunWidth: 0.005,
        skiBaseSteepness: 0.1,
        skiSteepnessVariation: 0,
        skiWinding: 0,
        skiCarveDepth: 0,
        skiShowOverlay: false,
        skiManualHubs: [
          { id: 't', kind: 'top', x: 0, y: 0 },
          { id: 'b', kind: 'bottom', x: 1, y: 1 },
        ],
      }),
    )
    assert.doesNotThrow(() =>
      generateHeightmap({
        ...base,
        skiMountainScale: 1,
        skiRunWidth: 0.06,
        skiBaseSteepness: 2.5,
        skiSteepnessVariation: 1,
        skiWinding: 1,
        skiCarveDepth: 1,
        skiManualHubs: [
          { id: 't', kind: 'top', x: 1, y: 1 },
          { id: 'b', kind: 'bottom', x: 0, y: 0 },
        ],
      }),
    )
  })
})

const TOTAL_SKI_WIDTH = DEFAULT_SKI.skiRunWidth
