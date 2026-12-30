import type { Heightmap } from '../types/terrain.ts'
import { resampleHeightmap } from './renderPreview.ts'

/**
 * Lightweight pure Canvas 2D 3D preview for heightmaps.
 *
 * The heightmap is downsampled once to a small preview grid (128x128 max),
 * converted into a flat-shaded triangle mesh with world-space normals, then
 * software-rasterized into an RGBA pixel buffer with a depth buffer. No WebGL,
 * no 3D library, and no per-frame DOM work beyond one `putImageData` call.
 *
 * Like the 2D preview, this always reads the canonical heightmap buffer (row 0
 * at the top/north edge) and never applies export byte order or flip Y flags.
 * `terrainHeightScale` is preview-only: it scales the mesh's vertical relief as
 * a fraction of terrain width so it can be matched to Unity's Terrain Height.
 */

/** Maximum vertices per edge in the downsampled 3D preview mesh. */
export const TERRAIN_3D_MAX_GRID_SIZE = 128

/** Default vertical relief as a fraction of terrain width. */
export const DEFAULT_TERRAIN_HEIGHT_SCALE = 0.25
export const MIN_TERRAIN_HEIGHT_SCALE = 0.1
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
  maxGridSize: number = TERRAIN_3D_MAX_GRID_SIZE,
): Terrain3DField {
  if (!Number.isInteger(maxGridSize) || maxGridSize < 2) {
    throw new RangeError('maxGridSize must be an integer >= 2.')
  }

  // resampleHeightmap validates the heightmap before sampling.
  const gridWidth = Math.min(maxGridSize, Math.max(2, heightmap.width))
  const gridHeight = Math.min(maxGridSize, Math.max(2, heightmap.height))
  const resampled = resampleHeightmap(heightmap, gridWidth, gridHeight)

  for (let i = 0; i < resampled.length; i++) {
    const value = resampled[i]
    resampled[i] = Number.isFinite(value) ? clamp(value, 0, 1) : 0
  }

  return { width: gridWidth, height: gridHeight, heights: resampled }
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

  const rawMinX = Math.floor(Math.min(x0, x1, x2))
  const rawMaxX = Math.ceil(Math.max(x0, x1, x2))
  const rawMinY = Math.floor(Math.min(y0, y1, y2))
  const rawMaxY = Math.ceil(Math.max(y0, y1, y2))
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

function renderTerrain3DInto(target: RenderTarget, mesh: Terrain3DMesh, view: Terrain3DView): void {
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

  for (let row = 0; row < gridHeight - 1; row++) {
    for (let column = 0; column < gridWidth - 1; column++) {
      const tri = cellTriangles(row, column, gridWidth)
      for (let triangle = 0; triangle < 2; triangle++) {
        rasterizeTerrainTriangle(
          width,
          height,
          screenX,
          screenY,
          inverseDepth,
          pixels,
          depth,
          tri[triangle * 3],
          tri[triangle * 3 + 1],
          tri[triangle * 3 + 2],
          colors[triangleIndex++],
        )
      }
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Public rendering entry points                                              */
/* -------------------------------------------------------------------------- */

export interface Terrain3DCanvasOptions {
  /** Backing-store width in pixels. Defaults to `canvas.width`. */
  width?: number
  /** Backing-store height in pixels. Defaults to `canvas.height`. */
  height?: number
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
  assertPreviewSize(width, height)
  const target = ensureRenderTarget(undefined, width, height)
  renderTerrain3DInto(target, mesh, view)
  return new Uint8ClampedArray(target.pixels.buffer)
}

/**
 * Draw an interactive 3D preview frame onto a 2D `<canvas>`.
 *
 * The backing store is `options.width` x `options.height`, or the canvas's
 * current size. Scratch buffers are cached per canvas so orbit/pan/zoom frames
 * avoid large allocations; only `ImageData` is handed to Canvas 2D. Use a
 * preview-sized canvas (for example 512x512) rather than the heightmap size.
 */
export function renderTerrain3D(
  canvas: HTMLCanvasElement,
  mesh: Terrain3DMesh,
  view: Terrain3DView,
  options: Terrain3DCanvasOptions = {},
): void {
  const width = options.width ?? canvas.width
  const height = options.height ?? canvas.height
  assertPreviewSize(width, height)

  const target = ensureRenderTarget(canvasTargets.get(canvas), width, height)
  renderTerrain3DInto(target, mesh, view)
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
}
