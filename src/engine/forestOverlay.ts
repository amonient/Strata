import type { ForestMap } from './forests.ts'
import { resampleHeightmap } from './renderPreview.ts'

/** Forest color in the preview, as red, green and blue. */
export const FOREST_OVERLAY_RGB = [22, 101, 52] as const
export const FOREST_OVERLAY_COLOR = `rgb(${FOREST_OVERLAY_RGB.join(' ')})`
export const FOREST_OVERLAY_OPACITY = 0.4

/** Tint RGBA preview pixels where there is forest. Edges blend by the share covered. */
export function blendForest(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  forest: ForestMap,
): void {
  const { cells, columns } = forest
  const grid = { data: Float32Array.from(cells), width: columns, height: columns }
  const covered = resampleHeightmap(grid, width, height)
  for (let i = 0; i < covered.length; i++) {
    const opacity = covered[i] * FOREST_OVERLAY_OPACITY
    for (let channel = 0; channel < 3; channel++) {
      const at = i * 4 + channel
      pixels[at] += (FOREST_OVERLAY_RGB[channel] - pixels[at]) * opacity
    }
  }
}

/** Draw forests over a finished 2D preview, below the ski overlay. */
export function renderForestOverlay(canvas: HTMLCanvasElement, forest: ForestMap): void {
  const context = canvas.getContext('2d')
  if (context === null) {
    throw new Error('Could not acquire a 2D canvas context for the forest overlay.')
  }
  const image = context.getImageData(0, 0, canvas.width, canvas.height)
  blendForest(image.data, canvas.width, canvas.height, forest)
  context.putImageData(image, 0, 0)
}
