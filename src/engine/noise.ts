import type { Seed } from '../types/terrain.ts'

const UINT32_RANGE = 4294967296
const PERM_SIZE = 256
const PERM_MASK = PERM_SIZE - 1
const SQRT2 = Math.SQRT2
const FADE_EDGE = 6
const FADE_INNER = 15
const FADE_OUTER = 10

/** Eight evenly spaced unit gradients used by the 2D gradient noise. */
const GRAD_X = new Float64Array(PERM_SIZE)
const GRAD_Y = new Float64Array(PERM_SIZE)

{
  const diagonal = Math.SQRT1_2
  const directions = [
    1, 0,
    diagonal, diagonal,
    0, 1,
    -diagonal, diagonal,
    -1, 0,
    -diagonal, -diagonal,
    0, -1,
    diagonal, -diagonal,
  ]

  for (let i = 0; i < PERM_SIZE; i++) {
    const direction = (i & 7) * 2
    GRAD_X[i] = directions[direction]
    GRAD_Y[i] = directions[direction + 1]
  }
}

/**
 * Hash a string to a well-mixed unsigned 32-bit integer (FNV-1a + finalizer).
 */
function hashString(value: string): number {
  let hash = 0x811c9dc5

  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }

  hash ^= hash >>> 16
  hash = Math.imul(hash, 0x7feb352d)
  hash ^= hash >>> 15
  hash = Math.imul(hash, 0x846ca68b)
  hash ^= hash >>> 16

  return hash >>> 0
}

/**
 * Convert any supported seed to a deterministic unsigned 32-bit integer.
 *
 * Integer numbers map directly into the uint32 range (mod 2^32, so -1 becomes
 * 0xffffffff). Strings and non-integer numbers are hashed instead.
 */
export function seedToUint32(seed: Seed): number {
  if (typeof seed === 'number' && Number.isInteger(seed)) {
    return seed >>> 0
  }

  return hashString(String(seed))
}

/**
 * Mulberry32 PRNG. Returns a function producing deterministic floats in [0, 1).
 * Use it for setup work (shuffles, offsets), never per pixel.
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0

  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / UINT32_RANGE
  }
}

/**
 * Build a seeded 512-entry permutation table (two copies of a shuffled 0..255
 * permutation) for fast gradient-noise lattice lookups.
 */
export function createPermutation(seed: number): Uint8Array {
  const random = mulberry32(seed)
  const shuffled = new Uint8Array(PERM_SIZE)

  for (let i = 0; i < PERM_SIZE; i++) {
    shuffled[i] = i
  }

  for (let i = PERM_SIZE - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const value = shuffled[i]
    shuffled[i] = shuffled[j]
    shuffled[j] = value
  }

  const permutation = new Uint8Array(PERM_SIZE * 2)
  permutation.set(shuffled)
  permutation.set(shuffled, PERM_SIZE)

  return permutation
}

/**
 * 2D Perlin-style gradient noise, seeded through `permutation` (from
 * `createPermutation`). Returns a value approximately in [-1, 1] and has no
 * allocations or shared mutable state.
 */
export function gradientNoise2D(x: number, y: number, permutation: Uint8Array): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const xf = x - xi
  const yf = y - yi

  const latticeX = xi & PERM_MASK
  const latticeY = yi & PERM_MASK

  // Quintic fade curves for continuous first and second derivatives.
  const u = xf * xf * xf * (xf * (xf * FADE_EDGE - FADE_INNER) + FADE_OUTER)
  const v = yf * yf * yf * (yf * (yf * FADE_EDGE - FADE_INNER) + FADE_OUTER)

  const rowA = permutation[latticeX] + latticeY
  const rowB = permutation[latticeX + 1] + latticeY

  const h00 = permutation[rowA]
  const h10 = permutation[rowB]
  const h01 = permutation[rowA + 1]
  const h11 = permutation[rowB + 1]

  const xf1 = xf - 1
  const yf1 = yf - 1

  const n00 = GRAD_X[h00] * xf + GRAD_Y[h00] * yf
  const n10 = GRAD_X[h10] * xf1 + GRAD_Y[h10] * yf
  const n01 = GRAD_X[h01] * xf + GRAD_Y[h01] * yf1
  const n11 = GRAD_X[h11] * xf1 + GRAD_Y[h11] * yf1

  const nx0 = n00 + u * (n10 - n00)
  const nx1 = n01 + u * (n11 - n01)

  return (nx0 + v * (nx1 - nx0)) * SQRT2
}

const CELL_JITTER_MARGIN = 0.08
const CELL_JITTER_SPAN = 0.84
const CELL_VALUE_SCALE = 1 / 256

/**
 * Jittered-grid cellular (Worley) noise, deterministic through `permutation`.
 *
 * Coordinates are in cell units. Writes three values into `out`:
 * - `out[0]`: distance to the nearest feature point (F1).
 * - `out[1]`: distance to the nearest cell border (F2 - F1), 0 on a border.
 * - `out[2]`: hashed value of the nearest cell in [0, 1), for fault blocks.
 *
 * Allocation-free and safe to call per sample with a reusable `out` buffer.
 */
export function cellularNoise2D(
  x: number,
  y: number,
  permutation: Uint8Array,
  out: Float64Array,
): void {
  const cellX = Math.floor(x)
  const cellY = Math.floor(y)
  let f1 = Infinity
  let f2 = Infinity
  let nearestValue = 0

  for (let oy = -1; oy <= 1; oy++) {
    const latticeY = cellY + oy
    const permY = permutation[latticeY & PERM_MASK]

    for (let ox = -1; ox <= 1; ox++) {
      const latticeX = cellX + ox
      const permX = permutation[latticeX & PERM_MASK]

      // Two independent jitter values plus a per-cell height offset.
      const hashA = permutation[(permX + permY) & 511]
      const hashB = permutation[(permX * 3 + permY * 5 + 17) & 511]

      const pointX = latticeX + CELL_JITTER_MARGIN + CELL_JITTER_SPAN * hashA * CELL_VALUE_SCALE
      const pointY = latticeY + CELL_JITTER_MARGIN + CELL_JITTER_SPAN * hashB * CELL_VALUE_SCALE
      const deltaX = pointX - x
      const deltaY = pointY - y
      const distanceSquared = deltaX * deltaX + deltaY * deltaY

      if (distanceSquared < f1) {
        f2 = f1
        f1 = distanceSquared
        nearestValue =
          permutation[(hashA * 7 + hashB * 11 + 53) & 511] * CELL_VALUE_SCALE
      } else if (distanceSquared < f2) {
        f2 = distanceSquared
      }
    }
  }

  out[0] = Math.sqrt(f1)
  out[1] = Math.sqrt(f2) - out[0]
  out[2] = nearestValue
}
