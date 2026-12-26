import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { generateHeightmap } from './engine/generateHeightmap.ts'
import {
  buildTerrainParams,
  DEFAULT_COAST,
  DEFAULT_FRACTURE,
  DEFAULT_SHAPING,
  findMatchingPresetId,
  parseSeedInput,
  TERRAIN_PRESETS,
} from './presets.ts'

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

    const built = buildTerrainParams({ ...fractured.shaping }, 65, 1234)
    assert.equal(built.coastDetail, fractured.shaping.coastDetail)
    assert.equal(built.coastJaggedness, fractured.shaping.coastJaggedness)
    assert.equal(built.coastalShelfWidth, fractured.shaping.coastalShelfWidth)
    assert.equal(built.breakOffStrength, fractured.shaping.breakOffStrength)
    assert.equal(built.breakOffScale, fractured.shaping.breakOffScale)
    assert.equal(built.cliffSteepness, fractured.shaping.cliffSteepness)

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
