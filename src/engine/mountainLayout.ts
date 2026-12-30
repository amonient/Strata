import { mulberry32 } from './noise.ts'

/** Accepted range of `mountainSize` in world metres when it is not 0 (off). */
export const MIN_MOUNTAIN_SIZE = 1000
export const MAX_MOUNTAIN_SIZE = 16000

/**
 * Smallest and largest summit offset from its layout-cell centre on each axis,
 * as a fraction of the mountain size. Keeping summits off-centre leaves room for
 * one long, gentle flank on a map that holds a single mountain.
 */
const SUMMIT_MIN_OFFSET = 0.15
const SUMMIT_MAX_OFFSET = 0.3
/** Lowest summit relative to the highest one, and the range it may be set to. */
export const DEFAULT_LOWEST_SUMMIT = 0.85
export const MIN_LOWEST_SUMMIT = 0.3
export const MAX_LOWEST_SUMMIT = 1
/** Summits are looked for on the map at this spacing, in mountain sizes. */
const SUMMIT_SEARCH_STEP = 1 / 24
/** Summits closer to the map edge than this, in mountain sizes, do not count. */
const SUMMIT_EDGE_MARGIN = 0.06
/** Rounds of correcting summits towards the height they should have. */
const HEIGHT_ROUNDS = 12
/** Depth of the saddle halfway along a ridge, relative to the summits it joins. */
const SADDLE_DEPTH = 0.6
/** Distance from the highest summit to the valley floor, as a fraction of the mountain size. */
const MOUNTAIN_RADIUS = 0.9
/** Concavity of the flanks: 1 is a plain cone, higher is steeper on top and gentler below. */
const FLANK_EXPONENT = 1.4
/** Radius of rounded summits and ridge crests, as a fraction of the mountain size. */
const CREST_ROUNDING = 0.05
/** Summits are laid out on a repeating lattice this many cells wide; must be a power of two. */
const LAYOUT_PERIOD = 64

/** Relative mountain mass in [0, ~1.1] at a position measured in mountain sizes. */
export type MountainLayout = (x: number, y: number) => number

/** What turns the layout into the terrain of one map. */
export interface LayoutMap {
  /** Edge length of the map in mountain sizes. */
  size: number
  /** Write the layout position seen at a map position to `out`. */
  warp(x: number, y: number, out: Float64Array): void
  /** Factor the terrain applies to the layout at a layout position. */
  relief(x: number, y: number): number
}

/**
 * Lay out one summit per mountain-size cell and join each to its east or south
 * neighbour by a ridge, forming irregular ranges. Flanks are concave and reach
 * the valley floor at a fixed distance. Positions are in mountain sizes, so
 * mountains keep the same physical size and slope on every map: a larger map
 * simply contains more of them.
 *
 * `lowestSummit` is the height of the lowest summit relative to the highest. At
 * its default, heights are drawn at random. Any other value spreads the summits
 * of `map` evenly over the whole range, in the order they would have had, and
 * corrects them for everything else that changes their height. Summits beyond
 * those get heights from the same range, but are not corrected.
 */
export function createMountainLayout(
  seed32: number,
  lowestSummit = DEFAULT_LOWEST_SUMMIT,
  map?: LayoutMap,
): MountainLayout {
  const random = mulberry32((seed32 ^ 0x51ed270b) >>> 0)
  const cells = LAYOUT_PERIOD * LAYOUT_PERIOD
  const mask = LAYOUT_PERIOD - 1
  const summitOffset = () =>
    (random() < 0.5 ? -1 : 1) *
    (SUMMIT_MIN_OFFSET + (SUMMIT_MAX_OFFSET - SUMMIT_MIN_OFFSET) * random())
  // Summit position relative to the unstaggered cell corner, and its height.
  const summitX = new Float64Array(cells)
  const summitY = new Float64Array(cells)
  const summitHeight = new Float64Array(cells)
  for (let cell = 0; cell < cells; cell++) {
    // Odd rows are shifted by half a cell so valleys do not line up in a grid.
    const stagger = ((cell / LAYOUT_PERIOD) | 0) % 2 === 1 ? 0.5 : 0
    summitX[cell] = stagger + 0.5 + summitOffset()
    summitY[cell] = 0.5 + summitOffset()
    summitHeight[cell] = DEFAULT_LOWEST_SUMMIT + (1 - DEFAULT_LOWEST_SUMMIT) * random()
  }
  // Ridge from each summit to its neighbour.
  const ridgeX = new Float64Array(cells)
  const ridgeY = new Float64Array(cells)
  const ridgeInverseLengthSq = new Float64Array(cells)
  const ridgeEnd = new Int32Array(cells)
  const ridgeEndHeight = new Float64Array(cells)
  for (let row = 0; row < LAYOUT_PERIOD; row++) {
    for (let column = 0; column < LAYOUT_PERIOD; column++) {
      const cell = row * LAYOUT_PERIOD + column
      const east = random() < 0.5
      const end = east
        ? row * LAYOUT_PERIOD + ((column + 1) & mask)
        : ((row + 1) & mask) * LAYOUT_PERIOD + column
      ridgeX[cell] = summitX[end] + (east ? 1 : 0) - summitX[cell]
      ridgeY[cell] = summitY[end] + (east ? 0 : 1) - summitY[cell]
      ridgeInverseLengthSq[cell] = 1 / (ridgeX[cell] ** 2 + ridgeY[cell] ** 2)
      ridgeEnd[cell] = end
      ridgeEndHeight[cell] = summitHeight[end]
    }
  }

  const layout: MountainLayout = (x, y) => {
    const cellY = Math.floor(y)
    let sum = 0
    // Ridges owned by cells outside this window are at least 1.2 mountain
    // sizes away, well beyond MOUNTAIN_RADIUS.
    for (let row = cellY - 2; row <= cellY + 1; row++) {
      const cellX = Math.floor((row & 1) === 1 ? x - 0.5 : x)
      const rowStart = (row & mask) * LAYOUT_PERIOD
      for (let column = cellX - 2; column <= cellX + 2; column++) {
        const cell = rowStart + (column & mask)
        const px = x - column - summitX[cell]
        const py = y - row - summitY[cell]
        let along = (px * ridgeX[cell] + py * ridgeY[cell]) * ridgeInverseLengthSq[cell]
        along = along < 0 ? 0 : along > 1 ? 1 : along
        const dx = px - along * ridgeX[cell]
        const dy = py - along * ridgeY[cell]
        const distanceSq = dx * dx + dy * dy
        if (distanceSq > (MOUNTAIN_RADIUS + CREST_ROUNDING) ** 2) {
          continue
        }
        const start = summitHeight[cell]
        const crest =
          (start + (ridgeEndHeight[cell] - start) * along) *
          (1 - SADDLE_DEPTH * 4 * along * (1 - along))
        const distance =
          Math.sqrt(distanceSq + CREST_ROUNDING * CREST_ROUNDING) - CREST_ROUNDING
        // Lower crests get proportionally narrower flanks, keeping slopes even.
        const t = 1 - distance / (MOUNTAIN_RADIUS * crest)
        if (t > 0) {
          const squared = (crest * Math.pow(t, FLANK_EXPONENT)) ** 2
          const fourth = squared * squared
          sum += fourth * fourth
        }
      }
    }
    // An 8-norm joins overlapping ridges smoothly without a hard crease.
    return Math.sqrt(Math.sqrt(Math.sqrt(sum)))
  }

  if (map === undefined || lowestSummit === DEFAULT_LOWEST_SUMMIT) return layout

  const summits = findSummits(map, summitX, summitY)
  const terrainAt = ({ x, y }: LayoutSummit) => layout(x, y) * map.relief(x, y)
  const range = 1 - lowestSummit
  const targets = summits.map(({ cell }) => {
    const random = (summitHeight[cell] - DEFAULT_LOWEST_SUMMIT) / (1 - DEFAULT_LOWEST_SUMMIT)
    return lowestSummit + range * random
  })
  // Summits on the map keep the order they have with the default range.
  summits
    .map((summit, i) => ({ i, visible: summit.visible, height: terrainAt(summit) }))
    .filter(({ visible }) => visible)
    .sort((a, b) => b.height - a.height || a.i - b.i)
    .forEach(({ i }, rank, { length }) => {
      targets[i] = 1 - (range * rank) / Math.max(1, length - 1)
    })
  const updateRidgeEnds = () => {
    for (let cell = 0; cell < cells; cell++) ridgeEndHeight[cell] = summitHeight[ridgeEnd[cell]]
  }
  const setHeights = (heights: readonly number[]) => {
    summits.forEach(({ cell }, i) => (summitHeight[cell] = heights[i]))
    updateRidgeEnds()
  }
  setHeights(targets)
  for (let round = 0; round < HEIGHT_ROUNDS; round++) {
    const wanted = summits.map(
      (summit, i) => (summitHeight[summit.cell] * targets[i]) / terrainAt(summit),
    )
    // Only heights relative to each other matter; none may exceed 1, because
    // the flanks of higher summits would reach beyond the cells looked at.
    const highest = Math.max(...wanted)
    setHeights(wanted.map((height) => height / highest))
  }

  // Neighbours of the map see further summits. Only change those that cannot
  // reach the map, so that it stays the same.
  const kept = findReachingCells(measureBounds(map), summitX, summitY, ridgeX, ridgeY, ridgeEnd)
  for (const { cell } of summits) kept.add(cell)
  const correction =
    summits.reduce((sum, { cell }, i) => sum + summitHeight[cell] / targets[i], 0) / summits.length
  for (let cell = 0; cell < cells; cell++) {
    if (kept.has(cell)) continue
    const random = (summitHeight[cell] - DEFAULT_LOWEST_SUMMIT) / (1 - DEFAULT_LOWEST_SUMMIT)
    summitHeight[cell] = Math.min(1, (lowestSummit + range * random) * correction)
  }
  updateRidgeEnds()
  return layout
}

/** Part of the layout that a map shows, in layout positions. */
interface LayoutBounds {
  west: number
  east: number
  north: number
  south: number
}

/** Cells whose summit or ridge may be seen within `bounds`, with their ridge ends. */
function findReachingCells(
  bounds: LayoutBounds,
  summitX: Float64Array,
  summitY: Float64Array,
  ridgeX: Float64Array,
  ridgeY: Float64Array,
  ridgeEnd: Int32Array,
): Set<number> {
  const mask = LAYOUT_PERIOD - 1
  // Ridges are checked at points, so allow for the ground between those.
  const steps = 16
  const reach = MOUNTAIN_RADIUS + CREST_ROUNDING + 0.1
  const cells = new Set<number>()
  for (let row = Math.floor(bounds.north) - 3; row <= bounds.south + 3; row++) {
    for (let column = Math.floor(bounds.west) - 4; column <= bounds.east + 3; column++) {
      const cell = (row & mask) * LAYOUT_PERIOD + (column & mask)
      for (let k = 0; k <= steps; k++) {
        const x = column + summitX[cell] + (ridgeX[cell] * k) / steps
        const y = row + summitY[cell] + (ridgeY[cell] * k) / steps
        const dx = Math.max(0, bounds.west - x, x - bounds.east)
        const dy = Math.max(0, bounds.north - y, y - bounds.south)
        if (Math.hypot(dx, dy) > reach) continue
        cells.add(cell).add(ridgeEnd[cell])
        break
      }
    }
  }
  return cells
}

/** The layout positions seen on the map, found at points close together. */
function measureBounds(map: LayoutMap): LayoutBounds {
  const steps = Math.ceil(map.size / SUMMIT_SEARCH_STEP)
  const position = new Float64Array(2)
  const bounds = { west: Infinity, east: -Infinity, north: Infinity, south: -Infinity }
  for (let j = 0; j <= steps; j++) {
    for (let i = 0; i <= steps; i++) {
      map.warp((i / steps) * map.size, (j / steps) * map.size, position)
      bounds.west = Math.min(bounds.west, position[0])
      bounds.east = Math.max(bounds.east, position[0])
      bounds.north = Math.min(bounds.north, position[1])
      bounds.south = Math.max(bounds.south, position[1])
    }
  }
  return bounds
}

interface LayoutSummit {
  cell: number
  /** Layout position. */
  x: number
  y: number
  /** Whether it stands on the map, away from its edges. */
  visible: boolean
}

/** Every summit on the map, and those around it whose ridges may reach it. */
function findSummits(
  map: LayoutMap,
  summitX: Float64Array,
  summitY: Float64Array,
): LayoutSummit[] {
  const visible = new Set<string>()
  const position = new Float64Array(2)
  const steps = Math.ceil((map.size - 2 * SUMMIT_EDGE_MARGIN) / SUMMIT_SEARCH_STEP)
  const step = (map.size - 2 * SUMMIT_EDGE_MARGIN) / steps
  const mask = LAYOUT_PERIOD - 1
  const summitOf = (column: number, row: number) => {
    const cell = (row & mask) * LAYOUT_PERIOD + (column & mask)
    return { cell, x: column + summitX[cell], y: row + summitY[cell] }
  }
  let [west, east, north, south] = [Infinity, -Infinity, Infinity, -Infinity]
  for (let j = 0; j <= steps; j++) {
    for (let i = 0; i <= steps; i++) {
      map.warp(SUMMIT_EDGE_MARGIN + i * step, SUMMIT_EDGE_MARGIN + j * step, position)
      const row = Math.floor(position[1])
      const column = Math.floor((row & 1) === 1 ? position[0] - 0.5 : position[0])
      west = Math.min(west, column)
      east = Math.max(east, column)
      north = Math.min(north, row)
      south = Math.max(south, row)
      const { x, y } = summitOf(column, row)
      if (Math.hypot(position[0] - x, position[1] - y) < SUMMIT_SEARCH_STEP) {
        visible.add(`${column},${row}`)
      }
    }
  }
  const summits: LayoutSummit[] = []
  for (let row = north - 1; row <= south + 1; row++) {
    for (let column = west - 1; column <= east + 1; column++) {
      summits.push({ ...summitOf(column, row), visible: visible.has(`${column},${row}`) })
    }
  }
  return summits
}
