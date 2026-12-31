import { SURFACES } from './surfaces.ts'
import type { Surface, SurfaceMap } from './surfaces.ts'

/** Colors in the views, as red, green and blue. Muted, so that no surface looks like a ski run. */
export const SURFACE_COLORS: Readonly<Record<Surface, readonly [number, number, number]>> = {
  shore: [196, 178, 138],
  piste: [205, 220, 238],
  rock: [122, 118, 116],
  snow: [250, 251, 253],
  scree: [168, 158, 146],
  grass: [150, 160, 112],
}

/** Brightness of drawn ground, from 0 to 255, that shows a surface in its full color. */
const FULL_LIGHT = 230

/** Mixed colors on a square grid whose outermost points lie on the map edge. */
export interface SurfacePaint {
  readonly size: number
  /** Red, green and blue of each point, row by row from the north-west. */
  readonly colors: Uint8Array
}

/** Prepare surfaces for drawing. Do this once per map, not per frame. */
export function createSurfacePaint({ columns, weights }: SurfaceMap): SurfacePaint {
  const layers = SURFACES.length
  const colors = new Uint8Array(columns * columns * 3)
  const palette = SURFACES.map((surface) => SURFACE_COLORS[surface])
  for (let at = 0, to = 0; at < weights.length; at += layers, to += 3) {
    let red = 0
    let green = 0
    let blue = 0
    for (let s = 0; s < layers; s++) {
      const weight = weights[at + s]
      if (weight === 0) continue
      const color = palette[s]
      red += color[0] * weight
      green += color[1] * weight
      blue += color[2] * weight
    }
    colors[to] = Math.round(red / 255)
    colors[to + 1] = Math.round(green / 255)
    colors[to + 2] = Math.round(blue / 255)
  }
  return { size: columns, colors }
}

/** Color one drawn RGBA pixel for a place on the map in [0, 1], keeping its light and shadow. */
export function paintSurface(
  pixels: Uint8Array | Uint8ClampedArray,
  byte: number,
  { size, colors }: SurfacePaint,
  x: number,
  y: number,
): void {
  const last = size - 1
  const column = Math.min(last, Math.max(0, x * last))
  const row = Math.min(last, Math.max(0, y * last))
  const left = Math.min(last - 1, Math.floor(column))
  const top = Math.min(last - 1, Math.floor(row))
  const dx = column - left
  const dy = row - top
  const north = (top * size + left) * 3
  const south = north + size * 3
  const luminance = 0.299 * pixels[byte] + 0.587 * pixels[byte + 1] + 0.114 * pixels[byte + 2]
  const light = Math.min(1, luminance / FULL_LIGHT)
  for (let channel = 0; channel < 3; channel++) {
    const a = north + channel
    const b = south + channel
    const upper = colors[a] + (colors[a + 3] - colors[a]) * dx
    const lower = colors[b] + (colors[b + 3] - colors[b]) * dx
    pixels[byte + channel] = (upper + (lower - upper) * dy) * light
  }
}

/** Color the RGBA pixels of a finished map. */
export function blendSurfaces(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  paint: SurfacePaint,
): void {
  const acrossX = 1 / Math.max(1, width - 1)
  const acrossY = 1 / Math.max(1, height - 1)
  for (let row = 0, byte = 0; row < height; row++) {
    for (let column = 0; column < width; column++, byte += 4) {
      paintSurface(pixels, byte, paint, column * acrossX, row * acrossY)
    }
  }
}

/** Color a finished map, below forests, water and ski runs. */
export function renderSurfaceOverlay(canvas: HTMLCanvasElement, paint: SurfacePaint): void {
  const context = canvas.getContext('2d')
  if (context === null) {
    throw new Error('Could not acquire a 2D canvas context for the ground surfaces.')
  }
  const image = context.getImageData(0, 0, canvas.width, canvas.height)
  blendSurfaces(image.data, canvas.width, canvas.height, paint)
  context.putImageData(image, 0, 0)
}
