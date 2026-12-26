import { useEffect, useMemo, useState } from 'react'
import { ExportPanel } from './components/ExportPanel.tsx'
import type { GenerationStatus } from './components/ExportPanel.tsx'
import { OutputControls } from './components/OutputControls.tsx'
import { PresetPicker } from './components/PresetPicker.tsx'
import { PreviewPanel } from './components/PreviewPanel.tsx'
import { ShapingControls } from './components/ShapingControls.tsx'
import { downloadRawHeightmap } from './engine/exportRaw.ts'
import { generateHeightmapInWorker } from './engine/heightmapWorkerClient.ts'
import type { PreviewMode } from './engine/renderPreview.ts'
import {
  buildTerrainParams,
  DEFAULT_EXPORT_SETTINGS,
  DEFAULT_RESOLUTION,
  DEFAULT_SEED_INPUT,
  DEFAULT_SHAPING,
  findMatchingPresetId,
  parseSeedInput,
  TERRAIN_PRESETS,
} from './presets.ts'
import type { ExportSettings, ShapingParams, TerrainPreset } from './presets.ts'
import type { ByteOrder, Heightmap, Seed, StandardResolution } from './types/terrain.ts'

/** Wait briefly after the last slider/input change before spawning a worker. */
const GENERATION_DEBOUNCE_MS = 120

interface GeneratedTerrain {
  heightmap: Heightmap
  seed: Seed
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

  const [status, setStatus] = useState<GenerationStatus>('idle')
  const [result, setResult] = useState<GeneratedTerrain | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [exportNotice, setExportNotice] = useState<string | null>(null)

  const resolvedSeed = useMemo(() => parseSeedInput(seedInput), [seedInput])

  // Export flags are deliberately excluded here so toggling byte order or
  // flipY never triggers a heightmap regeneration.
  const generationParams = useMemo(
    () => buildTerrainParams(shaping, resolution, resolvedSeed, DEFAULT_EXPORT_SETTINGS),
    [shaping, resolution, resolvedSeed],
  )

  const terrainParams = useMemo(
    () => buildTerrainParams(shaping, resolution, resolvedSeed, exportSettings),
    [shaping, resolution, resolvedSeed, exportSettings],
  )

  const activePresetId = useMemo(() => findMatchingPresetId(shaping), [shaping])

  useEffect(() => {
    const controller = new AbortController()
    let cancelled = false

    setStatus('generating')
    setErrorMessage(null)
    setExportNotice(null)

    const timeout = window.setTimeout(() => {
      const startedAt = performance.now()

      generateHeightmapInWorker(generationParams, controller.signal)
        .then((heightmap) => {
          if (cancelled) {
            return
          }
          setResult({
            heightmap,
            seed: generationParams.seed,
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
  }, [generationParams])

  function handleSelectPreset(preset: TerrainPreset) {
    setShaping({ ...preset.shaping })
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
            />
            <OutputControls
              resolution={resolution}
              onResolutionChange={setResolution}
              seedInput={seedInput}
              onSeedInputChange={setSeedInput}
              onRandomizeSeed={handleRandomizeSeed}
            />
            <ShapingControls shaping={shaping} onChange={setShaping} />
            <ExportPanel
              status={status}
              generationMs={result?.generationMs ?? null}
              errorMessage={errorMessage}
              byteOrder={exportSettings.byteOrder}
              flipY={exportSettings.flipY}
              onByteOrderChange={handleByteOrderChange}
              onFlipYChange={handleFlipYChange}
              onExport={handleExport}
              width={resolution}
              height={resolution}
              seed={result?.seed ?? resolvedSeed}
              exportNotice={exportNotice}
            />
          </div>

          <div className="order-first lg:sticky lg:top-6 lg:order-2">
            <PreviewPanel
              heightmap={result?.heightmap ?? null}
              mode={previewMode}
              onModeChange={setPreviewMode}
              generating={status === 'generating' || status === 'idle'}
            />
          </div>
        </div>
      </main>
    </div>
  )
}
