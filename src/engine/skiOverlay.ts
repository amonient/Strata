import type { SkiHub, SkiPoint, SkiSlopesData } from '../types/terrain.ts'

/** Conventional three-band ski difficulty classes used for overlay color coding. */
export type SkiDifficultyClass = 'easy' | 'intermediate' | 'advanced'

export interface SkiOverlayRenderOptions {
  /** Backing-store width in pixels. Defaults to `canvas.width`. */
  width?: number
  /** Backing-store height in pixels. Defaults to `canvas.height`. */
  height?: number
}

export const SKI_OVERLAY_COLORS = {
  easy: '#34d399',
  intermediate: '#60a5fa',
  advanced: '#f87171',
  topHub: '#fbbf24',
  bottomHub: '#22d3ee',
  outline: 'rgba(12, 10, 9, 0.9)',
  manualRing: '#ffffff',
} as const

export const SKI_RUN_LINE_WIDTH = 2.6

const HUB_MARKER_SIZE = 6.5

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

export function getSkiDifficultyClass(difficulty: number): SkiDifficultyClass {
  const value = clamp(difficulty, 0, 1)
  if (value < 0.34) {
    return 'easy'
  }
  if (value < 0.67) {
    return 'intermediate'
  }
  return 'advanced'
}

export function getSkiRunColor(difficulty: number): string {
  return SKI_OVERLAY_COLORS[getSkiDifficultyClass(difficulty)]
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
): void {
  context.beginPath()
  if (hub.kind === 'top') {
    // Upward-pointing triangle marks summit/top lift stations.
    const radius = HUB_MARKER_SIZE
    context.moveTo(x, y - radius * 1.2)
    context.lineTo(x + radius, y + radius * 0.85)
    context.lineTo(x - radius, y + radius * 0.85)
    context.closePath()
  } else {
    // Circle marks valley/bottom lift stations.
    context.arc(x, y, HUB_MARKER_SIZE * 0.92, 0, Math.PI * 2)
  }
}

function drawHub(context: CanvasRenderingContext2D, hub: SkiHub, x: number, y: number): void {
  const color = hub.kind === 'top' ? SKI_OVERLAY_COLORS.topHub : SKI_OVERLAY_COLORS.bottomHub
  const manual = hub.source === 'manual'

  traceHubPath(context, hub, x, y)
  context.fillStyle = color
  context.fill()

  context.lineJoin = 'round'
  context.lineWidth = manual ? 4.6 : 2.6
  context.strokeStyle = SKI_OVERLAY_COLORS.outline
  context.stroke()

  if (manual) {
    traceHubPath(context, hub, x, y)
    context.lineWidth = 2
    context.strokeStyle = SKI_OVERLAY_COLORS.manualRing
    context.stroke()
  }
}

/**
 * Draw generated ski runs and lift hubs on top of an existing 2D preview canvas.
 *
 * Pure canvas 2D drawing after the preview pixels have been painted. Runs are
 * color-coded by difficulty, top hubs are amber triangles, bottom hubs are
 * cyan circles, and manual hubs carry a white ring.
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

  for (const run of skiSlopes.runs) {
    if (run.points.length < 2) {
      continue
    }
    const baseWidth = clamp(
      SKI_RUN_LINE_WIDTH + ((run.width - 0.005) / 0.055) * 1.4,
      2.2,
      4.2,
    )
    context.beginPath()
    for (let i = 0; i < run.points.length; i++) {
      const point = normalizedToCanvasPoint(run.points[i], width, height)
      if (i === 0) {
        context.moveTo(point.x, point.y)
      } else {
        context.lineTo(point.x, point.y)
      }
    }
    context.strokeStyle = SKI_OVERLAY_COLORS.outline
    context.lineWidth = baseWidth + 2.2
    context.stroke()
    context.strokeStyle = getSkiRunColor(run.difficulty)
    context.lineWidth = baseWidth
    context.stroke()
  }

  for (const hub of skiSlopes.hubs) {
    const point = normalizedToCanvasPoint(hub, width, height)
    drawHub(context, hub, point.x, point.y)
  }

  context.restore()
}
