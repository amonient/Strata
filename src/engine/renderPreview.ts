import type { Heightmap } from '../types/terrain.ts'

/**
 * Fast 2D preview rendering for heightmaps.
 *
 * Previews always show the canonical buffer (row 0 at the top) and only convert
 * heights to grayscale or hillshade pixels. They are for inspection by the user,
 * never for export: `byteOrder` and `flipY` do not apply to previews. Use
 * `encodeRawHeightmap` / `downloadRawHeightmap` in exportRaw.ts to produce the
 * 16-bit RAW file for Unity's Import Raw dialog.
 */

export type PreviewMode = 'hillshade' | 'grayscale'

/** Snow palette: shadow color, and the grays that become it and white. */
const SNOW_SHADOW = [72, 94, 130] as const
const SNOW_DARKEST = 45
const SNOW_LIGHTEST = 248

export interface PreviewShadingOptions {
  /** `"hillshade"` (default) lights the terrain; `"grayscale"` maps height directly to gray. */
  mode?: PreviewMode

  /**
   * Compass direction the light comes from, in degrees: 0 = north, 90 = east,
   * 180 = south, 270 = west. Default 315 (north-west). Hillshade only.
   */
  sunAzimuth?: number

  /** Sun height above the horizon in degrees. Default 45. Hillshade only. */
  sunAltitude?: number

  /** Multiplier on height gradients. Default 1; raise it to make relief more dramatic. */
  exaggeration?: number

  /** Gray level (0..1) shown where direct light is fully blocked. Default 0.2. Hillshade only. */
  ambient?: number

  /** `"gray"` (default) or `"snow"`: white light and blue shadows. Hillshade only. */
  palette?: 'gray' | 'snow'
}

export interface PreviewCanvasOptions extends PreviewShadingOptions {
  /** Backing-store width in pixels. Defaults to `canvas.width`. */
  width?: number
  /** Backing-store height in pixels. Defaults to `canvas.height`. */
  height?: number
}

export const DEFAULT_PREVIEW_OPTIONS: Readonly<
  Required<Pick<PreviewShadingOptions, 'mode' | 'sunAzimuth' | 'sunAltitude' | 'exaggeration' | 'ambient'>>
> = {
  mode: 'hillshade',
  sunAzimuth: 315,
  sunAltitude: 45,
  exaggeration: 1,
  ambient: 0.2,
}

interface ResolvedShading {
  mode: PreviewMode
  sunAzimuth: number
  sunAltitude: number
  exaggeration: number
  ambient: number
}

const DEGREES_TO_RADIANS = Math.PI / 180

function validateHeightmap(heightmap: Heightmap): void {
  const { width, height, data } = heightmap

  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new RangeError('A heightmap needs positive integer width and height.')
  }

  if (data.length !== width * height) {
    throw new RangeError(
      `Heightmap data length ${data.length} does not match ${width}x${height}.`,
    )
  }
}

function assertTargetDimension(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive integer.`)
  }
}

function finiteOption(name: string, value: number): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number.`)
  }
  return value
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

function resolveShading(options: PreviewShadingOptions): ResolvedShading {
  const mode = options.mode ?? DEFAULT_PREVIEW_OPTIONS.mode

  if (mode !== 'hillshade' && mode !== 'grayscale') {
    throw new RangeError('mode must be "hillshade" or "grayscale".')
  }

  return {
    mode,
    sunAzimuth: finiteOption('sunAzimuth', options.sunAzimuth ?? DEFAULT_PREVIEW_OPTIONS.sunAzimuth),
    sunAltitude: clamp(
      finiteOption('sunAltitude', options.sunAltitude ?? DEFAULT_PREVIEW_OPTIONS.sunAltitude),
      -90,
      90,
    ),
    exaggeration: Math.max(
      0,
      finiteOption('exaggeration', options.exaggeration ?? DEFAULT_PREVIEW_OPTIONS.exaggeration),
    ),
    ambient: clamp(
      finiteOption('ambient', options.ambient ?? DEFAULT_PREVIEW_OPTIONS.ambient),
      0,
      1,
    ),
  }
}

/**
 * Downsample with exact area coverage (each destination pixel is the weighted
 * average of every source sample its footprint overlaps). Keeps thin ridges from
 * flickering or disappearing when a 4097x4097 map is shown at 512x512.
 */
function downsampleArea(
  source: Float32Array,
  sourceWidth: number,
  sourceHeight: number,
  output: Float32Array,
  targetWidth: number,
  targetHeight: number,
): void {
  const scaleX = sourceWidth / targetWidth
  const scaleY = sourceHeight / targetHeight
  const maxTapsX = Math.ceil(scaleX) + 1
  const maxTapsY = Math.ceil(scaleY) + 1

  const xStart = new Int32Array(targetWidth)
  const xCount = new Int32Array(targetWidth)
  const xWeights = new Float64Array(targetWidth * maxTapsX)

  for (let x = 0; x < targetWidth; x++) {
    const start = x * scaleX
    const end = start + scaleX
    const first = Math.floor(start)
    const last = Math.min(sourceWidth, Math.ceil(end))
    const count = last - first
    const weightOffset = x * maxTapsX

    xStart[x] = first
    xCount[x] = count

    for (let i = 0; i < count; i++) {
      const cell = first + i
      const overlapStart = Math.max(cell, start)
      const overlapEnd = Math.min(cell + 1, end)
      xWeights[weightOffset + i] = Math.max(0, overlapEnd - overlapStart)
    }
  }

  const yStart = new Int32Array(targetHeight)
  const yCount = new Int32Array(targetHeight)
  const yWeights = new Float64Array(targetHeight * maxTapsY)

  for (let y = 0; y < targetHeight; y++) {
    const start = y * scaleY
    const end = start + scaleY
    const first = Math.floor(start)
    const last = Math.min(sourceHeight, Math.ceil(end))
    const count = last - first
    const weightOffset = y * maxTapsY

    yStart[y] = first
    yCount[y] = count

    for (let i = 0; i < count; i++) {
      const cell = first + i
      const overlapStart = Math.max(cell, start)
      const overlapEnd = Math.min(cell + 1, end)
      yWeights[weightOffset + i] = Math.max(0, overlapEnd - overlapStart)
    }
  }

  // The weights in each destination footprint sum to scaleX * scaleY, so one
  // constant inverse makes the filter an exact area average.
  const inverseArea = 1 / (scaleX * scaleY)
  let targetIndex = 0

  for (let y = 0; y < targetHeight; y++) {
    const yBase = y * maxTapsY
    const firstY = yStart[y]
    const countY = yCount[y]

    for (let x = 0; x < targetWidth; x++) {
      const xBase = x * maxTapsX
      const firstX = xStart[x]
      const countX = xCount[x]
      let sum = 0

      for (let iy = 0; iy < countY; iy++) {
        const weightY = yWeights[yBase + iy]
        const rowOffset = (firstY + iy) * sourceWidth + firstX

        for (let ix = 0; ix < countX; ix++) {
          sum += source[rowOffset + ix] * xWeights[xBase + ix] * weightY
        }
      }

      output[targetIndex++] = sum * inverseArea
    }
  }
}

/**
 * Bilinear resampling at pixel centers, used when the preview is at least as
 * large as the heightmap on both axes (or mixed-axis sizes).
 */
function resampleBilinear(
  source: Float32Array,
  sourceWidth: number,
  sourceHeight: number,
  output: Float32Array,
  targetWidth: number,
  targetHeight: number,
): void {
  const scaleX = sourceWidth / targetWidth
  const scaleY = sourceHeight / targetHeight
  const maxX = sourceWidth - 1
  const maxY = sourceHeight - 1
  let targetIndex = 0

  for (let y = 0; y < targetHeight; y++) {
    const sourceY = clamp((y + 0.5) * scaleY - 0.5, 0, maxY)
    const y0 = Math.floor(sourceY)
    const y1 = Math.min(maxY, y0 + 1)
    const fractionY = sourceY - y0
    const row0 = y0 * sourceWidth
    const row1 = y1 * sourceWidth

    for (let x = 0; x < targetWidth; x++) {
      const sourceX = clamp((x + 0.5) * scaleX - 0.5, 0, maxX)
      const x0 = Math.floor(sourceX)
      const x1 = Math.min(maxX, x0 + 1)
      const fractionX = sourceX - x0

      const top = source[row0 + x0] + (source[row0 + x1] - source[row0 + x0]) * fractionX
      const bottom = source[row1 + x0] + (source[row1 + x1] - source[row1 + x0]) * fractionX

      output[targetIndex++] = top + (bottom - top) * fractionY
    }
  }
}

function resampleHeights(
  heightmap: Heightmap,
  targetWidth: number,
  targetHeight: number,
): Float32Array {
  const { data, width, height } = heightmap
  const output = new Float32Array(targetWidth * targetHeight)

  if (targetWidth <= width && targetHeight <= height) {
    downsampleArea(data, width, height, output, targetWidth, targetHeight)
  } else {
    resampleBilinear(data, width, height, output, targetWidth, targetHeight)
  }

  return output
}

/**
 * Resample a heightmap to a target grid using the same preview rules as
 * `renderPreviewPixels`: exact area averaging when downscaling, bilinear
 * interpolation when upscaling. Validates the heightmap and target dimensions.
 */
export function resampleHeightmap(
  heightmap: Heightmap,
  targetWidth: number,
  targetHeight: number,
): Float32Array {
  validateHeightmap(heightmap)
  assertTargetDimension('width', targetWidth)
  assertTargetDimension('height', targetHeight)
  return resampleHeights(heightmap, targetWidth, targetHeight)
}

/**
 * Render a heightmap preview to raw RGBA pixels (`width * height * 4` bytes).
 *
 * Pure and DOM-free, so it is used by the canvas helpers below and is easy to
 * test. Rows stay in canonical top-to-bottom order. Downsampling uses area
 * averaging; upsampling uses bilinear interpolation. 512x512 and 768x768 are
 * good preview sizes for 4097x4097 maps: only preview-sized gradients and pixels
 * are computed after resampling.
 */
export function renderPreviewPixels(
  heightmap: Heightmap,
  width: number,
  height: number,
  options: PreviewShadingOptions = {},
): Uint8ClampedArray<ArrayBuffer> {
  validateHeightmap(heightmap)
  assertTargetDimension('width', width)
  assertTargetDimension('height', height)

  const shading = resolveShading(options)
  const heights = resampleHeights(heightmap, width, height)
  const pixels = new Uint8ClampedArray(width * height * 4)

  if (shading.mode === 'grayscale') {
    for (let i = 0, pixel = 0; i < heights.length; i++, pixel += 4) {
      const gray = Math.round(clamp(heights[i], 0, 1) * 255)
      pixels[pixel] = gray
      pixels[pixel + 1] = gray
      pixels[pixel + 2] = gray
      pixels[pixel + 3] = 255
    }
    return pixels
  }

  const azimuth = shading.sunAzimuth * DEGREES_TO_RADIANS
  const altitude = shading.sunAltitude * DEGREES_TO_RADIANS
  const cosAltitude = Math.cos(altitude)

  // Light vector in (east, north, up) coordinates. 315 degrees puts the sun in
  // the northwest, the cartographic convention that makes ridges easy to read.
  const lightX = Math.sin(azimuth) * cosAltitude
  const lightY = Math.cos(azimuth) * cosAltitude
  const lightZ = Math.sin(altitude)

  const slopeScaleX = (width - 1) * shading.exaggeration
  const slopeScaleY = (height - 1) * shading.exaggeration
  const diffuseRange = 1 - shading.ambient
  const snow = options.palette === 'snow'
  let pixel = 0

  for (let y = 0; y < height; y++) {
    const row = y * width
    const northRow = (y > 0 ? y - 1 : y) * width
    const southRow = (y < height - 1 ? y + 1 : y) * width
    const rowSpan = (y > 0 ? 1 : 0) + (y < height - 1 ? 1 : 0)

    for (let x = 0; x < width; x++) {
      const westColumn = x > 0 ? x - 1 : x
      const eastColumn = x < width - 1 ? x + 1 : x
      const columnSpan = (x > 0 ? 1 : 0) + (x < width - 1 ? 1 : 0)

      // Surface normal is (-dh/dx_east, -dh/dy_north, 1) before normalization.
      const slopeX =
        columnSpan > 0
          ? ((heights[row + eastColumn] - heights[row + westColumn]) / columnSpan) * slopeScaleX
          : 0
      const slopeY =
        rowSpan > 0
          ? ((heights[northRow + x] - heights[southRow + x]) / rowSpan) * slopeScaleY
          : 0

      const inverseLength = 1 / Math.sqrt(slopeX * slopeX + slopeY * slopeY + 1)
      let lambert =
        (-slopeX * lightX - slopeY * lightY + lightZ) * inverseLength

      if (lambert < 0) {
        lambert = 0
      }

      const shade = clamp(shading.ambient + diffuseRange * lambert, 0, 1)
      const gray = Math.round(shade * 255)

      if (snow) {
        const light = clamp((gray - SNOW_DARKEST) / (SNOW_LIGHTEST - SNOW_DARKEST), 0, 1)
        for (let channel = 0; channel < 3; channel++) {
          pixels[pixel + channel] = SNOW_SHADOW[channel] + (255 - SNOW_SHADOW[channel]) * light
        }
      } else {
        pixels[pixel] = gray
        pixels[pixel + 1] = gray
        pixels[pixel + 2] = gray
      }
      pixels[pixel + 3] = 255
      pixel += 4
    }
  }

  return pixels
}

/**
 * Create a browser ImageData preview without touching a canvas. Throws if the
 * environment does not provide the DOM `ImageData` constructor (e.g. Node).
 */
export function renderPreviewImageData(
  heightmap: Heightmap,
  width: number,
  height: number,
  options: PreviewShadingOptions = {},
): ImageData {
  return new ImageData(renderPreviewPixels(heightmap, width, height, options), width, height)
}

/**
 * Render a heightmap preview onto a 2D `<canvas>`.
 *
 * The backing-store size comes from `options.width` / `options.height` when
 * provided, otherwise from the canvas's current `width` / `height`. Use a
 * preview-sized canvas (for example 512x512 or 768x768) rather than 4097x4097:
 * the heightmap is area-downsampled to that size first, so redraws stay fast.
 * CSS can scale the canvas independently without changing preview cost.
 */
export function renderPreview(
  canvas: HTMLCanvasElement,
  heightmap: Heightmap,
  options: PreviewCanvasOptions = {},
): ImageData {
  const width = options.width ?? canvas.width
  const height = options.height ?? canvas.height
  const imageData = renderPreviewImageData(heightmap, width, height, options)

  if (canvas.width !== width) {
    canvas.width = width
  }
  if (canvas.height !== height) {
    canvas.height = height
  }

  const context = canvas.getContext('2d')
  if (context === null) {
    throw new Error('Could not acquire a 2D canvas context for the heightmap preview.')
  }

  context.putImageData(imageData, 0, 0)
  return imageData
}
