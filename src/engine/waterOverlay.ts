import type { Heightmap, SkiPoint, WaterData } from '../types/terrain.ts'
import { resampleHeightmap } from './renderPreview.ts'
import { normalizedToCanvasPoint } from './skiOverlay.ts'
import { forWetSamples } from './waterGround.ts'
import { getMapSizeMeters } from './worldScale.ts'

/** Water color in the views, as red, green and blue. Pale, so that it is no ski run. */
export const WATER_OVERLAY_RGB = [104, 188, 200] as const
export const WATER_OVERLAY_COLOR = `rgb(${WATER_OVERLAY_RGB.join(' ')})`
export const WATER_OVERLAY_OPACITY = 0.92

/** Thinnest river line, at scale 1. */
const MIN_LINE_WIDTH = 1.5

/** Share of each cell that is under a lake or the sea. */
export interface WaterCover {
  columns: number
  cover: Float32Array
}

/** Work out once per terrain where lakes and the sea are. */
export function createWaterCover({ data, width }: Heightmap, water: WaterData): WaterCover {
  const { columns } = water
  const samples = (width - 1) / columns
  const wet = new Uint8Array(data.length)
  forWetSamples(data, width, water, (sample) => {
    wet[sample] = 1
  })
  const cover = new Float32Array(columns * columns)
  const share = 1 / (samples + 1) ** 2
  for (let row = 0, cell = 0; row < columns; row++) {
    for (let column = 0; column < columns; column++, cell++) {
      let count = 0
      for (let r = 0; r <= samples; r++) {
        const start = (row * samples + r) * width + column * samples
        for (let c = 0; c <= samples; c++) count += wet[start + c]
      }
      cover[cell] = count * share
    }
  }
  return { columns, cover }
}

/** Tint RGBA preview pixels where there are lakes or the sea. */
export function blendWater(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  { columns, cover }: WaterCover,
): void {
  const covered = resampleHeightmap({ data: cover, width: columns, height: columns }, width, height)
  for (let i = 0; i < covered.length; i++) {
    const opacity = covered[i] * WATER_OVERLAY_OPACITY
    if (opacity <= 0) continue
    for (let channel = 0; channel < 3; channel++) {
      const at = i * 4 + channel
      pixels[at] += (WATER_OVERLAY_RGB[channel] - pixels[at]) * opacity
    }
  }
}

/** Draw lakes and the sea over a finished map. */
export function renderWaterOverlay(canvas: HTMLCanvasElement, cover: WaterCover): void {
  const context = canvas.getContext('2d')
  if (context === null) {
    throw new Error('Could not acquire a 2D canvas context for the water overlay.')
  }
  const image = context.getImageData(0, 0, canvas.width, canvas.height)
  blendWater(image.data, canvas.width, canvas.height, cover)
  context.putImageData(image, 0, 0)
}

export interface RiverRenderOptions {
  /** Size of the thinnest lines; raise it for canvases with more pixels. Default 1. */
  scale?: number
  /** Pixels per metre, for rivers wider than the thinnest line. Default: a map that fills the canvas. */
  pixelsPerMeter?: number
  /** Where a map point is on the canvas, or null where it is hidden. Default as above. */
  project?: (point: SkiPoint) => SkiPoint | null
}

/** Draw rivers as lines, on a map or in the 3D view. */
export function renderRivers(
  canvas: HTMLCanvasElement,
  { rivers }: WaterData,
  resolution: number,
  options: RiverRenderOptions = {},
): void {
  const context = canvas.getContext('2d')
  if (context === null) {
    throw new Error('Could not acquire a 2D canvas context for the rivers.')
  }
  const { width, height } = canvas
  const thinnest = MIN_LINE_WIDTH * (options.scale ?? 1)
  const pixelsPerMeter = options.pixelsPerMeter ?? width / getMapSizeMeters(resolution)
  const project =
    options.project ?? ((point: SkiPoint) => normalizedToCanvasPoint(point, width, height))
  context.save()
  context.lineCap = 'round'
  context.strokeStyle = WATER_OVERLAY_COLOR
  for (const { points } of rivers) {
    let previous: SkiPoint | null = null
    for (const point of points) {
      const next = project(point)
      if (previous !== null && next !== null) {
        context.beginPath()
        context.moveTo(previous.x, previous.y)
        context.lineTo(next.x, next.y)
        context.lineWidth = Math.max(thinnest, point.width * pixelsPerMeter)
        context.stroke()
      }
      previous = next
    }
  }
  context.restore()
}
