import { useEffect, useMemo, useRef, useState } from 'react'
import { ExportPanel } from './components/ExportPanel.tsx'
import type { GenerationStatus } from './components/ExportPanel.tsx'
import { OutputControls } from './components/OutputControls.tsx'
import { PresetPicker } from './components/PresetPicker.tsx'
import type { PresetFileNotice } from './components/PresetPicker.tsx'
import { PreviewPanel } from './components/PreviewPanel.tsx'
import type { PreviewKind } from './components/PreviewPanel.tsx'
import { ShapingControls } from './components/ShapingControls.tsx'
import { UnityImportReference } from './components/UnityImportReference.tsx'
import { downloadRawHeightmap } from './engine/exportRaw.ts'
import { downloadSkiData, hasSkiData } from './engine/exportSkiData.ts'
import { generateHeightmapInWorker } from './engine/heightmapWorkerClient.ts'
import type { SkiProgress } from './engine/workerProtocol.ts'
import type { PreviewMode } from './engine/renderPreview.ts'
import { DEFAULT_WORLD_HEIGHT, getMapSize } from './engine/worldScale.ts'
import { DEFAULT_TERRAIN_HEIGHT_SCALE } from './engine/renderPreview3d.ts'
import { downloadPresetJson, parsePresetJson } from './presetFile.ts'
import type { PresetFileState } from './presetFile.ts'
import {
  buildTerrainParams,
  DEFAULT_EXPORT_SETTINGS,
  DEFAULT_RESOLUTION,
  DEFAULT_SEED_INPUT,
  DEFAULT_SHAPING,
  DEFAULT_SKI,
  findMatchingPresetId,
  parseSeedInput,
  TERRAIN_PRESETS,
} from './presets.ts'
import type { ExportSettings, ShapingParams, TerrainPreset } from './presets.ts'
import type {
  ByteOrder,
  Heightmap,
  Seed,
  SkiHubKind,
  SkiManualHub,
  StandardResolution,
  TerrainParams,
} from './types/terrain.ts'

/** Wait briefly after the last slider/input change before spawning a worker. */
const GENERATION_DEBOUNCE_MS = 120

/**
 * Key describing the generation-relevant parameters only.
 *
 * Preview-only ski overlay toggles, manual hubs in auto mode, and ski shaping
 * values and the terrain height in metres while ski slopes are disabled do not
 * change the heightmap, so they are normalized away to avoid needless worker runs.
 */
function createGenerationKey(params: TerrainParams): string {
  if (!params.skiSlopesEnabled) {
    return JSON.stringify({
      ...params,
      ...DEFAULT_SKI,
      skiManualHubs: [],
      softenMountains: params.softenMountains,
      // Without ski slopes, only softening depends on the real height.
      worldHeight: params.softenMountains ? params.worldHeight : DEFAULT_WORLD_HEIGHT,
    })
  }
  return JSON.stringify({
    ...params,
    skiShowOverlay: true,
    skiManualHubs: params.skiHubMode === 'auto' ? [] : params.skiManualHubs,
  })
}

interface GeneratedTerrain {
  heightmap: Heightmap
  seed: Seed
  worldHeight: number
  softened: boolean
  generationMs: number
}

export default function App() {
  const [resolution, setResolution] = useState<StandardResolution>(DEFAULT_RESOLUTION)
  const [seedInput, setSeedInput] = useState(DEFAULT_SEED_INPUT)
  const [shaping, setShaping] = useState<ShapingParams>(() => ({ ...DEFAULT_SHAPING }))
  const [exportSettings, setExportSettings] = useState<ExportSettings>(() => ({
    ...DEFAULT_EXPORT_SETTINGS,
  }))
  const [previewMode, setPreviewMode] = useState<PreviewMode>('hillshade')
  const [previewKind, setPreviewKind] = useState<PreviewKind>('2d')
  const [terrainHeightScale, setTerrainHeightScale] = useState(DEFAULT_TERRAIN_HEIGHT_SCALE)

  const [status, setStatus] = useState<GenerationStatus>('idle')
  const [skiProgress, setSkiProgress] = useState<SkiProgress | null>(null)
  const [result, setResult] = useState<GeneratedTerrain | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [exportNotice, setExportNotice] = useState<string | null>(null)
  const [presetNotice, setPresetNotice] = useState<PresetFileNotice | null>(null)
  const [hubPlacementMode, setHubPlacementMode] = useState<SkiHubKind | null>(null)

  const resolvedSeed = useMemo(() => parseSeedInput(seedInput), [seedInput])

  // Export flags are deliberately excluded here so toggling byte order or
  // flipY never triggers a heightmap regeneration.
  const generationParams = useMemo(
    () => buildTerrainParams(shaping, resolution, resolvedSeed, DEFAULT_EXPORT_SETTINGS),
    [shaping, resolution, resolvedSeed],
  )
  const generationParamsRef = useRef(generationParams)
  generationParamsRef.current = generationParams
  const generationKey = useMemo(
    () => createGenerationKey(generationParams),
    [generationParams],
  )

  const terrainParams = useMemo(
    () => buildTerrainParams(shaping, resolution, resolvedSeed, exportSettings),
    [shaping, resolution, resolvedSeed, exportSettings],
  )

  const mapSize = getMapSize(resolution)
  const activePresetId = useMemo(() => findMatchingPresetId(shaping), [shaping])
  const activeHubPlacementMode =
    shaping.skiSlopesEnabled && shaping.skiHubMode !== 'auto' ? hubPlacementMode : null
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
            worldHeight: params.worldHeight,
            softened: params.softenMountains,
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

  function handleShapingChange(next: ShapingParams) {
    setShaping(next)
    if (
      hubPlacementMode !== null &&
      (!next.skiSlopesEnabled || next.skiHubMode === 'auto')
    ) {
      setHubPlacementMode(null)
    }
  }

  function handleSelectPreset(preset: TerrainPreset) {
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
      shaping: {
        ...shaping,
        skiManualHubs: shaping.skiManualHubs.map((hub) => ({ ...hub })),
      },
      exportSettings: { ...exportSettings },
      preview: {
        kind: previewKind,
        mode: previewMode,
        terrainHeightScale,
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
        message: `Preset export failed: ${error instanceof Error ? error.message : String(error)}`,
      })
    }
  }

  async function handleImportPresetFile(file: File) {
    try {
      const { state, issues } = parsePresetJson(await file.text())

      setResolution(state.resolution)
      setSeedInput(state.seedInput)
      setShaping(state.shaping)
      setExportSettings(state.exportSettings)
      setPreviewKind(state.preview.kind)
      setPreviewMode(state.preview.mode)
      setTerrainHeightScale(state.preview.terrainHeightScale)
      setHubPlacementMode(null)
      setExportNotice(null)

      if (issues.length === 0) {
        setPresetNotice({ tone: 'success', message: `Imported ${file.name}` })
      } else {
        const shown = issues.slice(0, 3).join(', ')
        const extra = issues.length > 3 ? ` +${issues.length - 3} more` : ''
        setPresetNotice({
          tone: 'warning',
          message: `Imported ${file.name} · defaults used for ${shown}${extra}`,
        })
      }
    } catch (error) {
      setPresetNotice({
        tone: 'error',
        message: `Preset import failed: ${error instanceof Error ? error.message : String(error)}`,
      })
    }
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
      })
      setExportNotice(`Saved ${fileName}`)
    } catch (error) {
      setExportNotice(
        `Export failed: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  function handleExportSkiData() {
    if (status !== 'ready' || result === null) {
      return
    }

    try {
      const fileName = downloadSkiData(result.heightmap, {
        worldHeight: result.worldHeight,
        name: 'mountain',
        seed: result.seed,
      })
      setExportNotice(`Saved ${fileName}`)
    } catch (error) {
      setExportNotice(
        `Ski data export failed: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  return (
    <div className="min-h-screen bg-stone-950 text-stone-100 selection:bg-emerald-400/30 selection:text-emerald-50">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(60rem_32rem_at_110%_-10%,rgba(52,211,153,0.10),transparent_60%),radial-gradient(45rem_28rem_at_-10%_0%,rgba(120,113,108,0.16),transparent_55%)]"
      />

      <main className="relative mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="flex items-center gap-2 text-[11px] font-semibold tracking-[0.24em] text-emerald-400 uppercase">
              <span
                aria-hidden="true"
                className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.9)]"
              />
              Strata
            </p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight text-balance sm:text-3xl">
              Mountain heightmap generator for Unity
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-6 text-stone-400">
              Dial in stylized ridges, preview them live, and export a Unity-ready 16-bit RAW
              heightmap.
            </p>
          </div>

          <div className="hidden items-center gap-2 rounded-full border border-stone-800 bg-stone-900/70 px-3 py-1.5 text-[11px] text-stone-400 sm:flex">
            <span className="font-mono text-emerald-300">16-bit</span>
            <span aria-hidden="true">·</span>
            <span>Headerless RAW</span>
            <span aria-hidden="true">·</span>
            <span>Local only</span>
          </div>
        </header>

        <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_420px]">
          <div className="space-y-5 lg:order-1">
            <PresetPicker
              presets={TERRAIN_PRESETS}
              activePresetId={activePresetId}
              onSelect={handleSelectPreset}
              onExportPreset={handleExportPreset}
              onImportPresetFile={handleImportPresetFile}
              presetNotice={presetNotice}
            />
            <OutputControls
              resolution={resolution}
              onResolutionChange={setResolution}
              worldHeight={shaping.worldHeight}
              onWorldHeightChange={(worldHeight) =>
                setShaping((current) => ({ ...current, worldHeight }))
              }
              lowestSummit={shaping.lowestSummit}
              onLowestSummitChange={(lowestSummit) =>
                setShaping((current) => ({ ...current, lowestSummit }))
              }
              hasSummits={shaping.mountainSize > 0}
              seedInput={seedInput}
              onSeedInputChange={setSeedInput}
              onRandomizeSeed={handleRandomizeSeed}
            />
            <ShapingControls
              shaping={shaping}
              onChange={handleShapingChange}
              hubPlacementMode={activeHubPlacementMode}
              onHubPlacementModeChange={handleHubPlacementModeChange}
              onUndoManualHub={handleUndoManualHub}
              onClearManualHubs={handleClearManualHubs}
            />
            <ExportPanel
              status={status}
              generationMs={result?.generationMs ?? null}
              errorMessage={errorMessage}
              byteOrder={exportSettings.byteOrder}
              flipY={exportSettings.flipY}
              onByteOrderChange={handleByteOrderChange}
              onFlipYChange={handleFlipYChange}
              onExport={handleExport}
              hasSkiData={hasSkiData(result?.heightmap)}
              onExportSkiData={handleExportSkiData}
              width={resolution}
              height={resolution}
              seed={result?.seed ?? resolvedSeed}
              exportNotice={exportNotice}
            />
            <UnityImportReference
              width={resolution}
              height={resolution}
              mapWidth={mapSize.width}
              mapDepth={mapSize.depth}
              worldHeight={shaping.worldHeight}
              byteOrder={exportSettings.byteOrder}
              flipY={exportSettings.flipY}
            />
          </div>

          <div className="order-first lg:sticky lg:top-6 lg:order-2">
            <PreviewPanel
              heightmap={result?.heightmap ?? null}
              mode={previewMode}
              onModeChange={setPreviewMode}
              previewKind={previewKind}
              onPreviewKindChange={setPreviewKind}
              terrainHeightScale={terrainHeightScale}
              onTerrainHeightScaleChange={setTerrainHeightScale}
              generating={status === 'generating' || status === 'idle'}
              skiProgress={skiProgress}
              mapSize={result === null ? mapSize.width : getMapSize(result.heightmap.width).width}
              mountainsSoftened={result?.softened ?? false}
              showSkiOverlay={showSkiOverlay}
              hubPlacementMode={activeHubPlacementMode}
              onPlaceHub={handlePlaceManualHub}
            />
          </div>
        </div>
      </main>
    </div>
  )
}
