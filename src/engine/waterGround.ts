import type { WaterData } from '../types/terrain.ts'
import { SEA_CELL } from './water.ts'

/**
 * Where the water of a finished terrain is, worked out from its `WaterData`
 * alone, so that it is also right for a terrain that was made earlier.
 */

/** Longest distance `WaterGround.distanceTo` can tell, in metres. */
export const WATER_REACH = 64

export interface WaterGround {
  /** 1 on samples nothing may change: lakes, the sea, river beds and shores. */
  kept: Uint8Array
  /** Metres from a place to the nearest water, 0 in it, or `Infinity` beyond `WATER_REACH`. */
  distanceTo: (x: number, y: number) => number
}

/** Call `visit` for every sample under a lake or the sea. */
export function forWetSamples(
  data: Float32Array,
  resolution: number,
  { cells, columns, lakes, seaLevel }: WaterData,
  visit: (sample: number) => void,
): void {
  if (seaLevel !== null) {
    for (let i = 0; i < data.length; i++) if (data[i] === seaLevel) visit(i)
  }
  const samples = (resolution - 1) / columns
  for (let row = 0, cell = 0; row < columns; row++) {
    for (let column = 0; column < columns; column++, cell++) {
      const number = cells[cell]
      if (number === 0 || number === SEA_CELL) continue
      const { level } = lakes[number - 1]
      // Cells share their borders, so a sample can be visited more than once.
      for (let r = 0; r <= samples; r++) {
        const start = (row * samples + r) * resolution + column * samples
        for (let c = 0; c <= samples; c++) if (data[start + c] < level) visit(start + c)
      }
    }
  }
}

export function createWaterGround(
  data: Float32Array,
  resolution: number,
  size: number,
  water: WaterData,
): WaterGround {
  const cell = size / (resolution - 1)
  const wet = new Uint8Array(data.length)
  forWetSamples(data, resolution, water, (sample) => {
    wet[sample] = 1
  })
  const kept = wet.slice()

  const blocks = Math.ceil(size / WATER_REACH)
  const blockAt = (metres: number) =>
    Math.min(blocks - 1, Math.max(0, Math.floor(metres / WATER_REACH)))
  /** Samples along the shore, and river stretches as x, y, half width at both ends. */
  const shores = new Map<number, number[]>()
  const stretches = new Map<number, number[]>()
  const add = (map: Map<number, number[]>, block: number, ...values: number[]) => {
    const known = map.get(block)
    if (known === undefined) map.set(block, values)
    else known.push(...values)
  }

  for (let row = 0, i = 0; row < resolution; row++) {
    for (let column = 0; column < resolution; column++, i++) {
      if (wet[i] === 0) continue
      let shore = false
      for (let r = Math.max(0, row - 1); r <= Math.min(resolution - 1, row + 1); r++) {
        for (let c = Math.max(0, column - 1); c <= Math.min(resolution - 1, column + 1); c++) {
          const other = r * resolution + c
          if (wet[other] === 1) continue
          shore = true
          // Lowering the ground beside a lake could let it run out.
          kept[other] = 1
        }
      }
      if (shore) {
        const [x, y] = [column * cell, row * cell]
        add(shores, blockAt(y) * blocks + blockAt(x), x, y)
      }
    }
  }

  for (const { points } of water.rivers) {
    for (let i = 1; i < points.length; i++) {
      const [from, to] = [points[i - 1], points[i]]
      const [ax, ay, bx, by] = [from.x * size, from.y * size, to.x * size, to.y * size]
      // Beds are carved at least this wide; see `carve` in `water.ts`.
      const halfA = Math.max(from.width / 2, cell * 0.75)
      const halfB = Math.max(to.width / 2, cell * 0.75)
      const half = Math.max(halfA, halfB)
      const [left, right] = [Math.min(ax, bx) - half, Math.max(ax, bx) + half]
      const [top, bottom] = [Math.min(ay, by) - half, Math.max(ay, by) + half]
      for (let r = blockAt(top); r <= blockAt(bottom); r++) {
        for (let c = blockAt(left); c <= blockAt(right); c++) {
          add(stretches, r * blocks + c, ax, ay, halfA, bx, by, halfB)
        }
      }
      const last = resolution - 1
      const firstColumn = Math.max(0, Math.ceil(left / cell) - 1)
      const lastColumn = Math.min(last, Math.floor(right / cell) + 1)
      const lastRow = Math.min(last, Math.floor(bottom / cell) + 1)
      for (let row = Math.max(0, Math.ceil(top / cell) - 1); row <= lastRow; row++) {
        for (let column = firstColumn; column <= lastColumn; column++) {
          const beyond = outside(column * cell, row * cell, ax, ay, halfA, bx, by, halfB)
          if (beyond <= cell) kept[row * resolution + column] = 1
        }
      }
    }
  }

  function distanceTo(x: number, y: number): number {
    const last = resolution - 1
    const column = Math.min(last, Math.max(0, Math.round(x / cell)))
    const row = Math.min(last, Math.max(0, Math.round(y / cell)))
    if (wet[row * resolution + column] === 1) return 0
    let nearest = Infinity
    for (let r = blockAt(y - WATER_REACH); r <= blockAt(y + WATER_REACH); r++) {
      for (let c = blockAt(x - WATER_REACH); c <= blockAt(x + WATER_REACH); c++) {
        const block = r * blocks + c
        const shore = shores.get(block)
        for (let i = 0; shore !== undefined && i < shore.length; i += 2) {
          // The water ends somewhere before the next sample.
          nearest = Math.min(nearest, Math.hypot(shore[i] - x, shore[i + 1] - y) - cell)
        }
        const river = stretches.get(block)
        for (let i = 0; river !== undefined && i < river.length; i += 6) {
          nearest = Math.min(
            nearest,
            outside(x, y, river[i], river[i + 1], river[i + 2], river[i + 3], river[i + 4], river[i + 5]),
          )
        }
      }
    }
    return nearest > WATER_REACH ? Infinity : Math.max(0, nearest)
  }

  return { kept, distanceTo }
}

/** Metres from a place to the edge of a river stretch; negative in it. */
function outside(
  x: number,
  y: number,
  ax: number,
  ay: number,
  halfA: number,
  bx: number,
  by: number,
  halfB: number,
): number {
  const dx = bx - ax
  const dy = by - ay
  const lengthSquared = dx * dx + dy * dy
  const t =
    lengthSquared > 0
      ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / lengthSquared))
      : 0
  return Math.hypot(x - ax - t * dx, y - ay - t * dy) - (halfA + (halfB - halfA) * t)
}
