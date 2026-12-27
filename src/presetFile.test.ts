import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  createDefaultPresetFileState,
  createPresetDocument,
  createPresetFileName,
  DEFAULT_PRESET_PREVIEW,
  downloadPresetJson,
  parsePresetJson,
  PRESET_FILE_FORMAT,
  PRESET_FILE_VERSION,
  serializePresetJson,
} from './presetFile.ts'
import type { PresetFileState } from './presetFile.ts'
import {
  DEFAULT_EXPORT_SETTINGS,
  DEFAULT_RESOLUTION,
  DEFAULT_SEED_INPUT,
  DEFAULT_SHAPING,
  TERRAIN_PRESETS,
} from './presets.ts'

function sampleState(): PresetFileState {
  const fractured = TERRAIN_PRESETS.find((preset) => preset.id === 'fractured-island-crags')
  assert.ok(fractured)

  return {
    resolution: 2049,
    seedInput: '  Alpine Pass #7  ',
    shaping: {
      ...fractured.shaping,
      edgeFlatten: 0.65,
      terraceEnabled: true,
      erosionIterations: 12,
      skiSlopesEnabled: true,
      skiHubMode: 'manual',
      skiMountainScale: 0.8,
      skiRunWidth: 0.032,
      skiBaseSteepness: 1.75,
      skiSteepnessVariation: 0.4,
      skiWinding: 0.85,
      skiCarveDepth: 0.7,
      skiShowOverlay: false,
      skiManualHubs: [
        { id: 'summit-1', kind: 'top', x: 0.42, y: 0.18 },
        { id: 'base-1', kind: 'bottom', x: 0.55, y: 0.84 },
        { id: 'summit-2', kind: 'top', x: 0.7, y: 0.25 },
      ],
    },
    exportSettings: { byteOrder: 'big', flipY: false },
    preview: { kind: '3d', mode: 'grayscale', terrainHeightScale: 0.75 },
  }
}

describe('preset file serialization', () => {
  it('round-trips every app setting, including seed, resolution, modes, and export flags', () => {
    const state = sampleState()
    const text = serializePresetJson(state)
    assert.ok(text.endsWith('\n'))

    const raw = JSON.parse(text) as Record<string, unknown>
    assert.equal(raw.format, PRESET_FILE_FORMAT)
    assert.equal(raw.version, PRESET_FILE_VERSION)
    assert.equal(raw.resolution, 2049)
    assert.equal(raw.seed, '  Alpine Pass #7  ')
    assert.deepEqual(raw.exportSettings, { byteOrder: 'big', flipY: false })
    assert.deepEqual(raw.preview, {
      kind: '3d',
      mode: 'grayscale',
      terrainHeightScale: 0.75,
    })

    const parsed = parsePresetJson(text)
    assert.ok(!parsed.issues.includes('shaping.skiManualHubs'))
    assert.deepEqual(parsed.issues, [])
    assert.deepEqual(parsed.state, state)
    assert.deepEqual(parsed.state.shaping.skiManualHubs, state.shaping.skiManualHubs)
    // Parsed state must not share mutable buffers with the document creator.
    const document = createPresetDocument(state)
    assert.notEqual(document.shaping, state.shaping)
    assert.notEqual(document.shaping.skiManualHubs, state.shaping.skiManualHubs)
    for (let i = 0; i < state.shaping.skiManualHubs.length; i++) {
      assert.notEqual(
        document.shaping.skiManualHubs[i],
        state.shaping.skiManualHubs[i],
      )
    }
    assert.notEqual(document.exportSettings, state.exportSettings)
    assert.notEqual(document.preview, state.preview)
  })

  it('exports defaults for a fresh app state', () => {
    const document = createPresetDocument(createDefaultPresetFileState())
    assert.equal(document.format, 'strata-preset')
    assert.equal(document.version, 1)
    assert.equal(document.resolution, DEFAULT_RESOLUTION)
    assert.equal(document.seed, DEFAULT_SEED_INPUT)
    assert.deepEqual(document.shaping, DEFAULT_SHAPING)
    assert.deepEqual(document.exportSettings, DEFAULT_EXPORT_SETTINGS)
    assert.deepEqual(document.preview, DEFAULT_PRESET_PREVIEW)
    assert.equal(document.shaping.edgeFlatten, 0)
    assert.equal(document.shaping.skiSlopesEnabled, false)
    assert.deepEqual(document.shaping.skiManualHubs, [])
    assert.notEqual(document.shaping.skiManualHubs, DEFAULT_SHAPING.skiManualHubs)
  })
})

describe('preset file parsing and validation', () => {
  it('rejects non-JSON text, non-object documents, and foreign or future files', () => {
    assert.throws(() => parsePresetJson('not json'), /not valid JSON/)
    assert.throws(() => parsePresetJson(''), /not valid JSON/)
    assert.throws(() => parsePresetJson('[]'), /JSON object/)
    assert.throws(() => parsePresetJson('"hello"'), /JSON object/)
    assert.throws(() => parsePresetJson('null'), /JSON object/)
    assert.throws(
      () => parsePresetJson(JSON.stringify({ format: 'other-tool' })),
      /not a Strata preset/,
    )
    assert.throws(
      () => parsePresetJson(JSON.stringify({ format: 'strata-preset', version: 2 })),
      /Unsupported preset file version/,
    )
  })

  it('applies valid fields and falls back to defaults for missing or invalid ones', () => {
    const parsed = parsePresetJson(
      JSON.stringify({
        resolution: 513,
        seed: 4242,
        shaping: {
          scale: 5.5,
          octaves: 99,
          gain: -0.2,
          islandMode: 'yes',
          terraceEnabled: true,
          terraceSteps: 6,
          erosionIterations: 7.5,
          edgeFlatten: 0.4,
        },
        exportSettings: {
          byteOrder: 'mac',
          flipY: false,
        },
      }),
    )

    assert.equal(parsed.state.resolution, 513)
    assert.equal(parsed.state.seedInput, '4242')
    assert.equal(parsed.state.shaping.scale, 5.5)
    assert.equal(parsed.state.shaping.octaves, DEFAULT_SHAPING.octaves)
    assert.equal(parsed.state.shaping.gain, DEFAULT_SHAPING.gain)
    assert.equal(parsed.state.shaping.islandMode, DEFAULT_SHAPING.islandMode)
    assert.equal(parsed.state.shaping.terraceEnabled, true)
    assert.equal(parsed.state.shaping.terraceSteps, 6)
    assert.equal(parsed.state.shaping.erosionIterations, DEFAULT_SHAPING.erosionIterations)
    assert.equal(parsed.state.shaping.edgeFlatten, 0.4)
    assert.equal(parsed.state.shaping.scale, 5.5)
    assert.equal(parsed.state.exportSettings.byteOrder, DEFAULT_EXPORT_SETTINGS.byteOrder)
    assert.equal(parsed.state.exportSettings.flipY, false)
    assert.deepEqual(parsed.state.preview, DEFAULT_PRESET_PREVIEW)

    assert.equal(parsed.state.shaping.skiSlopesEnabled, DEFAULT_SHAPING.skiSlopesEnabled)
    assert.equal(parsed.state.shaping.skiHubMode, DEFAULT_SHAPING.skiHubMode)
    assert.deepEqual(parsed.state.shaping.skiManualHubs, [])

    assert.ok(parsed.issues.includes('shaping.octaves'))
    assert.ok(parsed.issues.includes('shaping.gain'))
    assert.ok(parsed.issues.includes('shaping.islandMode'))
    assert.ok(parsed.issues.includes('shaping.erosionIterations'))
    assert.ok(parsed.issues.includes('shaping.skiSlopesEnabled'))
    assert.ok(parsed.issues.includes('shaping.skiHubMode'))
    assert.ok(parsed.issues.includes('shaping.skiManualHubs'))
    assert.ok(parsed.issues.includes('exportSettings.byteOrder'))
    assert.ok(parsed.issues.includes('preview'))
    assert.ok(!parsed.issues.includes('resolution'))
    assert.ok(!parsed.issues.includes('seed'))
    assert.ok(!parsed.issues.includes('shaping.scale'))
    assert.ok(!parsed.issues.includes('shaping.edgeFlatten'))
    assert.ok(!parsed.issues.includes('exportSettings.flipY'))
  })

  it('validates ski slope fields and manual hubs with per-entry fallback', () => {
    const parsed = parsePresetJson(
      JSON.stringify({
        shaping: {
          skiSlopesEnabled: 'yes',
          skiHubMode: 'custom',
          skiMountainScale: 1.5,
          skiRunWidth: 0.001,
          skiBaseSteepness: 3,
          skiSteepnessVariation: -0.2,
          skiWinding: 1.2,
          skiCarveDepth: -1,
          skiShowOverlay: 1,
          skiManualHubs: [
            { id: 'ok-top', kind: 'top', x: 0.25, y: 0.2 },
            null,
            { id: 'bad-kind', kind: 'side', x: 0.5, y: 0.5 },
            { id: '   ', kind: 'bottom', x: 0.5, y: 0.8 },
            { id: 'bad-x', kind: 'bottom', x: 1.1, y: 0.8 },
            { id: 'bad-y', kind: 'bottom', x: 0.5, y: 'low' },
            { id: 'ok-bottom', kind: 'bottom', x: 1, y: 1 },
            { id: 'extra-top', kind: 'top', x: 0, y: 0, ignored: true },
          ],
        },
      }),
    )

    assert.equal(parsed.state.shaping.skiSlopesEnabled, DEFAULT_SHAPING.skiSlopesEnabled)
    assert.equal(parsed.state.shaping.skiHubMode, DEFAULT_SHAPING.skiHubMode)
    assert.equal(parsed.state.shaping.skiMountainScale, DEFAULT_SHAPING.skiMountainScale)
    assert.equal(parsed.state.shaping.skiRunWidth, DEFAULT_SHAPING.skiRunWidth)
    assert.equal(parsed.state.shaping.skiBaseSteepness, DEFAULT_SHAPING.skiBaseSteepness)
    assert.equal(
      parsed.state.shaping.skiSteepnessVariation,
      DEFAULT_SHAPING.skiSteepnessVariation,
    )
    assert.equal(parsed.state.shaping.skiWinding, DEFAULT_SHAPING.skiWinding)
    assert.equal(parsed.state.shaping.skiCarveDepth, DEFAULT_SHAPING.skiCarveDepth)
    assert.equal(parsed.state.shaping.skiShowOverlay, DEFAULT_SHAPING.skiShowOverlay)
    assert.deepEqual(parsed.state.shaping.skiManualHubs, [
      { id: 'ok-top', kind: 'top', x: 0.25, y: 0.2 },
      { id: 'ok-bottom', kind: 'bottom', x: 1, y: 1 },
      { id: 'extra-top', kind: 'top', x: 0, y: 0 },
    ])

    for (const path of [
      'shaping.skiSlopesEnabled',
      'shaping.skiHubMode',
      'shaping.skiMountainScale',
      'shaping.skiRunWidth',
      'shaping.skiBaseSteepness',
      'shaping.skiSteepnessVariation',
      'shaping.skiWinding',
      'shaping.skiCarveDepth',
      'shaping.skiShowOverlay',
      'shaping.skiManualHubs[1]',
      'shaping.skiManualHubs[2]',
      'shaping.skiManualHubs[3]',
      'shaping.skiManualHubs[4]',
      'shaping.skiManualHubs[5]',
    ]) {
      assert.ok(parsed.issues.includes(path), `expected issue for ${path}`)
    }
    for (const index of [0, 6, 7]) {
      assert.ok(!parsed.issues.includes(`shaping.skiManualHubs[${index}]`))
    }
    assert.ok(!parsed.issues.includes('shaping.skiManualHubs'))

    const nonArray = parsePresetJson(JSON.stringify({ shaping: { skiManualHubs: 'nope' } }))
    assert.deepEqual(nonArray.state.shaping.skiManualHubs, [])
    assert.ok(nonArray.issues.includes('shaping.skiManualHubs'))
  })

  it('falls back cleanly for unsupported resolutions, wrong types, and missing groups', () => {
    const parsed = parsePresetJson(
      JSON.stringify({
        resolution: 1000,
        seed: { value: 'nope' },
        shaping: {
          scale: 'big',
          lacunarity: 0,
          warpScale: Number.MAX_SAFE_INTEGER,
          valleyFloor: 0.9,
          terraceStrength: null,
          edgeFlatten: 1.5,
        },
        exportSettings: [],
        preview: {
          kind: 'vr',
          mode: 'grayscale',
          terrainHeightScale: 2,
        },
      }),
    )

    assert.equal(parsed.state.resolution, DEFAULT_RESOLUTION)
    assert.equal(parsed.state.seedInput, DEFAULT_SEED_INPUT)
    assert.equal(parsed.state.shaping.scale, DEFAULT_SHAPING.scale)
    assert.equal(parsed.state.shaping.lacunarity, DEFAULT_SHAPING.lacunarity)
    assert.equal(parsed.state.shaping.warpScale, DEFAULT_SHAPING.warpScale)
    assert.equal(parsed.state.shaping.valleyFloor, DEFAULT_SHAPING.valleyFloor)
    assert.equal(parsed.state.shaping.terraceStrength, DEFAULT_SHAPING.terraceStrength)
    assert.equal(parsed.state.shaping.edgeFlatten, DEFAULT_SHAPING.edgeFlatten)
    assert.deepEqual(parsed.state.exportSettings, DEFAULT_EXPORT_SETTINGS)
    assert.equal(parsed.state.preview.kind, DEFAULT_PRESET_PREVIEW.kind)
    assert.equal(parsed.state.preview.mode, 'grayscale')
    assert.equal(parsed.state.preview.terrainHeightScale, DEFAULT_PRESET_PREVIEW.terrainHeightScale)
    assert.ok(parsed.issues.includes('shaping.edgeFlatten'))
    assert.ok(parsed.issues.includes('preview.kind'))
    assert.ok(parsed.issues.includes('preview.terrainHeightScale'))
    assert.ok(parsed.issues.includes('exportSettings'))

    const empty = parsePresetJson('{}')
    assert.deepEqual(empty.state, createDefaultPresetFileState())
    assert.ok(empty.issues.includes('shaping'))
    assert.ok(empty.issues.includes('resolution'))
  })

  it('accepts boundary values across every shaping range', () => {
    const state = createDefaultPresetFileState()
    state.shaping = {
      ...state.shaping,
      scale: 1,
      octaves: 8,
      lacunarity: 3.5,
      gain: 1,
      ridgeSharpness: 0,
      warpStrength: 0.6,
      warpScale: 6,
      valleyFloor: 0.5,
      terraceEnabled: false,
      terraceSteps: 2,
      terraceStrength: 1,
      islandMode: true,
      islandBorderHeight: 1,
      islandRadius: 1,
      islandFalloff: 5,
      islandNoiseWarp: 0.5,
      coastDetail: 1,
      coastJaggedness: 1,
      coastalShelfWidth: 0.5,
      breakOffStrength: 1,
      breakOffScale: 16,
      cliffSteepness: 1,
      erosionIterations: 40,
      erosionTalus: 0.02,
      erosionStrength: 1,
      edgeFlatten: 1,
      skiSlopesEnabled: true,
      skiHubMode: 'auto',
      skiMountainScale: 1,
      skiRunWidth: 0.06,
      skiBaseSteepness: 2.5,
      skiSteepnessVariation: 1,
      skiWinding: 1,
      skiCarveDepth: 1,
      skiShowOverlay: false,
      skiManualHubs: [
        { id: 't', kind: 'top', x: 0, y: 0 },
        { id: 'b', kind: 'bottom', x: 1, y: 1 },
      ],
    }
    state.preview = { kind: '3d', mode: 'hillshade', terrainHeightScale: 1 }

    const parsed = parsePresetJson(serializePresetJson(state))
    assert.deepEqual(parsed.issues, [])
    assert.deepEqual(parsed.state, state)

    const low = createDefaultPresetFileState()
    low.shaping = {
      ...low.shaping,
      skiSlopesEnabled: true,
      skiHubMode: 'manual',
      skiMountainScale: 0,
      skiRunWidth: 0.005,
      skiBaseSteepness: 0.1,
      skiSteepnessVariation: 0,
      skiWinding: 0,
      skiCarveDepth: 0,
      skiShowOverlay: true,
      skiManualHubs: [{ id: 'low', kind: 'bottom', x: 0.2, y: 0.9 }],
    }
    const lowParsed = parsePresetJson(serializePresetJson(low))
    assert.deepEqual(lowParsed.issues, [])
    assert.deepEqual(lowParsed.state, low)
  })
})

describe('preset filenames and browser download', () => {
  it('builds safe filenames from the seed input', () => {
    assert.equal(createPresetFileName('Alpine Pass #7'), 'strata-preset_alpine-pass-7.json')
    assert.equal(createPresetFileName('1234'), 'strata-preset_1234.json')
    assert.equal(createPresetFileName('  '), 'strata-preset.json')
    assert.equal(createPresetFileName('../../'), 'strata-preset.json')
    assert.equal(createPresetFileName('Crags & Coves'), 'strata-preset_crags-coves.json')
  })

  it('requires a browser for the download helper', () => {
    assert.throws(
      () => downloadPresetJson(createDefaultPresetFileState()),
      /browser environment/,
    )
  })
})
