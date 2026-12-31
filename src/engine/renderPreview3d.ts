import type { Heightmap } from '../types/terrain.ts'
import { FOREST_OVERLAY_OPACITY, FOREST_OVERLAY_RGB } from './forestOverlay.ts'
import {
  WATER_OVERLAY_OPACITY,
  WATER_OVERLAY_RGB,
} from './waterOverlay.ts'
import type { WaterCover } from './waterOverlay.ts'
import type { ForestMap } from './forests.ts'
import { resampleHeightmap } from './renderPreview.ts'
import { paintSurface } from './surfaceOverlay.ts'
import type { SurfacePaint } from './surfaceOverlay.ts'

/**
 * Lightweight pure Canvas 2D 3D preview for heightmaps.
 *
 * The heightmap is downsampled once to a preview grid (128x128 unless a finer one is chosen),
 * converted into a flat-shaded triangle mesh with world-space normals, then
 * software-rasterized into an RGBA pixel buffer with a depth buffer. No WebGL,
 * no 3D library, and no per-frame DOM work beyond one `putImageData` call.
 *
 * Like the 2D preview, this always reads the canonical heightmap buffer (row 0
 * at the top/north edge) and never applies export byte order or flip Y flags.
 * `terrainHeightScale` is preview-only: it scales the mesh's vertical relief as
 * a fraction of terrain width so it can be matched to Unity's Terrain Height.
 */

/** Vertices per edge of the 3D preview mesh that can be chosen. Smaller maps keep their own. */
export const TERRAIN_3D_GRID_SIZES = [128, 257, 513, 1025] as const
export type Terrain3DGridSize = (typeof TERRAIN_3D_GRID_SIZES)[number]
export const DEFAULT_TERRAIN_3D_GRID_SIZE: Terrain3DGridSize = 128
/** Finest mesh that is quick enough to draw while the camera moves. */
export const MOVING_TERRAIN_3D_GRID_SIZE: Terrain3DGridSize = 257

/** Default vertical relief as a fraction of terrain width. */
export const DEFAULT_TERRAIN_HEIGHT_SCALE = 0.25
/** Low enough for the default summit height on the largest map (600 m on 16 km). */
export const MIN_TERRAIN_HEIGHT_SCALE = 0.03
export const MAX_TERRAIN_HEIGHT_SCALE = 1

/** Vertical field of view of the orbit camera, in degrees. */
export const TERRAIN_3D_FOV_DEGREES = 38

/** Orbit pitch limits, in radians (roughly 6 to 83 degrees above the horizon). */
export const MIN_TERRAIN_3D_PITCH = 0.1
export const MAX_TERRAIN_3D_PITCH = 1.45

/** Zoom multiplier limits around the default camera distance. */
export const MIN_TERRAIN_3D_ZOOM = 0.55
export const MAX_TERRAIN_3D_ZOOM = 1.75

/** Maximum target pan offset from the terrain center, in terrain widths. */
export const MAX_TERRAIN_3D_PAN = 0.6

const BASE_CAMERA_DISTANCE = 2.55
const CAMERA_NEAR_PLANE = 0.05
const DEGREES_TO_RADIANS = Math.PI / 180
/** Fraction of terrain height used as the vertical orbit target. */
const TARGET_HEIGHT_FRACTION = 0.35
/** The ground shadow plate sits slightly below the base plane and extends past the mesh. */
const GROUND_HALF_EXTENT = 0.53

/** North-west light matching the 2D hillshade convention (315 degrees, 45 altitude). */
const LIGHT_AZIMUTH = 315 * DEGREES_TO_RADIANS
const LIGHT_ALTITUDE = 45 * DEGREES_TO_RADIANS
const LIGHT_X = Math.sin(LIGHT_AZIMUTH) * Math.cos(LIGHT_ALTITUDE)
const LIGHT_Y = Math.sin(LIGHT_ALTITUDE)
/** World z points south, so the north component of the light is negated. */
const LIGHT_Z = -Math.cos(LIGHT_AZIMUTH) * Math.cos(LIGHT_ALTITUDE)
const SHADING_AMBIENT = 0.42

const BACKGROUND_TOP = [214, 221, 230] as const
const BACKGROUND_BOTTOM = [238, 241, 244] as const
const GROUND_COLOR = [208, 215, 224] as const

/** Ground plate corners in world space (row 0 is north, so north is negative z). */
const GROUND_CORNERS: readonly (readonly [number, number, number])[] = [
  [-GROUND_HALF_EXTENT, 0, -GROUND_HALF_EXTENT],
  [GROUND_HALF_EXTENT, 0, -GROUND_HALF_EXTENT],
  [GROUND_HALF_EXTENT, 0, GROUND_HALF_EXTENT],
  [-GROUND_HALF_EXTENT, 0, GROUND_HALF_EXTENT],
]

/** Height-based color ramp (normalized height -> base RGB before lighting). */
const PALETTE_STOPS: readonly (readonly [number, number, number, number])[] = [
  [0, 126, 143, 138],
  [0.2, 148, 162, 152],
  [0.42, 178, 184, 176],
  [0.62, 212, 215, 214],
  [0.78, 236, 239, 242],
  [0.9, 250, 252, 255],
  [1, 255, 255, 255],
]

const PALETTE_SIZE = 256
const PALETTE_R = new Uint8Array(PALETTE_SIZE)
const PALETTE_G = new Uint8Array(PALETTE_SIZE)
const PALETTE_B = new Uint8Array(PALETTE_SIZE)

for (let i = 0; i < PALETTE_SIZE; i++) {
  const t = i / (PALETTE_SIZE - 1)
  let segment = 0
  while (segment < PALETTE_STOPS.length - 2 && t > PALETTE_STOPS[segment + 1][0]) {
    segment++
  }
  const from = PALETTE_STOPS[segment]
  const to = PALETTE_STOPS[segment + 1]
  const span = to[0] - from[0]
  const fraction = span > 0 ? clamp((t - from[0]) / span, 0, 1) : 0
  PALETTE_R[i] = Math.round(from[1] + (to[1] - from[1]) * fraction)
  PALETTE_G[i] = Math.round(from[2] + (to[2] - from[2]) * fraction)
  PALETTE_B[i] = Math.round(from[3] + (to[3] - from[3]) * fraction)
}

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

/** Pack RGB into the framebuffer's native RGBA byte order (alpha always 255). */
function packColor(r: number, g: number, b: number): number {
  return LITTLE_ENDIAN
    ? ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0
    : ((r << 24) | (g << 16) | (b << 8) | 255) >>> 0
}

function requireFinite(name: string, value: number): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number.`)
  }
  return value
}

function assertPreviewSize(width: number, height: number): void {
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new RangeError('3D preview width and height must be positive integers.')
  }
}

/* -------------------------------------------------------------------------- */
/* Heightmap downsampling and mesh preparation                                */
/* -------------------------------------------------------------------------- */

export interface Terrain3DField {
  /** Preview grid width in vertices. */
  readonly width: number
  /** Preview grid height in vertices. */
  readonly height: number
  /** Row-major normalized heights clamped to `[0, 1]`. */
  readonly heights: Float32Array
}

export interface Terrain3DMeshOptions {
  /**
   * Vertical relief as a fraction of terrain width. `0.25` makes a full-height
   * sample 25% as tall as the terrain is wide. Default 0.35.
   */
  terrainHeightScale?: number
}

export interface Terrain3DMesh {
  readonly width: number
  readonly height: number
  /** Interleaved xyz world positions per vertex (x east, y up, z south). */
  readonly positions: Float32Array
  /** Packed framebuffer-ready lit RGB color per triangle (two per cell). */
  readonly triangleColors: Uint32Array
  readonly terrainHeightScale: number
}

/**
 * Downsample a heightmap for the 3D preview. The grid is capped at
 * `maxGridSize` vertices per edge (default 128), and maps already smaller than
 * that keep their own resolution (minimum 2x2 so at least one cell exists).
 * Uses the same area-average / bilinear rules as the 2D preview.
 */
export function createTerrain3DField(
  heightmap: Heightmap,
  maxGridSize: number = DEFAULT_TERRAIN_3D_GRID_SIZE,
): Terrain3DField {
  if (!Number.isInteger(maxGridSize) || maxGridSize < 2) {
    throw new RangeError('maxGridSize must be an integer >= 2.')
  }

  // resampleHeightmap validates the heightmap before sampling.
  const gridWidth = Math.min(maxGridSize, Math.max(2, heightmap.width))
  const gridHeight = Math.min(maxGridSize, Math.max(2, heightmap.height))
  const resampled = resampleHeightmap(fillLakes(heightmap), gridWidth, gridHeight)

  for (let i = 0; i < resampled.length; i++) {
    const value = resampled[i]
    resampled[i] = Number.isFinite(value) ? clamp(value, 0, 1) : 0
  }

  return { width: gridWidth, height: gridHeight, heights: resampled }
}

/** The terrain with the surface of its lakes instead of their beds, so that they look flat. */
function fillLakes(heightmap: Heightmap): Heightmap {
  const { data, width, water } = heightmap
  if (water === undefined || water.lakes.length === 0) return heightmap
  const filled = data.slice()
  const { cells, columns, lakes } = water
  const samples = (width - 1) / columns
  for (let row = 0; row < width; row++) {
    const cellRow = Math.min(columns - 1, Math.floor(row / samples)) * columns
    for (let column = 0; column < width; column++) {
      const lake = lakes[cells[cellRow + Math.min(columns - 1, Math.floor(column / samples))] - 1]
      const i = row * width + column
      if (lake !== undefined && filled[i] < lake.level) filled[i] = lake.level
    }
  }
  return { data: filled, width, height: heightmap.height }
}

/** Return the vertex indices of the two triangles covering a grid cell. */
function cellTriangles(
  row: number,
  column: number,
  gridWidth: number,
): readonly [number, number, number, number, number, number] {
  const topLeft = row * gridWidth + column
  const topRight = topLeft + 1
  const bottomLeft = topLeft + gridWidth
  const bottomRight = bottomLeft + 1

  // Alternate the diagonal in a checkerboard pattern for a less directional
  // low-poly facet layout.
  if (((row + column) & 1) === 0) {
    return [topLeft, topRight, bottomRight, topLeft, bottomRight, bottomLeft]
  }
  return [topLeft, topRight, bottomLeft, topRight, bottomRight, bottomLeft]
}

/**
 * Build the world-space preview mesh and pre-light every flat triangle. Colors
 * depend only on the geometry and the fixed north-west light, never on the
 * camera, so orbiting only re-projects and re-rasterizes.
 */
export function createTerrain3DMesh(
  field: Terrain3DField,
  options: Terrain3DMeshOptions = {},
): Terrain3DMesh {
  const { width, height, heights } = field
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new RangeError('A 3D preview field needs positive integer width and height.')
  }
  if (heights.length !== width * height) {
    throw new RangeError('3D preview field heights do not match its width and height.')
  }

  const terrainHeightScale = options.terrainHeightScale ?? DEFAULT_TERRAIN_HEIGHT_SCALE
  if (!Number.isFinite(terrainHeightScale) || terrainHeightScale <= 0) {
    throw new RangeError('terrainHeightScale must be a finite number greater than 0.')
  }

  const vertexCount = width * height
  const positions = new Float32Array(vertexCount * 3)
  const xSpan = width > 1 ? width - 1 : 1
  const zSpan = height > 1 ? height - 1 : 1

  for (let row = 0; row < height; row++) {
    const z = height > 1 ? row / zSpan - 0.5 : 0
    for (let column = 0; column < width; column++) {
      const index = row * width + column
      const position = index * 3
      positions[position] = width > 1 ? column / xSpan - 0.5 : 0
      positions[position + 1] = heights[index] * terrainHeightScale
      positions[position + 2] = z
    }
  }

  const cellCount = Math.max(0, width - 1) * Math.max(0, height - 1)
  const triangleColors = new Uint32Array(cellCount * 2)
  let triangleIndex = 0

  for (let row = 0; row < height - 1; row++) {
    for (let column = 0; column < width - 1; column++) {
      const tri = cellTriangles(row, column, width)

      for (let triangle = 0; triangle < 2; triangle++) {
        const i0 = tri[triangle * 3]
        const i1 = tri[triangle * 3 + 1]
        const i2 = tri[triangle * 3 + 2]
        triangleColors[triangleIndex++] = shadeTriangle(positions, heights, i0, i1, i2)
      }
    }
  }

  return { width, height, positions, triangleColors, terrainHeightScale }
}

function shadeTriangle(
  positions: Float32Array,
  heights: Float32Array,
  i0: number,
  i1: number,
  i2: number,
): number {
  const p0 = i0 * 3
  const p1 = i1 * 3
  const p2 = i2 * 3

  const ax = positions[p1] - positions[p0]
  const ay = positions[p1 + 1] - positions[p0 + 1]
  const az = positions[p1 + 2] - positions[p0 + 2]
  const bx = positions[p2] - positions[p0]
  const by = positions[p2 + 1] - positions[p0 + 1]
  const bz = positions[p2 + 2] - positions[p0 + 2]

  let nx = ay * bz - az * by
  let ny = az * bx - ax * bz
  let nz = ax * by - ay * bx

  // Keep every normal pointing up so the terrain's top surface is lit.
  if (ny < 0) {
    nx = -nx
    ny = -ny
    nz = -nz
  }

  const lengthSquared = nx * nx + ny * ny + nz * nz
  let lambert: number
  if (lengthSquared > 1e-20) {
    lambert = (nx * LIGHT_X + ny * LIGHT_Y + nz * LIGHT_Z) / Math.sqrt(lengthSquared)
    if (lambert < 0) {
      lambert = 0
    }
  } else {
    lambert = LIGHT_Y
  }

  const shade = SHADING_AMBIENT + (1 - SHADING_AMBIENT) * lambert
  const averageHeight = (heights[i0] + heights[i1] + heights[i2]) / 3
  const paletteIndex = clamp(
    Math.round(averageHeight * (PALETTE_SIZE - 1)),
    0,
    PALETTE_SIZE - 1,
  )

  // Shadows turn blue, as on snow in printed ski maps.
  const r = Math.min(255, Math.round(PALETTE_R[paletteIndex] * 1.12 * shade ** 1.15))
  const g = Math.min(255, Math.round(PALETTE_G[paletteIndex] * 1.1 * shade ** 0.95))
  const b = Math.min(255, Math.round(PALETTE_B[paletteIndex] * 1.08 * shade ** 0.62))
  return packColor(r, g, b)
}

/* -------------------------------------------------------------------------- */
/* Camera view                                                                */
/* -------------------------------------------------------------------------- */

export interface Terrain3DView {
  /** Orbit yaw around the vertical axis, in radians. 0 looks from the south. */
  yaw: number
  /** Orbit elevation above the horizon, in radians. Clamped to the pitch limits. */
  pitch: number
  /** Zoom multiplier around the default camera distance. Clamped to the zoom limits. */
  zoom: number
  /** Target pan along the camera's right axis, in terrain widths. */
  panX: number
  /** Target pan along the camera's up axis, in terrain widths. */
  panY: number
}

export const DEFAULT_TERRAIN_3D_VIEW: Readonly<Terrain3DView> = {
  yaw: -0.55,
  pitch: 0.6,
  zoom: 1,
  panX: 0,
  panY: 0,
}

/**
 * Clamp pitch, zoom, and pan to their supported ranges. Yaw is left unwrapped
 * so continuous orbiting never jumps. Throws `RangeError` on non-finite input.
 */
export function normalizeTerrain3DView(view: Terrain3DView): Terrain3DView {
  const yaw = requireFinite('yaw', view.yaw)
  const pitch = clamp(
    requireFinite('pitch', view.pitch),
    MIN_TERRAIN_3D_PITCH,
    MAX_TERRAIN_3D_PITCH,
  )
  const zoom = clamp(requireFinite('zoom', view.zoom), MIN_TERRAIN_3D_ZOOM, MAX_TERRAIN_3D_ZOOM)
  let panX = requireFinite('panX', view.panX)
  let panY = requireFinite('panY', view.panY)

  const panLength = Math.hypot(panX, panY)
  if (panLength > MAX_TERRAIN_3D_PAN) {
    const scale = MAX_TERRAIN_3D_PAN / panLength
    panX *= scale
    panY *= scale
  }

  return { yaw, pitch, zoom, panX, panY }
}

function focalLength(width: number, height: number): number {
  return Math.min(width, height) * 0.5 / Math.tan((TERRAIN_3D_FOV_DEGREES * DEGREES_TO_RADIANS) / 2)
}

/**
 * Convert a pointer drag distance into target pan units at the current zoom.
 * At the orbit target's depth, this keeps the terrain point under the pointer.
 */
export function getTerrain3DPanScale(
  zoom: number,
  viewportWidth: number,
  viewportHeight: number,
): number {
  const resolvedZoom = clamp(
    requireFinite('zoom', zoom),
    MIN_TERRAIN_3D_ZOOM,
    MAX_TERRAIN_3D_ZOOM,
  )
  assertPreviewSize(viewportWidth, viewportHeight)
  return (BASE_CAMERA_DISTANCE / resolvedZoom) / focalLength(viewportWidth, viewportHeight)
}

interface Camera {
  x: number
  y: number
  z: number
  forwardX: number
  forwardY: number
  forwardZ: number
  rightX: number
  rightZ: number
  upX: number
  upY: number
  upZ: number
  focal: number
}

function createCamera(view: Terrain3DView, terrainHeightScale: number, width: number, height: number): Camera {
  const sinYaw = Math.sin(view.yaw)
  const cosYaw = Math.cos(view.yaw)
  const sinPitch = Math.sin(view.pitch)
  const cosPitch = Math.cos(view.pitch)

  // World basis: x east, y up, z south. At yaw 0 the camera sits south of the
  // terrain looking north; positive yaw orbits toward the east.
  const rightX = cosYaw
  const rightZ = -sinYaw
  const forwardX = -sinYaw * cosPitch
  const forwardY = -sinPitch
  const forwardZ = -cosYaw * cosPitch
  const upX = -sinYaw * sinPitch
  const upY = cosPitch
  const upZ = -cosYaw * sinPitch

  // Pan shifts the orbit target in the camera's screen-aligned basis.
  const targetX = rightX * view.panX + upX * view.panY
  const targetY = terrainHeightScale * TARGET_HEIGHT_FRACTION + upY * view.panY
  const targetZ = rightZ * view.panX + upZ * view.panY

  const distance = BASE_CAMERA_DISTANCE / view.zoom

  return {
    x: targetX - forwardX * distance,
    y: targetY - forwardY * distance,
    z: targetZ - forwardZ * distance,
    forwardX,
    forwardY,
    forwardZ,
    rightX,
    rightZ,
    upX,
    upY,
    upZ,
    focal: focalLength(width, height),
  }
}

function projectPoint(
  camera: Camera,
  width: number,
  height: number,
  x: number,
  y: number,
  z: number,
  out: Float64Array,
): boolean {
  const dx = x - camera.x
  const dy = y - camera.y
  const dz = z - camera.z
  const viewDepth = dx * camera.forwardX + dy * camera.forwardY + dz * camera.forwardZ
  if (viewDepth <= CAMERA_NEAR_PLANE) {
    return false
  }

  const inverseDepth = 1 / viewDepth
  const right = dx * camera.rightX + dz * camera.rightZ
  const up = dx * camera.upX + dy * camera.upY + dz * camera.upZ

  out[0] = width * 0.5 + right * camera.focal * inverseDepth
  out[1] = height * 0.5 - up * camera.focal * inverseDepth
  out[2] = inverseDepth
  return true
}

/* -------------------------------------------------------------------------- */
/* Software rasterizer                                                        */
/* -------------------------------------------------------------------------- */

interface RenderTarget {
  width: number
  height: number
  pixels: Uint32Array<ArrayBuffer>
  depth: Float32Array<ArrayBuffer>
  screenX: Float32Array<ArrayBuffer>
  screenY: Float32Array<ArrayBuffer>
  inverseDepth: Float32Array<ArrayBuffer>
}

function ensureRenderTarget(
  target: RenderTarget | undefined,
  width: number,
  height: number,
): RenderTarget {
  if (target !== undefined && target.width === width && target.height === height) {
    return target
  }

  const pixelCount = width * height
  return {
    width,
    height,
    pixels: new Uint32Array(pixelCount),
    depth: new Float32Array(pixelCount),
    screenX: new Float32Array(0),
    screenY: new Float32Array(0),
    inverseDepth: new Float32Array(0),
  }
}

/**
 * Fill one projected triangle with a flat color, ignoring depth. Used only for
 * the ground shadow plate before the terrain is drawn.
 */
function fillFlatTriangle(
  width: number,
  height: number,
  pixels: Uint32Array,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: number,
): void {
  const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
  if (area === 0 || !Number.isFinite(area)) {
    return
  }

  const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)))
  const maxX = Math.min(width - 1, Math.ceil(Math.max(x0, x1, x2)))
  const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)))
  const maxY = Math.min(height - 1, Math.ceil(Math.max(y0, y1, y2)))
  if (minX > maxX || minY > maxY) {
    return
  }

  const sign = area < 0 ? -1 : 1
  const step0X = sign * (y1 - y2)
  const step0Y = sign * (x2 - x1)
  const step1X = sign * (y2 - y0)
  const step1Y = sign * (x0 - x2)
  const step2X = sign * (y0 - y1)
  const step2Y = sign * (x1 - x0)

  const startX = minX + 0.5
  const startY = minY + 0.5
  let row0 = sign * ((x2 - x1) * (startY - y1) - (y2 - y1) * (startX - x1))
  let row1 = sign * ((x0 - x2) * (startY - y2) - (y0 - y2) * (startX - x2))
  let row2 = sign * ((x1 - x0) * (startY - y0) - (y1 - y0) * (startX - x0))

  let pixelIndex = minY * width + minX
  const rowSkip = width - (maxX - minX + 1)

  for (let py = minY; py <= maxY; py++) {
    let w0 = row0
    let w1 = row1
    let w2 = row2

    for (let px = minX; px <= maxX; px++) {
      if (w0 >= 0 && w1 >= 0 && w2 >= 0) {
        pixels[pixelIndex] = color
      }
      w0 += step0X
      w1 += step1X
      w2 += step2X
      pixelIndex++
    }

    row0 += step0Y
    row1 += step1Y
    row2 += step2Y
    pixelIndex += rowSkip
  }
}

/**
 * Rasterize one projected terrain triangle into the color/depth buffers with
 * flat color and perspective-correct inverse depth. Pixels are sampled at
 * their centers; the edge functions use exact screen-space barycentrics.
 */
function rasterizeTerrainTriangle(
  width: number,
  height: number,
  screenX: Float32Array,
  screenY: Float32Array,
  inverseDepth: Float32Array,
  pixels: Uint32Array,
  depth: Float32Array,
  i0: number,
  i1: number,
  i2: number,
  color: number,
): void {
  const q0 = inverseDepth[i0]
  const q1 = inverseDepth[i1]
  const q2 = inverseDepth[i2]
  if (q0 <= 0 || q1 <= 0 || q2 <= 0) {
    return
  }

  const x0 = screenX[i0]
  const y0 = screenY[i0]
  const x1 = screenX[i1]
  const y1 = screenY[i1]
  const x2 = screenX[i2]
  const y2 = screenY[i2]

  const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
  if (area === 0 || !Number.isFinite(area)) {
    return
  }

  // Only pixels whose centre is inside; most triangles of a fine mesh have none.
  const rawMinX = Math.ceil(Math.min(x0, x1, x2) - 0.5)
  const rawMaxX = Math.floor(Math.max(x0, x1, x2) - 0.5)
  const rawMinY = Math.ceil(Math.min(y0, y1, y2) - 0.5)
  const rawMaxY = Math.floor(Math.max(y0, y1, y2) - 0.5)
  if (rawMinX > rawMaxX || rawMinY > rawMaxY) {
    return
  }
  if (!(rawMaxX >= 0 && rawMinX < width && rawMaxY >= 0 && rawMinY < height)) {
    return
  }

  const minX = rawMinX < 0 ? 0 : rawMinX
  const maxX = rawMaxX >= width ? width - 1 : rawMaxX
  const minY = rawMinY < 0 ? 0 : rawMinY
  const maxY = rawMaxY >= height ? height - 1 : rawMaxY
  if (minX > maxX || minY > maxY) {
    return
  }

  const negative = area < 0
  const sign = negative ? -1 : 1
  const inverseArea = 1 / (negative ? -area : area)

  // Edge functions: a0/a1/a2 are the signed barycentric numerators for
  // vertices 0/1/2 and are all >= 0 inside the triangle.
  const step0X = sign * (y1 - y2)
  const step0Y = sign * (x2 - x1)
  const step1X = sign * (y2 - y0)
  const step1Y = sign * (x0 - x2)
  const step2X = sign * (y0 - y1)
  const step2Y = sign * (x1 - x0)

  const startX = minX + 0.5
  const startY = minY + 0.5
  let row0 = sign * ((x2 - x1) * (startY - y1) - (y2 - y1) * (startX - x1))
  let row1 = sign * ((x0 - x2) * (startY - y2) - (y0 - y2) * (startX - x2))
  let row2 = sign * ((x1 - x0) * (startY - y0) - (y1 - y0) * (startX - x0))

  // Fold the area division into per-triangle depth constants so each pixel
  // needs only three multiplies and two adds for the interpolated 1/depth.
  const d0 = q0 * inverseArea
  const d1 = q1 * inverseArea
  const d2 = q2 * inverseArea

  let pixelIndex = minY * width + minX
  const rowSkip = width - (maxX - minX + 1)

  for (let py = minY; py <= maxY; py++) {
    let a0 = row0
    let a1 = row1
    let a2 = row2

    for (let px = minX; px <= maxX; px++) {
      if (a0 >= 0 && a1 >= 0 && a2 >= 0) {
        const invZ = a0 * d0 + a1 * d1 + a2 * d2
        if (invZ > depth[pixelIndex]) {
          depth[pixelIndex] = invZ
          pixels[pixelIndex] = color
        }
      }
      a0 += step0X
      a1 += step1X
      a2 += step2X
      pixelIndex++
    }

    row0 += step0Y
    row1 += step1Y
    row2 += step2Y
    pixelIndex += rowSkip
  }
}

/* -------------------------------------------------------------------------- */
/* Forests and points on the terrain                                          */
/* -------------------------------------------------------------------------- */

/** Most forest samples per edge; finer ones would only shimmer in the distance. */
const FOREST_GRID_SIZE = 512
/** Shores should look sharper than the edges of forests. */
const WATER_GRID_SIZE = 1024
/**
 * How much farther than the drawn surface a point may be, as a share of its
 * distance, and still count as visible. Covers rounding to whole pixels.
 */
const VISIBLE_DEPTH_TOLERANCE = 0.004

/** Share of the ground covered by forest or water, on a square grid for the 3D view. */
export interface Terrain3DTint {
  readonly size: number
  readonly cover: Float32Array
  /** Red, green and blue. */
  readonly color: readonly [number, number, number]
  readonly opacity: number
}

/** Prepare forests for the 3D view. Do this once per forest, not per frame. */
export function createTerrain3DForest({ cells, columns }: ForestMap): Terrain3DTint {
  const cover = reduceCover(Float32Array.from(cells), columns, FOREST_GRID_SIZE)
  return { ...cover, color: FOREST_OVERLAY_RGB, opacity: FOREST_OVERLAY_OPACITY }
}

/** The same for lakes and the sea. */
export function createTerrain3DWater({ cover, columns }: WaterCover): Terrain3DTint {
  const reduced = reduceCover(cover, columns, WATER_GRID_SIZE)
  return { ...reduced, color: WATER_OVERLAY_RGB, opacity: WATER_OVERLAY_OPACITY }
}

function reduceCover(data: Float32Array, columns: number, most: number) {
  const size = Math.min(most, columns)
  return { size, cover: resampleHeightmap({ data, width: columns, height: columns }, size, size) }
}

/**
 * Color the drawn terrain by its surfaces, then by forest and water. The depth buffer
 * tells which place on the map every pixel shows, so patches keep their real
 * outline instead of following the coarse triangles.
 */
function tintTerrain(
  target: RenderTarget,
  camera: Camera,
  tints: readonly Terrain3DTint[],
  paint: SurfacePaint | null,
): void {
  if (tints.length === 0 && paint === null) return
  const { width, height, pixels, depth } = target
  const bytes = new Uint8Array(pixels.buffer)
  for (let y = 0; y < height; y++) {
    const up = (height * 0.5 - (y + 0.5)) / camera.focal
    const rowX = camera.forwardX + camera.upX * up
    const rowZ = camera.forwardZ + camera.upZ * up
    for (let x = 0; x < width; x++) {
      const index = y * width + x
      const inverseDepth = depth[index]
      if (inverseDepth <= 0) continue
      const right = (x + 0.5 - width * 0.5) / camera.focal
      const mapX = camera.x + (rowX + camera.rightX * right) / inverseDepth + 0.5
      const mapY = camera.z + (rowZ + camera.rightZ * right) / inverseDepth + 0.5
      if (paint !== null) paintSurface(bytes, index * 4, paint, mapX, mapY)
      for (let i = 0; i < tints.length; i++) {
        const tint = tints[i]
        const opacity = coverAt(tint, mapX, mapY) * tint.opacity
        if (opacity <= 0) continue
        const { color } = tint
        const byte = index * 4
        bytes[byte] += (color[0] - bytes[byte]) * opacity
        bytes[byte + 1] += (color[1] - bytes[byte + 1]) * opacity
        bytes[byte + 2] += (color[2] - bytes[byte + 2]) * opacity
      }
    }
  }
}

/** Bilinear between the centres of the grid cells. */
function coverAt({ size, cover }: Terrain3DTint, x: number, y: number): number {
  const last = size - 1
  const column = clamp(x * size - 0.5, 0, last)
  const row = clamp(y * size - 0.5, 0, last)
  const left = Math.floor(column)
  const top = Math.floor(row)
  const dx = column - left
  const stepX = left < last ? 1 : 0
  const at = top * size + left
  const below = top < last ? at + size : at
  const upper = cover[at] + (cover[at + stepX] - cover[at]) * dx
  const lower = cover[below] + (cover[below + stepX] - cover[below]) * dx
  return upper + (lower - upper) * (row - top)
}

/** Height of the drawn surface at a place on the map, both in `[0, 1]`. */
function surfaceHeight(mesh: Terrain3DMesh, x: number, y: number): number {
  const column = clamp(x, 0, 1) * (mesh.width - 1)
  const row = clamp(y, 0, 1) * (mesh.height - 1)
  const left = Math.min(Math.floor(column), mesh.width - 2)
  const top = Math.min(Math.floor(row), mesh.height - 2)
  const dx = column - left
  const dy = row - top
  const at = (r: number, c: number) => mesh.positions[(r * mesh.width + c) * 3 + 1]
  const topLeft = at(top, left)
  const topRight = at(top, left + 1)
  const bottomLeft = at(top + 1, left)
  const bottomRight = at(top + 1, left + 1)

  // The same two triangles as in `cellTriangles`.
  if (((top + left) & 1) === 0) {
    return dx >= dy
      ? topLeft + (topRight - topLeft) * dx + (bottomRight - topRight) * dy
      : topLeft + (bottomRight - bottomLeft) * dx + (bottomLeft - topLeft) * dy
  }
  return dx + dy <= 1
    ? topLeft + (topRight - topLeft) * dx + (bottomLeft - topLeft) * dy
    : bottomRight + (bottomLeft - bottomRight) * (1 - dx) + (topRight - bottomRight) * (1 - dy)
}

/** A place on the canvas, or null where the terrain hides it or it is out of view. */
export type Terrain3DProjector = (point: { x: number; y: number }) => { x: number; y: number } | null

/** Find where normalized `[0, 1]` map points ended up in the frame just drawn. */
function createProjector(target: RenderTarget, mesh: Terrain3DMesh, camera: Camera): Terrain3DProjector {
  const { width, height, depth } = target
  const out = new Float64Array(3)
  return (point) => {
    const x = clamp(point.x, 0, 1)
    const y = clamp(point.y, 0, 1)
    if (!projectPoint(camera, width, height, x - 0.5, surfaceHeight(mesh, x, y), y - 0.5, out)) {
      return null
    }
    const column = Math.floor(out[0])
    const row = Math.floor(out[1])
    if (column < 0 || column >= width || row < 0 || row >= height) return null
    if (out[2] * (1 + VISIBLE_DEPTH_TOLERANCE) < depth[row * width + column]) return null
    return { x: out[0], y: out[1] }
  }
}

function renderTerrain3DInto(
  target: RenderTarget,
  mesh: Terrain3DMesh,
  view: Terrain3DView,
  tints: readonly Terrain3DTint[],
  paint: SurfacePaint | null,
): Terrain3DProjector {
  const { width, height, pixels, depth } = target
  const resolvedView = normalizeTerrain3DView(view)
  const camera = createCamera(resolvedView, mesh.terrainHeightScale, width, height)

  // Vertical pale backdrop gradient, one fill per row.
  const top = BACKGROUND_TOP
  const bottom = BACKGROUND_BOTTOM
  for (let y = 0; y < height; y++) {
    const t = height > 1 ? y / (height - 1) : 0
    const r = Math.round(top[0] + (bottom[0] - top[0]) * t)
    const g = Math.round(top[1] + (bottom[1] - top[1]) * t)
    const b = Math.round(top[2] + (bottom[2] - top[2]) * t)
    pixels.fill(packColor(r, g, b), y * width, (y + 1) * width)
  }
  depth.fill(0)

  const vertexCount = mesh.width * mesh.height
  if (target.screenX.length < vertexCount) {
    target.screenX = new Float32Array(vertexCount)
    target.screenY = new Float32Array(vertexCount)
    target.inverseDepth = new Float32Array(vertexCount)
  }
  const screenX = target.screenX
  const screenY = target.screenY
  const inverseDepth = target.inverseDepth

  // Ground shadow plate under the mesh. It is painted without depth or depth
  // writes so the terrain always draws over it, even where heights sit at 0.
  const ground = new Float64Array(GROUND_CORNERS.length * 3)
  let groundVisible = true
  for (let i = 0; i < GROUND_CORNERS.length; i++) {
    const corner = GROUND_CORNERS[i]
    if (!projectPoint(camera, width, height, corner[0], corner[1], corner[2], ground.subarray(i * 3, i * 3 + 3))) {
      groundVisible = false
      break
    }
  }
  if (groundVisible) {
    const groundColor = packColor(GROUND_COLOR[0], GROUND_COLOR[1], GROUND_COLOR[2])
    fillFlatTriangle(
      width, height, pixels,
      ground[0], ground[1], ground[3], ground[4], ground[6], ground[7],
      groundColor,
    )
    fillFlatTriangle(
      width, height, pixels,
      ground[0], ground[1], ground[6], ground[7], ground[9], ground[10],
      groundColor,
    )
  }

  // Project every preview-grid vertex once, then reuse the screen-space
  // positions for all triangles that share it.
  const positions = mesh.positions
  const centerX = width * 0.5
  const centerY = height * 0.5
  const focal = camera.focal
  const cameraX = camera.x
  const cameraY = camera.y
  const cameraZ = camera.z
  const forwardX = camera.forwardX
  const forwardY = camera.forwardY
  const forwardZ = camera.forwardZ
  const rightX = camera.rightX
  const rightZ = camera.rightZ
  const upX = camera.upX
  const upY = camera.upY
  const upZ = camera.upZ

  for (let i = 0; i < vertexCount; i++) {
    const p = i * 3
    const dx = positions[p] - cameraX
    const dy = positions[p + 1] - cameraY
    const dz = positions[p + 2] - cameraZ
    const viewDepth = dx * forwardX + dy * forwardY + dz * forwardZ
    if (viewDepth <= CAMERA_NEAR_PLANE) {
      inverseDepth[i] = -1
      screenX[i] = 0
      screenY[i] = 0
      continue
    }
    const invZ = 1 / viewDepth
    const right = dx * rightX + dz * rightZ
    const up = dx * upX + dy * upY + dz * upZ
    screenX[i] = centerX + right * focal * invZ
    screenY[i] = centerY - up * focal * invZ
    inverseDepth[i] = invZ
  }

  const gridWidth = mesh.width
  const gridHeight = mesh.height
  const colors = mesh.triangleColors
  let triangleIndex = 0
  const draw = (i0: number, i1: number, i2: number) =>
    rasterizeTerrainTriangle(
      width, height, screenX, screenY, inverseDepth, pixels, depth,
      i0, i1, i2, colors[triangleIndex++],
    )

  // The same triangles as `cellTriangles`, without an array for each cell:
  // the finest mesh has a million cells.
  for (let row = 0; row < gridHeight - 1; row++) {
    for (let column = 0; column < gridWidth - 1; column++) {
      const topLeft = row * gridWidth + column
      const topRight = topLeft + 1
      const bottomLeft = topLeft + gridWidth
      const bottomRight = bottomLeft + 1
      if (((row + column) & 1) === 0) {
        draw(topLeft, topRight, bottomRight)
        draw(topLeft, bottomRight, bottomLeft)
      } else {
        draw(topLeft, topRight, bottomLeft)
        draw(topRight, bottomRight, bottomLeft)
      }
    }
  }

  tintTerrain(target, camera, tints, paint)
  return createProjector(target, mesh, camera)
}

/* -------------------------------------------------------------------------- */
/* Public rendering entry points                                              */
/* -------------------------------------------------------------------------- */

export interface Terrain3DCanvasOptions {
  /** Backing-store width in pixels. Defaults to `canvas.width`. */
  width?: number
  /** Backing-store height in pixels. Defaults to `canvas.height`. */
  height?: number
  /** Forests and water to color on the terrain, in this order. */
  tints?: readonly Terrain3DTint[]
  /** Colors of the ground, below the tints. */
  paint?: SurfacePaint | null
}

export interface Terrain3DPixels {
  /** Opaque RGBA, row by row from the top. */
  pixels: Uint8ClampedArray<ArrayBuffer>
  project: Terrain3DProjector
}

const canvasTargets = new WeakMap<HTMLCanvasElement, RenderTarget>()

/**
 * Render a mesh to raw RGBA pixels (`width * height * 4` bytes). Pure and
 * DOM-free for tests and headless use; rows are top to bottom and every pixel
 * is opaque. Prefer `renderTerrain3D` for repeated interactive frames, which
 * reuses its depth/projection buffers.
 */
export function renderTerrain3DPixels(
  mesh: Terrain3DMesh,
  view: Terrain3DView,
  width: number,
  height: number,
): Uint8ClampedArray<ArrayBuffer> {
  return renderTerrain3DFrame(mesh, view, width, height).pixels
}

/** Like `renderTerrain3DPixels`, with surfaces, forests, water and the way to place points on the frame. */
export function renderTerrain3DFrame(
  mesh: Terrain3DMesh,
  view: Terrain3DView,
  width: number,
  height: number,
  tints: readonly Terrain3DTint[] = [],
  paint: SurfacePaint | null = null,
): Terrain3DPixels {
  assertPreviewSize(width, height)
  const target = ensureRenderTarget(undefined, width, height)
  const project = renderTerrain3DInto(target, mesh, view, tints, paint)
  return { pixels: new Uint8ClampedArray(target.pixels.buffer), project }
}

/**
 * Draw an interactive 3D preview frame onto a 2D `<canvas>`.
 *
 * The backing store is `options.width` x `options.height`, or the canvas's
 * current size. Scratch buffers are cached per canvas so orbit/pan/zoom frames
 * avoid large allocations; only `ImageData` is handed to Canvas 2D. Use a
 * preview-sized canvas (for example 512x512) rather than the heightmap size.
 *
 * Returns where map points are in this frame, for drawing ski runs on top. Use
 * it before the next frame, which reuses the same depth buffer.
 */
export function renderTerrain3D(
  canvas: HTMLCanvasElement,
  mesh: Terrain3DMesh,
  view: Terrain3DView,
  options: Terrain3DCanvasOptions = {},
): Terrain3DProjector {
  const width = options.width ?? canvas.width
  const height = options.height ?? canvas.height
  assertPreviewSize(width, height)

  const target = ensureRenderTarget(canvasTargets.get(canvas), width, height)
  const project = renderTerrain3DInto(target, mesh, view, options.tints ?? [], options.paint ?? null)
  canvasTargets.set(canvas, target)

  if (canvas.width !== width) {
    canvas.width = width
  }
  if (canvas.height !== height) {
    canvas.height = height
  }

  const context = canvas.getContext('2d')
  if (context === null) {
    throw new Error('Could not acquire a 2D canvas context for the 3D terrain preview.')
  }

  context.putImageData(new ImageData(new Uint8ClampedArray(target.pixels.buffer), width, height), 0, 0)
  return project
}
