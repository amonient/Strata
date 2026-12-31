import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type {
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from 'react'
import { FOREST_OVERLAY_COLOR, renderForestOverlay } from '../engine/forestOverlay.ts'
import type { ForestMap } from '../engine/forests.ts'
import { renderPreview } from '../engine/renderPreview.ts'
import type { PreviewMode } from '../engine/renderPreview.ts'
import {
  createTerrain3DField,
  createTerrain3DForest,
  createTerrain3DMesh,
  createTerrain3DWater,
  DEFAULT_TERRAIN_3D_VIEW,
  getTerrain3DPanScale,
  normalizeTerrain3DView,
  renderTerrain3D,
  MOVING_TERRAIN_3D_GRID_SIZE,
  TERRAIN_3D_GRID_SIZES,
} from '../engine/renderPreview3d.ts'
import type { Terrain3DGridSize, Terrain3DMesh, Terrain3DView } from '../engine/renderPreview3d.ts'
import {
  clientPointToNormalized,
  renderSkiOverlay,
  SKI_OVERLAY_COLORS,
} from '../engine/skiOverlay.ts'
import { createSurfacePaint, renderSurfaceOverlay, SURFACE_COLORS } from '../engine/surfaceOverlay.ts'
import { SURFACES } from '../engine/surfaces.ts'
import type { Surface, SurfaceMap } from '../engine/surfaces.ts'
import {
  createWaterCover,
  renderRivers,
  renderWaterOverlay,
  WATER_OVERLAY_COLOR,
} from '../engine/waterOverlay.ts'
import type { SkiProgress } from '../engine/workerProtocol.ts'
import { getMapSizeMeters } from '../engine/worldScale.ts'
import type { SkiSummary } from '../skiSummary.ts'
import type { Heightmap, SkiHubKind } from '../types/terrain.ts'
import { SegmentedControl } from './SegmentedControl.tsx'
import type { SegmentedOption } from './SegmentedControl.tsx'
import { PLAIN_BUTTON } from './settings.tsx'

/** Slightly softer relief than the renderer default keeps mid-tone slopes readable. */
const PREVIEW_EXAGGERATION = 0.6
/** Pointer drag sensitivity for the 3D orbit camera. */
const ORBIT_RADIANS_PER_PIXEL = 0.007
/** Wheel zoom sensitivity for the 3D preview. */
const ZOOM_WHEEL_SENSITIVITY = 0.0012
/** Distance of one wheel step in browsers that scroll by pages. */
const WHEEL_PAGE_PIXELS = 512
const START_VIEW: Terrain3DView = { ...DEFAULT_TERRAIN_3D_VIEW, zoom: 1.12 }
/** Most pixels to draw, so that the 3D view stays smooth on large, sharp screens. */
const MAX_CANVAS_PIXELS = 1.6e6
/** Width of the map, or shorter side of the 3D view, in CSS pixels at which ski runs are drawn at their normal size. */
const OVERLAY_MAP_WIDTH = 600
/** Time after the last movement until the 3D view is drawn in full detail. */
const SETTLE_MS = 180
/** Below this width the view is laid out for a phone. */
const COMPACT_WIDTH = 600

export type PreviewKind = '2d' | '3d'

type ViewOption = '3d' | PreviewMode

const VIEW_OPTIONS: readonly SegmentedOption<ViewOption>[] = [
  { value: '3d', label: '3D' },
  { value: 'hillshade', label: 'Map' },
  { value: 'grayscale', label: 'Heights' },
]

interface DragState {
  pointerId: number
  mode: 'orbit' | 'pan'
  lastX: number
  lastY: number
}

interface Frame {
  left: number
  top: number
  width: number
  height: number
}

/** Where the canvas goes. A map keeps clear of the view buttons, legend and mini-map. */
function placeCanvas(width: number, height: number, is3d: boolean): Frame {
  if (is3d) return { left: 0, top: 0, width, height }
  const compact = width < COMPACT_WIDTH
  const margin = compact ? 6 : 14
  const right = compact ? 148 : 214
  const top = compact ? 54 : 0
  const size = Math.max(1, Math.min(width - right, height - top) - 2 * margin)
  return {
    left: Math.max(margin, (width - right - size) / 2),
    top: top + (height - top - size) / 2,
    width: size,
    height: size,
  }
}

const SKI_DIFFICULTIES = [
  { difficulty: 'easy', label: 'Easy' },
  { difficulty: 'intermediate', label: 'Intermediate' },
  { difficulty: 'hard', label: 'Hard' },
] as const

const SURFACE_LABELS: Readonly<Record<Surface, string>> = {
  shore: 'Shore',
  piste: 'Piste',
  rock: 'Rock',
  snow: 'Snow',
  scree: 'Scree',
  grass: 'Grass',
}

export interface PreviewPanelProps {
  heightmap: Heightmap | null
  mode: PreviewMode
  onModeChange: (mode: PreviewMode) => void
  previewKind: PreviewKind
  onPreviewKindChange: (kind: PreviewKind) => void
  /** Height of the 3D terrain as a share of its width. */
  terrainHeightScale: number
  /** Vertices along each edge of the 3D terrain. */
  detail: Terrain3DGridSize
  onDetailChange: (detail: Terrain3DGridSize) => void
  generating: boolean
  /** How far making the ski runs has come, or null before that starts. */
  skiProgress: SkiProgress | null
  /** Which runs the terrain has, or null when it has none. */
  skiSummary: SkiSummary | null
  /** Open the settings that explain missing runs. */
  onShowSkiSettings: () => void
  /** Draw generated ski runs and hubs over the terrain when data is available. */
  showSkiOverlay: boolean
  /** Forest areas to draw over the terrain, or null when they are off. */
  forest: ForestMap | null
  /** What the ground is made of, or null when textures are off. */
  surfaces: SurfaceMap | null
  /** Active manual hub placement mode, or null when not placing. */
  hubPlacementMode: SkiHubKind | null
  /** Called with normalized [0, 1] map coordinates on placement clicks. */
  onPlaceHub: (x: number, y: number) => void
  /** Mini-map of the neighbours. */
  children: ReactNode
}

function useTerrainMesh(
  heightmap: Heightmap | null,
  gridSize: Terrain3DGridSize,
  terrainHeightScale: number,
): Terrain3DMesh | null {
  const field = useMemo(
    () => (heightmap === null ? null : createTerrain3DField(heightmap, gridSize)),
    [heightmap, gridSize],
  )
  return useMemo(
    () => (field === null ? null : createTerrain3DMesh(field, { terrainHeightScale })),
    [field, terrainHeightScale],
  )
}

export function PreviewPanel({
  heightmap,
  mode,
  onModeChange,
  previewKind,
  onPreviewKindChange,
  terrainHeightScale,
  detail,
  onDetailChange,
  generating,
  skiProgress,
  skiSummary,
  onShowSkiSettings,
  showSkiOverlay,
  forest,
  surfaces,
  hubPlacementMode,
  onPlaceHub,
  children,
}: PreviewPanelProps) {
  const containerRef = useRef<HTMLElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [renderError, setRenderError] = useState<string | null>(null)
  const [view, setView] = useState<Terrain3DView>(START_VIEW)
  const [settledView, setSettledView] = useState(view)

  const is3d = previewKind === '3d'
  const frame = useMemo(() => placeCanvas(size.width, size.height, is3d), [size, is3d])

  useLayoutEffect(() => {
    const container = containerRef.current
    if (container === null) return
    const measure = () =>
      setSize({ width: container.clientWidth, height: container.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    return () => observer.disconnect()
  }, [])

  // Downsample once per heightmap; rebuilding the mesh only depends on the
  // preview grid and the height of the mountains, never on camera motion.
  const shown = is3d ? heightmap : null
  const fullMesh = useTerrainMesh(shown, detail, terrainHeightScale)
  // Fine meshes are too slow to turn, so a coarser one stands in meanwhile.
  const movingMesh = useTerrainMesh(
    detail > MOVING_TERRAIN_3D_GRID_SIZE ? shown : null,
    MOVING_TERRAIN_3D_GRID_SIZE,
    terrainHeightScale,
  )
  const mesh = view === settledView ? fullMesh : (movingMesh ?? fullMesh)
  useEffect(() => {
    if (view === settledView) return
    const timeout = window.setTimeout(() => setSettledView(view), SETTLE_MS)
    return () => window.clearTimeout(timeout)
  }, [view, settledView])
  const water = heightmap?.water
  const waterCover = useMemo(
    () => (heightmap?.water === undefined ? null : createWaterCover(heightmap, heightmap.water)),
    [heightmap],
  )
  const tints = useMemo(
    () =>
      is3d
        ? [
            ...(forest === null ? [] : [createTerrain3DForest(forest)]),
            ...(waterCover === null ? [] : [createTerrain3DWater(waterCover)]),
          ]
        : [],
    [forest, waterCover, is3d],
  )

  // Heights are plain gray, so that they can be read.
  const shownSurfaces = is3d || mode === 'hillshade' ? surfaces : null
  const paint = useMemo(
    () => (shownSurfaces === null ? null : createSurfacePaint(shownSurfaces)),
    [shownSurfaces],
  )

  // Turning the 3D view must not draw the map again, and the other way round.
  const camera = is3d ? view : null
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (canvas === null || heightmap === null || size.width === 0 || size.height === 0) {
      return
    }

    const density = Math.min(
      window.devicePixelRatio || 1,
      2,
      Math.sqrt(MAX_CANVAS_PIXELS / (frame.width * frame.height)),
    )
    const width = Math.max(1, Math.round(frame.width * density))
    const height = Math.max(1, Math.round(frame.height * density))
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height

    try {
      if (camera === null) {
        renderPreview(canvas, heightmap, {
          mode,
          exaggeration: PREVIEW_EXAGGERATION,
          palette: 'snow',
        })
        if (paint !== null) {
          renderSurfaceOverlay(canvas, paint)
        }
        if (forest !== null) {
          renderForestOverlay(canvas, forest)
        }
        if (waterCover !== null && water !== undefined) {
          renderWaterOverlay(canvas, waterCover)
          renderRivers(canvas, water, heightmap.width, { scale: width / OVERLAY_MAP_WIDTH })
        }
        if (showSkiOverlay && heightmap.skiSlopes !== undefined) {
          renderSkiOverlay(canvas, heightmap.skiSlopes, { scale: width / OVERLAY_MAP_WIDTH })
        }
      } else if (mesh !== null) {
        const project = renderTerrain3D(canvas, mesh, camera, { tints, paint })
        if (water !== undefined) {
          renderRivers(canvas, water, heightmap.width, {
            scale: Math.min(width, height) / OVERLAY_MAP_WIDTH,
            // Roughly: the terrain is about as wide as the shorter side of the view.
            pixelsPerMeter: (Math.min(width, height) * camera.zoom) / getMapSizeMeters(heightmap.width),
            project,
          })
        }
        if (showSkiOverlay && heightmap.skiSlopes !== undefined) {
          renderSkiOverlay(canvas, heightmap.skiSlopes, {
            scale: Math.min(width, height) / OVERLAY_MAP_WIDTH,
            project,
          })
        }
      }
      setRenderError(null)
    } catch (error) {
      setRenderError(error instanceof Error ? error.message : String(error))
    }
  }, [heightmap, mode, mesh, camera, showSkiOverlay, forest, water, waterCover, tints, paint, frame, size])

  // React attaches wheel listeners passively, so use a native non-passive
  // listener to stop the page from scrolling while zooming the 3D preview.
  useEffect(() => {
    const canvas = canvasRef.current
    if (canvas === null || previewKind !== '3d') {
      return
    }

    function handleWheel(event: WheelEvent) {
      event.preventDefault()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? WHEEL_PAGE_PIXELS : 1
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
    setView(START_VIEW)
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (previewKind !== '3d') {
      if (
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
        const panScale = getTerrain3DPanScale(current.zoom, frame.width, frame.height)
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

  const busyLabel = !generating
    ? null
    : skiProgress !== null
      ? `Trying ski run ${skiProgress.done + 1} of ${skiProgress.total}`
      : 'Making terrain'
  const canvasLabel = is3d
    ? 'Terrain in 3D. Drag to turn it, scroll to zoom, right-drag or shift-drag to move it.'
    : `Terrain from above, north up${
        hubPlacementMode !== null ? `. Click to place a ${hubPlacementMode} hub.` : ''
      }`
  const cursor = is3d
    ? 'cursor-grab touch-none active:cursor-grabbing'
    : hubPlacementMode !== null
      ? 'cursor-crosshair touch-none'
      : ''
  const missingRuns = skiSummary !== null && skiSummary.headline !== null

  return (
    <main
      ref={containerRef}
      aria-label="Terrain"
      className="@container relative overflow-hidden bg-linear-to-b from-[#d6dde6] to-[#eef1f4] [grid-area:view]"
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={canvasLabel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={handleLostPointerCapture}
        onDoubleClick={handleDoubleClick}
        onContextMenu={handleContextMenu}
        className={`absolute max-w-none select-none ${heightmap === null ? 'invisible' : ''} ${cursor}`}
        style={frame}
      />

      <div className="pointer-events-none absolute inset-x-2 top-2 flex items-start justify-between gap-2 @min-[600px]:inset-x-3.5 @min-[600px]:top-3.5 @min-[600px]:flex-row-reverse">
        <div className="pointer-events-auto">
          <SegmentedControl
            ariaLabel="View"
            value={is3d ? '3d' : mode}
            options={VIEW_OPTIONS}
            onChange={(option) => {
              if (option === '3d') {
                onPreviewKindChange('3d')
              } else {
                onPreviewKindChange('2d')
                onModeChange(option)
              }
            }}
          />
        </div>
        <div className="flex flex-col items-start gap-2 text-[15px]">
          {busyLabel !== null && (
            // Not announced: it changes too often for a screen reader.
            <span
              aria-hidden="true"
              data-testid="ski-progress"
              className="rounded bg-ink px-3 py-2 text-white"
            >
              {busyLabel}
            </span>
          )}
          {hubPlacementMode !== null && (
            <span className="rounded bg-white px-3 py-2">Click to place a {hubPlacementMode} hub</span>
          )}
          {renderError !== null && (
            <span role="alert" className="rounded bg-white px-3 py-2 text-bad">
              The view could not be drawn: {renderError}
            </span>
          )}
        </div>
      </div>
      <span role="status" className="sr-only">
        {generating ? 'Making terrain' : 'Terrain ready'}
      </span>

      {is3d && (
        <div className="absolute bottom-2 left-2 flex items-end gap-2 @min-[600px]:bottom-3.5 @min-[600px]:left-3.5">
          {size.width >= COMPACT_WIDTH && (
            <button type="button" onClick={resetView} className={PLAIN_BUTTON}>
              Reset view
            </button>
          )}
          <label
            className={`${PLAIN_BUTTON} focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink`}
            title="A finer 3D view shows more of the terrain but takes longer to draw. The terrain itself stays the same."
          >
            Detail
            <select
              id="view-3d-detail"
              value={detail}
              onChange={(event) => {
                const next = Number(event.target.value)
                const chosen = TERRAIN_3D_GRID_SIZES.find((gridSize) => gridSize === next)
                if (chosen !== undefined) onDetailChange(chosen)
              }}
              className="bg-transparent outline-none"
            >
              {TERRAIN_3D_GRID_SIZES.map((gridSize) => (
                <option key={gridSize} value={gridSize}>
                  {gridSize} × {gridSize}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      <div className="absolute right-2 bottom-2 flex w-[132px] flex-col gap-2 text-sm @min-[600px]:right-3.5 @min-[600px]:bottom-3.5 @min-[600px]:w-[186px] @min-[600px]:text-[15px]">
        {(skiSummary !== null ||
          forest !== null ||
          water !== undefined ||
          shownSurfaces !== null) && (
          <div className="rounded bg-white px-2.5 py-2 @min-[600px]:px-3">
            {skiSummary !== null && (
              <ul data-testid="ski-run-legend">
                {SKI_DIFFICULTIES.map(({ difficulty, label }) => (
                  <li key={difficulty} className="flex items-center gap-1.5 @min-[600px]:gap-2">
                    <span
                      aria-hidden="true"
                      className="h-1 w-2.5 shrink-0 rounded-sm @min-[600px]:w-5"
                      style={{ backgroundColor: SKI_OVERLAY_COLORS[difficulty] }}
                    />
                    {label}
                    <span className="ml-auto">{skiSummary.made[difficulty]}</span>
                  </li>
                ))}
              </ul>
            )}
            {forest !== null && (
              <p data-testid="forest-legend" className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-3 w-3 shrink-0 rounded-[2px] @min-[600px]:mx-1"
                  style={{ backgroundColor: FOREST_OVERLAY_COLOR }}
                />
                Forest
                <span className="ml-auto">{Math.round(forest.share * 100)}%</span>
              </p>
            )}
            {water !== undefined && (
              <p data-testid="water-legend" className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-3 w-3 shrink-0 rounded-[2px] @min-[600px]:mx-1"
                  style={{ backgroundColor: WATER_OVERLAY_COLOR }}
                />
                Water
              </p>
            )}
            {shownSurfaces !== null && (
              <ul data-testid="surface-legend" className="grid grid-cols-2 @min-[600px]:grid-cols-1">
                {SURFACES.filter((surface) => shownSurfaces.shares[surface] > 0).map((surface) => (
                  <li key={surface} className="flex items-center gap-1.5 @min-[600px]:gap-2">
                    <span
                      aria-hidden="true"
                      className="h-3 w-3 shrink-0 rounded-[2px] border border-edge @min-[600px]:mx-1"
                      style={{ backgroundColor: `rgb(${SURFACE_COLORS[surface].join(' ')})` }}
                    />
                    {SURFACE_LABELS[surface]}
                  </li>
                ))}
              </ul>
            )}
            {missingRuns && (
              <button
                type="button"
                onClick={onShowSkiSettings}
                className="mt-1 text-left font-medium text-warn underline underline-offset-[3px]"
              >
                Some runs are missing
              </button>
            )}
          </div>
        )}
        {children}
      </div>
    </main>
  )
}
