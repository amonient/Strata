import { createRawFileName, downloadBlob } from './exportRaw.ts'
import type { RawFileNameOptions } from './exportRaw.ts'
import { getSurfaceColumns, SURFACES } from './surfaces.ts'
import type { SurfaceMap } from './surfaces.ts'

/**
 * Ground surfaces as a binary file for `unity/StrataTextures.cs`, which reads
 * the same layout; change both together. Everything is little-endian:
 *
 *   0  4 bytes  "STEX"
 *   4  uint16   version
 *   6  uint16   number of surfaces, in the order of `SURFACES`
 *   8  uint32   points along each edge
 *  12  float32  edge length of the map in metres
 *  16  bytes    weights that add up to 255, all surfaces of a point together,
 *               from the south-west corner eastwards and then row by row north
 *
 * The outermost points lie on the edge of the terrain. Unity only offers files
 * with the ending `.bytes` to scripts as plain bytes.
 */

const MAGIC = 'STEX'
export const SURFACE_FILE_VERSION = 1
export const SURFACE_HEADER_BYTES = 16

/** Bytes of the file for a terrain of this resolution. */
export function getSurfaceFileSize(resolution: number): number {
  return SURFACE_HEADER_BYTES + getSurfaceColumns(resolution) ** 2 * SURFACES.length
}

export function encodeSurfaces({ columns, weights }: SurfaceMap, mapSize: number): ArrayBuffer {
  const rowBytes = columns * SURFACES.length
  if (weights.length !== rowBytes * columns) {
    throw new RangeError(`Surface weights do not match ${columns} points along an edge.`)
  }
  const buffer = new ArrayBuffer(SURFACE_HEADER_BYTES + weights.length)
  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)
  for (let i = 0; i < MAGIC.length; i++) bytes[i] = MAGIC.charCodeAt(i)
  view.setUint16(4, SURFACE_FILE_VERSION, true)
  view.setUint16(6, SURFACES.length, true)
  view.setUint32(8, columns, true)
  view.setFloat32(12, mapSize, true)
  for (let row = 0; row < columns; row++) {
    const from = (columns - 1 - row) * rowBytes
    bytes.set(weights.subarray(from, from + rowBytes), SURFACE_HEADER_BYTES + row * rowBytes)
  }
  return buffer
}

/** The .raw filename with a .bytes ending, e.g. `mountain_2049x2049_seed-1234.bytes`. */
export function createSurfaceFileName(options: RawFileNameOptions): string {
  return createRawFileName(options).replace(/\.raw$/, '.bytes')
}

/** Download the surfaces in the browser. Returns the filename used. */
export function downloadSurfaces(
  map: SurfaceMap,
  { mapSize, ...file }: RawFileNameOptions & { mapSize: number },
): string {
  const fileName = createSurfaceFileName(file)
  const buffer = encodeSurfaces(map, mapSize)
  downloadBlob(new Blob([buffer], { type: 'application/octet-stream' }), fileName)
  return fileName
}
