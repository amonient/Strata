import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import { FOREST_OVERLAY_COLOR, renderForestOverlay } from '../engine/forestOverlay.ts'
import type { ForestMap } from '../engine/forests.ts'
import { renderPreview } from '../engine/renderPreview.ts'
import type { PreviewMode } from '../engine/renderPreview.ts'
import {
  createTerrain3DField,
  createTerrain3DMesh,
  DEFAULT_TERRAIN_3D_VIEW,
  getTerrain3DPanScale,
  MAX_TERRAIN_HEIGHT_SCALE,
  MIN_TERRAIN_HEIGHT_SCALE,
  normalizeTerrain3DView,
  renderTerrain3D,
  TERRAIN_3D_MAX_GRID_SIZE,
} from '../engine/renderPreview3d.ts'
import type { Terrain3DView } from '../engine/renderPreview3d.ts'
import {
  clientPointToNormalized,
  renderSkiOverlay,
  SKI_OVERLAY_COLORS,
} from '../engine/skiOverlay.ts'
import type { SkiProgress } from '../engine/workerProtocol.ts'
import { summarizeSkiRuns } from '../skiSummary.ts'
import type { Heightmap, SkiHubKind } from '../types/terrain.ts'
import { SegmentedControl } from './SegmentedControl.tsx'
import type { SegmentedOption } from './SegmentedControl.tsx'
import { SliderField } from './SliderField.tsx'

const PREVIEW_SIZE = 512
/** Slightly softer relief than the renderer default keeps mid-tone slopes readable. */
const PREVIEW_EXAGGERATION = 0.6
/** Pointer drag sensitivity for the 3D orbit camera. */
const ORBIT_RADIANS_PER_PIXEL = 0.007
/** Wheel zoom sensitivity for the 3D preview. */
const ZOOM_WHEEL_SENSITIVITY = 0.0012
const HEIGHT_SCALE_STEP = 0.05

export type PreviewKind = '2d' | '3d'

const PREVIEW_KIND_OPTIONS: readonly SegmentedOption<PreviewKind>[] = [
  { value: '2d', label: '2D' },
  { value: '3d', label: '3D' },
]

const PREVIEW_MODE_OPTIONS: readonly SegmentedOption<PreviewMode>[] = [
  { value: 'hillshade', label: 'Hillshade' },
  { value: 'grayscale', label: 'Heightmap' },
]

interface DragState {
  pointerId: number
  mode: 'orbit' | 'pan'
  lastX: number
  lastY: number
}

const SKI_DIFFICULTIES = [
  { difficulty: 'easy', label: 'Easy' },
  { difficulty: 'intermediate', label: 'Intermediate' },
  { difficulty: 'hard', label: 'Hard' },
] as const

function formatHeightScale(value: number): string {
  return `${value.toFixed(2)}× width`
}

export interface PreviewPanelProps {
  heightmap: Heightmap | null
  mode: PreviewMode
  onModeChange: (mode: PreviewMode) => void
  previewKind: PreviewKind
  onPreviewKindChange: (kind: PreviewKind) => void
  terrainHeightScale: number
  onTerrainHeightScaleChange: (scale: number) => void
  generating: boolean
  /** How far making the ski runs has come, or null before that starts. */
  skiProgress: SkiProgress | null
  /** Edge length in metres of the terrain on display. */
  mapSize: number
  /** Whether `heightmap` was made with softened mountains. */
  mountainsSoftened: boolean
  /** Draw generated ski runs and hubs over the 2D preview when data is available. */
  showSkiOverlay: boolean
  /** Forest areas to draw over the 2D preview, or null when they are off. */
  forest: ForestMap | null
  /** Active manual hub placement mode, or null when not placing. */
  hubPlacementMode: SkiHubKind | null
  /** Called with normalized [0, 1] preview coordinates on 2D placement clicks. */
  onPlaceHub: (x: number, y: number) => void
}

export function PreviewPanel({
  heightmap,
  mode,
  onModeChange,
  previewKind,
  onPreviewKindChange,
  terrainHeightScale,
  onTerrainHeightScaleChange,
  generating,
  skiProgress,
  mapSize,
  mountainsSoftened,
  showSkiOverlay,
  forest,
  hubPlacementMode,
  onPlaceHub,
}: PreviewPanelProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const [renderError, setRenderError] = useState<string | null>(null)
  const [view, setView] = useState<Terrain3DView>(() => ({ ...DEFAULT_TERRAIN_3D_VIEW }))

  const is3d = previewKind === '3d'

  // Downsample once per heightmap; rebuilding the mesh only depends on the
  // preview grid and the preview-only height scale, never on camera motion.
  const field = useMemo(
    () => (heightmap === null ? null : createTerrain3DField(heightmap, TERRAIN_3D_MAX_GRID_SIZE)),
    [heightmap],
  )
  const mesh = useMemo(
    () => (field === null ? null : createTerrain3DMesh(field, { terrainHeightScale })),
    [field, terrainHeightScale],
  )

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (canvas === null || heightmap === null) {
      return
    }

    try {
      if (previewKind === '2d') {
        renderPreview(canvas, heightmap, {
          mode,
          width: PREVIEW_SIZE,
          height: PREVIEW_SIZE,
          exaggeration: PREVIEW_EXAGGERATION,
        })
        if (forest !== null) {
          renderForestOverlay(canvas, forest)
        }
        if (showSkiOverlay && heightmap.skiSlopes !== undefined) {
          renderSkiOverlay(canvas, heightmap.skiSlopes, {
            width: PREVIEW_SIZE,
            height: PREVIEW_SIZE,
          })
        }
      } else if (mesh !== null) {
        renderTerrain3D(canvas, mesh, view, {
          width: PREVIEW_SIZE,
          height: PREVIEW_SIZE,
        })
      }
      setRenderError(null)
    } catch (error) {
      setRenderError(error instanceof Error ? error.message : String(error))
    }
  }, [heightmap, mode, previewKind, mesh, view, showSkiOverlay, forest])

  // React attaches wheel listeners passively, so use a native non-passive
  // listener to stop the page from scrolling while zooming the 3D preview.
  useEffect(() => {
    const canvas = canvasRef.current
    if (canvas === null || previewKind !== '3d') {
      return
    }

    function handleWheel(event: WheelEvent) {
      event.preventDefault()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? PREVIEW_SIZE : 1
      const delta = event.deltaY * unit
      if (delta === 0) {
        return
      }
      const factor = Math.exp(-delta * ZOOM_WHEEL_SENSITIVITY)
      setView((current) =>
        normalizeTerrain3DView({ ...current, zoom: current.zoom * factor }),
      )
    }

    canvas.addEventListener('wheel', handleWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', handleWheel)
  }, [previewKind])

  function resetView() {
    setView({ ...DEFAULT_TERRAIN_3D_VIEW })
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (previewKind !== '3d') {
      if (
        previewKind === '2d' &&
        hubPlacementMode !== null &&
        heightmap !== null &&
        event.button === 0
      ) {
        event.preventDefault()
        const rect = event.currentTarget.getBoundingClientRect()
        const point = clientPointToNormalized(event.clientX, event.clientY, rect)
        onPlaceHub(point.x, point.y)
      }
      return
    }
    if (event.button !== 0 && event.button !== 1 && event.button !== 2) {
      return
    }

    const wantsPan =
      event.button === 1 || event.button === 2 || (event.button === 0 && event.shiftKey)
    event.preventDefault()

    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // Pointer capture is best-effort; dragging still works inside the canvas.
    }

    dragRef.current = {
      pointerId: event.pointerId,
      mode: wantsPan ? 'pan' : 'orbit',
      lastX: event.clientX,
      lastY: event.clientY,
    }
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current
    if (previewKind !== '3d' || drag === null || drag.pointerId !== event.pointerId) {
      return
    }

    const dx = event.clientX - drag.lastX
    const dy = event.clientY - drag.lastY
    drag.lastX = event.clientX
    drag.lastY = event.clientY
    if (dx === 0 && dy === 0) {
      return
    }

    if (drag.mode === 'orbit') {
      setView((current) =>
        normalizeTerrain3DView({
          ...current,
          yaw: current.yaw - dx * ORBIT_RADIANS_PER_PIXEL,
          pitch: current.pitch + dy * ORBIT_RADIANS_PER_PIXEL,
        }),
      )
    } else {
      setView((current) => {
        const panScale = getTerrain3DPanScale(current.zoom, PREVIEW_SIZE, PREVIEW_SIZE)
        return normalizeTerrain3DView({
          ...current,
          panX: current.panX - dx * panScale,
          panY: current.panY + dy * panScale,
        })
      })
    }
  }

  function endDrag(event: ReactPointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current
    if (drag === null || drag.pointerId !== event.pointerId) {
      return
    }
    dragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  function handleLostPointerCapture(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null
    }
  }

  function handleDoubleClick() {
    if (previewKind === '3d') {
      resetView()
    }
  }

  function handleContextMenu(event: ReactMouseEvent<HTMLCanvasElement>) {
    if (previewKind === '3d') {
      event.preventDefault()
    }
  }

  const showLoadingOverlay = heightmap === null || generating
  const loadingLabel =
    heightmap === null
      ? generating
        ? 'Generating first heightmap…'
        : 'No terrain yet'
      : 'Updating terrain…'
  const progressLabel =
    generating && skiProgress !== null
      ? `Trying ski run ${skiProgress.done + 1} of ${skiProgress.total}`
      : null
  const subtitle = is3d
    ? 'Flat-shaded orbit preview'
    : mode === 'hillshade'
      ? 'North-west hillshade'
      : 'Normalized height grayscale'
  const canvasLabel = is3d
    ? 'Interactive 3D terrain preview. Drag to orbit, scroll to zoom, right-drag or shift-drag to pan.'
    : `Terrain preview in ${mode === 'hillshade' ? 'hillshade' : 'heightmap'} view${
        hubPlacementMode !== null
          ? `. Click to place a ${hubPlacementMode === 'top' ? 'Top' : 'Bottom'} Lift Hub.`
          : ''
      }`
  const skiOverlayData =
    !is3d && showSkiOverlay && heightmap?.skiSlopes !== undefined
      ? heightmap.skiSlopes
      : null
  const skiSummary =
    heightmap?.skiSlopes !== undefined
      ? summarizeSkiRuns(heightmap.skiSlopes, mapSize, mountainsSoftened)
      : null
  const canvasCursorClass =
    hubPlacementMode !== null && !is3d
      ? 'cursor-crosshair touch-none'
      : ''

  return (
    <section
      aria-labelledby="preview-heading"
      className="rounded-2xl border border-stone-800 bg-stone-900/70 p-4 shadow-lg shadow-black/20 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div>
          <h2 id="preview-heading" className="text-sm font-semibold text-stone-100">
            Preview
          </h2>
          <p className="mt-0.5 text-xs text-stone-500">{subtitle}</p>
        </div>
        <div className="flex w-full flex-col gap-1.5 sm:w-52">
          <SegmentedControl
            ariaLabel="Preview dimension"
            value={previewKind}
            options={PREVIEW_KIND_OPTIONS}
            onChange={onPreviewKindChange}
          />
          {!is3d && (
            <SegmentedControl
              ariaLabel="Preview view"
              value={mode}
              options={PREVIEW_MODE_OPTIONS}
              onChange={onModeChange}
            />
          )}
        </div>
      </div>

      <div className="relative mt-4 overflow-hidden rounded-xl border border-stone-800 bg-stone-950">
        <canvas
          ref={canvasRef}
          width={PREVIEW_SIZE}
          height={PREVIEW_SIZE}
          role="img"
          aria-label={canvasLabel}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={handleLostPointerCapture}
          onDoubleClick={handleDoubleClick}
          onContextMenu={handleContextMenu}
          className={`block aspect-square w-full select-none ${
            heightmap === null ? 'invisible' : ''
          } ${
            is3d
              ? 'cursor-grab touch-none active:cursor-grabbing'
              : canvasCursorClass
          }`}
        />

        {showLoadingOverlay && (
          <div
            className={`pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2.5 ${
              heightmap === null
                ? 'bg-stone-950'
                : 'bg-stone-950/50 backdrop-blur-[1px]'
            }`}
            aria-live="polite"
          >
            {generating && (
              <span
                aria-hidden="true"
                className="h-6 w-6 animate-spin rounded-full border-2 border-stone-600 border-t-emerald-400"
              />
            )}
            <span className="rounded-full bg-stone-950/80 px-3 py-1 text-xs font-medium text-stone-200">
              {loadingLabel}
            </span>
            {progressLabel !== null && (
              // Not announced: it changes too often for a screen reader.
              <span
                aria-hidden="true"
                data-testid="ski-progress"
                className="rounded-full bg-stone-950/80 px-3 py-1 font-mono text-[11px] text-stone-300 tabular-nums"
              >
                {progressLabel}
              </span>
            )}
          </div>
        )}

        {renderError !== null && (
          <div className="absolute inset-x-3 bottom-3 rounded-lg border border-red-400/40 bg-stone-950/90 px-3 py-2 text-xs text-red-300">
            Preview failed: {renderError}
          </div>
        )}
      </div>

      {hubPlacementMode !== null && (
        <div
          role="status"
          className="mt-3 rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-3 py-2 text-xs text-emerald-200"
        >
          {is3d
            ? `Placement mode active — switch to 2D to place a ${
                hubPlacementMode === 'top' ? 'Top' : 'Bottom'
              } Lift Hub.`
            : `Click the preview to place a ${
                hubPlacementMode === 'top' ? 'Top' : 'Bottom'
              } Lift Hub. Click the placement button again to stop.`}
        </div>
      )}

      {skiSummary !== null && heightmap?.skiSlopes !== undefined && (
        <div className="mt-3 rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-2">
          <div
            data-testid="ski-run-legend"
            className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[11px] text-stone-400"
          >
            <span className="font-medium text-stone-300">Ski runs</span>
            {SKI_DIFFICULTIES.map(({ difficulty, label }) => (
              <span key={difficulty} className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block h-0.5 w-4 rounded"
                  style={{ backgroundColor: SKI_OVERLAY_COLORS[difficulty] }}
                />
                {label} {skiSummary.made[difficulty]}
              </span>
            ))}
            {skiOverlayData !== null && (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" style={{ color: SKI_OVERLAY_COLORS.topHub }}>
                    ▲
                  </span>
                  Top hub
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" style={{ color: SKI_OVERLAY_COLORS.bottomHub }}>
                    ●
                  </span>
                  Bottom hub
                </span>
                <span>White ring = manual hub</span>
              </>
            )}
          </div>
          <div
            data-testid="ski-overlay-count"
            className="mt-1.5 font-mono text-[11px] text-stone-400 tabular-nums"
          >
            {heightmap.skiSlopes.runs.length} runs · {heightmap.skiSlopes.topHubs.length} top hubs ·{' '}
            {heightmap.skiSlopes.bottomHubs.length} bottom hubs
          </div>
          {skiSummary.headline !== null && (
            <div data-testid="ski-missing-runs" className="mt-2 text-xs leading-5 text-amber-200">
              <p className="font-medium">{skiSummary.headline}</p>
              <ul className="list-disc pl-4 text-stone-400">
                {skiSummary.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
              {skiSummary.tip !== null && <p className="mt-1 text-stone-300">{skiSummary.tip}</p>}
            </div>
          )}
        </div>
      )}

      {forest !== null && (
        <p
          data-testid="forest-legend"
          className="mt-3 flex items-center gap-2 rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-2 text-[11px] text-stone-400"
        >
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-sm"
            style={{ backgroundColor: FOREST_OVERLAY_COLOR }}
          />
          <span className="font-medium text-stone-300">Forest areas</span>
          {Math.round(forest.share * 100)}% of this terrain{is3d && ' · shown in 2D'}
        </p>
      )}

      {is3d && (
        <div className="mt-3 space-y-2.5 rounded-xl border border-stone-800 bg-stone-950/60 p-3">
          <SliderField
            id="param-terrain-height-scale"
            label="Terrain Height Scale"
            value={terrainHeightScale}
            min={MIN_TERRAIN_HEIGHT_SCALE}
            max={MAX_TERRAIN_HEIGHT_SCALE}
            step={HEIGHT_SCALE_STEP}
            onChange={onTerrainHeightScaleChange}
            formatValue={formatHeightScale}
            hint="Vertical relief relative to terrain width — match Unity Terrain Height ÷ Width."
          />
          <div className="flex items-center justify-between gap-3">
            <span className="text-[11px] leading-4 text-stone-500">
              Drag to orbit · Scroll to zoom · Right-drag or Shift-drag to pan
            </span>
            <button
              type="button"
              onClick={resetView}
              className="shrink-0 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs font-medium text-stone-200 transition hover:border-stone-600 hover:bg-stone-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
            >
              Reset view
            </button>
          </div>
        </div>
      )}

      <div className="mt-3 flex items-center justify-between gap-3 text-xs text-stone-500">
        <span>
          {is3d
            ? `3D preview · mesh capped at ${TERRAIN_3D_MAX_GRID_SIZE} × ${TERRAIN_3D_MAX_GRID_SIZE}`
            : 'Top row = north · preview only'}
        </span>
        <span className="font-mono text-stone-400 tabular-nums">
          {heightmap === null ? 'Awaiting terrain' : `${heightmap.width} × ${heightmap.height}`}
        </span>
      </div>
    </section>
  )
}
