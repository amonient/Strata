import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ExportPanel } from './components/ExportPanel.tsx'
import type { GenerationStatus } from './components/ExportPanel.tsx'
import { ForestControls } from './components/ForestControls.tsx'
import { MapSizeControls } from './components/MapSizeControls.tsx'
import { PresetPicker } from './components/PresetPicker.tsx'
import { PreviewPanel } from './components/PreviewPanel.tsx'
import type { PreviewKind } from './components/PreviewPanel.tsx'
import { LINK_BUTTON, MAIN_BUTTON, PLAIN_BUTTON } from './components/settings.tsx'
import { SettingsNav } from './components/SettingsNav.tsx'
import type { SettingsGroupId } from './components/SettingsNav.tsx'
import {
  CliffControls,
  CoastControls,
  EdgeControls,
  ErosionControls,
  MountainControls,
} from './components/ShapingControls.tsx'
import { SkiSlopesControls } from './components/SkiSlopesControls.tsx'
import { TextureControls } from './components/TextureControls.tsx'
import { WaterControls } from './components/WaterControls.tsx'
import { TileGrid } from './components/TileGrid.tsx'
import { downloadRawHeightmap } from './engine/exportRaw.ts'
import { downloadSkiData, hasSkiData } from './engine/exportSkiData.ts'
import { downloadSurfaces } from './engine/exportSurfaces.ts'
import { DEFAULT_FOREST, measureForestGround, placeForests } from './engine/forests.ts'
import type { ForestSettings } from './engine/forests.ts'
import {
  generateGridPreviewInWorker,
  generateHeightmapInWorker,
} from './engine/heightmapWorkerClient.ts'
import { DEFAULT_SURFACES, measureSurfaceGround, placeSurfaces } from './engine/surfaces.ts'
import type { SurfaceSettings } from './engine/surfaces.ts'
import { CENTRE_TILE, isCentreTile } from './engine/tiles.ts'
import type { SkiProgress } from './engine/workerProtocol.ts'
import type { PreviewMode } from './engine/renderPreview.ts'
import { DEFAULT_WORLD_HEIGHT, getMapSizeMeters } from './engine/worldScale.ts'
import {
  DEFAULT_TERRAIN_3D_GRID_SIZE,
  MAX_TERRAIN_HEIGHT_SCALE,
  MIN_TERRAIN_HEIGHT_SCALE,
} from './engine/renderPreview3d.ts'
import type { Terrain3DGridSize } from './engine/renderPreview3d.ts'
import { formatDuration, formatMapSize, formatMeters } from './format.ts'
import { downloadPresetJson, parsePresetJson } from './presetFile.ts'
import type { PresetFileState } from './presetFile.ts'
import {
  buildTerrainParams,
  DEFAULT_EXPORT_SETTINGS,
  DEFAULT_RAIN,
  DEFAULT_RESOLUTION,
  DEFAULT_SEED_INPUT,
  DEFAULT_SHAPING,
  DEFAULT_SKI,
  DEFAULT_WATER,
  findMatchingPresetId,
  parseSeedInput,
  TERRAIN_PRESETS,
} from './presets.ts'
import type { ExportSettings, ShapingParams, TerrainPreset } from './presets.ts'
import { summarizeSkiRuns } from './skiSummary.ts'
import { useSaveSeveral } from './useSaveSeveral.ts'
import type {
  ByteOrder,
  Heightmap,
  Seed,
  SkiHubKind,
  SkiManualHub,
  StandardResolution,
  TerrainParams,
  TerrainTile,
} from './types/terrain.ts'

/** Most texture points along an edge in the views, so that sliders stay quick. */
const PREVIEW_SURFACE_COLUMNS = 1024

interface PresetFileNotice {
  tone: 'success' | 'warning' | 'error'
  message: string
}

const NOTICE_COLOR: Record<PresetFileNotice['tone'], string> = {
  success: '',
  warning: 'text-warn',
  error: 'text-bad',
}

/** What "Reset" puts back in each group: everything but manual hubs. */
const GROUP_KEYS: Partial<Record<SettingsGroupId, readonly (keyof ShapingParams)[]>> = {
  mountains: [
    'mountainSize',
    'scale',
    'ridgeSharpness',
    'valleyFloor',
    'octaves',
    'warpStrength',
    'warpScale',
  ],
  cliffs: [
    'cliffSteepness',
    'breakOffStrength',
    'breakOffScale',
    'terraceEnabled',
    'terraceSteps',
    'terraceStrength',
  ],
  coast: [
    'islandMode',
    'islandRadius',
    'coastDetail',
    'coastJaggedness',
    'coastalShelfWidth',
    'islandBorderHeight',
    'islandFalloff',
    'islandNoiseWarp',
  ],
  erosion: [
    'rainEnabled',
    'rainStrength',
    'rainUnevenness',
    'erosionIterations',
    'erosionStrength',
    'erosionTalus',
  ],
  edges: ['edgeFlatten'],
  water: ['waterEnabled', 'waterRivers', 'waterLakes', 'waterRiverWidth'],
  ski: [
    'skiSlopesEnabled',
    'skiHubMode',
    'skiEasyRuns',
    'skiIntermediateRuns',
    'skiHardRuns',
    'skiRunWidth',
    'skiMinTurnRadius',
    'skiMinGap',
    'skiMaxSideTilt',
    'skiMaxCutFill',
    'skiMaxStep',
    'skiSteepStep',
    'skiNarrowRuns',
    'softenMountains',
    'skiShowOverlay',
  ],
}

/** Wait briefly after the last slider/input change before spawning a worker. */
const GENERATION_DEBOUNCE_MS = 120

/**
 * Key describing the generation-relevant parameters only.
 *
 * Preview-only ski overlay toggles, manual hubs in auto mode or on neighbours, and the values of
 * ski runs, water and rain and the terrain height in metres while those are off do not
 * change the heightmap, so they are normalized away to avoid needless worker runs.
 */
function createGenerationKey(params: TerrainParams): string {
  const usesManualHubs =
    params.skiHubMode !== 'auto' && params.tileX === 0 && params.tileY === 0
  const water = params.waterEnabled ? {} : DEFAULT_WATER
  const rain = params.rainEnabled ? {} : DEFAULT_RAIN
  if (!params.skiSlopesEnabled) {
    return JSON.stringify({
      ...params,
      ...water,
      ...rain,
      ...DEFAULT_SKI,
      skiManualHubs: [],
      softenMountains: params.softenMountains,
      // Without ski slopes, only rain, softening and water depend on the real height.
      worldHeight:
        params.rainEnabled || params.softenMountains || params.waterEnabled
          ? params.worldHeight
          : DEFAULT_WORLD_HEIGHT,
    })
  }
  return JSON.stringify({
    ...params,
    ...water,
    ...rain,
    skiShowOverlay: true,
    skiManualHubs: usesManualHubs ? params.skiManualHubs : [],
  })
}

/** Parameters of the small preview of all neighbours, without what it leaves out. */
function createGridParams(params: TerrainParams): TerrainParams {
  return {
    ...params,
    ...DEFAULT_SKI,
    ...DEFAULT_WATER,
    ...DEFAULT_RAIN,
    skiManualHubs: [],
    tileX: 0,
    tileY: 0,
    worldHeight: DEFAULT_WORLD_HEIGHT,
    erosionIterations: 0,
  }
}

interface GeneratedTerrain {
  heightmap: Heightmap
  seed: Seed
  tile: TerrainTile
  worldHeight: number
  softened: boolean
  rained: boolean
  /** Height of the flat land around the island, or null without Island Mode. */
  islandBorderHeight: number | null
  generationMs: number
}

export default function App() {
  const [resolution, setResolution] = useState<StandardResolution>(DEFAULT_RESOLUTION)
  const [seedInput, setSeedInput] = useState(DEFAULT_SEED_INPUT)
  const [tile, setTile] = useState<TerrainTile>(CENTRE_TILE)
  const [shaping, setShaping] = useState<ShapingParams>(() => ({ ...DEFAULT_SHAPING }))
  // The preset or settings file that Reset goes back to.
  const [startShaping, setStartShaping] = useState<Readonly<ShapingParams>>(DEFAULT_SHAPING)
  const [group, setGroup] = useState<SettingsGroupId>('mountains')
  const [exportOpen, setExportOpen] = useState(false)
  const [forestSettings, setForestSettings] = useState<ForestSettings>(() => ({
    ...DEFAULT_FOREST,
  }))
  const [textureSettings, setTextureSettings] = useState<SurfaceSettings>(() => ({
    ...DEFAULT_SURFACES,
  }))
  const [exportSettings, setExportSettings] = useState<ExportSettings>(() => ({
    ...DEFAULT_EXPORT_SETTINGS,
  }))
  const [previewMode, setPreviewMode] = useState<PreviewMode>('hillshade')
  const [previewKind, setPreviewKind] = useState<PreviewKind>('3d')
  const [previewDetail, setPreviewDetail] = useState<Terrain3DGridSize>(
    DEFAULT_TERRAIN_3D_GRID_SIZE,
  )

  const [status, setStatus] = useState<GenerationStatus>('idle')
  const [gridPreview, setGridPreview] = useState<Heightmap | null>(null)
  const [gridStatus, setGridStatus] = useState<'updating' | 'ready' | 'error'>('updating')
  const [skiProgress, setSkiProgress] = useState<SkiProgress | null>(null)
  const [result, setResult] = useState<GeneratedTerrain | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [exportNotice, setExportNotice] = useState<string | null>(null)
  const [presetNotice, setPresetNotice] = useState<PresetFileNotice | null>(null)
  const [hubPlacementMode, setHubPlacementMode] = useState<SkiHubKind | null>(null)

  const saveSeveral = useSaveSeveral(capturePresetState)

  const resolvedSeed = useMemo(() => parseSeedInput(seedInput), [seedInput])

  // Export flags are deliberately excluded here so toggling byte order or
  // flipY never triggers a heightmap regeneration.
  const generationParams = useMemo(
    () => buildTerrainParams(shaping, resolution, resolvedSeed, DEFAULT_EXPORT_SETTINGS, tile),
    [shaping, resolution, resolvedSeed, tile],
  )
  const generationParamsRef = useRef(generationParams)
  generationParamsRef.current = generationParams
  const generationKey = useMemo(
    () => createGenerationKey(generationParams),
    [generationParams],
  )

  // Clicking another tile keeps this key, so the grid is not drawn again.
  const gridKey = useMemo(
    () => JSON.stringify(createGridParams(generationParams)),
    [generationParams],
  )

  const terrainParams = useMemo(
    () => buildTerrainParams(shaping, resolution, resolvedSeed, exportSettings, tile),
    [shaping, resolution, resolvedSeed, exportSettings, tile],
  )

  const mapSize = getMapSizeMeters(resolution)
  const activePresetId = useMemo(() => findMatchingPresetId(shaping), [shaping])
  const isCentre = isCentreTile(tile)
  const activeHubPlacementMode =
    isCentre && shaping.skiSlopesEnabled && shaping.skiHubMode !== 'auto' ? hubPlacementMode : null
  // Rain, runs, water and softening are made for one height. Other terrain can be any height,
  // and is not made again when it changes.
  const resultWorldHeight =
    result === null ||
    result.softened ||
    result.rained ||
    result.heightmap.water !== undefined ||
    result.heightmap.skiSlopes !== undefined
      ? (result?.worldHeight ?? shaping.worldHeight)
      : shaping.worldHeight
  // The 3D view shows true proportions, as far as the renderer allows.
  const terrainHeightScale = Math.min(
    MAX_TERRAIN_HEIGHT_SCALE,
    Math.max(
      MIN_TERRAIN_HEIGHT_SCALE,
      resultWorldHeight / getMapSizeMeters(result?.heightmap.width ?? resolution),
    ),
  )
  const skiSummary = useMemo(
    () =>
      result?.heightmap.skiSlopes === undefined
        ? null
        : summarizeSkiRuns(
            result.heightmap.skiSlopes,
            getMapSizeMeters(result.heightmap.width),
            result.softened,
          ),
    [result],
  )
  const forestGround = useMemo(
    () =>
      result === null || !forestSettings.enabled
        ? null
        : measureForestGround(result.heightmap, {
            worldHeight: resultWorldHeight,
            islandBorderHeight: result.islandBorderHeight,
            seed: result.seed,
            tile: result.tile,
          }),
    [result, resultWorldHeight, forestSettings.enabled],
  )
  const forest = useMemo(
    () => (forestGround === null ? null : placeForests(forestGround, forestSettings)),
    [forestGround, forestSettings],
  )
  const surfaceGround = useMemo(
    () =>
      result === null || !textureSettings.enabled
        ? null
        : measureSurfaceGround(result.heightmap, {
            worldHeight: resultWorldHeight,
            seed: result.seed,
            tile: result.tile,
            maxColumns: PREVIEW_SURFACE_COLUMNS,
          }),
    [result, resultWorldHeight, textureSettings.enabled],
  )
  const surfaces = useMemo(
    () => (surfaceGround === null ? null : placeSurfaces(surfaceGround, textureSettings)),
    [surfaceGround, textureSettings],
  )
  const showSkiOverlay = shaping.skiSlopesEnabled && shaping.skiShowOverlay

  useEffect(() => {
    const controller = new AbortController()
    let cancelled = false
    const params = generationParamsRef.current

    setStatus('generating')
    setSkiProgress(null)
    setErrorMessage(null)
    setExportNotice(null)

    const timeout = window.setTimeout(() => {
      const startedAt = performance.now()

      generateHeightmapInWorker(params, controller.signal, (progress) => {
        if (!cancelled) setSkiProgress(progress)
      })
        .then((heightmap) => {
          if (cancelled) {
            return
          }
          setResult({
            heightmap,
            seed: params.seed,
            tile: { x: params.tileX ?? 0, y: params.tileY ?? 0 },
            worldHeight: params.worldHeight,
            softened: params.softenMountains,
            rained: params.rainEnabled,
            islandBorderHeight: params.islandMode ? params.islandBorderHeight : null,
            generationMs: performance.now() - startedAt,
          })
          setStatus('ready')
        })
        .catch((error: unknown) => {
          if (cancelled) {
            return
          }
          if (error instanceof DOMException && error.name === 'AbortError') {
            return
          }
          setStatus('error')
          setErrorMessage(error instanceof Error ? error.message : String(error))
        })
    }, GENERATION_DEBOUNCE_MS)

    return () => {
      cancelled = true
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [generationKey])

  useEffect(() => {
    const controller = new AbortController()
    setGridStatus('updating')
    const timeout = window.setTimeout(() => {
      const params = createGridParams(generationParamsRef.current)
      generateGridPreviewInWorker(params, controller.signal)
        .then((preview) => {
          if (controller.signal.aborted) return
          setGridPreview(preview)
          setGridStatus('ready')
        })
        .catch(() => {
          if (!controller.signal.aborted) setGridStatus('error')
        })
    }, GENERATION_DEBOUNCE_MS)
    return () => {
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [gridKey])

  function handleTileChange(next: TerrainTile) {
    setTile(next)
    setHubPlacementMode(null)
  }

  function handleShapingChange(next: ShapingParams) {
    setShaping(next)
    if (
      hubPlacementMode !== null &&
      (!next.skiSlopesEnabled || next.skiHubMode === 'auto')
    ) {
      setHubPlacementMode(null)
    }
  }

  function updateShaping(patch: Partial<ShapingParams>) {
    handleShapingChange({ ...shaping, ...patch })
  }

  function handleSelectGroup(next: SettingsGroupId) {
    setGroup(next)
    setExportOpen(false)
    if (next !== 'ski') setHubPlacementMode(null)
  }

  /** The Reset button of a group, while it differs from where it started. */
  function resetButton(id: SettingsGroupId): ReactNode {
    const keys = GROUP_KEYS[id] ?? []
    if (keys.every((key) => shaping[key] === startShaping[key])) return null
    const reset = () =>
      updateShaping(Object.fromEntries(keys.map((key) => [key, startShaping[key]])))
    return (
      <button type="button" onClick={reset} className={LINK_BUTTON}>
        Reset
      </button>
    )
  }

  function resetForestButton(): ReactNode {
    const start: ForestSettings = { ...DEFAULT_FOREST, enabled: forestSettings.enabled }
    if (JSON.stringify(start) === JSON.stringify(forestSettings)) return null
    return (
      <button type="button" onClick={() => handleForestChange(start)} className={LINK_BUTTON}>
        Reset
      </button>
    )
  }

  function resetTexturesButton(): ReactNode {
    const start: SurfaceSettings = { ...DEFAULT_SURFACES, enabled: textureSettings.enabled }
    if (JSON.stringify(start) === JSON.stringify(textureSettings)) return null
    return (
      <button type="button" onClick={() => handleTexturesChange(start)} className={LINK_BUTTON}>
        Reset
      </button>
    )
  }

  function handleSelectPreset(preset: TerrainPreset) {
    setStartShaping(preset.shaping)
    setShaping({
      ...preset.shaping,
      skiManualHubs: preset.shaping.skiManualHubs.map((hub) => ({ ...hub })),
    })
    setHubPlacementMode(null)
    setPresetNotice(null)
  }

  function handleHubPlacementModeChange(kind: SkiHubKind | null) {
    if (kind === null) {
      setHubPlacementMode(null)
      return
    }
    if (!shaping.skiSlopesEnabled || shaping.skiHubMode === 'auto') {
      return
    }
    if (hubPlacementMode === kind) {
      setHubPlacementMode(null)
      return
    }
    setHubPlacementMode(kind)
    setPreviewKind('2d')
    if (!shaping.skiShowOverlay) {
      setShaping((current) => ({ ...current, skiShowOverlay: true }))
    }
  }

  function handlePlaceManualHub(x: number, y: number) {
    if (activeHubPlacementMode === null) {
      return
    }
    const kind = activeHubPlacementMode
    setShaping((current) => {
      if (!current.skiSlopesEnabled || current.skiHubMode === 'auto') {
        return current
      }
      const existingIds = new Set(current.skiManualHubs.map((hub) => hub.id))
      let index = current.skiManualHubs.length + 1
      let id = `manual-${kind}-${index}`
      while (existingIds.has(id)) {
        index++
        id = `manual-${kind}-${index}`
      }
      const hub: SkiManualHub = {
        id,
        kind,
        x: Math.min(1, Math.max(0, x)),
        y: Math.min(1, Math.max(0, y)),
      }
      return { ...current, skiManualHubs: [...current.skiManualHubs, hub] }
    })
  }

  function handleUndoManualHub() {
    setShaping((current) =>
      current.skiManualHubs.length === 0
        ? current
        : { ...current, skiManualHubs: current.skiManualHubs.slice(0, -1) },
    )
  }

  function handleClearManualHubs() {
    setShaping((current) =>
      current.skiManualHubs.length === 0
        ? current
        : { ...current, skiManualHubs: [] },
    )
  }

  function capturePresetState(): PresetFileState {
    return {
      resolution,
      seedInput,
      tile: { ...tile },
      shaping: {
        ...shaping,
        skiManualHubs: shaping.skiManualHubs.map((hub) => ({ ...hub })),
      },
      forest: { ...forestSettings },
      textures: { ...textureSettings },
      exportSettings: { ...exportSettings },
      preview: {
        kind: previewKind,
        mode: previewMode,
        terrainHeightScale,
        detail: previewDetail,
      },
    }
  }

  function handleExportPreset() {
    try {
      const fileName = downloadPresetJson(capturePresetState())
      setPresetNotice({ tone: 'success', message: `Saved ${fileName}` })
    } catch (error) {
      setPresetNotice({
        tone: 'error',
        message: `Could not save the settings: ${error instanceof Error ? error.message : String(error)}`,
      })
    }
  }

  async function handleImportPresetFile(file: File) {
    try {
      const { state, issues } = parsePresetJson(await file.text())

      setResolution(state.resolution)
      setSeedInput(state.seedInput)
      setTile(state.tile)
      setShaping(state.shaping)
      setStartShaping(state.shaping)
      setForestSettings(state.forest)
      setTextureSettings(state.textures)
      setExportSettings(state.exportSettings)
      setPreviewKind(state.preview.kind)
      setPreviewMode(state.preview.mode)
      setPreviewDetail(state.preview.detail)
      setHubPlacementMode(null)
      setExportNotice(null)

      if (issues.length === 0) {
        setPresetNotice({ tone: 'success', message: `Opened ${file.name}` })
      } else {
        const shown = issues.slice(0, 3).join(', ')
        const extra = issues.length > 3 ? ` +${issues.length - 3} more` : ''
        setPresetNotice({
          tone: 'warning',
          message: `Opened ${file.name}. Used defaults for ${shown}${extra}`,
        })
      }
    } catch (error) {
      setPresetNotice({
        tone: 'error',
        message: `Could not open the file: ${error instanceof Error ? error.message : String(error)}`,
      })
    }
  }

  function handleForestChange(next: ForestSettings) {
    setForestSettings(next)
    setExportNotice(null)
  }

  function handleTexturesChange(next: SurfaceSettings) {
    setTextureSettings(next)
    setExportNotice(null)
  }

  function handleRandomizeSeed() {
    setSeedInput(String(Math.floor(Math.random() * 900_000) + 100_000))
  }

  function handleByteOrderChange(byteOrder: ByteOrder) {
    setExportSettings((current) => ({ ...current, byteOrder }))
    setExportNotice(null)
  }

  function handleFlipYChange(flipY: boolean) {
    setExportSettings((current) => ({ ...current, flipY }))
    setExportNotice(null)
  }

  function handleExport() {
    if (status !== 'ready' || result === null) {
      return
    }

    try {
      const fileName = downloadRawHeightmap(result.heightmap, {
        littleEndian: terrainParams.byteOrder === 'little',
        flipY: terrainParams.flipY,
        name: 'mountain',
        seed: result.seed,
        tile: result.tile,
      })
      setExportNotice(`Saved ${fileName}`)
    } catch (error) {
      setExportNotice(
        `Could not save the terrain: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  function handleExportSkiData() {
    if (status !== 'ready' || result === null) {
      return
    }

    try {
      const fileName = downloadSkiData(result.heightmap, {
        worldHeight: resultWorldHeight,
        forest,
        name: 'mountain',
        seed: result.seed,
        tile: result.tile,
      })
      setExportNotice(`Saved ${fileName}`)
    } catch (error) {
      setExportNotice(
        `Could not save the ski, forest and water data: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  function handleExportTextures() {
    if (status !== 'ready' || result === null || !textureSettings.enabled) {
      return
    }

    try {
      const { heightmap, seed, tile: resultTile } = result
      // Finer than the views on large maps, so it is measured again.
      const ground = measureSurfaceGround(heightmap, {
        worldHeight: resultWorldHeight,
        seed,
        tile: resultTile,
      })
      const fileName = downloadSurfaces(placeSurfaces(ground, textureSettings), {
        width: heightmap.width,
        height: heightmap.height,
        mapSize: getMapSizeMeters(heightmap.width),
        name: 'mountain',
        seed,
        tile: resultTile,
      })
      setExportNotice(`Saved ${fileName}`)
    } catch (error) {
      setExportNotice(
        `Could not save the textures: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  function renderSettings(): ReactNode {
    if (exportOpen) {
      return (
        <ExportPanel
          status={status}
          byteOrder={exportSettings.byteOrder}
          flipY={exportSettings.flipY}
          onByteOrderChange={handleByteOrderChange}
          onFlipYChange={handleFlipYChange}
          onExport={handleExport}
          hasSkiData={hasSkiData(result?.heightmap, forest)}
          onExportSkiData={handleExportSkiData}
          hasTextures={textureSettings.enabled}
          onExportTextures={handleExportTextures}
          resolution={resolution}
          mapSize={mapSize}
          worldHeight={shaping.worldHeight}
          seed={resolvedSeed}
          tile={tile}
          exportNotice={exportNotice}
          saveSeveral={saveSeveral}
          onClose={() => setExportOpen(false)}
        />
      )
    }
    const common = { shaping, update: updateShaping, action: resetButton(group) }
    switch (group) {
      case 'size':
        return (
          <MapSizeControls
            resolution={resolution}
            onResolutionChange={setResolution}
            shaping={shaping}
            update={updateShaping}
          />
        )
      case 'mountains':
        return <MountainControls {...common} />
      case 'cliffs':
        return <CliffControls {...common} />
      case 'coast':
        return <CoastControls {...common} />
      case 'erosion':
        return <ErosionControls {...common} />
      case 'edges':
        return <EdgeControls {...common} />
      case 'water':
        return (
          <WaterControls
            {...common}
            mapSize={mapSize}
            water={status === 'ready' ? (result?.heightmap.water ?? null) : null}
          />
        )
      case 'ski':
        return (
          <SkiSlopesControls
            {...common}
            isCentre={isCentre}
            summary={status === 'ready' ? skiSummary : null}
            hubPlacementMode={activeHubPlacementMode}
            onHubPlacementModeChange={handleHubPlacementModeChange}
            onUndoManualHub={handleUndoManualHub}
            onClearManualHubs={handleClearManualHubs}
          />
        )
      case 'forest':
        return (
          <ForestControls
            settings={forestSettings}
            onChange={handleForestChange}
            worldHeight={shaping.worldHeight}
            action={resetForestButton()}
          />
        )
      case 'textures':
        return (
          <TextureControls
            settings={textureSettings}
            onChange={handleTexturesChange}
            worldHeight={shaping.worldHeight}
            action={resetTexturesButton()}
          />
        )
    }
  }

  return (
    <div className="grid h-dvh grid-cols-[minmax(0,1fr)] grid-rows-[auto_42dvh_auto_minmax(0,1fr)] bg-white font-sans text-base leading-[1.4] text-ink [grid-template-areas:'top'_'view'_'nav'_'panel'] md:grid-cols-[148px_minmax(0,1fr)_292px] md:grid-rows-[60px_minmax(0,1fr)_auto] md:[grid-template-areas:'top_top_top'_'nav_view_panel'_'foot_foot_foot'] lg:grid-cols-[184px_minmax(0,1fr)_316px]">
      <header className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-line px-3 py-2 [grid-area:top] md:flex md:gap-4 md:border-b md:px-4 md:py-0">
        <h1 className="flex items-center gap-2 text-[23px] leading-none font-semibold max-md:-order-2 lg:w-[152px]">
          <svg viewBox="0 0 27 22" className="h-[22px] w-[27px]" aria-hidden="true">
            <path d="M0 22 11 2l6 10 3-5 7 15z" className="fill-ink" />
            <path d="M11 4 7.7 10l2.3-.8 2.3 2 2-2z" className="fill-white" />
          </svg>
          Strata
        </h1>
        <PresetPicker
          presets={TERRAIN_PRESETS}
          activePresetId={activePresetId}
          onSelect={handleSelectPreset}
          onExportPreset={handleExportPreset}
          onImportPresetFile={handleImportPresetFile}
        />
        <div className="flex items-center gap-2">
          <label htmlFor="seed-input" className="text-mute max-lg:sr-only">
            Seed
          </label>
          <input
            id="seed-input"
            type="text"
            value={seedInput}
            onChange={(event) => setSeedInput(event.target.value)}
            title="Numbers or text. The same seed and settings always give the same terrain."
            spellCheck={false}
            autoComplete="off"
            className="h-[38px] w-20 rounded border border-edge px-3 font-medium md:w-28"
          />
          <button type="button" onClick={handleRandomizeSeed} className={PLAIN_BUTTON}>
            Shuffle
          </button>
        </div>
        <button
          type="button"
          aria-pressed={exportOpen}
          onClick={() => {
            setExportOpen(true)
            setHubPlacementMode(null)
          }}
          className={`px-4! justify-self-end max-md:-order-1 md:ml-auto ${MAIN_BUTTON}`}
        >
          Export
        </button>
      </header>

      <SettingsNav
        current={exportOpen ? null : group}
        onSelect={handleSelectGroup}
        inUse={{
          coast: shaping.islandMode,
          erosion: shaping.rainEnabled || shaping.erosionIterations > 0,
          water: shaping.waterEnabled,
          ski: shaping.skiSlopesEnabled,
          forest: forestSettings.enabled,
          textures: textureSettings.enabled,
        }}
      />

      <PreviewPanel
        heightmap={result?.heightmap ?? null}
        mode={previewMode}
        onModeChange={setPreviewMode}
        previewKind={previewKind}
        onPreviewKindChange={(kind) => {
          setPreviewKind(kind)
          if (kind === '3d') setHubPlacementMode(null)
        }}
        terrainHeightScale={terrainHeightScale}
        detail={previewDetail}
        onDetailChange={setPreviewDetail}
        generating={status === 'generating' || status === 'idle'}
        skiProgress={skiProgress}
        skiSummary={skiSummary}
        onShowSkiSettings={() => handleSelectGroup('ski')}
        showSkiOverlay={showSkiOverlay}
        forest={forest}
        surfaces={surfaces}
        hubPlacementMode={activeHubPlacementMode}
        onPlaceHub={handlePlaceManualHub}
      >
        <TileGrid
          tile={tile}
          onTileChange={handleTileChange}
          preview={gridPreview}
          updating={gridStatus === 'updating'}
          failed={gridStatus === 'error'}
        />
      </PreviewPanel>

      <aside
        key={exportOpen ? 'export' : group}
        aria-label="Settings"
        className="overflow-y-auto border-line px-[18px] pt-4 pb-7 [grid-area:panel] md:border-l"
      >
        {status === 'error' && (
          <p role="alert" className="mb-3 rounded bg-soft px-3 py-2.5 text-[15px] text-bad">
            This terrain could not be made: {errorMessage ?? 'unknown error'}
          </p>
        )}
        {presetNotice !== null && (
          <div
            role="status"
            className="mb-3 flex items-start justify-between gap-3 rounded bg-soft px-3 py-2 text-[15px]"
          >
            <p className={`py-1 break-words ${NOTICE_COLOR[presetNotice.tone]}`}>
              {presetNotice.message}
            </p>
            <button type="button" onClick={() => setPresetNotice(null)} className={LINK_BUTTON}>
              Hide
            </button>
          </div>
        )}
        {renderSettings()}
      </aside>

      <footer className="flex min-h-[34px] items-center gap-6 border-t border-line px-4 text-[15px] whitespace-nowrap text-mute [grid-area:foot] max-md:hidden">
        <span>
          <b className="font-medium text-ink">
            {resolution} × {resolution}
          </b>{' '}
          samples
        </span>
        <span data-testid="map-size-readout">
          <b className="font-medium text-ink">{formatMapSize(mapSize)}</b> across,{' '}
          <b className="font-medium text-ink">{formatMeters(shaping.worldHeight)}</b> high
        </span>
        <span className="ml-auto">
          {status === 'ready'
            ? `Ready in ${formatDuration(result?.generationMs ?? 0)}`
            : status === 'error'
              ? 'Not made'
              : 'Working'}
        </span>
      </footer>
    </div>
  )
}
