import type { Heightmap, Seed, TerrainTile } from '../types/terrain.ts'
import { CENTRE_TILE, tileFileSuffix } from './tiles.ts'

/**
 * Unity Terrain "Import Raw..." checklist
 * ---------------------------------------
 * - Depth: 16 Bit. This exporter writes one unsigned 16-bit integer per sample
 *   (0..65535), little- or big-endian, with no header. File size is always
 *   `width * height * 2` bytes.
 * - Resolution: enter the same width x height as the heightmap. Unity's built-in
 *   terrain heightmap resolutions are normally power-of-two + 1 (513, 1025,
 *   2049, 4097, ...); the imported resolution must match the exported file.
 * - Byte Order: `littleEndian: true` writes the byte order Unity labels
 *   "Windows" (the usual choice, including on modern desktop platforms).
 *   `littleEndian: false` writes big-endian bytes for Unity's "Mac" option.
 * - Flip Vertically: Unity's raw terrain data is stored bottom row first. The
 *   default `flipY: true` writes rows bottom-to-top, so leave Unity's
 *   "Flip Vertically" option OFF. If this exporter uses `flipY: false` (row 0 /
 *   top row first), turn Unity's "Flip Vertically" option ON to compensate.
 * - Terrain Size: raw values are normalized heights, not metres. Unity maps
 *   0 -> terrain base and 65535 -> full Terrain Height. Set the scene's Terrain
 *   Size to the values the app shows: Width and Length follow from the resolution
 *   (see `worldScale.ts`, e.g. 1025 -> 4000 m) and Height defaults to 1500 m.
 *   Other values never require re-exporting, but slopes will then differ from
 *   the ones the generator worked with.
 */

export const RAW_HEIGHT_MAX = 65535

export interface RawExportOptions {
  /**
   * Byte order for each 16-bit sample: `true` = little-endian ("Windows" in
   * Unity), `false` = big-endian ("Mac"). Defaults to `true`.
   */
  littleEndian?: boolean

  /**
   * Write rows from the bottom of the heightmap upward (Unity's native raw
   * order) when true. Defaults to `true`. The canonical Heightmap is never
   * mutated; row 0 remains the top row in memory.
   */
  flipY?: boolean
}

/** Defaults produce a raw file that Unity can import without extra un-flipping. */
export const DEFAULT_RAW_EXPORT_OPTIONS: Readonly<Required<RawExportOptions>> = {
  littleEndian: true,
  flipY: true,
}

export interface RawFileNameOptions {
  width: number
  height: number
  /** Human-readable prefix; sanitized for filenames. Defaults to `"mountain"`. */
  name?: string
  /** Optional seed included as `_seed-<value>`. */
  seed?: Seed
  /** Neighbours are marked, e.g. `_tile-e2-n1`; the centre is not. */
  tile?: TerrainTile
}

export interface DownloadRawOptions extends RawExportOptions {
  /** Human-readable prefix; sanitized for filenames. Defaults to `"mountain"`. */
  name?: string
  /** Optional seed included as `_seed-<value>`. */
  seed?: Seed
  /** Neighbours are marked, e.g. `_tile-e2-n1`; the centre is not. */
  tile?: TerrainTile
}

function validateDimensions(width: number, height: number): void {
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new RangeError('A heightmap needs positive integer width and height.')
  }
}

function validateHeightmap(heightmap: Heightmap): void {
  validateDimensions(heightmap.width, heightmap.height)

  if (heightmap.data.length !== heightmap.width * heightmap.height) {
    throw new RangeError(
      `Heightmap data length ${heightmap.data.length} does not match ${heightmap.width}x${heightmap.height}.`,
    )
  }
}

/**
 * Convert a normalized height to an unsigned 16-bit integer.
 *
 * Values <= 0 (and NaN) clamp to 0; values >= 1 (and +Infinity) clamp to 65535;
 * values in between are rounded to the nearest step of `height * 65535`.
 */
export function heightToUint16(height: number): number {
  if (!(height > 0)) {
    return 0
  }
  if (height >= 1) {
    return RAW_HEIGHT_MAX
  }
  return Math.round(height * RAW_HEIGHT_MAX)
}

/**
 * Encode a Heightmap as a headerless 16-bit RAW ArrayBuffer.
 *
 * Samples are written with a DataView, row by row, using the requested byte
 * order and optional vertical flip. The returned buffer is exactly
 * `width * height * 2` bytes and can be passed directly to a Blob or transferred
 * to a worker.
 */
export function encodeRawHeightmap(
  heightmap: Heightmap,
  options: RawExportOptions = {},
): ArrayBuffer {
  validateHeightmap(heightmap)

  const littleEndian = options.littleEndian ?? DEFAULT_RAW_EXPORT_OPTIONS.littleEndian
  const flipY = options.flipY ?? DEFAULT_RAW_EXPORT_OPTIONS.flipY
  const { data, width, height } = heightmap

  const buffer = new ArrayBuffer(width * height * 2)
  const view = new DataView(buffer)
  const rowBytes = width * 2

  for (let outputRow = 0; outputRow < height; outputRow++) {
    const sourceRow = flipY ? height - 1 - outputRow : outputRow
    const sourceOffset = sourceRow * width
    let byteOffset = outputRow * rowBytes

    for (let column = 0; column < width; column++, byteOffset += 2) {
      view.setUint16(byteOffset, heightToUint16(data[sourceOffset + column]), littleEndian)
    }
  }

  return buffer
}

function sanitizeName(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

  return cleaned || 'mountain'
}

function sanitizeSeed(seed: Seed): string {
  const cleaned = String(seed)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '.')

  // Keep a leading minus for negative numeric seeds so -7 stays seed--7.
  const withoutLeadingPunctuation =
    typeof seed === 'number' && seed < 0 ? cleaned : cleaned.replace(/^[-._]+/, '')

  return withoutLeadingPunctuation.replace(/[-._]+$/, '')
}

/**
 * Build a descriptive filename, e.g. `mountain_2049x2049_seed-1234.raw`.
 * Unsupported filename characters are replaced with hyphens.
 */
export function createRawFileName({
  width,
  height,
  name = 'mountain',
  seed,
  tile = CENTRE_TILE,
}: RawFileNameOptions): string {
  validateDimensions(width, height)

  const prefix = sanitizeName(name)
  const size = `${width}x${height}`

  const seedLabel = seed === undefined ? '' : sanitizeSeed(seed)
  const parts = [prefix, size]
  if (seedLabel !== '') parts.push(`seed-${seedLabel}`)
  const tileLabel = tileFileSuffix(tile)
  if (tileLabel !== '') parts.push(tileLabel)
  return `${parts.join('_')}.raw`
}

/**
 * Download a Blob under the given filename. Needs a browser. The object URL is
 * released once the download has started.
 */
export function downloadBlob(blob: Blob, fileName: string): void {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
    throw new Error('Files can only be downloaded in a browser environment.')
  }

  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')

  anchor.href = url
  anchor.download = fileName
  anchor.rel = 'noopener'
  anchor.style.display = 'none'
  document.body.appendChild(anchor)

  try {
    anchor.click()
  } finally {
    anchor.remove()
    // Give the browser time to start reading the Blob before releasing the URL.
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

/**
 * Encode and download a Unity-ready RAW heightmap in the browser.
 *
 * Defaults: little-endian ("Windows"), bottom-to-top rows (`flipY: true`), and
 * a name such as `mountain_2049x2049_seed-1234.raw`. Returns the filename used.
 * The generated buffer is released from its object URL after the download
 * starts. This function must run in a browser (it needs DOM and Blob URLs).
 */
export function downloadRawHeightmap(
  heightmap: Heightmap,
  options: DownloadRawOptions = {},
): string {
  const buffer = encodeRawHeightmap(heightmap, options)
  const fileName = createRawFileName({
    width: heightmap.width,
    height: heightmap.height,
    name: options.name,
    seed: options.seed,
    tile: options.tile,
  })

  downloadBlob(new Blob([buffer], { type: 'application/octet-stream' }), fileName)
  return fileName
}
