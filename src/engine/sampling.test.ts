import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildTerrainParams, TERRAIN_PRESETS } from '../presets.ts'
import type { ShapingParams } from '../presets.ts'
import type { TerrainParams } from '../types/terrain.ts'
import { createRainMaker, generateTerrain } from './generateHeightmap.ts'
import { listRainBlocks } from './rain.ts'
import { rainInParallel, sampleInParallel } from './samplePool.ts'
import type { Helper, RainBlockRequest, SampleBandRequest } from './samplePool.ts'
import {
  countHelpers,
  cropSamples,
  listRainedAreas,
  listSampleAreas,
  MAX_HELPERS,
  measureRange,
  sampleWindow,
  splitIntoBands,
  windowOfTile,
} from './sampling.ts'
import type { SampledArea } from './sampling.ts'
import { createTerrainField } from './terrainField.ts'
import { centreKey, terrainKey } from './terrainKey.ts'
import { getMapSizeMeters } from './worldScale.ts'

function paramsFor(
  id: string,
  resolution: number,
  edit: Partial<ShapingParams> = {},
  tile = { x: 0, y: 0 },
): TerrainParams {
  const preset = TERRAIN_PRESETS.find((candidate) => candidate.id === id)
  assert.ok(preset)
  return buildTerrainParams({ ...preset.shaping, ...edit }, resolution, 1234, undefined, tile)
}

const areasOf = (params: TerrainParams, hasCentre = false) =>
  listSampleAreas(params, getMapSizeMeters(params.resolution), hasCentre)

function sampleBand({ params, band }: SampleBandRequest): Float32Array {
  const field = createTerrainField(params, getMapSizeMeters(params.resolution))
  return sampleWindow(field, params.resolution, band)
}

/** What `helpers` workers would make, each band with a field of its own. */
function sampleInBands(params: TerrainParams, helpers: number): SampledArea[] {
  return areasOf(params).map((area) => ({
    area,
    bands: splitIntoBands(area, helpers).map((band) => sampleBand({ params, band })),
  }))
}

describe('sharing the sampling between cores', () => {
  const cases: [string, TerrainParams][] = [
    ['a preset', paramsFor('sharp-alpine', 129)],
    ['mountains at a real size', paramsFor('ski-resort', 129, { skiSlopesEnabled: false, lowestSummit: 0.5 })],
    ['an island', paramsFor('fractured-island-crags', 129)],
    ['a neighbour', paramsFor('sharp-alpine', 129, {}, { x: 1, y: -1 })],
    [
      'a neighbour with erosion and softening',
      paramsFor('sharp-alpine', 129, { erosionIterations: 5, softenMountains: true }, { x: -1, y: 0 }),
    ],
  ]
  for (const [name, params] of cases) {
    it(`gives the same terrain for any number of helpers: ${name}`, () => {
      const alone = generateTerrain(params)
      for (const helpers of [2, 3, 8]) {
        const samples = sampleInBands(params, helpers)
        assert.deepEqual(generateTerrain(params, { samples }), alone, `${helpers} helpers`)
      }
    })
  }

  it('makes samples itself when they are missing or incomplete', () => {
    const params = paramsFor('sharp-alpine', 65)
    const alone = generateTerrain(params)
    const samples = sampleInBands(params, 2)
    samples[0].bands.pop()
    assert.deepEqual(generateTerrain(params, { samples }), alone)
    assert.deepEqual(generateTerrain(params, { samples: [] }), alone)
  })

  it('covers every row once, also with more bands than rows', () => {
    const area = { column: -5, row: -7, width: 3, height: 10 }
    for (const helpers of [1, 2, 7, 8]) {
      let row = area.row
      for (const band of splitIntoBands(area, helpers)) {
        assert.equal(band.row, row)
        assert.ok(band.height > 0)
        row += band.height
      }
      assert.equal(row, area.row + area.height)
    }
  })
})

describe('countHelpers', () => {
  const large = 4097 ** 2
  it('suits any number of cores', () => {
    const expected: [number | undefined, number][] = [
      [undefined, 0], [Number.NaN, 0], [0, 0], [1, 0],
      [2, 2], [3, 2], [4, 3], [6, 5], [8, 7], [9, 8], [16, MAX_HELPERS], [128, MAX_HELPERS],
    ]
    for (const [cores, helpers] of expected) {
      assert.equal(countHelpers(cores, large), helpers, `${cores} cores`)
    }
  })

  it('starts none for small maps, and fewer for medium ones', () => {
    assert.equal(countHelpers(16, 513 ** 2), 0)
    assert.equal(countHelpers(16, 1025 ** 2), 4)
  })
})

class FakeHelper<Request = SampleBandRequest> implements Helper {
  onmessage: Helper['onmessage'] = null
  onerror: Helper['onerror'] = null
  onmessageerror: Helper['onmessageerror'] = null
  terminated = false
  readonly answer: (helper: FakeHelper<Request>, request: Request) => void

  constructor(answer: FakeHelper<Request>['answer']) {
    this.answer = answer
  }
  postMessage(request: Request): void {
    this.answer(this, request)
  }
  terminate(): void {
    this.terminated = true
  }
}

describe('sampleInParallel', () => {
  const params = paramsFor('sharp-alpine', 65)
  const reply = (delay: number) => (helper: FakeHelper, request: SampleBandRequest) => {
    setTimeout(() => {
      const event = { data: sampleBand(request) } as MessageEvent
      helper.onmessage?.call(helper as unknown as Worker, event)
    }, delay)
  }
  const fail = (helper: FakeHelper) => {
    setTimeout(() => {
      const event = { preventDefault() {} } as ErrorEvent
      helper.onerror?.call(helper as unknown as AbstractWorker, event)
    }, 1)
  }
  const start = (answers: FakeHelper['answer'][], signal?: AbortSignal) => {
    const helpers: FakeHelper[] = []
    const create = () => {
      const helper = new FakeHelper(answers[helpers.length])
      helpers.push(helper)
      return helper
    }
    return { helpers, result: sampleInParallel(params, areasOf(params), answers.length, create, signal) }
  }

  it('puts bands in order when helpers differ in speed', async () => {
    const { helpers, result } = start([reply(9), reply(1), reply(3)])
    const samples = await result
    assert.ok(samples)
    assert.deepEqual(generateTerrain(params, { samples }), generateTerrain(params))
    assert.ok(helpers.every(({ terminated }) => terminated))
  })

  it('gives up without an error when a helper fails', async () => {
    const { helpers, result } = start([reply(1), fail])
    assert.equal(await result, null)
    assert.ok(helpers.every(({ terminated }) => terminated))
  })

  it('gives up without an error when helpers cannot be started', async () => {
    let made: FakeHelper | undefined
    const result = await sampleInParallel(params, areasOf(params), 3, () => {
      if (made !== undefined) throw new Error('No more workers.')
      return (made = new FakeHelper(reply(1)))
    })
    assert.equal(result, null)
    assert.equal(made?.terminated, true)
  })

  it('stops all helpers when it is aborted', async () => {
    const controller = new AbortController()
    const { helpers, result } = start([reply(20), reply(20)], controller.signal)
    controller.abort()
    await assert.rejects(result, { name: 'AbortError' })
    assert.ok(helpers.every(({ terminated }) => terminated))
    await assert.rejects(start([reply(1)], controller.signal).result, { name: 'AbortError' })
  })
})

describe('rainInParallel', () => {
  type Answer = FakeHelper<RainBlockRequest>['answer']
  const wet = { rainEnabled: true }
  const reply = (delay: number): Answer => (helper, { params, range, raw, block }) => {
    setTimeout(() => {
      const event = { data: createRainMaker(params, range)(raw, block).change } as MessageEvent
      helper.onmessage?.call(helper as unknown as Worker, event)
    }, delay)
  }
  const failAfter = (count: number): Answer => {
    let answered = 0
    return (helper, request) => {
      if (answered++ < count) return reply(1)(helper, request)
      setTimeout(() => {
        const event = { preventDefault() {} } as ErrorEvent
        helper.onerror?.call(helper as unknown as AbstractWorker, event)
      }, 1)
    }
  }
  const start = (params: TerrainParams, answers: Answer[], signal?: AbortSignal) => {
    const samples = sampleInBands(params, 3)
    const range = measureRange(cropSamples(samples[0], windowOfTile({ x: 0, y: 0 }, params.resolution)))
    const blocks = listRainBlocks(listRainedAreas(params, getMapSizeMeters(params.resolution), false))
    const helpers: FakeHelper<RainBlockRequest>[] = []
    const create = () => {
      const helper = new FakeHelper(answers[helpers.length])
      helpers.push(helper)
      return helper
    }
    return {
      samples,
      helpers,
      result: rainInParallel(params, range, samples, blocks, answers.length, create, signal),
    }
  }

  const cases: [string, TerrainParams][] = [
    ['the centre', paramsFor('sharp-alpine', 65, wet)],
    ['a neighbour', paramsFor('sharp-alpine', 65, wet, { x: 1, y: -1 })],
    ['an island', paramsFor('fractured-island-crags', 65, wet, { x: 0, y: 1 })],
    ['a neighbour with erosion', paramsFor('sharp-alpine', 65, { ...wet, erosionIterations: 5 }, { x: -1, y: 0 })],
  ]
  for (const [name, params] of cases) {
    it(`gives the same rain in any order, and what is missing is made: ${name}`, async () => {
      const { samples, helpers, result } = start(params, [reply(9), reply(1), reply(4)])
      const rain = await result
      assert.ok(rain)
      assert.ok(helpers.every(({ terminated }) => terminated))
      const alone = generateTerrain(params)
      assert.deepEqual(generateTerrain(params, { samples, rain }), alone)
      assert.deepEqual(generateTerrain(params, { rain: rain.slice(1).reverse() }), alone)
    })
  }

  it('gives up without an error when a helper fails halfway', async () => {
    const { helpers, result } = start(paramsFor('sharp-alpine', 65, wet), [reply(5), failAfter(1)])
    assert.equal(await result, null)
    assert.ok(helpers.every(({ terminated }) => terminated))
  })

  it('stops when it is aborted', async () => {
    const controller = new AbortController()
    const params = paramsFor('sharp-alpine', 65, wet)
    const { helpers, result } = start(params, [reply(20), reply(20)], controller.signal)
    controller.abort()
    await assert.rejects(result, { name: 'AbortError' })
    assert.ok(helpers.every(({ terminated }) => terminated))
  })
})

describe('reusing the terrain when only ski settings change', () => {
  const resort = (edit: Partial<ShapingParams> = {}, tile?: { x: number; y: number }) =>
    paramsFor('ski-resort', 257, { skiEasyRuns: 1, skiIntermediateRuns: 1, skiHardRuns: 0, ...edit }, tile)

  it('gives the same runs and heights as starting over', () => {
    for (const edit of [
      {},
      { softenMountains: true, edgeFlatten: 0.5 },
      { waterEnabled: true },
    ]) {
      const first = generateTerrain(resort(edit), { keepWithoutRuns: true })
      assert.ok(first.withoutRuns)
      const off = resort({ ...edit, skiSlopesEnabled: false })
      assert.deepEqual(first.withoutRuns, generateTerrain(off).heightmap.data)

      const changed = resort({ ...edit, skiRunWidth: 32, skiMinGap: 60 })
      assert.equal(terrainKey(changed), terrainKey(resort(edit)))
      assert.equal(terrainKey(off), terrainKey(resort(edit)))
      const reused = generateTerrain(changed, {
        withoutRuns: {
          data: first.withoutRuns,
          centre: first.centre,
          water: first.heightmap.water,
        },
      })
      assert.deepEqual(reused, generateTerrain(changed))
    }
  })

  it('starts over for anything that shapes the ground', () => {
    const key = terrainKey(resort())
    const { skiSlopesEnabled: _, ...others } = resort()
    const harmless = new Set(['worldHeight', 'byteOrder', 'flipY', 'rainStrength', 'rainUnevenness'])
    for (const [name, value] of Object.entries(others)) {
      if (name.startsWith('ski')) continue
      const other = typeof value === 'number' ? value + 1 : typeof value === 'boolean' ? !value : 'x'
      const edited = { ...resort(), [name]: other } as TerrainParams
      assert.equal(terrainKey(edited) === key, harmless.has(name), name)
    }
    const soft = resort({ softenMountains: true })
    assert.notEqual(terrainKey({ ...soft, worldHeight: 2000 }), terrainKey(soft))
    const wet = resort({ waterEnabled: true })
    assert.notEqual(terrainKey({ ...wet, worldHeight: 2000 }), terrainKey(wet))
    const rainy = resort({ rainEnabled: true })
    for (const other of [{ worldHeight: 2000 }, { rainStrength: 0.5 }, { rainUnevenness: 0 }]) {
      assert.notEqual(terrainKey({ ...rainy, ...other }), terrainKey(rainy))
    }
  })

  it('knows the centre again from any neighbour', () => {
    assert.equal(centreKey(resort({}, { x: 2, y: 1 })), centreKey(resort()))
    assert.equal(centreKey(resort({ edgeFlatten: 1 })), centreKey(resort()))
    assert.equal(centreKey(resort({ waterEnabled: true })), centreKey(resort()))
    assert.notEqual(centreKey(resort({ octaves: 3 })), centreKey(resort()))
  })
})
