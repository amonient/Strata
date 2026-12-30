/**
 * Edge rows of square maps. Erosion and softening treat every map by itself, so
 * neighbouring tiles agree on the heights along their shared edges here.
 */

/** The outermost samples of a map: rows west to east, columns north to south. */
export interface MapEdges {
  north: Float32Array
  south: Float32Array
  west: Float32Array
  east: Float32Array
}

export const SIDES = ['north', 'south', 'west', 'east'] as const
export type Side = (typeof SIDES)[number]

/** Index of sample `i` along a side. */
export function edgeIndex(side: Side, i: number, resolution: number): number {
  if (side === 'north') return i
  if (side === 'south') return (resolution - 1) * resolution + i
  return i * resolution + (side === 'west' ? 0 : resolution - 1)
}

export function readEdges(data: Float32Array, resolution: number): MapEdges {
  const read = (side: Side) =>
    Float32Array.from({ length: resolution }, (_, i) => data[edgeIndex(side, i, resolution)])
  return { north: read('north'), south: read('south'), west: read('west'), east: read('east') }
}

export function writeEdges(data: Float32Array, resolution: number, edges: MapEdges): void {
  for (const side of SIDES) {
    for (let i = 0; i < resolution; i++) data[edgeIndex(side, i, resolution)] = edges[side][i]
  }
}

/** 1 at the edge, falling smoothly to 0 at `reach` samples from it. */
export function fadeFromEdge(distance: number, reach: number): number {
  const t = distance / reach
  return t >= 1 ? 0 : 1 - t * t * (3 - 2 * t)
}

/**
 * Move the edges of a map to `edges`, and the ground within `reach` samples
 * along with them. Edges must agree at the corners.
 */
export function moveEdges(
  data: Float32Array,
  resolution: number,
  edges: MapEdges,
  reach: number,
): void {
  const last = resolution - 1
  const own = readEdges(data, resolution)
  const moved = Object.fromEntries(
    SIDES.map((side) => [side, Float64Array.from(edges[side], (h, i) => h - own[side][i])]),
  ) as Record<Side, Float64Array>
  const fade = Float64Array.from({ length: resolution }, (_, i) => fadeFromEdge(i, reach))
  for (let row = 0; row <= last; row++) {
    const north = fade[row]
    const south = fade[last - row]
    for (let column = 0; column <= last; column++) {
      const west = fade[column]
      const east = fade[last - column]
      if (north + south + west + east === 0) continue
      // Both directions count a corner's move, so take it out once.
      const change =
        moved.north[column] * north + moved.south[column] * south +
        moved.west[row] * west + moved.east[row] * east -
        north * (moved.north[0] * west + moved.north[last] * east) -
        south * (moved.south[0] * west + moved.south[last] * east)
      const i = row * resolution + column
      data[i] = Math.min(1, Math.max(0, data[i] + change))
    }
  }
  writeEdges(data, resolution, edges)
}
