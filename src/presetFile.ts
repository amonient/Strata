import {
  MAX_LOWEST_SUMMIT,
  MAX_MOUNTAIN_SIZE,
  MIN_LOWEST_SUMMIT,
  MIN_MOUNTAIN_SIZE,
} from './engine/mountainLayout.ts'
import { countRequestedRuns } from './engine/generateSkiSlopes.ts'
import { DEFAULT_FOREST, FOREST_RANGES } from './engine/forests.ts'
import type { ForestSettings } from './engine/forests.ts'
import { MAX_TOTAL_RUNS, SKI_RANGES } from './engine/skiRules.ts'
import { DEFAULT_SURFACES, SURFACE_RANGES } from './engine/surfaces.ts'
import type { SurfaceSettings } from './engine/surfaces.ts'
import { RAIN_RANGES } from './engine/rain.ts'
import { WATER_RANGES } from './engine/water.ts'
import { CENTRE_TILE, isTileIndex } from './engine/tiles.ts'
import { MAX_WORLD_HEIGHT, MIN_WORLD_HEIGHT } from './engine/worldScale.ts'
import type { PreviewMode } from './engine/renderPreview.ts'
import {
  DEFAULT_TERRAIN_3D_GRID_SIZE,
  DEFAULT_TERRAIN_HEIGHT_SCALE,
  MAX_TERRAIN_HEIGHT_SCALE,
  MIN_TERRAIN_HEIGHT_SCALE,
  TERRAIN_3D_GRID_SIZES,
} from './engine/renderPreview3d.ts'
import type { Terrain3DGridSize } from './engine/renderPreview3d.ts'
import {
  DEFAULT_EXPORT_SETTINGS,
  DEFAULT_RESOLUTION,
  DEFAULT_SEED_INPUT,
  DEFAULT_SHAPING,
} from './presets.ts'
import type { ExportSettings, ShapingParams } from './presets.ts'
import { SUPPORTED_RESOLUTIONS } from './types/terrain.ts'
import type { SkiManualHub, StandardResolution, TerrainTile } from './types/terrain.ts'

/** Marker stored in exported preset files so unrelated JSON is rejected. */
export const PRESET_FILE_FORMAT = 'strata-preset'
/** Current preset file schema version. */
export const PRESET_FILE_VERSION = 1

export interface PresetPreviewSettings {
  kind: '2d' | '3d'
  mode: PreviewMode
  terrainHeightScale: number
  /** Vertices along each edge of the 3D terrain. */
  detail: Terrain3DGridSize
}

/**
 * Everything needed to restore the app's terrain setup from a preset file.
 * Preview settings are included for convenience but never affect generation.
 */
export interface PresetFileState {
  resolution: StandardResolution
  seedInput: string
  /** Selected terrain in the grid of neighbours. */
  tile: TerrainTile
  shaping: ShapingParams
  forest: ForestSettings
  textures: SurfaceSettings
  exportSettings: ExportSettings
  preview: PresetPreviewSettings
}

/** On-disk JSON shape. `seed` stores the raw seed input text. */
export interface PresetFileDocument {
  format: typeof PRESET_FILE_FORMAT
  version: typeof PRESET_FILE_VERSION
  resolution: StandardResolution
  seed: string
  tile: TerrainTile
  shaping: ShapingParams
  forest: ForestSettings
  textures: SurfaceSettings
  exportSettings: ExportSettings
  preview: PresetPreviewSettings
}

export interface PresetImportResult {
  state: PresetFileState
  /**
   * Field paths that were missing or invalid and fell back to defaults.
   * Empty when the document round-trips cleanly.
   */
  issues: string[]
}

export const DEFAULT_PRESET_PREVIEW: Readonly<PresetPreviewSettings> = {
  kind: '2d',
  mode: 'hillshade',
  terrainHeightScale: DEFAULT_TERRAIN_HEIGHT_SCALE,
  detail: DEFAULT_TERRAIN_3D_GRID_SIZE,
}

type JsonRecord = Record<string, unknown>

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function cloneShaping(shaping: ShapingParams): ShapingParams {
  return {
    ...shaping,
    skiManualHubs: shaping.skiManualHubs.map((hub) => ({ ...hub })),
  }
}

export function createDefaultPresetFileState(): PresetFileState {
  return {
    resolution: DEFAULT_RESOLUTION,
    seedInput: DEFAULT_SEED_INPUT,
    tile: { ...CENTRE_TILE },
    shaping: cloneShaping(DEFAULT_SHAPING),
    forest: { ...DEFAULT_FOREST },
    textures: { ...DEFAULT_SURFACES },
    exportSettings: { ...DEFAULT_EXPORT_SETTINGS },
    preview: { ...DEFAULT_PRESET_PREVIEW },
  }
}

/** Build the JSON document for the current app state. */
export function createPresetDocument(state: PresetFileState): PresetFileDocument {
  return {
    format: PRESET_FILE_FORMAT,
    version: PRESET_FILE_VERSION,
    resolution: state.resolution,
    seed: state.seedInput,
    tile: { ...state.tile },
    shaping: cloneShaping(state.shaping),
    forest: { ...state.forest },
    textures: { ...state.textures },
    exportSettings: { ...state.exportSettings },
    preview: { ...state.preview },
  }
}

/** Pretty-printed JSON with a trailing newline. */
export function serializePresetJson(state: PresetFileState): string {
  return `${JSON.stringify(createPresetDocument(state), null, 2)}\n`
}

function readNumber(
  source: JsonRecord,
  key: string,
  fallback: number,
  min: number,
  max: number,
  path: string,
  issues: string[],
  integer = false,
): number {
  const value = source[key]
  if (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    (!integer || Number.isInteger(value)) &&
    value >= min &&
    value <= max
  ) {
    return value
  }
  issues.push(path)
  return fallback
}

/** `mountainSize` is 0 (off) or a size in metres; files from before it existed mean off. */
function readMountainSize(source: JsonRecord, fallback: number, issues: string[]): number {
  if (source.mountainSize === undefined || source.mountainSize === 0) {
    return 0
  }
  return readNumber(
    source,
    'mountainSize',
    fallback,
    MIN_MOUNTAIN_SIZE,
    MAX_MOUNTAIN_SIZE,
    'shaping.mountainSize',
    issues,
  )
}

/** Files from before the summit range could be set mean the default. */
function readLowestSummit(source: JsonRecord, fallback: number, issues: string[]): number {
  if (source.lowestSummit === undefined) {
    return fallback
  }
  return readNumber(
    source,
    'lowestSummit',
    fallback,
    MIN_LOWEST_SUMMIT,
    MAX_LOWEST_SUMMIT,
    'shaping.lowestSummit',
    issues,
  )
}

type SkiNumbers = Pick<ShapingParams, keyof typeof SKI_RANGES>

/** Files from before a ski setting existed get its default without a warning. */
function readSkiNumbers(raw: JsonRecord, defaults: ShapingParams, issues: string[]): SkiNumbers {
  const read = (key: keyof SkiNumbers, integer = false) =>
    raw[key] === undefined
      ? defaults[key]
      : readNumber(
          raw,
          key,
          defaults[key],
          SKI_RANGES[key][0],
          SKI_RANGES[key][1],
          `shaping.${key}`,
          issues,
          integer,
        )
  const counts = {
    skiEasyRuns: read('skiEasyRuns', true),
    skiIntermediateRuns: read('skiIntermediateRuns', true),
    skiHardRuns: read('skiHardRuns', true),
  }
  const total = countRequestedRuns(counts)
  if (total < 1 || total > MAX_TOTAL_RUNS) {
    issues.push('shaping.skiEasyRuns', 'shaping.skiIntermediateRuns', 'shaping.skiHardRuns')
    counts.skiEasyRuns = defaults.skiEasyRuns
    counts.skiIntermediateRuns = defaults.skiIntermediateRuns
    counts.skiHardRuns = defaults.skiHardRuns
  }
  return {
    ...counts,
    skiRunWidth: read('skiRunWidth'),
    skiMinTurnRadius: read('skiMinTurnRadius'),
    skiMinGap: read('skiMinGap'),
    skiMaxSideTilt: read('skiMaxSideTilt'),
    skiMaxCutFill: read('skiMaxCutFill'),
    skiMaxStep: read('skiMaxStep'),
    skiSteepStep: read('skiSteepStep'),
  }
}

type SkiSwitches = Pick<ShapingParams, 'skiNarrowRuns' | 'softenMountains'>

/** Like `readSkiNumbers`, for settings that are on or off. */
function readSkiSwitches(raw: JsonRecord, defaults: ShapingParams, issues: string[]): SkiSwitches {
  const read = (key: keyof SkiSwitches) =>
    raw[key] === undefined
      ? defaults[key]
      : readBoolean(raw, key, defaults[key], `shaping.${key}`, issues)
  return { skiNarrowRuns: read('skiNarrowRuns'), softenMountains: read('softenMountains') }
}

type RainSettings = Pick<ShapingParams, 'rainEnabled' | keyof typeof RAIN_RANGES>

/** Files from before there was rain mean none, without a warning. */
function readRain(raw: JsonRecord, defaults: ShapingParams, issues: string[]): RainSettings {
  const read = (key: keyof typeof RAIN_RANGES) => {
    const [min, max] = RAIN_RANGES[key]
    return raw[key] === undefined
      ? defaults[key]
      : readNumber(raw, key, defaults[key], min, max, `shaping.${key}`, issues)
  }
  return {
    rainEnabled:
      raw.rainEnabled === undefined
        ? defaults.rainEnabled
        : readBoolean(raw, 'rainEnabled', defaults.rainEnabled, 'shaping.rainEnabled', issues),
    rainStrength: read('rainStrength'),
    rainUnevenness: read('rainUnevenness'),
  }
}

type WaterSettings = Pick<ShapingParams, 'waterEnabled' | keyof typeof WATER_RANGES>

/** Files from before there was water mean none, without a warning. */
function readWater(raw: JsonRecord, defaults: ShapingParams, issues: string[]): WaterSettings {
  const read = (key: keyof typeof WATER_RANGES) => {
    const [min, max] = WATER_RANGES[key]
    return raw[key] === undefined
      ? defaults[key]
      : readNumber(raw, key, defaults[key], min, max, `shaping.${key}`, issues)
  }
  return {
    waterEnabled:
      raw.waterEnabled === undefined
        ? defaults.waterEnabled
        : readBoolean(raw, 'waterEnabled', defaults.waterEnabled, 'shaping.waterEnabled', issues),
    waterRivers: read('waterRivers'),
    waterLakes: read('waterLakes'),
    waterRiverWidth: read('waterRiverWidth'),
  }
}

function readBoolean(
  source: JsonRecord,
  key: string,
  fallback: boolean,
  path: string,
  issues: string[],
): boolean {
  const value = source[key]
  if (typeof value === 'boolean') {
    return value
  }
  issues.push(path)
  return fallback
}

function readEnum<T extends string>(
  source: JsonRecord,
  key: string,
  allowed: readonly T[],
  fallback: T,
  path: string,
  issues: string[],
): T {
  const value = source[key]
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) {
    return value as T
  }
  issues.push(path)
  return fallback
}

function readSeed(source: JsonRecord, fallback: string, issues: string[]): string {
  const value = source.seed ?? source.seedInput
  if (typeof value === 'string') {
    return value
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value)
  }
  issues.push('seed')
  return fallback
}

/** Files from before there were neighbours mean the centre. */
function readTile(source: JsonRecord, issues: string[]): TerrainTile {
  const { tile } = source
  if (tile === undefined) return { ...CENTRE_TILE }
  if (isRecord(tile) && isTileIndex(tile.x) && isTileIndex(tile.y)) {
    return { x: tile.x, y: tile.y }
  }
  issues.push('tile')
  return { ...CENTRE_TILE }
}

/** Files from before there were forests mean the defaults. */
function readForest(source: JsonRecord, issues: string[]): ForestSettings {
  const { forest } = source
  if (forest === undefined) return { ...DEFAULT_FOREST }
  if (!isRecord(forest)) {
    issues.push('forest')
    return { ...DEFAULT_FOREST }
  }
  const read = (key: keyof typeof FOREST_RANGES) => {
    const [min, max] = FOREST_RANGES[key]
    return readNumber(forest, key, DEFAULT_FOREST[key], min, max, `forest.${key}`, issues)
  }
  return {
    enabled: readBoolean(forest, 'enabled', DEFAULT_FOREST.enabled, 'forest.enabled', issues),
    cover: read('cover'),
    maxSlope: read('maxSlope'),
    treeLine: read('treeLine'),
    pisteClearance: read('pisteClearance'),
  }
}

/** Files from before there were textures mean the defaults. */
function readTextures(source: JsonRecord, issues: string[]): SurfaceSettings {
  const { textures } = source
  if (textures === undefined) return { ...DEFAULT_SURFACES }
  if (!isRecord(textures)) {
    issues.push('textures')
    return { ...DEFAULT_SURFACES }
  }
  const read = (key: keyof typeof SURFACE_RANGES) => {
    const [min, max] = SURFACE_RANGES[key]
    return readNumber(textures, key, DEFAULT_SURFACES[key], min, max, `textures.${key}`, issues)
  }
  return {
    enabled: readBoolean(textures, 'enabled', DEFAULT_SURFACES.enabled, 'textures.enabled', issues),
    snowLine: read('snowLine'),
    rockFrom: read('rockFrom'),
    screeFrom: read('screeFrom'),
    softness: read('softness'),
  }
}

const BYTE_ORDERS = ['little', 'big'] as const
const PREVIEW_KINDS = ['2d', '3d'] as const
const PREVIEW_MODES = ['hillshade', 'grayscale'] as const
const SKI_HUB_MODES = ['auto', 'manual', 'hybrid'] as const

function parseManualHubs(
  source: JsonRecord,
  fallback: readonly SkiManualHub[],
  path: string,
  issues: string[],
): SkiManualHub[] {
  const value = source.skiManualHubs
  if (value === undefined || !Array.isArray(value)) {
    issues.push(path)
    return fallback.map((hub) => ({ ...hub }))
  }

  const hubs: SkiManualHub[] = []
  for (let i = 0; i < value.length; i++) {
    const entry: unknown = value[i]
    const entryPath = `${path}[${i}]`
    if (!isRecord(entry)) {
      issues.push(entryPath)
      continue
    }
    const { id, kind, x, y } = entry
    if (
      typeof id !== 'string' ||
      id.trim() === '' ||
      (kind !== 'top' && kind !== 'bottom') ||
      typeof x !== 'number' ||
      !Number.isFinite(x) ||
      x < 0 ||
      x > 1 ||
      typeof y !== 'number' ||
      !Number.isFinite(y) ||
      y < 0 ||
      y > 1
    ) {
      issues.push(entryPath)
      continue
    }
    hubs.push({ id, kind, x, y })
  }
  return hubs
}

function parseShaping(raw: unknown, issues: string[]): ShapingParams {
  const defaults: ShapingParams = cloneShaping(DEFAULT_SHAPING)
  if (raw === undefined) {
    issues.push('shaping')
    return defaults
  }
  if (!isRecord(raw)) {
    issues.push('shaping')
    return defaults
  }

  return {
    // Older files also store worldWidth / worldDepth; both are ignored because
    // the map size follows from the resolution.
    worldHeight: readNumber(
      raw,
      'worldHeight',
      defaults.worldHeight,
      MIN_WORLD_HEIGHT,
      MAX_WORLD_HEIGHT,
      'shaping.worldHeight',
      issues,
    ),
    mountainSize: readMountainSize(raw, defaults.mountainSize, issues),
    lowestSummit: readLowestSummit(raw, defaults.lowestSummit, issues),
    scale: readNumber(raw, 'scale', defaults.scale, 1, 8, 'shaping.scale', issues),
    octaves: readNumber(raw, 'octaves', defaults.octaves, 1, 8, 'shaping.octaves', issues, true),
    lacunarity: readNumber(
      raw,
      'lacunarity',
      defaults.lacunarity,
      Number.MIN_VALUE,
      Number.MAX_VALUE,
      'shaping.lacunarity',
      issues,
    ),
    gain: readNumber(raw, 'gain', defaults.gain, 0, 1, 'shaping.gain', issues),
    ridgeSharpness: readNumber(
      raw,
      'ridgeSharpness',
      defaults.ridgeSharpness,
      0,
      1,
      'shaping.ridgeSharpness',
      issues,
    ),
    warpStrength: readNumber(
      raw,
      'warpStrength',
      defaults.warpStrength,
      0,
      0.6,
      'shaping.warpStrength',
      issues,
    ),
    warpScale: readNumber(
      raw,
      'warpScale',
      defaults.warpScale,
      0.5,
      6,
      'shaping.warpScale',
      issues,
    ),
    valleyFloor: readNumber(
      raw,
      'valleyFloor',
      defaults.valleyFloor,
      0,
      0.5,
      'shaping.valleyFloor',
      issues,
    ),
    terraceEnabled: readBoolean(
      raw,
      'terraceEnabled',
      defaults.terraceEnabled,
      'shaping.terraceEnabled',
      issues,
    ),
    terraceSteps: readNumber(
      raw,
      'terraceSteps',
      defaults.terraceSteps,
      2,
      16,
      'shaping.terraceSteps',
      issues,
      true,
    ),
    terraceStrength: readNumber(
      raw,
      'terraceStrength',
      defaults.terraceStrength,
      0,
      1,
      'shaping.terraceStrength',
      issues,
    ),
    islandMode: readBoolean(
      raw,
      'islandMode',
      defaults.islandMode,
      'shaping.islandMode',
      issues,
    ),
    islandBorderHeight: readNumber(
      raw,
      'islandBorderHeight',
      defaults.islandBorderHeight,
      0,
      1,
      'shaping.islandBorderHeight',
      issues,
    ),
    islandRadius: readNumber(
      raw,
      'islandRadius',
      defaults.islandRadius,
      0.1,
      1,
      'shaping.islandRadius',
      issues,
    ),
    islandFalloff: readNumber(
      raw,
      'islandFalloff',
      defaults.islandFalloff,
      0.1,
      5,
      'shaping.islandFalloff',
      issues,
    ),
    islandNoiseWarp: readNumber(
      raw,
      'islandNoiseWarp',
      defaults.islandNoiseWarp,
      0,
      0.5,
      'shaping.islandNoiseWarp',
      issues,
    ),
    coastDetail: readNumber(
      raw,
      'coastDetail',
      defaults.coastDetail,
      0,
      1,
      'shaping.coastDetail',
      issues,
    ),
    coastJaggedness: readNumber(
      raw,
      'coastJaggedness',
      defaults.coastJaggedness,
      0,
      1,
      'shaping.coastJaggedness',
      issues,
    ),
    coastalShelfWidth: readNumber(
      raw,
      'coastalShelfWidth',
      defaults.coastalShelfWidth,
      0,
      0.5,
      'shaping.coastalShelfWidth',
      issues,
    ),
    breakOffStrength: readNumber(
      raw,
      'breakOffStrength',
      defaults.breakOffStrength,
      0,
      1,
      'shaping.breakOffStrength',
      issues,
    ),
    breakOffScale: readNumber(
      raw,
      'breakOffScale',
      defaults.breakOffScale,
      0.5,
      16,
      'shaping.breakOffScale',
      issues,
    ),
    cliffSteepness: readNumber(
      raw,
      'cliffSteepness',
      defaults.cliffSteepness,
      0,
      1,
      'shaping.cliffSteepness',
      issues,
    ),
    erosionIterations: readNumber(
      raw,
      'erosionIterations',
      defaults.erosionIterations,
      0,
      40,
      'shaping.erosionIterations',
      issues,
      true,
    ),
    erosionTalus: readNumber(
      raw,
      'erosionTalus',
      defaults.erosionTalus,
      0.0005,
      0.02,
      'shaping.erosionTalus',
      issues,
    ),
    erosionStrength: readNumber(
      raw,
      'erosionStrength',
      defaults.erosionStrength,
      0,
      1,
      'shaping.erosionStrength',
      issues,
    ),
    edgeFlatten: readNumber(
      raw,
      'edgeFlatten',
      defaults.edgeFlatten,
      0,
      1,
      'shaping.edgeFlatten',
      issues,
    ),
    ...readRain(raw, defaults, issues),
    ...readWater(raw, defaults, issues),
    skiSlopesEnabled: readBoolean(
      raw,
      'skiSlopesEnabled',
      defaults.skiSlopesEnabled,
      'shaping.skiSlopesEnabled',
      issues,
    ),
    skiHubMode: readEnum(
      raw,
      'skiHubMode',
      SKI_HUB_MODES,
      defaults.skiHubMode,
      'shaping.skiHubMode',
      issues,
    ),
    ...readSkiNumbers(raw, defaults, issues),
    ...readSkiSwitches(raw, defaults, issues),
    skiShowOverlay: readBoolean(
      raw,
      'skiShowOverlay',
      defaults.skiShowOverlay,
      'shaping.skiShowOverlay',
      issues,
    ),
    skiManualHubs: parseManualHubs(
      raw,
      defaults.skiManualHubs,
      'shaping.skiManualHubs',
      issues,
    ),
  }
}

function parseExportSettings(raw: unknown, issues: string[]): ExportSettings {
  const defaults: ExportSettings = { ...DEFAULT_EXPORT_SETTINGS }
  if (raw === undefined) {
    issues.push('exportSettings')
    return defaults
  }
  if (!isRecord(raw)) {
    issues.push('exportSettings')
    return defaults
  }

  return {
    byteOrder: readEnum(
      raw,
      'byteOrder',
      BYTE_ORDERS,
      defaults.byteOrder,
      'exportSettings.byteOrder',
      issues,
    ),
    flipY: readBoolean(raw, 'flipY', defaults.flipY, 'exportSettings.flipY', issues),
  }
}

/** Files from before the detail could be set mean the default. */
function readDetail(
  raw: JsonRecord,
  fallback: Terrain3DGridSize,
  issues: string[],
): Terrain3DGridSize {
  if (raw.detail === undefined) return fallback
  const detail = TERRAIN_3D_GRID_SIZES.find((size) => size === raw.detail)
  if (detail === undefined) issues.push('preview.detail')
  return detail ?? fallback
}

function parsePreviewSettings(raw: unknown, issues: string[]): PresetPreviewSettings {
  const defaults: PresetPreviewSettings = { ...DEFAULT_PRESET_PREVIEW }
  if (raw === undefined) {
    issues.push('preview')
    return defaults
  }
  if (!isRecord(raw)) {
    issues.push('preview')
    return defaults
  }

  return {
    kind: readEnum(raw, 'kind', PREVIEW_KINDS, defaults.kind, 'preview.kind', issues),
    mode: readEnum(raw, 'mode', PREVIEW_MODES, defaults.mode, 'preview.mode', issues),
    terrainHeightScale: readNumber(
      raw,
      'terrainHeightScale',
      defaults.terrainHeightScale,
      MIN_TERRAIN_HEIGHT_SCALE,
      MAX_TERRAIN_HEIGHT_SCALE,
      'preview.terrainHeightScale',
      issues,
    ),
    detail: readDetail(raw, defaults.detail, issues),
  }
}

function parseResolution(raw: unknown, issues: string[]): StandardResolution {
  if (
    typeof raw === 'number' &&
    (SUPPORTED_RESOLUTIONS as readonly number[]).includes(raw)
  ) {
    return raw as StandardResolution
  }
  issues.push('resolution')
  return DEFAULT_RESOLUTION
}

/**
 * Parse and validate a preset JSON string.
 *
 * Throws when the text is not JSON, is not an object, or explicitly names a
 * different format/version. Within a recognised preset, every missing or
 * invalid field falls back to its default and is reported in `issues` so the
 * UI can still apply whatever was valid.
 */
export function parsePresetJson(text: string): PresetImportResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('Preset file is not valid JSON.')
  }

  if (!isRecord(raw)) {
    throw new Error('Preset file must contain a JSON object.')
  }
  if (raw.format !== undefined && raw.format !== PRESET_FILE_FORMAT) {
    throw new Error('This file is not a Strata preset.')
  }
  if (raw.version !== undefined && raw.version !== PRESET_FILE_VERSION) {
    throw new Error(`Unsupported preset file version: ${String(raw.version)}.`)
  }

  const issues: string[] = []
  const defaults = createDefaultPresetFileState()

  const state: PresetFileState = {
    resolution: parseResolution(raw.resolution, issues),
    seedInput: readSeed(raw, defaults.seedInput, issues),
    tile: readTile(raw, issues),
    shaping: parseShaping(raw.shaping, issues),
    forest: readForest(raw, issues),
    textures: readTextures(raw, issues),
    exportSettings: parseExportSettings(raw.exportSettings, issues),
    preview: parsePreviewSettings(raw.preview, issues),
  }

  return { state, issues }
}

/** Lowercase, filename-safe form of the seed text. */
function sanitizeSeedForFileName(seedInput: string): string {
  return seedInput
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[-._]+/, '')
    .replace(/[-._]+$/, '')
    .slice(0, 48)
}

/** Build a descriptive preset filename, e.g. `strata-preset_alpine-pass.json`. */
export function createPresetFileName(seedInput: string): string {
  const cleaned = sanitizeSeedForFileName(seedInput)
  return cleaned ? `strata-preset_${cleaned}.json` : 'strata-preset.json'
}

export interface DownloadPresetOptions {
  /** Optional seed text used in the filename; defaults to the state's seed input. */
  seedInput?: string
}

/**
 * Serialize and download the current settings as a JSON preset in the browser.
 * Returns the filename used.
 */
export function downloadPresetJson(
  state: PresetFileState,
  options: DownloadPresetOptions = {},
): string {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
    throw new Error('downloadPresetJson can only be used in a browser environment.')
  }

  const fileName = createPresetFileName(options.seedInput ?? state.seedInput)
  const blob = new Blob([serializePresetJson(state)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')

  anchor.href = url
  anchor.download = fileName
  anchor.rel = 'noopener'
  anchor.style.display = 'none'
  document.body.appendChild(anchor)

  try {
    anchor.click()
  } finally {
    anchor.remove()
    // Give the browser time to start reading the Blob before releasing the URL.
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return fileName
}
