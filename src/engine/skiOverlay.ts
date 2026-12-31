import type { SkiDifficulty, SkiHub, SkiPoint, SkiSlopesData } from '../types/terrain.ts'

export interface SkiOverlayRenderOptions {
  /** Backing-store width in pixels. Defaults to `canvas.width`. */
  width?: number
  /** Backing-store height in pixels. Defaults to `canvas.height`. */
  height?: number
  /** Size of lines and markers; raise it for canvases with more pixels. Default 1. */
  scale?: number
  /**
   * Where a normalized map point is on the canvas, or null where it is hidden.
   * Default: a map that fills the canvas.
   */
  project?: (point: SkiPoint) => SkiPoint | null
}

export const SKI_OVERLAY_COLORS = {
  easy: '#0f8f45',
  intermediate: '#1c5fd0',
  hard: '#d3202c',
  topHub: '#14233c',
  bottomHub: '#44546e',
  outline: 'rgba(255, 255, 255, 0.95)',
  manualRing: '#e58a00',
} as const

export const SKI_RUN_LINE_WIDTH = 2.6

const HUB_MARKER_SIZE = 6.5
/** Up to this many runs are drawn at full size; more are drawn finer. */
const FULL_SIZE_RUNS = 20
const SMALLEST_SCALE = 0.5

/** Size of lines and markers, so that many runs stay apart in the preview. */
export function getSkiOverlayScale(runCount: number): number {
  return clamp(Math.sqrt(FULL_SIZE_RUNS / Math.max(1, runCount)), SMALLEST_SCALE, 1)
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

export function getSkiRunColor(difficulty: SkiDifficulty): string {
  return SKI_OVERLAY_COLORS[difficulty]
}

/** Map a normalized [0, 1] ski point to preview pixel coordinates. */
export function normalizedToCanvasPoint(
  point: SkiPoint,
  width: number,
  height: number,
): SkiPoint {
  return {
    x: clamp(point.x, 0, 1) * (width - 1),
    y: clamp(point.y, 0, 1) * (height - 1),
  }
}

/** Map a pointer position inside the canvas rect to normalized [0, 1] terrain coordinates. */
export function clientPointToNormalized(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): SkiPoint {
  if (rect.width <= 0 || rect.height <= 0) {
    return { x: 0, y: 0 }
  }
  return {
    x: clamp((clientX - rect.left) / rect.width, 0, 1),
    y: clamp((clientY - rect.top) / rect.height, 0, 1),
  }
}

function traceHubPath(
  context: CanvasRenderingContext2D,
  hub: SkiHub,
  x: number,
  y: number,
  size: number,
): void {
  context.beginPath()
  if (hub.kind === 'top') {
    // Upward-pointing triangle marks summit/top lift stations.
    const radius = size
    context.moveTo(x, y - radius * 1.2)
    context.lineTo(x + radius, y + radius * 0.85)
    context.lineTo(x - radius, y + radius * 0.85)
    context.closePath()
  } else {
    // Circle marks valley/bottom lift stations.
    context.arc(x, y, size * 0.92, 0, Math.PI * 2)
  }
}

function drawHub(
  context: CanvasRenderingContext2D,
  hub: SkiHub,
  x: number,
  y: number,
  scale: number,
): void {
  const color = hub.kind === 'top' ? SKI_OVERLAY_COLORS.topHub : SKI_OVERLAY_COLORS.bottomHub
  const manual = hub.source === 'manual'

  traceHubPath(context, hub, x, y, HUB_MARKER_SIZE * scale)
  context.fillStyle = color
  context.fill()

  context.lineJoin = 'round'
  context.lineWidth = (manual ? 4.6 : 2.6) * scale
  context.strokeStyle = SKI_OVERLAY_COLORS.outline
  context.stroke()

  if (manual) {
    traceHubPath(context, hub, x, y, HUB_MARKER_SIZE * scale)
    context.lineWidth = 2 * scale
    context.strokeStyle = SKI_OVERLAY_COLORS.manualRing
    context.stroke()
  }
}

/**
 * Draw generated ski runs and lift hubs on top of a finished map or 3D view.
 *
 * Pure canvas 2D drawing after the preview pixels have been painted. Runs are
 * color-coded by difficulty, top hubs are navy triangles, bottom hubs are
 * slate circles, and manual hubs carry an orange ring.
 */
export function renderSkiOverlay(
  canvas: HTMLCanvasElement,
  skiSlopes: SkiSlopesData,
  options: SkiOverlayRenderOptions = {},
): void {
  const width = options.width ?? canvas.width
  const height = options.height ?? canvas.height
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new RangeError('Ski overlay dimensions must be positive integers.')
  }

  const context = canvas.getContext('2d')
  if (context === null) {
    throw new Error('Could not acquire a 2D canvas context for the ski overlay.')
  }

  context.save()
  context.lineCap = 'round'
  context.lineJoin = 'round'

  const scale = getSkiOverlayScale(skiSlopes.runs.length) * (options.scale ?? 1)
  const project =
    options.project ?? ((point: SkiPoint) => normalizedToCanvasPoint(point, width, height))
  for (const run of skiSlopes.runs) {
    if (run.points.length < 2) {
      continue
    }
    const baseWidth = clamp(SKI_RUN_LINE_WIDTH + (run.width - 45) / 25, 2, 3.4) * scale
    context.beginPath()
    // A run that goes behind a mountain continues as a new line after it.
    let drawing = false
    for (const runPoint of run.points) {
      const point = project(runPoint)
      if (point === null) {
        drawing = false
      } else if (drawing) {
        context.lineTo(point.x, point.y)
      } else {
        context.moveTo(point.x, point.y)
        drawing = true
      }
    }
    context.strokeStyle = SKI_OVERLAY_COLORS.outline
    context.lineWidth = baseWidth + 2.2 * scale
    context.stroke()
    context.strokeStyle = getSkiRunColor(run.difficulty)
    context.lineWidth = baseWidth
    context.stroke()
  }

  for (const hub of skiSlopes.hubs) {
    const point = project(hub)
    if (point !== null) drawHub(context, hub, point.x, point.y, scale)
  }

  context.restore()
}
