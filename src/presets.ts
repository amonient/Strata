import type {
  ByteOrder,
  Seed,
  SkiHubMode,
  SkiManualHub,
  StandardResolution,
  TerrainParams,
  TerrainTile,
} from './types/terrain.ts'
import { DEFAULT_LOWEST_SUMMIT } from './engine/mountainLayout.ts'
import { CENTRE_TILE } from './engine/tiles.ts'
import { DEFAULT_WORLD_HEIGHT } from './engine/worldScale.ts'

/** Shaping controls exposed in the UI. Serialization and inversion stay fixed. */
export interface ShapingParams {
  worldHeight: number
  mountainSize: number
  lowestSummit: number
  scale: number
  octaves: number
  lacunarity: number
  gain: number
  ridgeSharpness: number
  warpStrength: number
  warpScale: number
  valleyFloor: number
  terraceEnabled: boolean
  terraceSteps: number
  terraceStrength: number
  islandMode: boolean
  islandBorderHeight: number
  islandRadius: number
  islandFalloff: number
  islandNoiseWarp: number
  coastDetail: number
  coastJaggedness: number
  coastalShelfWidth: number
  breakOffStrength: number
  breakOffScale: number
  cliffSteepness: number
  erosionIterations: number
  erosionTalus: number
  erosionStrength: number
  rainEnabled: boolean
  rainStrength: number
  rainUnevenness: number
  edgeFlatten: number
  waterEnabled: boolean
  waterRivers: number
  waterLakes: number
  waterRiverWidth: number
  skiSlopesEnabled: boolean
  skiHubMode: SkiHubMode
  skiEasyRuns: number
  skiIntermediateRuns: number
  skiHardRuns: number
  skiRunWidth: number
  skiMinTurnRadius: number
  skiMinGap: number
  skiMaxSideTilt: number
  skiMaxCutFill: number
  skiMaxStep: number
  skiSteepStep: number
  skiNarrowRuns: boolean
  softenMountains: boolean
  skiShowOverlay: boolean
  skiManualHubs: SkiManualHub[]
}

/** Default vertical scale; map width and depth follow from the resolution. */
export const DEFAULT_WORLD: Readonly<Pick<ShapingParams, 'worldHeight' | 'mountainSize' | 'lowestSummit'>> = {
  worldHeight: DEFAULT_WORLD_HEIGHT,
  mountainSize: 0,
  lowestSummit: DEFAULT_LOWEST_SUMMIT,
}

/** Default Island Mode values; presets start with island mode off. */
export const DEFAULT_ISLAND: Readonly<
  Pick<
    ShapingParams,
    | 'islandMode'
    | 'islandBorderHeight'
    | 'islandRadius'
    | 'islandFalloff'
    | 'islandNoiseWarp'
  >
> = {
  islandMode: false,
  islandBorderHeight: 0,
  islandRadius: 0.75,
  islandFalloff: 2,
  islandNoiseWarp: 0.15,
}

/** Default coastline shaping values (active only when island mode is on). */
export const DEFAULT_COAST: Readonly<
  Pick<ShapingParams, 'coastDetail' | 'coastJaggedness' | 'coastalShelfWidth'>
> = {
  coastDetail: 0.55,
  coastJaggedness: 0.45,
  coastalShelfWidth: 0.12,
}

/** Default mountain fracturing and cliff shaping values. */
export const DEFAULT_FRACTURE: Readonly<
  Pick<ShapingParams, 'breakOffStrength' | 'breakOffScale' | 'cliffSteepness'>
> = {
  breakOffStrength: 0.35,
  breakOffScale: 3.5,
  cliffSteepness: 0.4,
}

/** Default thermal erosion values; iterations default to 0 (off). */
export const DEFAULT_EROSION: Readonly<
  Pick<ShapingParams, 'erosionIterations' | 'erosionTalus' | 'erosionStrength'>
> = {
  erosionIterations: 0,
  erosionTalus: 0.004,
  erosionStrength: 0.45,
}

/** Default edge/seam flattening; 0 leaves the outer border untouched. */
export const DEFAULT_EDGE: Readonly<Pick<ShapingParams, 'edgeFlatten'>> = {
  edgeFlatten: 0,
}

/** Default rain; every starter preset starts without any. */
export const DEFAULT_RAIN: Readonly<
  Pick<ShapingParams, 'rainEnabled' | 'rainStrength' | 'rainUnevenness'>
> = {
  rainEnabled: false,
  rainStrength: 0.25,
  rainUnevenness: 0.9,
}

/** Default water; every starter preset starts without any. */
export const DEFAULT_WATER: Readonly<
  Pick<ShapingParams, 'waterEnabled' | 'waterRivers' | 'waterLakes' | 'waterRiverWidth'>
> = {
  waterEnabled: false,
  waterRivers: 0.5,
  waterLakes: 0.5,
  waterRiverWidth: 1,
}

/** Default ski-slope values; starter presets start with ski slopes off. */
export const DEFAULT_SKI: Readonly<
  Pick<
    ShapingParams,
    | 'skiSlopesEnabled'
    | 'skiHubMode'
    | 'skiEasyRuns'
    | 'skiIntermediateRuns'
    | 'skiHardRuns'
    | 'skiRunWidth'
    | 'skiMinTurnRadius'
    | 'skiMinGap'
    | 'skiMaxSideTilt'
    | 'skiMaxCutFill'
    | 'skiMaxStep'
    | 'skiSteepStep'
    | 'skiNarrowRuns'
    | 'softenMountains'
    | 'skiShowOverlay'
    | 'skiManualHubs'
  >
> = {
  skiSlopesEnabled: false,
  skiHubMode: 'hybrid',
  skiEasyRuns: 3,
  skiIntermediateRuns: 4,
  skiHardRuns: 3,
  skiRunWidth: 45,
  skiMinTurnRadius: 40,
  skiMinGap: 40,
  skiMaxSideTilt: 8,
  skiMaxCutFill: 15,
  skiMaxStep: 1,
  skiSteepStep: 2,
  skiNarrowRuns: true,
  softenMountains: false,
  skiShowOverlay: true,
  skiManualHubs: [],
}

export interface TerrainPreset {
  id: string
  name: string
  description: string
  shaping: Readonly<ShapingParams>
}

export interface ExportSettings {
  byteOrder: ByteOrder
  flipY: boolean
}

export const DEFAULT_RESOLUTION: StandardResolution = 1025
export const DEFAULT_SEED_INPUT = '1234'
export const DEFAULT_EXPORT_SETTINGS: Readonly<ExportSettings> = {
  byteOrder: 'little',
  flipY: true,
}

export const TERRAIN_PRESETS: readonly TerrainPreset[] = [
  {
    id: 'sharp-alpine',
    name: 'Sharp Alpine Ridges',
    description: 'Crisp crests, tight ridgelines, light warping.',
    shaping: {
      ...DEFAULT_WORLD,
      ...DEFAULT_ISLAND,
      ...DEFAULT_COAST,
      ...DEFAULT_FRACTURE,
      ...DEFAULT_EROSION,
      ...DEFAULT_EDGE,
      ...DEFAULT_RAIN,
      ...DEFAULT_WATER,
      ...DEFAULT_SKI,
      skiManualHubs: [],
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
  },
  {
    id: 'broad-rolling',
    name: 'Broad Rolling Peaks',
    description: 'Wide summits, gentle saddles, deeper valleys.',
    shaping: {
      ...DEFAULT_WORLD,
      ...DEFAULT_ISLAND,
      ...DEFAULT_COAST,
      ...DEFAULT_FRACTURE,
      ...DEFAULT_EROSION,
      ...DEFAULT_EDGE,
      ...DEFAULT_RAIN,
      ...DEFAULT_WATER,
      ...DEFAULT_SKI,
      skiManualHubs: [],
      scale: 2.2,
      octaves: 4,
      lacunarity: 2,
      gain: 0.5,
      ridgeSharpness: 0.22,
      warpStrength: 0.38,
      warpScale: 1.4,
      valleyFloor: 0.16,
      terraceEnabled: false,
      terraceSteps: 8,
      terraceStrength: 0.75,
    },
  },
  {
    id: 'stepped-highland',
    name: 'Stepped Highland',
    description: 'Terraced plateaus with carved valleys.',
    shaping: {
      ...DEFAULT_WORLD,
      ...DEFAULT_ISLAND,
      ...DEFAULT_COAST,
      ...DEFAULT_FRACTURE,
      ...DEFAULT_EROSION,
      ...DEFAULT_EDGE,
      ...DEFAULT_RAIN,
      ...DEFAULT_WATER,
      ...DEFAULT_SKI,
      skiManualHubs: [],
      scale: 2.8,
      octaves: 5,
      lacunarity: 2,
      gain: 0.5,
      ridgeSharpness: 0.45,
      warpStrength: 0.2,
      warpScale: 1.8,
      valleyFloor: 0.1,
      terraceEnabled: true,
      terraceSteps: 8,
      terraceStrength: 0.85,
    },
  },
  {
    id: 'central-island-peak',
    name: 'Central Island Peak',
    description: 'A single mountain mass ringed by flat lowland.',
    shaping: {
      ...DEFAULT_WORLD,
      ...DEFAULT_ISLAND,
      ...DEFAULT_COAST,
      ...DEFAULT_FRACTURE,
      ...DEFAULT_EROSION,
      ...DEFAULT_EDGE,
      ...DEFAULT_RAIN,
      ...DEFAULT_WATER,
      ...DEFAULT_SKI,
      skiManualHubs: [],
      scale: 3.2,
      octaves: 5,
      lacunarity: 2,
      gain: 0.5,
      ridgeSharpness: 0.55,
      warpStrength: 0.24,
      warpScale: 2,
      valleyFloor: 0.08,
      terraceEnabled: false,
      terraceSteps: 8,
      terraceStrength: 0.75,
      islandMode: true,
      islandBorderHeight: 0.05,
      islandRadius: 0.8,
      islandFalloff: 2.2,
      islandNoiseWarp: 0.18,
    },
  },
  {
    id: 'fractured-island-crags',
    name: 'Fractured Island & Crags',
    description: 'Jagged coastline, set-back cliffs, and broken crag ridges.',
    shaping: {
      ...DEFAULT_WORLD,
      ...DEFAULT_ISLAND,
      ...DEFAULT_COAST,
      ...DEFAULT_FRACTURE,
      ...DEFAULT_EROSION,
      ...DEFAULT_EDGE,
      ...DEFAULT_RAIN,
      ...DEFAULT_WATER,
      ...DEFAULT_SKI,
      skiManualHubs: [],
      scale: 3.6,
      octaves: 5,
      lacunarity: 2,
      gain: 0.5,
      ridgeSharpness: 0.68,
      warpStrength: 0.3,
      warpScale: 2.1,
      valleyFloor: 0.05,
      terraceEnabled: false,
      terraceSteps: 8,
      terraceStrength: 0.75,
      islandMode: true,
      islandBorderHeight: 0.04,
      islandRadius: 0.82,
      islandFalloff: 2.4,
      islandNoiseWarp: 0.2,
      coastDetail: 0.85,
      coastJaggedness: 0.8,
      coastalShelfWidth: 0.1,
      breakOffStrength: 0.8,
      breakOffScale: 5.5,
      cliffSteepness: 0.75,
      erosionIterations: 8,
    },
  },
  {
    id: 'ski-resort',
    name: 'Ski Resort',
    description: 'Broad skiable flanks and ridges, about one summit every 4 km.',
    shaping: {
      ...DEFAULT_WORLD,
      ...DEFAULT_ISLAND,
      ...DEFAULT_COAST,
      ...DEFAULT_FRACTURE,
      ...DEFAULT_EROSION,
      ...DEFAULT_EDGE,
      ...DEFAULT_RAIN,
      ...DEFAULT_WATER,
      ...DEFAULT_SKI,
      skiSlopesEnabled: true,
      skiManualHubs: [],
      mountainSize: 4000,
      scale: 1.3,
      octaves: 5,
      lacunarity: 2,
      gain: 0.4,
      ridgeSharpness: 0.2,
      warpStrength: 0.12,
      warpScale: 1.6,
      valleyFloor: 0,
      terraceEnabled: false,
      terraceSteps: 8,
      terraceStrength: 0.75,
      breakOffStrength: 0,
      cliffSteepness: 0,
    },
  },
]

/** Initial shaping state matches the first starter preset. */
export const DEFAULT_SHAPING: Readonly<ShapingParams> = TERRAIN_PRESETS[0].shaping

/**
 * Parse the seed text field into a deterministic engine seed.
 *
 * Safe integer strings map directly to uint32 seeds (matching numeric seeds);
 * anything else (including empty input) is hashed as text by the generator.
 */
export function parseSeedInput(raw: string): Seed {
  const trimmed = raw.trim()

  if (trimmed === '') {
    return 0
  }

  if (/^[+-]?\d+$/.test(trimmed)) {
    const numeric = Number(trimmed)
    if (Number.isSafeInteger(numeric)) {
      return numeric
    }
  }

  return trimmed
}

/** Build worker/generator parameters from UI state. Export flags never affect generation. */
export function buildTerrainParams(
  shaping: ShapingParams,
  resolution: number,
  seed: Seed,
  exportSettings: ExportSettings = DEFAULT_EXPORT_SETTINGS,
  tile: Readonly<TerrainTile> = CENTRE_TILE,
): TerrainParams {
  return {
    resolution,
    seed,
    tileX: tile.x,
    tileY: tile.y,
    worldHeight: shaping.worldHeight,
    mountainSize: shaping.mountainSize,
    lowestSummit: shaping.lowestSummit,
    scale: shaping.scale,
    octaves: shaping.octaves,
    lacunarity: shaping.lacunarity,
    gain: shaping.gain,
    ridgeSharpness: shaping.ridgeSharpness,
    warpStrength: shaping.warpStrength,
    warpScale: shaping.warpScale,
    valleyFloor: shaping.valleyFloor,
    terraceSteps: shaping.terraceEnabled ? shaping.terraceSteps : 0,
    terraceStrength: shaping.terraceEnabled ? shaping.terraceStrength : 0,
    invert: false,
    breakOffStrength: shaping.breakOffStrength,
    breakOffScale: shaping.breakOffScale,
    cliffSteepness: shaping.cliffSteepness,
    erosionIterations: shaping.erosionIterations,
    erosionTalus: shaping.erosionTalus,
    erosionStrength: shaping.erosionStrength,
    islandMode: shaping.islandMode,
    islandBorderHeight: shaping.islandBorderHeight,
    islandRadius: shaping.islandRadius,
    islandFalloff: shaping.islandFalloff,
    islandNoiseWarp: shaping.islandNoiseWarp,
    coastDetail: shaping.coastDetail,
    coastJaggedness: shaping.coastJaggedness,
    coastalShelfWidth: shaping.coastalShelfWidth,
    edgeFlatten: shaping.edgeFlatten,
    rainEnabled: shaping.rainEnabled,
    rainStrength: shaping.rainStrength,
    rainUnevenness: shaping.rainUnevenness,
    waterEnabled: shaping.waterEnabled,
    waterRivers: shaping.waterRivers,
    waterLakes: shaping.waterLakes,
    waterRiverWidth: shaping.waterRiverWidth,
    skiSlopesEnabled: shaping.skiSlopesEnabled,
    skiHubMode: shaping.skiHubMode,
    skiEasyRuns: shaping.skiEasyRuns,
    skiIntermediateRuns: shaping.skiIntermediateRuns,
    skiHardRuns: shaping.skiHardRuns,
    skiRunWidth: shaping.skiRunWidth,
    skiMinTurnRadius: shaping.skiMinTurnRadius,
    skiMinGap: shaping.skiMinGap,
    skiMaxSideTilt: shaping.skiMaxSideTilt,
    skiMaxCutFill: shaping.skiMaxCutFill,
    skiMaxStep: shaping.skiMaxStep,
    skiSteepStep: shaping.skiSteepStep,
    skiNarrowRuns: shaping.skiNarrowRuns,
    softenMountains: shaping.softenMountains,
    skiShowOverlay: shaping.skiShowOverlay,
    skiManualHubs: shaping.skiManualHubs.map((hub) => ({ ...hub })),
    byteOrder: exportSettings.byteOrder,
    flipY: exportSettings.flipY,
  }
}

function sameManualHubs(a: readonly SkiManualHub[], b: readonly SkiManualHub[]): boolean {
  if (a.length !== b.length) {
    return false
  }
  for (let i = 0; i < a.length; i++) {
    const hubA = a[i]
    const hubB = b[i]
    if (
      hubA.id !== hubB.id ||
      hubA.kind !== hubB.kind ||
      hubA.x !== hubB.x ||
      hubA.y !== hubB.y
    ) {
      return false
    }
  }
  return true
}

function sameShaping(a: ShapingParams, b: ShapingParams): boolean {
  return (
    a.worldHeight === b.worldHeight &&
    a.mountainSize === b.mountainSize &&
    a.lowestSummit === b.lowestSummit &&
    a.scale === b.scale &&
    a.octaves === b.octaves &&
    a.lacunarity === b.lacunarity &&
    a.gain === b.gain &&
    a.ridgeSharpness === b.ridgeSharpness &&
    a.warpStrength === b.warpStrength &&
    a.warpScale === b.warpScale &&
    a.valleyFloor === b.valleyFloor &&
    a.terraceEnabled === b.terraceEnabled &&
    a.terraceSteps === b.terraceSteps &&
    a.terraceStrength === b.terraceStrength &&
    a.islandMode === b.islandMode &&
    a.islandBorderHeight === b.islandBorderHeight &&
    a.islandRadius === b.islandRadius &&
    a.islandFalloff === b.islandFalloff &&
    a.islandNoiseWarp === b.islandNoiseWarp &&
    a.coastDetail === b.coastDetail &&
    a.coastJaggedness === b.coastJaggedness &&
    a.coastalShelfWidth === b.coastalShelfWidth &&
    a.breakOffStrength === b.breakOffStrength &&
    a.breakOffScale === b.breakOffScale &&
    a.cliffSteepness === b.cliffSteepness &&
    a.erosionIterations === b.erosionIterations &&
    a.erosionTalus === b.erosionTalus &&
    a.erosionStrength === b.erosionStrength &&
    a.edgeFlatten === b.edgeFlatten &&
    a.rainEnabled === b.rainEnabled &&
    a.rainStrength === b.rainStrength &&
    a.rainUnevenness === b.rainUnevenness &&
    a.waterEnabled === b.waterEnabled &&
    a.waterRivers === b.waterRivers &&
    a.waterLakes === b.waterLakes &&
    a.waterRiverWidth === b.waterRiverWidth &&
    a.skiSlopesEnabled === b.skiSlopesEnabled &&
    a.skiHubMode === b.skiHubMode &&
    a.skiEasyRuns === b.skiEasyRuns &&
    a.skiIntermediateRuns === b.skiIntermediateRuns &&
    a.skiHardRuns === b.skiHardRuns &&
    a.skiRunWidth === b.skiRunWidth &&
    a.skiMinTurnRadius === b.skiMinTurnRadius &&
    a.skiMinGap === b.skiMinGap &&
    a.skiMaxSideTilt === b.skiMaxSideTilt &&
    a.skiMaxCutFill === b.skiMaxCutFill &&
    a.skiMaxStep === b.skiMaxStep &&
    a.skiSteepStep === b.skiSteepStep &&
    a.skiNarrowRuns === b.skiNarrowRuns &&
    a.softenMountains === b.softenMountains &&
    a.skiShowOverlay === b.skiShowOverlay &&
    sameManualHubs(a.skiManualHubs, b.skiManualHubs)
  )
}

/** Return the matching starter preset id for the current slider values, if any. */
export function findMatchingPresetId(shaping: ShapingParams): string | null {
  return TERRAIN_PRESETS.find((preset) => sameShaping(preset.shaping, shaping))?.id ?? null
}
