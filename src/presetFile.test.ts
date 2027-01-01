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
import { DEFAULT_FOREST } from './engine/forests.ts'
import { SKI_RANGES } from './engine/skiRules.ts'
import { DEFAULT_SURFACES } from './engine/surfaces.ts'
import type { PresetFileState } from './presetFile.ts'
import {
  DEFAULT_EXPORT_SETTINGS,
  DEFAULT_RESOLUTION,
  DEFAULT_SEED_INPUT,
  DEFAULT_SHAPING,
  DEFAULT_SKI,
  TERRAIN_PRESETS,
} from './presets.ts'

function sampleState(): PresetFileState {
  const fractured = TERRAIN_PRESETS.find((preset) => preset.id === 'fractured-island-crags')
  assert.ok(fractured)

  return {
    resolution: 2049,
    seedInput: '  Alpine Pass #7  ',
    tile: { x: -2, y: 1 },
    shaping: {
      ...fractured.shaping,
      lowestSummit: 0.42,
      edgeFlatten: 0.65,
      waterEnabled: true,
      waterRivers: 0.8,
      waterLakes: 0.15,
      waterRiverWidth: 1.75,
      rainEnabled: true,
      rainStrength: 0.4,
      rainUnevenness: 0.35,
      terraceEnabled: true,
      erosionIterations: 12,
      skiSlopesEnabled: true,
      skiHubMode: 'manual',
      skiEasyRuns: 2,
      skiIntermediateRuns: 5,
      skiHardRuns: 1,
      skiRunWidth: 38,
      skiMinTurnRadius: 60,
      skiMinGap: 55,
      skiMaxSideTilt: 6,
      skiMaxCutFill: 12,
      skiMaxStep: 0.8,
      skiSteepStep: 1.4,
      skiNarrowRuns: false,
      softenMountains: true,
      skiShowOverlay: false,
      skiManualHubs: [
        { id: 'summit-1', kind: 'top', x: 0.42, y: 0.18 },
        { id: 'base-1', kind: 'bottom', x: 0.55, y: 0.84 },
        { id: 'summit-2', kind: 'top', x: 0.7, y: 0.25 },
      ],
    },
    forest: { enabled: true, cover: 0.35, maxSlope: 40, treeLine: 0.55, pisteClearance: 18 },
    textures: { enabled: true, snowLine: 0.4, rockFrom: 45, screeFrom: 30, softness: 0.5 },
    exportSettings: { byteOrder: 'big', flipY: false },
    preview: { kind: '3d', mode: 'grayscale', terrainHeightScale: 0.75, detail: 1025 },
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
      detail: 1025,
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
          skiEasyRuns: 2.5,
          skiIntermediateRuns: -1,
          skiHardRuns: 101,
          skiRunWidth: 0.001,
          skiMinTurnRadius: 10,
          skiMinGap: 500,
          skiMaxSideTilt: 1,
          skiMaxCutFill: "15",
          skiMaxStep: 0,
          skiSteepStep: 2.5,
          skiNarrowRuns: 'no',
          softenMountains: 1,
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
    assert.equal(parsed.state.shaping.skiEasyRuns, DEFAULT_SHAPING.skiEasyRuns)
    assert.equal(parsed.state.shaping.skiIntermediateRuns, DEFAULT_SHAPING.skiIntermediateRuns)
    assert.equal(parsed.state.shaping.skiHardRuns, DEFAULT_SHAPING.skiHardRuns)
    assert.equal(parsed.state.shaping.skiRunWidth, DEFAULT_SHAPING.skiRunWidth)
    assert.equal(parsed.state.shaping.skiMinTurnRadius, DEFAULT_SHAPING.skiMinTurnRadius)
    assert.equal(parsed.state.shaping.skiMinGap, DEFAULT_SHAPING.skiMinGap)
    assert.equal(parsed.state.shaping.skiMaxSideTilt, DEFAULT_SHAPING.skiMaxSideTilt)
    assert.equal(parsed.state.shaping.skiMaxCutFill, DEFAULT_SHAPING.skiMaxCutFill)
    assert.equal(parsed.state.shaping.skiMaxStep, DEFAULT_SHAPING.skiMaxStep)
    assert.equal(parsed.state.shaping.skiSteepStep, DEFAULT_SHAPING.skiSteepStep)
    assert.equal(parsed.state.shaping.skiNarrowRuns, DEFAULT_SHAPING.skiNarrowRuns)
    assert.equal(parsed.state.shaping.softenMountains, DEFAULT_SHAPING.softenMountains)
    assert.equal(parsed.state.shaping.skiShowOverlay, DEFAULT_SHAPING.skiShowOverlay)
    assert.deepEqual(parsed.state.shaping.skiManualHubs, [
      { id: 'ok-top', kind: 'top', x: 0.25, y: 0.2 },
      { id: 'ok-bottom', kind: 'bottom', x: 1, y: 1 },
      { id: 'extra-top', kind: 'top', x: 0, y: 0 },
    ])

    for (const path of [
      'shaping.skiSlopesEnabled',
      'shaping.skiHubMode',
      'shaping.skiEasyRuns',
      'shaping.skiIntermediateRuns',
      'shaping.skiHardRuns',
      'shaping.skiRunWidth',
      'shaping.skiMinTurnRadius',
      'shaping.skiMinGap',
      'shaping.skiMaxSideTilt',
      'shaping.skiMaxCutFill',
      'shaping.skiMaxStep',
      'shaping.skiSteepStep',
      'shaping.skiNarrowRuns',
      'shaping.softenMountains',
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

  it('gives settings an older file does not know their default without an issue', () => {
    const document = createPresetDocument(sampleState())
    const old: Record<string, unknown> = { ...document.shaping }
    const newer = ['lowestSummit', 'skiSteepStep', 'skiNarrowRuns', 'softenMountains']
    for (const key of [...newer, 'waterEnabled', 'waterRivers', 'waterLakes', 'waterRiverWidth', 'rainEnabled', 'rainStrength', 'rainUnevenness']) {
      delete old[key]
    }
    const { state, issues } = parsePresetJson(JSON.stringify({ ...document, shaping: old }))
    assert.deepEqual(issues, [])
    assert.equal(state.shaping.lowestSummit, 0.85)
    assert.equal(state.shaping.skiSteepStep, 2)
    assert.equal(state.shaping.skiNarrowRuns, true)
    assert.equal(state.shaping.softenMountains, false)
    assert.equal(state.shaping.waterEnabled, false)
    assert.equal(state.shaping.waterRivers, 0.5)
    assert.equal(state.shaping.rainEnabled, false)
    assert.equal(state.shaping.rainStrength, 0.25)
    assert.equal(state.shaping.rainUnevenness, 0.9)
  })

  it('takes the default 3D detail where it is missing, and reports a wrong one', () => {
    const document = createPresetDocument(sampleState())
    const { detail: _, ...older } = document.preview
    const old = parsePresetJson(JSON.stringify({ ...document, preview: older }))
    assert.deepEqual([old.state.preview.detail, old.issues], [128, []])
    const wrong = parsePresetJson(JSON.stringify({ ...document, preview: { ...older, detail: 2049 } }))
    assert.deepEqual([wrong.state.preview.detail, wrong.issues], [128, ['preview.detail']])
  })

  it('replaces invalid water settings and reports them', () => {
    const document = createPresetDocument(sampleState())
    const shaping = { ...document.shaping, waterEnabled: 'yes', waterLakes: 2, waterRiverWidth: 0.1 }
    const { state, issues } = parsePresetJson(JSON.stringify({ ...document, shaping }))
    assert.deepEqual(issues, [
      'shaping.waterEnabled',
      'shaping.waterLakes',
      'shaping.waterRiverWidth',
    ])
    assert.equal(state.shaping.waterEnabled, false)
    assert.equal(state.shaping.waterRivers, 0.8)
  })

  it('replaces invalid rain settings and reports them', () => {
    const document = createPresetDocument(sampleState())
    const shaping = { ...document.shaping, rainEnabled: 'yes', rainStrength: 3, rainUnevenness: 'x' }
    const { state, issues } = parsePresetJson(JSON.stringify({ ...document, shaping }))
    assert.deepEqual(issues, [
      'shaping.rainEnabled',
      'shaping.rainStrength',
      'shaping.rainUnevenness',
    ])
    assert.equal(state.shaping.rainEnabled, false)
    assert.equal(state.shaping.rainStrength, 0.25)
  })

  it('falls back cleanly for unsupported resolutions, wrong types, and missing groups', () => {
    const parsed = parsePresetJson(
      JSON.stringify({
        resolution: 1000,
        seed: { value: 'nope' },
        shaping: {
          scale: 'big',
          lowestSummit: 0.2,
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
    assert.equal(parsed.state.shaping.lowestSummit, 0.85)
    assert.ok(parsed.issues.includes('shaping.lowestSummit'))
    assert.ok(parsed.issues.includes('shaping.edgeFlatten'))
    assert.ok(parsed.issues.includes('preview.kind'))
    assert.ok(parsed.issues.includes('preview.terrainHeightScale'))
    assert.ok(parsed.issues.includes('exportSettings'))

    const empty = parsePresetJson('{}')
    assert.deepEqual(empty.state, createDefaultPresetFileState())
    assert.ok(empty.issues.includes('shaping'))
    assert.ok(empty.issues.includes('resolution'))
  })

  it('loads older files, ignoring their stored map width and depth', () => {
    const document = createPresetDocument(sampleState())
    const old: Record<string, unknown> = {
      ...document.shaping,
      worldWidth: 9000,
      worldDepth: 'not even a number',
      worldHeight: 800,
    }
    delete old.mountainSize
    const parsed = parsePresetJson(JSON.stringify({ ...document, shaping: old }))
    assert.deepEqual(parsed.issues, [])
    assert.deepEqual(parsed.state.shaping, {
      ...sampleState().shaping,
      worldHeight: 800,
      mountainSize: 0,
    })
    assert.equal('worldWidth' in parsed.state.shaping, false)
    assert.equal('worldDepth' in parsed.state.shaping, false)
  })

  it('loads a file saved before the ski rework', () => {
    // Written by the version before map scale and ski settings changed.
    const parsed = parsePresetJson(
      JSON.stringify({
        format: 'strata-preset',
        version: 1,
        resolution: 2049,
        seed: 'old-map',
        shaping: {
          worldWidth: 4000,
          worldDepth: 4000,
          worldHeight: 600,
          islandMode: false,
          islandBorderHeight: 0,
          islandRadius: 0.75,
          islandFalloff: 2,
          islandNoiseWarp: 0.15,
          coastDetail: 0.55,
          coastJaggedness: 0.45,
          coastalShelfWidth: 0.12,
          breakOffStrength: 0.35,
          breakOffScale: 3.5,
          cliffSteepness: 0.4,
          erosionIterations: 0,
          erosionTalus: 0.004,
          erosionStrength: 0.45,
          edgeFlatten: 0,
          skiSlopesEnabled: true,
          skiHubMode: 'hybrid',
          skiMountainScale: 0.5,
          skiRunWidth: 0.018,
          skiBaseSteepness: 1,
          skiSteepnessVariation: 0.55,
          skiWinding: 0.65,
          skiCarveDepth: 0.55,
          skiMinSlopeAngle: 5,
          skiMaxSlopeAngle: 45,
          skiMountainStartElevation: 0.45,
          skiStartProminence: 0.025,
          skiMaxHeightDelta: 0.04,
          skiMaxFillHeight: 0.02,
          skiFlatCarvingReduction: true,
          skiCarveTransition: 120,
          skiMinSeparation: 80,
          skiSwitchbackTurnRadius: 140,
          skiHubSnapRadius: 500,
          skiShowOverlay: true,
          skiManualHubs: [
            {
              id: 'summit',
              kind: 'top',
              x: 0.4,
              y: 0.2,
            },
          ],
          scale: 4.2,
          octaves: 5,
          lacunarity: 2,
          gain: 0.5,
          ridgeSharpness: 0.72,
          warpStrength: 0.22,
          warpScale: 2.2,
          valleyFloor: 0.06,
          terraceEnabled: false,
          terraceSteps: 8,
          terraceStrength: 0.75,
        },
        exportSettings: {
          byteOrder: 'little',
          flipY: true,
        },
        preview: {
          kind: '2d',
          mode: 'hillshade',
          terrainHeightScale: 0.25,
        },
      }),
    )
    // Only the old run width, a fraction of the map, has to be replaced.
    assert.deepEqual(parsed.issues, ['shaping.skiRunWidth'])
    const { shaping } = parsed.state
    assert.equal(parsed.state.resolution, 2049)
    assert.equal(parsed.state.seedInput, 'old-map')
    assert.equal(shaping.scale, 4.2)
    assert.equal(shaping.worldHeight, 600)
    assert.equal(shaping.skiSlopesEnabled, true)
    assert.deepEqual(shaping.skiManualHubs, [{ id: 'summit', kind: 'top', x: 0.4, y: 0.2 }])
    for (const key of Object.keys(SKI_RANGES) as (keyof typeof SKI_RANGES)[]) {
      assert.equal(shaping[key], DEFAULT_SHAPING[key])
    }
    assert.deepEqual(Object.keys(shaping).sort(), Object.keys(DEFAULT_SHAPING).sort())
  })

  it('exports every ski setting', () => {
    const { shaping } = createPresetDocument(sampleState())
    for (const key of Object.keys(DEFAULT_SKI)) assert.ok(key in shaping, key)
    for (const key of Object.keys(SKI_RANGES)) assert.ok(key in shaping, key)
  })

  it('replaces run widths stored as a fraction of the map with the default', () => {
    const document = createPresetDocument(sampleState())
    const parsed = parsePresetJson(
      JSON.stringify({ ...document, shaping: { ...document.shaping, skiRunWidth: 0.018 } }),
    )
    assert.equal(parsed.state.shaping.skiRunWidth, DEFAULT_SHAPING.skiRunWidth)
    assert.deepEqual(parsed.issues, ['shaping.skiRunWidth'])
  })

  it('replaces run counts that add up to none or more than 100', () => {
    for (const counts of [
      { skiEasyRuns: 0, skiIntermediateRuns: 0, skiHardRuns: 0 },
      { skiEasyRuns: 50, skiIntermediateRuns: 50, skiHardRuns: 1 },
    ]) {
      const document = createPresetDocument(sampleState())
      const parsed = parsePresetJson(
        JSON.stringify({ ...document, shaping: { ...document.shaping, ...counts } }),
      )
      assert.equal(parsed.state.shaping.skiEasyRuns, DEFAULT_SHAPING.skiEasyRuns)
      assert.equal(parsed.state.shaping.skiIntermediateRuns, DEFAULT_SHAPING.skiIntermediateRuns)
      assert.equal(parsed.state.shaping.skiHardRuns, DEFAULT_SHAPING.skiHardRuns)
      assert.deepEqual(parsed.issues, [
        'shaping.skiEasyRuns',
        'shaping.skiIntermediateRuns',
        'shaping.skiHardRuns',
      ])
    }
  })

  it('accepts boundary values across every shaping range', () => {
    const state = createDefaultPresetFileState()
    state.shaping = {
      ...state.shaping,
      worldHeight: 5000,
      mountainSize: 16000,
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
      rainEnabled: true,
      rainStrength: 1,
      rainUnevenness: 1,
      skiSlopesEnabled: true,
      skiHubMode: 'auto',
      skiEasyRuns: 0,
      skiIntermediateRuns: 0,
      skiHardRuns: 100,
      skiRunWidth: 60,
      skiMinTurnRadius: 200,
      skiMinGap: 200,
      skiMaxSideTilt: 15,
      skiMaxCutFill: 50,
      skiMaxStep: 3,
      skiShowOverlay: false,
      skiManualHubs: [
        { id: 't', kind: 'top', x: 0, y: 0 },
        { id: 'b', kind: 'bottom', x: 1, y: 1 },
      ],
    }
    state.preview = { kind: '3d', mode: 'hillshade', terrainHeightScale: 1, detail: 513 }

    const parsed = parsePresetJson(serializePresetJson(state))
    assert.deepEqual(parsed.issues, [])
    assert.deepEqual(parsed.state, state)

    const low = createDefaultPresetFileState()
    low.shaping = {
      ...low.shaping,
      worldHeight: 10,
      mountainSize: 1000,
      rainStrength: 0.05,
      rainUnevenness: 0,
      skiSlopesEnabled: true,
      skiHubMode: 'manual',
      skiEasyRuns: 1,
      skiIntermediateRuns: 0,
      skiHardRuns: 0,
      skiRunWidth: 30,
      skiMinTurnRadius: 20,
      skiMinGap: 20,
      skiMaxSideTilt: 2,
      skiMaxCutFill: 5,
      skiMaxStep: 0.2,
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

describe('preset tile', () => {
  const document = () => JSON.parse(serializePresetJson(sampleState())) as Record<string, unknown>

  it('takes the centre for older files, without an issue', () => {
    const { tile: _tile, ...older } = document()
    const { state, issues } = parsePresetJson(JSON.stringify(older))
    assert.deepEqual(state.tile, { x: 0, y: 0 })
    assert.deepEqual(issues, [])
  })

  it('reports tiles outside the grid', () => {
    for (const tile of [{ x: 3, y: 0 }, { x: 0.5, y: 0 }, { x: 1 }, 'east', null]) {
      const { state, issues } = parsePresetJson(JSON.stringify({ ...document(), tile }))
      assert.deepEqual(state.tile, { x: 0, y: 0 })
      assert.deepEqual(issues, ['tile'])
    }
  })
})

describe('preset forests', () => {
  const document = () => JSON.parse(serializePresetJson(sampleState())) as Record<string, unknown>

  it('takes the defaults for older files, without an issue', () => {
    const { forest: _forest, ...older } = document()
    const { state, issues } = parsePresetJson(JSON.stringify(older))
    assert.deepEqual(state.forest, DEFAULT_FOREST)
    assert.equal(state.forest.enabled, false)
    assert.deepEqual(issues, [])
  })

  it('replaces only what is invalid, and reports it', () => {
    const forest = { enabled: 'yes', cover: 0, maxSlope: 40, treeLine: 1.2 }
    const { state, issues } = parsePresetJson(JSON.stringify({ ...document(), forest }))
    assert.deepEqual(state.forest, { ...DEFAULT_FOREST, maxSlope: 40 })
    assert.deepEqual(issues, [
      'forest.enabled',
      'forest.cover',
      'forest.treeLine',
      'forest.pisteClearance',
    ])
    const broken = parsePresetJson(JSON.stringify({ ...document(), forest: [] }))
    assert.deepEqual(broken.state.forest, DEFAULT_FOREST)
    assert.deepEqual(broken.issues, ['forest'])
  })
})

describe('preset textures', () => {
  const document = () => JSON.parse(serializePresetJson(sampleState())) as Record<string, unknown>

  it('takes the defaults for older files, without an issue', () => {
    const { textures: _textures, ...older } = document()
    const { state, issues } = parsePresetJson(JSON.stringify(older))
    assert.deepEqual(state.textures, DEFAULT_SURFACES)
    assert.equal(state.textures.enabled, false)
    assert.deepEqual(issues, [])
  })

  it('replaces only what is invalid, and reports it', () => {
    const textures = { enabled: 'yes', snowLine: 2, rockFrom: 45, screeFrom: 30 }
    const { state, issues } = parsePresetJson(JSON.stringify({ ...document(), textures }))
    assert.deepEqual(state.textures, { ...DEFAULT_SURFACES, rockFrom: 45, screeFrom: 30 })
    assert.deepEqual(issues, ['textures.enabled', 'textures.snowLine', 'textures.softness'])
    const broken = parsePresetJson(JSON.stringify({ ...document(), textures: [] }))
    assert.deepEqual(broken.state.textures, DEFAULT_SURFACES)
    assert.deepEqual(broken.issues, ['textures'])
  })
})
