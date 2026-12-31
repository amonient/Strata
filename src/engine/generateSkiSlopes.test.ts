import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildTerrainParams, DEFAULT_SHAPING, TERRAIN_PRESETS } from '../presets.ts'
import type { ShapingParams } from '../presets.ts'
import type { Heightmap, SkiDifficulty, SkiHub, SkiManualHub, SkiRun, TerrainParams } from '../types/terrain.ts'
import { generateHeightmap } from './generateHeightmap.ts'
import { applySkiSlopes, countRequestedRuns } from './generateSkiSlopes.ts'
import { measureChange, measureGap, measureRun, measureWaterGap, SKI_RULES, TARGET_WORLD_HEIGHT } from './skiMeasure.ts'
import type { MapPoint } from './skiMeasure.ts'
import { SKI_RANGES } from './skiRules.ts'
import { DEFAULT_WORLD_HEIGHT, getMapSizeMeters } from './worldScale.ts'

const resort = TERRAIN_PRESETS.find(({ id }) => id === 'ski-resort')
assert.ok(resort)
const RESORT = { ...resort.shaping, worldHeight: TARGET_WORLD_HEIGHT }

function resortParams(edit: Partial<ShapingParams> = {}, resolution = 1025, seed = 1234) {
  return buildTerrainParams({ ...RESORT, ...edit }, resolution, seed)
}

/** An even slope falling 1000 m from north to south, as a finished heightmap. */
function evenSlope(resolution: number, drop = 1000 / 1500): Float32Array {
  return Float32Array.from(
    { length: resolution * resolution },
    (_, i) => 0.1 + drop * (1 - Math.floor(i / resolution) / (resolution - 1)),
  )
}

/** Measure every rule independently of the generator's own checks. */
function assertRules(final: Heightmap, original: Heightmap, params: TerrainParams): void {
  const { resolution } = params
  const ski = final.skiSlopes
  assert.ok(ski)
  const size = getMapSizeMeters(resolution)
  const map = { data: final.data, resolution, size, heightScale: params.worldHeight }
  const steepStep = Math.max(params.skiMaxStep, params.skiSteepStep)
  const change = measureChange(original.data, final.data, resolution, params.worldHeight, {
    step: params.skiMaxStep,
    steepStep,
  })
  assert.ok(Math.max(change.maxCut, change.maxFill) <= params.skiMaxCutFill + 1e-3)
  assert.ok(change.maxAddedStep <= params.skiMaxStep + 1e-3)
  assert.ok(change.maxAddedStepOnSteepGround <= steepStep + 1e-3)
  assert.equal(change.stepsOverLimit, 0)

  const runs = ski.runs.map((run) => ({
    run,
    points: run.points.map((point): MapPoint => ({ x: point.x * size, y: point.y * size })),
  }))
  for (const { run, points } of runs) {
    const measured = measureRun(map, points, run.widths)
    if (final.water !== undefined) {
      const gap = measureWaterGap(map, final.water, points, run.widths)
      assert.ok(gap.piste >= SKI_RULES.minWaterGap, `${run.id} is ${gap.piste} m from water`)
      assert.ok(gap.ends >= SKI_RULES.minHubWaterGap, `a hub of ${run.id} is ${gap.ends} m from it`)
    }
    const name = `${run.id} (${run.difficulty})`
    assert.ok(measured.maxGradient <= SKI_RULES.maxGradient[run.difficulty], `${name} gradient`)
    assert.ok(measured.longestFlat <= SKI_RULES.maxFlatLength, `${name} flat`)
    assert.ok(measured.maxRise <= SKI_RULES.maxRise, `${name} rise`)
    assert.ok(measured.maxSideTilt <= params.skiMaxSideTilt, `${name} side tilt`)
    assert.ok(measured.minTurnRadius >= params.skiMinTurnRadius, `${name} turn radius`)
    assert.ok(measured.minTurnRadius >= params.skiRunWidth / 2 + 5, `${name} turn radius`)
    assert.ok(!measured.selfCrossing, `${name} crosses itself`)
    assert.ok(measured.switchbackGap >= params.skiMinGap, `${name} switchbacks`)
    assert.ok(Math.abs(run.length - measured.length) < 1, `${name} length`)
    assert.equal(run.width, params.skiRunWidth)
    assert.ok(measured.maxWidth <= params.skiRunWidth, `${name} too wide`)
    const narrowest = params.skiNarrowRuns ? SKI_RULES.minPisteWidth : params.skiRunWidth
    assert.ok(measured.minWidth >= narrowest, `${name} narrows to ${measured.minWidth} m`)
    assert.ok(measured.maxWidthChange <= SKI_RULES.maxWidthChange + 1e-6, `${name} width change`)
    for (const other of runs) {
      if (other.run === run) continue
      const shared: MapPoint[] = []
      if (run.topHubId === other.run.topHubId) shared.push(points[0])
      if (run.bottomHubId === other.run.bottomHubId) shared.push(points[points.length - 1])
      const gap = measureGap(points, other.points, shared, run.widths, other.run.widths)
      assert.ok(gap >= params.skiMinGap, `${name} is ${gap} m from ${other.run.id}`)
    }
  }
}

function assertGenerated(params: TerrainParams): Heightmap {
  const final = generateHeightmap(params)
  assertRules(final, generateHeightmap({ ...params, skiSlopesEnabled: false }), params)
  return final
}

function countRuns(map: Heightmap, difficulty: SkiDifficulty): number {
  return map.skiSlopes?.runs.filter((run) => run.difficulty === difficulty).length ?? 0
}

describe('ski slopes on the Ski Resort preset', () => {
  const params = resortParams()
  const first = generateHeightmap(params)

  it('makes runs that pass every rule on the final terrain', () => {
    assertRules(first, generateHeightmap({ ...params, skiSlopesEnabled: false }), params)
    assert.ok(first.skiSlopes && first.skiSlopes.runs.length >= 4)
  })

  it('makes every run at the default height too', () => {
    const lower = resortParams({ worldHeight: DEFAULT_WORLD_HEIGHT })
    const map = generateHeightmap(lower)
    assertRules(map, generateHeightmap({ ...lower, skiSlopesEnabled: false }), lower)
    assert.equal(map.skiSlopes?.runs.length, 10)
  })

  it('starts high, ends low, and links every run to its hubs', () => {
    const ski = first.skiSlopes
    assert.ok(ski)
    assert.equal(ski.hubs.length, ski.topHubs.length + ski.bottomHubs.length)
    for (const run of ski.runs) {
      const top: SkiHub | undefined = ski.topHubs.find(({ id }) => id === run.topHubId)
      const bottom: SkiHub | undefined = ski.bottomHubs.find(({ id }) => id === run.bottomHubId)
      assert.ok(top && bottom)
      const end = run.points[run.points.length - 1]
      const size = getMapSizeMeters(params.resolution)
      assert.ok(Math.hypot(run.points[0].x - top.x, run.points[0].y - top.y) * size < 0.01)
      assert.ok(Math.hypot(end.x - bottom.x, end.y - bottom.y) * size < 0.01)
      assert.ok(run.drop > 200)
    }
  })

  it('explains every requested run that is missing', () => {
    const diagnostics = first.skiSlopes?.diagnostics
    assert.ok(diagnostics)
    assert.equal(diagnostics.requestedRuns, 10)
    assert.equal(diagnostics.acceptedRuns, first.skiSlopes?.runs.length)
    const missing = diagnostics.issues.filter(({ difficulty }) => difficulty !== undefined)
    assert.equal(missing.length, diagnostics.requestedRuns - diagnostics.acceptedRuns)
    assert.ok(missing.every(({ message }) => message.length > 20))
  })

  it('gives identical results for identical seeds', () => {
    const second = generateHeightmap(params)
    assert.deepEqual(second.skiSlopes, first.skiSlopes)
    assert.ok(Buffer.from(second.data.buffer).equals(Buffer.from(first.data.buffer)))
    const other = generateHeightmap(resortParams({}, 1025, 42))
    assert.notDeepEqual(other.skiSlopes?.runs, first.skiSlopes?.runs)
  })
})

describe('many ski runs', () => {
  it('makes more than 20 valid runs, spread over the whole map', () => {
    const params = resortParams(
      { skiEasyRuns: 4, skiIntermediateRuns: 8, skiHardRuns: 14 },
      2049,
    )
    const { skiSlopes } = assertGenerated(params)
    assert.ok(skiSlopes && skiSlopes.runs.length > 20)
    for (const [east, south] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const inQuarter: SkiRun[] = skiSlopes.runs.filter(
        ({ points: [start] }) => Number(start.x >= 0.5) === east && Number(start.y >= 0.5) === south,
      )
      assert.ok(inQuarter.length > 0, `no runs in quarter ${east},${south}`)
    }
  })

  it('keeps what fits, explains the rest and reports progress', () => {
    const params = resortParams({ skiEasyRuns: 0, skiIntermediateRuns: 0, skiHardRuns: 100 })
    const progress: number[] = []
    const { skiSlopes } = generateHeightmap(params, (done, total) => {
      assert.equal(total, 100)
      progress.push(done)
    })
    assert.ok(skiSlopes?.diagnostics)
    const { runs, diagnostics } = skiSlopes
    assert.ok(runs.length > 3 && runs.length < 100)
    assert.equal(runs.length + diagnostics.issues.length, 100)
    assert.deepEqual(progress, Array.from({ length: 100 }, (_, i) => i))
  })
})

describe('ski settings', () => {
  it('keeps custom limits', () => {
    const params = resortParams({
      skiEasyRuns: 1,
      skiIntermediateRuns: 2,
      skiHardRuns: 2,
      skiRunWidth: 30,
      skiMinTurnRadius: 55,
      skiMinGap: 80,
      skiMaxSideTilt: 6,
      skiMaxCutFill: 10,
      skiMaxStep: 0.8,
    })
    assert.ok((assertGenerated(params).skiSlopes?.runs.length ?? 0) > 0)
  })

  it('keeps the old limits when the steep-ground settings are turned off', () => {
    const params = resortParams({ skiSteepStep: 1, skiNarrowRuns: false })
    const runs = assertGenerated(params).skiSlopes?.runs ?? []
    assert.ok(runs.length >= 4)
    assert.ok(runs.every(({ widths }) => widths.every((width) => width === 45)))
  })

  it('narrows pistes on steep ground only, and keeps every rule there', () => {
    const even = applySkiSlopes(evenSlope(513, 0.3), 513, resortParams({}, 513)).runs
    assert.ok(even.length > 0)
    assert.ok(even.every(({ widths }) => widths.every((width) => width === 45)))

    const params = resortParams({ breakOffStrength: 0.35, breakOffScale: 3.5 }, 2049, 42)
    const runs = assertGenerated(params).skiSlopes?.runs ?? []
    assert.ok(runs.length >= 8, `${runs.length} runs`)
    assert.ok(runs.some(({ widths }) => widths.some((width) => width < 45)))
    for (const { points, widths } of runs) assert.equal(widths.length, points.length)
  })

  it('makes only the requested mix', () => {
    const map = generateHeightmap(
      resortParams({ skiEasyRuns: 0, skiIntermediateRuns: 0, skiHardRuns: 2 }),
    )
    assert.equal(countRuns(map, 'hard'), 2)
    assert.equal(map.skiSlopes?.runs.length, 2)
    assert.equal(map.skiSlopes?.diagnostics?.requestedRuns, 2)
  })

  it('checks runs after edge flattening', () => {
    const params = resortParams({ edgeFlatten: 1 })
    const map = assertGenerated(params)
    const { data } = map
    assert.ok((map.skiSlopes?.runs.length ?? 0) > 0)
    for (let i = 0; i < params.resolution; i++) assert.equal(data[i], 0)
  })

  it('leaves the water around an island untouched', () => {
    const params = resortParams({ islandMode: true, islandBorderHeight: 0.1, islandRadius: 0.95 })
    const map = assertGenerated(params)
    const original = generateHeightmap({ ...params, skiSlopesEnabled: false }).data
    const water = Math.fround(0.1)
    for (let i = 0; i < original.length; i++) {
      if (original[i] === water) assert.equal(map.data[i], water)
    }
  })

  it('refuses settings outside their range', () => {
    const base = buildTerrainParams(DEFAULT_SHAPING, 33, 1)
    for (const [name, [min, max]] of Object.entries(SKI_RANGES)) {
      for (const value of [min - 1, max + 1, Number.NaN]) {
        assert.throws(() => generateHeightmap({ ...base, [name]: value }), RangeError, name)
      }
    }
    for (const edit of [
      { skiEasyRuns: 1.5 },
      { skiEasyRuns: 0, skiIntermediateRuns: 0, skiHardRuns: 0 },
      { skiEasyRuns: 50, skiIntermediateRuns: 50, skiHardRuns: 1 },
      { skiHubMode: 'none' as never },
      { skiNarrowRuns: 1 as never },
      { softenMountains: 'on' as never },
      { skiManualHubs: [{ id: 'a', kind: 'top' as const, x: 2, y: 0 }] },
    ]) {
      assert.throws(() => generateHeightmap({ ...base, ...edit }), RangeError)
    }
    assert.equal(countRequestedRuns(base), 10)
  })
})

describe('manual hubs', () => {
  const resolution = 513
  const hubs = (topY: number, bottomY: number): SkiManualHub[] => [
    { id: 'summit', kind: 'top', x: 0.5, y: topY },
    { id: 'base', kind: 'bottom', x: 0.55, y: bottomY },
  ]
  const params = (skiManualHubs: SkiManualHub[]) =>
    resortParams(
      { skiHubMode: 'manual', skiManualHubs, skiEasyRuns: 0, skiIntermediateRuns: 1, skiHardRuns: 0 },
      resolution,
    )

  it('connects hubs exactly where they were placed', () => {
    const data = evenSlope(resolution, 0.45)
    const ski = applySkiSlopes(data, resolution, params(hubs(0.2, 0.8)))
    assert.equal(ski.runs.length, 1)
    const { points } = ski.runs[0]
    assert.ok(Math.hypot(points[0].x - 0.5, points[0].y - 0.2) < 1e-6)
    assert.ok(Math.hypot(points[points.length - 1].x - 0.55, points[points.length - 1].y - 0.8) < 1e-6)
  })

  it('refuses a run that would go uphill and says so', () => {
    const data = evenSlope(resolution, 0.45)
    const before = data.slice()
    const ski = applySkiSlopes(data, resolution, params(hubs(0.8, 0.2)))
    assert.equal(ski.runs.length, 0)
    assert.deepEqual(data, before)
    const codes = ski.diagnostics?.issues.map(({ code }) => code)
    assert.deepEqual(codes, ['no_route', 'hub_unused', 'hub_unused'])
  })

  it('uses hubs placed by hand first, also where only a shorter run fits', () => {
    // A resort slope with much longer descents elsewhere on the map.
    const placed: SkiManualHub[] = [{ id: 'mine', kind: 'bottom', x: 0.5, y: 0.5 }]
    const settings = { skiEasyRuns: 0, skiIntermediateRuns: 2, skiHardRuns: 0 }
    const withHubs = (skiManualHubs: SkiManualHub[]) =>
      applySkiSlopes(
        evenSlope(1025, 0.7),
        1025,
        resortParams({ ...settings, skiManualHubs }, 1025),
      ).runs
    const longest = Math.max(...withHubs([]).map(({ drop }) => drop))
    const [first] = withHubs(placed)
    assert.equal(first.bottomHubId, 'mine')
    assert.ok(first.drop < longest)

    const [fromTop] = withHubs([{ id: 'mine', kind: 'top', x: 0.5, y: 0.7 }])
    assert.equal(fromTop.topHubId, 'mine')
    assert.ok(fromTop.drop < longest)
  })

  it('asks for the hub that is missing', () => {
    const ski = applySkiSlopes(evenSlope(resolution), resolution, params(hubs(0.2, 0.8).slice(0, 1)))
    assert.match(ski.diagnostics?.issues[0].message ?? '', /at least one bottom hub/)
  })
})

describe('terrain without runs', () => {
  it('makes no runs on flat terrain and leaves it unchanged', () => {
    for (const relief of [0, 0.05]) {
      const data = evenSlope(257, relief)
      const before = data.slice()
      const ski = applySkiSlopes(data, 257, resortParams({}, 257))
      assert.equal(ski.runs.length, 0)
      assert.equal(ski.diagnostics?.issues[0].code, 'no_mountain')
      assert.deepEqual(data, before)
    }
  })

  it('makes no runs on a map too small for one', () => {
    const map = generateHeightmap(resortParams({}, 33))
    assert.equal(map.skiSlopes?.runs.length, 0)
    assert.equal(map.skiSlopes?.diagnostics?.issues[0].code, 'no_mountain')
  })

  it('gives every other preset valid runs or a reason', () => {
    for (const preset of TERRAIN_PRESETS) {
      if (preset.id === 'ski-resort') continue
      const params = buildTerrainParams({ ...preset.shaping, skiSlopesEnabled: true }, 513, 7)
      const ski = assertGenerated(params).skiSlopes
      assert.ok(ski && (ski.runs.length === 10 || ski.diagnostics!.issues.length > 0), preset.id)
    }
  })

  it('ignores every ski setting while ski slopes are off', () => {
    const plain = generateHeightmap(resortParams({ skiSlopesEnabled: false }, 257))
    const edited = generateHeightmap(
      resortParams(
        {
          skiSlopesEnabled: false,
          skiHardRuns: 9,
          skiRunWidth: 60,
          skiMaxStep: 3,
          skiSteepStep: 1,
          skiNarrowRuns: false,
        },
        257,
      ),
    )
    assert.equal(plain.skiSlopes, undefined)
    assert.deepEqual(edited.data, plain.data)
  })
})

describe('ski slopes beside water', () => {
  const wet = (edit: Partial<ShapingParams> = {}, seed = 1234) =>
    resortParams({ waterEnabled: true, ...edit }, 1025, seed)

  it('keep every rule and never change a lake or river bed', () => {
    for (const params of [wet({ waterRivers: 1 }, 42), wet({ worldHeight: DEFAULT_WORLD_HEIGHT })]) {
      const dry = generateHeightmap({ ...params, skiSlopesEnabled: false })
      const map = generateHeightmap(params)
      assertRules(map, dry, params)
      assert.ok(map.skiSlopes && map.skiSlopes.runs.length >= 4)
      assert.deepEqual(map.water, dry.water)
      const { water, width, data } = map
      assert.ok(water)
      const samples = (width - 1) / water.columns
      for (let i = 0; i < data.length; i++) {
        const row = Math.min(water.columns - 1, Math.floor(Math.floor(i / width) / samples))
        const column = Math.min(water.columns - 1, Math.floor((i % width) / samples))
        const lake = water.lakes[water.cells[row * water.columns + column] - 1]
        if (lake !== undefined && dry.data[i] < lake.level) assert.equal(data[i], dry.data[i])
      }
      for (const { x, y } of water.rivers.flatMap(({ points }) => points)) {
        const i = Math.round(y * (width - 1)) * width + Math.round(x * (width - 1))
        assert.equal(data[i], dry.data[i])
      }
    }
  })

  it('refuse a hub placed in a lake and say so', () => {
    const lake = generateHeightmap(wet({ skiSlopesEnabled: false })).water?.lakes[0]
    assert.ok(lake)
    const hub: SkiManualHub = { id: 'wet', kind: 'bottom', x: lake.x, y: lake.y }
    const { skiSlopes } = generateHeightmap(wet({ skiHubMode: 'hybrid', skiManualHubs: [hub] }))
    assert.ok(skiSlopes && skiSlopes.runs.length > 0)
    assert.ok(skiSlopes.runs.every(({ bottomHubId }) => bottomHubId !== 'wet'))
    const issues = skiSlopes.diagnostics?.issues.filter(({ hubId }) => hubId === 'wet')
    assert.deepEqual(issues?.map(({ code }) => code), ['hub_in_water'])

    const only = generateHeightmap(wet({ skiHubMode: 'manual', skiManualHubs: [hub] })).skiSlopes
    assert.equal(only?.runs.length, 0)
    assert.ok(only?.diagnostics?.issues.some(({ message }) => message.includes('away from water')))
  })
})
