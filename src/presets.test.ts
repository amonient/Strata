import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { generateHeightmap } from './engine/generateHeightmap.ts'
import {
  buildTerrainParams,
  DEFAULT_COAST,
  DEFAULT_EDGE,
  DEFAULT_EROSION,
  DEFAULT_FRACTURE,
  DEFAULT_SHAPING,
  DEFAULT_SKI,
  findMatchingPresetId,
  parseSeedInput,
  TERRAIN_PRESETS,
} from './presets.ts'
import type { ShapingParams } from './presets.ts'
import type { SkiManualHub } from './types/terrain.ts'

describe('parseSeedInput', () => {
  it('parses safe integer strings as numeric seeds and hashes other text', () => {
    assert.equal(parseSeedInput('1234'), 1234)
    assert.equal(parseSeedInput('  -7  '), -7)
    assert.equal(parseSeedInput('+42'), 42)
    assert.equal(parseSeedInput('alpine pass'), 'alpine pass')
    assert.equal(parseSeedInput('Alpine Pass #7'), 'Alpine Pass #7')
    assert.equal(parseSeedInput(''), 0)
    assert.equal(parseSeedInput('   '), 0)
    assert.equal(parseSeedInput('1.5'), '1.5')
    assert.equal(parseSeedInput('999999999999999999999999'), '999999999999999999999999')
  })
})

describe('terrain presets and parameter building', () => {
  it('starts on a matching preset and finds presets after edits', () => {
    assert.equal(findMatchingPresetId(DEFAULT_SHAPING), 'sharp-alpine')

    for (const preset of TERRAIN_PRESETS) {
      assert.equal(findMatchingPresetId({ ...preset.shaping }), preset.id)
    }

    assert.equal(
      findMatchingPresetId({ ...DEFAULT_SHAPING, scale: DEFAULT_SHAPING.scale + 0.1 }),
      null,
    )
    assert.equal(findMatchingPresetId({ ...DEFAULT_SHAPING, terraceEnabled: true }), null)
    assert.equal(findMatchingPresetId({ ...DEFAULT_SHAPING, islandMode: true }), null)
    assert.equal(
      findMatchingPresetId({
        ...DEFAULT_SHAPING,
        erosionIterations: DEFAULT_SHAPING.erosionIterations + 1,
      }),
      null,
    )
    assert.equal(
      findMatchingPresetId({ ...DEFAULT_SHAPING, erosionTalus: 0.01 }),
      null,
    )
    assert.equal(
      findMatchingPresetId({ ...DEFAULT_SHAPING, erosionStrength: 0.8 }),
      null,
    )
    assert.equal(
      findMatchingPresetId({ ...DEFAULT_SHAPING, edgeFlatten: 0.5 }),
      null,
    )
    assert.equal(DEFAULT_SHAPING.edgeFlatten, DEFAULT_EDGE.edgeFlatten)
    assert.equal(DEFAULT_EDGE.edgeFlatten, 0)
    for (const preset of TERRAIN_PRESETS) {
      assert.equal(preset.shaping.edgeFlatten, 0)
      assert.equal(preset.shaping.rainEnabled, false)
    }

    // Ski slopes are off by default. Every starter preset has the default ski
    // settings and no manual hubs; only Ski Resort turns ski slopes on.
    for (const key of Object.keys(DEFAULT_SKI) as Array<keyof typeof DEFAULT_SKI>) {
      assert.deepEqual(DEFAULT_SHAPING[key], DEFAULT_SKI[key])
      for (const preset of TERRAIN_PRESETS) {
        const expected =
          key === 'skiSlopesEnabled' ? preset.id === 'ski-resort' : DEFAULT_SKI[key]
        assert.deepEqual(preset.shaping[key], expected)
      }
    }
    assert.deepEqual(DEFAULT_SHAPING.skiManualHubs, [])
    assert.equal(
      findMatchingPresetId({ ...DEFAULT_SHAPING, skiManualHubs: [] }),
      'sharp-alpine',
    )

    const skiEdits: Partial<ShapingParams>[] = [
      { rainEnabled: true },
      { rainStrength: 0.5 },
      { rainUnevenness: 0 },
      { skiSlopesEnabled: true },
      { skiHubMode: 'auto' },
      { skiHubMode: 'manual' },
      { skiEasyRuns: 1 },
      { skiIntermediateRuns: 5 },
      { skiHardRuns: 0 },
      { skiRunWidth: 30 },
      { skiMinTurnRadius: 60 },
      { skiMinGap: 80 },
      { skiMaxSideTilt: 5 },
      { skiMaxCutFill: 10 },
      { skiMaxStep: 0.5 },
      { skiSteepStep: 1 },
      { skiNarrowRuns: false },
      { softenMountains: true },
      { skiShowOverlay: false },
      { skiManualHubs: [{ id: 'top-1', kind: 'top', x: 0.5, y: 0.2 }] },
    ]
    for (const edit of skiEdits) {
      assert.equal(findMatchingPresetId({ ...DEFAULT_SHAPING, ...edit }), null)
    }
  })

  it('maps ski slope settings into TerrainParams with independent manual hubs', () => {
    const manualHubs: SkiManualHub[] = [
      { id: 'peak', kind: 'top', x: 0.42, y: 0.18 },
      { id: 'valley', kind: 'bottom', x: 0.58, y: 0.82 },
    ]
    const shaping: ShapingParams = {
      ...DEFAULT_SHAPING,
      skiSlopesEnabled: true,
      skiHubMode: 'manual',
      skiEasyRuns: 2,
      skiIntermediateRuns: 5,
      skiHardRuns: 1,
      skiRunWidth: 31,
      skiMinTurnRadius: 60,
      skiMinGap: 55,
      skiMaxSideTilt: 6,
      skiMaxCutFill: 12,
      skiMaxStep: 0.8,
      skiSteepStep: 1.4,
      skiNarrowRuns: false,
      softenMountains: true,
      skiShowOverlay: false,
      skiManualHubs: manualHubs,
    }
    const built = buildTerrainParams(shaping, 257, 'ski-seed')
    assert.equal(built.skiSlopesEnabled, true)
    assert.equal(built.skiHubMode, 'manual')
    assert.equal(built.skiEasyRuns, 2)
    assert.equal(built.skiIntermediateRuns, 5)
    assert.equal(built.skiHardRuns, 1)
    assert.equal(built.skiRunWidth, 31)
    assert.equal(built.skiMinTurnRadius, 60)
    assert.equal(built.skiMinGap, 55)
    assert.equal(built.skiMaxSideTilt, 6)
    assert.equal(built.skiMaxCutFill, 12)
    assert.equal(built.skiMaxStep, 0.8)
    assert.equal(built.skiSteepStep, 1.4)
    assert.equal(built.skiNarrowRuns, false)
    assert.equal(built.softenMountains, true)
    assert.equal(built.skiShowOverlay, false)
    assert.deepEqual(built.skiManualHubs, manualHubs)
    assert.notEqual(built.skiManualHubs, manualHubs)
    assert.notEqual(built.skiManualHubs[0], manualHubs[0])
    assert.notEqual(built.skiManualHubs[1], manualHubs[1])
  })

  it('includes a Central Island Peak preset that enables island mode', () => {
    const island = TERRAIN_PRESETS.find((preset) => preset.id === 'central-island-peak')
    assert.ok(island)
    assert.equal(island.shaping.islandMode, true)
    assert.ok(island.shaping.islandBorderHeight >= 0 && island.shaping.islandBorderHeight <= 1)
    assert.ok(island.shaping.islandRadius >= 0.1 && island.shaping.islandRadius <= 1)
    assert.ok(island.shaping.islandFalloff >= 0.1 && island.shaping.islandFalloff <= 5)
    assert.ok(island.shaping.islandNoiseWarp >= 0 && island.shaping.islandNoiseWarp <= 0.5)

    const built = buildTerrainParams({ ...island.shaping }, 65, 1234)
    assert.equal(built.islandMode, true)
    assert.equal(built.islandBorderHeight, island.shaping.islandBorderHeight)
    assert.equal(built.islandRadius, island.shaping.islandRadius)
    assert.equal(built.islandFalloff, island.shaping.islandFalloff)
    assert.equal(built.islandNoiseWarp, island.shaping.islandNoiseWarp)
    assert.equal(built.coastDetail, island.shaping.coastDetail)
    assert.equal(built.coastJaggedness, island.shaping.coastJaggedness)
    assert.equal(built.coastalShelfWidth, island.shaping.coastalShelfWidth)
    assert.ok(built.coastDetail >= 0 && built.coastDetail <= 1)
    assert.ok(built.coastJaggedness >= 0 && built.coastJaggedness <= 1)
    assert.ok(built.coastalShelfWidth >= 0 && built.coastalShelfWidth <= 0.5)

    const map = generateHeightmap(built)
    const border = Math.fround(built.islandBorderHeight)
    for (let column = 0; column < map.width; column++) {
      assert.equal(map.data[column], border)
      assert.equal(map.data[(map.height - 1) * map.width + column], border)
    }
  })

  it('includes a Fractured Island & Crags preset with jagged coast and break-off', () => {
    const fractured = TERRAIN_PRESETS.find((preset) => preset.id === 'fractured-island-crags')
    assert.ok(fractured)
    assert.equal(fractured.shaping.islandMode, true)
    assert.ok(fractured.shaping.coastDetail > DEFAULT_COAST.coastDetail)
    assert.ok(fractured.shaping.coastJaggedness > DEFAULT_COAST.coastJaggedness)
    assert.ok(fractured.shaping.breakOffStrength > DEFAULT_FRACTURE.breakOffStrength)
    assert.ok(fractured.shaping.cliffSteepness > DEFAULT_FRACTURE.cliffSteepness)
    assert.ok(fractured.shaping.breakOffScale >= 0.5 && fractured.shaping.breakOffScale <= 16)
    assert.ok(fractured.shaping.erosionIterations > DEFAULT_EROSION.erosionIterations)

    // Erosion stays off for every other starter preset.
    assert.deepEqual(
      TERRAIN_PRESETS.filter((preset) => preset.shaping.erosionIterations > 0).map(
        (preset) => preset.id,
      ),
      ['fractured-island-crags'],
    )

    const built = buildTerrainParams({ ...fractured.shaping }, 65, 1234)
    assert.equal(built.coastDetail, fractured.shaping.coastDetail)
    assert.equal(built.coastJaggedness, fractured.shaping.coastJaggedness)
    assert.equal(built.coastalShelfWidth, fractured.shaping.coastalShelfWidth)
    assert.equal(built.breakOffStrength, fractured.shaping.breakOffStrength)
    assert.equal(built.breakOffScale, fractured.shaping.breakOffScale)
    assert.equal(built.cliffSteepness, fractured.shaping.cliffSteepness)
    assert.equal(built.erosionIterations, fractured.shaping.erosionIterations)
    assert.equal(built.erosionTalus, fractured.shaping.erosionTalus)
    assert.equal(built.erosionStrength, fractured.shaping.erosionStrength)

    const map = generateHeightmap(built)
    const border = Math.fround(built.islandBorderHeight)
    for (let column = 0; column < map.width; column++) {
      assert.equal(map.data[column], border)
      assert.equal(map.data[(map.height - 1) * map.width + column], border)
    }
    assert.ok(map.data.some((value) => value > border + 0.1))
  })

  it('disables terracing when the toggle is off and maps export flags', () => {
    const stepped = TERRAIN_PRESETS.find((preset) => preset.id === 'stepped-highland')
    assert.ok(stepped)

    const enabled = buildTerrainParams({ ...stepped.shaping }, 1025, 1234)
    assert.equal(enabled.terraceSteps, 8)
    assert.equal(enabled.terraceStrength, 0.85)
    assert.equal(enabled.byteOrder, 'little')
    assert.equal(enabled.flipY, true)
    assert.equal(enabled.invert, false)
    assert.equal(enabled.islandMode, false)
    assert.equal(enabled.islandBorderHeight, 0)
    assert.equal(enabled.islandRadius, 0.75)
    assert.equal(enabled.islandFalloff, 2)
    assert.equal(enabled.islandNoiseWarp, 0.15)
    assert.equal(enabled.coastDetail, DEFAULT_COAST.coastDetail)
    assert.equal(enabled.coastJaggedness, DEFAULT_COAST.coastJaggedness)
    assert.equal(enabled.coastalShelfWidth, DEFAULT_COAST.coastalShelfWidth)
    assert.equal(enabled.breakOffStrength, DEFAULT_FRACTURE.breakOffStrength)
    assert.equal(enabled.breakOffScale, DEFAULT_FRACTURE.breakOffScale)
    assert.equal(enabled.cliffSteepness, DEFAULT_FRACTURE.cliffSteepness)
    assert.equal(enabled.erosionIterations, DEFAULT_EROSION.erosionIterations)
    assert.equal(enabled.erosionTalus, DEFAULT_EROSION.erosionTalus)
    assert.equal(enabled.erosionStrength, DEFAULT_EROSION.erosionStrength)
    assert.equal(enabled.edgeFlatten, 0)

    const edgeFlattened = buildTerrainParams(
      { ...stepped.shaping, edgeFlatten: 0.65 },
      1025,
      1234,
    )
    assert.equal(edgeFlattened.edgeFlatten, 0.65)

    const disabled = buildTerrainParams(
      { ...stepped.shaping, terraceEnabled: false },
      1025,
      1234,
    )
    assert.equal(disabled.terraceSteps, 0)
    assert.equal(disabled.terraceStrength, 0)

    const macTopDown = buildTerrainParams({ ...DEFAULT_SHAPING }, 2017, 'alpine pass', {
      byteOrder: 'big',
      flipY: false,
    })
    assert.equal(macTopDown.byteOrder, 'big')
    assert.equal(macTopDown.flipY, false)
    assert.equal(macTopDown.seed, 'alpine pass')
    assert.equal(macTopDown.resolution, 2017)
  })

  it('produces valid generator params for every starter preset', () => {
    for (const preset of TERRAIN_PRESETS) {
      const params = buildTerrainParams({ ...preset.shaping }, 65, 1234)
      const map = generateHeightmap(params)

      assert.equal(map.width, 65)
      assert.equal(map.data.length, 65 * 65)
      assert.ok(map.data.every((value) => Number.isFinite(value) && value >= 0 && value <= 1))
    }
  })
})
