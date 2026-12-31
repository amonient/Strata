import type { WaterData, WaterLake, WaterPoint, WaterRiver } from '../types/terrain.ts'
import { drain, forNeighbours, LowestFirst } from './drainage.ts'
import type { Drainage } from './drainage.ts'
import { getSamplesPerCell } from './mapCells.ts'

/**
 * Rivers and lakes on a finished terrain, before any ski runs.
 *
 * Rain is followed downhill on a coarse grid. Hollows become lakes, and rivers
 * run where enough ground drains through one place. Rivers end in a lake, in
 * another river or in the sea, never at the map edge, so that neighbouring
 * terrains keep meeting exactly. Beds are carved into the terrain; nothing is
 * ever raised. Nothing here is random.
 */

/** Allowed range of every numeric water setting. */
export const WATER_RANGES = {
  waterRivers: [0, 1],
  waterLakes: [0, 1],
  waterRiverWidth: [0.5, 2.5],
} as const

/** Value of `WaterData.cells` for the sea around an island. */
export const SEA_CELL = 65535

export interface WaterSettings {
  waterRivers: number
  waterLakes: number
  waterRiverWidth: number
}

export interface WaterMap {
  /** Normalized heights; carved in place. */
  data: Float32Array
  resolution: number
  /** Edge length of the map in metres. */
  size: number
  /** Metres of normalized height 1. */
  heightScale: number
  /** Normalized height of the sea around an island, or null without one. */
  sea: number | null
}

/** Deepest a river may cut into the ground, and the deepest lake that is dug, in metres. */
export const MAX_RIVER_CUT = 4
export const MAX_LAKE_CUT = 15
/** Water stays this far from the map edge, in metres. */
const EDGE_MARGIN = 40
/** Maps narrower than this, in metres, have no room for rivers. */
export const MIN_WATER_MAP_SIZE = 500

/** Spacing in metres and most nodes of the grid that rain is followed on. */
const GRID_SPACING = 8.5
const MAX_GRID = 1025

/** Hollows shallower than this are drained by the river bed, in metres. */
const SHALLOW = 2
/** Rounds of draining into lakes that are too large to fill up. */
const MAX_ROUNDS = 8
/** Rivers this many times larger than the smallest fill every hollow on their way. */
const THROUGH_FLOW = 3
const MIN_LAKE_SAMPLES = 6

const MIN_RIVER_LENGTH = 150
/** A little less than the limit, for rounding. */
const RIVER_CUT = MAX_RIVER_CUT - 0.1
/** Height of the ground above the water beside a river, in metres. */
const FREEBOARD = 0.3
/** Rise over run of river banks and of the banks of dug lakes. */
const RIVER_BANK = 0.5
const LAKE_BANK = 0.6
const LAKE_BANK_REACH = 24

/** A river that would leave the map ends in a lake no further than this from its edge. */
const END_REACH = 1500
/** A natural lake this close to the edge is used before one is dug. */
const NATURAL_REACH = 900

/** Radius in metres of the small lakes that rivers rise from, and the least that will do. */
const SOURCE_RADIUS = [26, 42] as const
const MIN_SOURCE_RADIUS = 12
/** How far down its river such a lake may lie, in metres. */
const SOURCE_REACH = 160
/** Extra digging, in metres, that is better than a river one metre shorter. */
const SHORTER_COST = 0.08
/** Reach of the banks of these lakes, in metres. */
const SOURCE_BANK_REACH = 12

const mix = (from: number, to: number, share: number) => from + (to - from) * share
/** Like `mix`, in equal factors instead of equal steps. */
const mixFactor = (from: number, to: number, share: number) => from * (to / from) ** share

interface Lake extends WaterLake {
  samples: number[]
  /** Whether nothing runs out of it. */
  closed: boolean
}

/** Samples between nodes of the coarse grid; divides the map evenly. */
function getStride(resolution: number, cell: number): number {
  const last = resolution - 1
  let best = 1
  for (let stride = 1; stride <= last; stride++) {
    if (last % stride !== 0) continue
    if (stride * cell <= GRID_SPACING || last / best + 1 > MAX_GRID) best = stride
    else break
  }
  return best
}

class WaterBuilder {
  private readonly map: WaterMap
  private readonly cell: number
  private readonly stride: number
  private readonly count: number
  private readonly spacing: number
  private readonly heights: Float32Array
  /** Terrain before anything was dug. */
  private readonly original: Float32Array
  /** Number of the lake each sample is in, or 0. */
  private readonly lakeAt: Uint16Array
  /** Lowest normalized height each sample may be carved to; 2 leaves it alone. */
  private readonly floor: Float32Array
  private readonly outlets: Uint8Array
  /** Catchment in square kilometres from which a river runs. */
  private readonly threshold: number
  private readonly minLakeArea: number
  private readonly maxLakeArea: number
  private readonly maxLakes: number
  private readonly riverWidth: number
  private lakes: Lake[] = []

  constructor(map: WaterMap, settings: WaterSettings) {
    this.map = map
    const { data, resolution, size, sea } = map
    this.cell = size / (resolution - 1)
    this.stride = getStride(resolution, this.cell)
    this.count = (resolution - 1) / this.stride + 1
    this.spacing = this.cell * this.stride
    const { count, stride } = this
    this.original = data.slice()
    this.heights = new Float32Array(count * count)
    this.outlets = new Uint8Array(count * count)
    this.lakeAt = new Uint16Array(data.length)
    // Beds end just above the sea, so that no more ground turns into sea.
    this.floor = new Float32Array(data.length).fill(
      sea === null ? 0 : sea + 0.02 / map.heightScale,
    )
    const margin = Math.max(2, Math.ceil(EDGE_MARGIN / this.spacing))
    for (let row = 0, i = 0; row < count; row++) {
      for (let column = 0; column < count; column++, i++) {
        const height = data[(row * resolution + column) * stride]
        this.heights[i] = height
        const fromEdge = Math.min(row, column, count - 1 - row, count - 1 - column)
        if (fromEdge < margin || height === sea) this.outlets[i] = 1
      }
    }
    this.threshold = mixFactor(0.6, 0.025, settings.waterRivers)
    this.minLakeArea = mixFactor(30000, 1200, settings.waterLakes)
    this.maxLakeArea = mixFactor(15000, 200000, settings.waterLakes)
    this.maxLakes = Math.ceil((size / 1000) ** 2 * mix(0, 0.7, settings.waterLakes))
    this.riverWidth = settings.waterRiverWidth
  }

  build(): WaterData {
    const drainage = this.fillLakes()
    const flow = this.endBeforeEdge(drainage)
    const rivers = this.traceRivers(drainage, flow)
    this.addSources(rivers)
    this.carve(rivers)
    return this.describe(rivers)
  }

  private sampleOf(node: number): number {
    const column = node % this.count
    return (((node - column) / this.count) * this.map.resolution + column) * this.stride
  }

  private lakeOfNode(node: number): number {
    return this.lakeAt[this.sampleOf(node)]
  }

  /** Metres from a sample to the map edge. */
  private fromEdge(sample: number): number {
    const { resolution } = this.map
    const column = sample % resolution
    const row = (sample - column) / resolution
    const last = resolution - 1
    return Math.min(row, column, last - row, last - column) * this.cell
  }

  private isSea(height: number): boolean {
    return height === this.map.sea
  }

  /**
   * On even slopes the eight directions of a grid give long straight lines. A
   * fixed pattern of detours makes the average direction follow the slope.
   */
  private varyDirections({ fill, next }: Drainage): void {
    const { count, heights } = this
    for (let node = 0; node < next.length; node++) {
      if (next[node] < 0 || fill[node] > heights[node]) continue
      let steepest = 0
      const column = node % count
      forNeighbours(node, count, (other) => {
        const straight = other % count === column || Math.abs(other - node) === 1
        // Dividing by 1 to 2 instead of by the square root of 2.
        const length = straight ? 1 : 1 + scatter(node)
        const slope = (fill[node] - fill[other]) / length
        if (slope > steepest) {
          steepest = slope
          next[node] = other
        }
      })
    }
  }

  /** Square kilometres that drain through every node. Closed lakes let nothing on. */
  private measureFlow({ next, order }: Drainage): Float32Array {
    const flow = new Float32Array(next.length).fill((this.spacing / 1000) ** 2)
    for (let i = order.length - 1; i >= 0; i--) {
      const node = order[i]
      const lake = this.lakeOfNode(node)
      if (next[node] < 0 || (lake > 0 && this.lakes[lake - 1].closed)) continue
      flow[next[node]] += flow[node]
    }
    return flow
  }

  /**
   * Fill hollows with lakes. One that is too large to fill gets a closed lake at
   * its bottom, and the ground is drained again because water now stays there.
   */
  private fillLakes(): Drainage {
    const { count, heights, outlets } = this
    let closed: Lake[] = []
    for (let round = 1; ; round++) {
      const sinks = outlets.slice()
      for (let i = 0; i < sinks.length; i++) if (this.lakeOfNode(i) > 0) sinks[i] = 1
      const drainage = drain(heights, count, sinks)
      this.varyDirections(drainage)
      const flow = this.measureFlow(drainage)
      const { hollows, labels } = this.findHollows(drainage, flow)
      const wanted = hollows
        .filter(({ area, depth }) => area >= this.minLakeArea && depth >= SHALLOW)
        .sort((a, b) => b.area - a.area || a.deepest - b.deepest)
        .slice(0, Math.max(0, this.maxLakes - closed.length))
      const chosen = new Set(wanted)
      // A river can only pass a deep hollow by filling it.
      for (const hollow of hollows) {
        if (hollow.flow >= THROUGH_FLOW * this.threshold && hollow.depth > SHALLOW) chosen.add(hollow)
      }
      let overflowing = false
      for (const hollow of chosen) {
        const lake = this.growLake(hollow, labels)
        if (lake === null) continue
        this.addLake(lake)
        overflowing ||= lake.closed
      }
      if (!overflowing || round === MAX_ROUNDS) return drainage
      closed = this.lakes.filter((lake) => lake.closed)
      this.setLakes(closed)
    }
  }

  private findHollows({ fill }: Drainage, flow: Float32Array) {
    const { heights, count, spacing } = this
    const { heightScale } = this.map
    const labels = new Int32Array(heights.length)
    const hollows: Hollow[] = []
    for (let start = 0; start < heights.length; start++) {
      if (labels[start] !== 0 || !(fill[start] > heights[start])) continue
      const label = hollows.length + 1
      const level = fill[start]
      const nodes = [start]
      labels[start] = label
      let deepest = start
      let most = 0
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i]
        if (heights[node] < heights[deepest]) deepest = node
        if (flow[node] > most) most = flow[node]
        forNeighbours(node, count, (other) => {
          if (labels[other] !== 0 || fill[other] !== level || !(level > heights[other])) return
          labels[other] = label
          nodes.push(other)
        })
      }
      hollows.push({
        label,
        level,
        deepest,
        flow: most,
        area: nodes.length * spacing * spacing,
        depth: (level - heights[deepest]) * heightScale,
      })
    }
    return { hollows, labels }
  }

  /**
   * Raise the water in a hollow, sample by sample, until it would run out, is as
   * high as the hollow, or the lake is large enough. All ground around the
   * result is at least as high as the water.
   */
  private growLake(hollow: Hollow, labels: Int32Array): Lake | null {
    const { data, resolution } = this.map
    const { stride, count, cell } = this
    const most = this.maxLakeArea / (cell * cell)
    const inHollow = (sample: number): boolean => {
      const column = (sample % resolution) / stride
      const row = Math.floor(sample / resolution) / stride
      const right = Math.min(count - 1, Math.ceil(column))
      const below = Math.min(count - 1, Math.ceil(row)) * count
      const left = Math.floor(column)
      const above = Math.floor(row) * count
      const { label } = hollow
      return (
        labels[above + left] === label ||
        labels[above + right] === label ||
        labels[below + left] === label ||
        labels[below + right] === label
      )
    }

    const start = this.sampleOf(hollow.deepest)
    const queue = new LowestFirst()
    const seen = new Set([start])
    const visited: number[] = []
    queue.push(start, data[start])
    let level = data[start]
    /** Whether water is running over a ridge at `level` into a lower part of the hollow. */
    let flooding = false
    let ridge = level
    let closed = false
    while (queue.size > 0) {
      if (queue.lowest >= hollow.level) {
        level = hollow.level
        break
      }
      if (visited.length >= most) {
        closed = true
        // A lower part that is still filling up does not hold any water yet.
        if (queue.lowest >= level) level = queue.lowest
        else if (flooding) level = ridge
        break
      }
      const sample = queue.pop()
      const height = data[sample]
      if (height < level) {
        if (!inHollow(sample)) break
        if (!flooding) ridge = level
        flooding = true
      } else {
        flooding = false
      }
      if (this.lakeAt[sample] !== 0 || this.isSea(height) || this.fromEdge(sample) < EDGE_MARGIN / 2) {
        level = Math.min(level, height)
        break
      }
      if (height > level) level = height
      visited.push(sample)
      forNeighbours(sample, resolution, (other) => {
        if (seen.has(other)) return
        seen.add(other)
        queue.push(other, data[other])
      })
    }
    // Keep only the part that is connected below the final level.
    const samples = this.connectedBelow(start, level)
    if (samples === null || samples.length < MIN_LAKE_SAMPLES) return null
    return this.createLake(samples, level, start, closed)
  }

  /** Samples joined to `start` that lie below a level, or null if other water is reached. */
  private connectedBelow(start: number, level: number): number[] | null {
    const { data, resolution } = this.map
    if (!(data[start] < level)) return null
    const samples = [start]
    const seen = new Set(samples)
    const limit = (2 * this.maxLakeArea) / (this.cell * this.cell) + 1000
    let clear = true
    for (let i = 0; i < samples.length && clear; i++) {
      if (
        samples.length > limit ||
        this.lakeAt[samples[i]] !== 0 ||
        this.isSea(data[samples[i]]) ||
        this.fromEdge(samples[i]) < EDGE_MARGIN / 2
      ) {
        clear = false
      }
      forNeighbours(samples[i], resolution, (other) => {
        if (seen.has(other) || !(data[other] < level)) return
        seen.add(other)
        samples.push(other)
      })
    }
    return clear ? samples : null
  }

  private createLake(samples: number[], level: number, middle: number, closed: boolean): Lake {
    const { resolution } = this.map
    const last = resolution - 1
    return {
      id: '',
      level,
      area: samples.length * this.cell * this.cell,
      x: (middle % resolution) / last,
      y: Math.floor(middle / resolution) / last,
      samples,
      closed,
    }
  }

  private addLake(lake: Lake): void {
    const { resolution } = this.map
    this.lakes.push(lake)
    for (const sample of lake.samples) {
      this.lakeAt[sample] = this.lakes.length
      this.floor[sample] = 2
    }
    // The shore must never be carved below the water.
    for (const sample of lake.samples) {
      forNeighbours(sample, resolution, (other) => {
        if (this.floor[other] < lake.level) this.floor[other] = lake.level
      })
    }
  }

  private setLakes(lakes: readonly Lake[]): void {
    const { resolution, sea, heightScale } = this.map
    const lowest = sea === null ? 0 : sea + 0.02 / heightScale
    for (const { samples } of this.lakes) {
      for (const sample of samples) {
        this.lakeAt[sample] = 0
        this.floor[sample] = lowest
        forNeighbours(sample, resolution, (other) => {
          this.floor[other] = lowest
        })
      }
    }
    this.lakes = []
    for (const lake of lakes) this.addLake(lake)
  }

  /**
   * End every river that would leave the map in a lake: a natural one near the
   * edge, else one dug where that takes the least. Returns the final flow.
   */
  private endBeforeEdge(drainage: Drainage): Float32Array {
    const { count, outlets, heights, threshold } = this
    const { next } = drainage
    const dry = new Uint8Array(next.length)
    for (;;) {
      const flow = this.measureFlow(drainage)
      const exits: number[] = []
      for (let i = 0; i < outlets.length; i++) {
        if (outlets[i] === 0 || dry[i] === 1 || flow[i] < threshold) continue
        if (!this.isSea(heights[i])) exits.push(i)
      }
      if (exits.length === 0) return flow
      // Each has its own catchment, so ending one hardly affects the others.
      // The next round catches those it does.
      exits.sort((a, b) => flow[b] - flow[a] || a - b)
      for (const exit of exits) {
        const path: number[] = []
        let natural = 0
        for (let node = exit; node >= 0 && path.length * this.spacing < END_REACH; ) {
          natural = this.lakeOfNode(node)
          if (natural > 0) break
          path.push(node)
          let from = -1
          forNeighbours(node, count, (other) => {
            if (next[other] !== node || flow[other] < threshold) return
            if (from < 0 || flow[other] > flow[from]) from = other
          })
          node = from
        }
        if (natural > 0 && path.length * this.spacing <= NATURAL_REACH) {
          this.lakes[natural - 1].closed = true
        } else if (!this.digLake(path, flow[exit])) {
          if (natural > 0) this.lakes[natural - 1].closed = true
          else dry[exit] = 1
        }
      }
    }
  }

  /** Dig a lake on the last stretch of a river. Returns whether there is room for one. */
  private digLake(path: readonly number[], flow: number): boolean {
    const wanted = Math.min(110, 35 + 25 * Math.sqrt(flow))
    for (const share of [1, 0.7, 0.5, 0.35]) {
      const radius = Math.max(22, wanted * share)
      let best: DugLake | null = null
      const step = Math.max(1, Math.round(16 / this.spacing))
      for (let i = 0; i < path.length; i += step) {
        const plan = this.planLake(this.sampleOf(path[i]), radius)
        if (plan !== null && (best === null || plan.cut < best.cut)) best = plan
      }
      // Large lakes should not need the deepest pits.
      if (best === null || best.cut > (share > 0.35 ? MAX_LAKE_CUT * 0.6 : MAX_LAKE_CUT)) continue
      this.dig(best)
      return true
    }
    return false
  }

  /** Lay out a lake around a sample, level with the lowest ground around it. */
  private planLake(middle: number, radius: number): DugLake | null {
    const { data, resolution, heightScale } = this.map
    const { cell, lakeAt } = this
    const middleColumn = middle % resolution
    const middleRow = (middle - middleColumn) / resolution
    if (this.fromEdge(middle) < radius * 1.3 + EDGE_MARGIN + LAKE_BANK_REACH) return null
    const highest = data[middle] + 6 / heightScale
    // Every lake gets its own outline.
    const turn = (middle * 0.618034) % (2 * Math.PI)
    /** 0 in the middle, 1 on the outline. */
    const outward = (sample: number): number => {
      const column = sample % resolution
      const x = (column - middleColumn) * cell
      const y = ((sample - column) / resolution - middleRow) * cell
      const angle = Math.atan2(y, x)
      const reach = 1 + 0.17 * Math.sin(2 * angle + turn) + 0.11 * Math.sin(3 * angle + 2 * turn)
      return Math.hypot(x, y) / (radius * reach)
    }
    const samples = [middle]
    const seen = new Set(samples)
    let level = Infinity
    let clear = true
    for (let i = 0; i < samples.length; i++) {
      if (lakeAt[samples[i]] !== 0) return null
      forNeighbours(samples[i], resolution, (other) => {
        if (seen.has(other)) return
        seen.add(other)
        if (outward(other) < 1 && data[other] < highest) samples.push(other)
        else if (lakeAt[other] !== 0 || this.isSea(data[other])) clear = false
        else if (data[other] < level) level = data[other]
      })
    }
    if (!clear || samples.length < MIN_LAKE_SAMPLES) return null
    const beds = samples.map((sample) => {
      const inward = 1 - Math.min(1, outward(sample))
      return Math.min(data[sample], level - (0.4 + 3 * Math.min(1, inward * 2)) / heightScale)
    })
    if (beds.some((bed, i) => bed < 0 || bed < this.floor[samples[i]])) return null
    let cut = 0
    for (let i = 0; i < samples.length; i++) {
      cut = Math.max(cut, (this.original[samples[i]] - beds[i]) * heightScale)
    }
    return { samples, beds, level, middle, cut }
  }

  private dig({ samples, beds, level, middle }: DugLake, closed = true, reach = LAKE_BANK_REACH): void {
    const { data, resolution, heightScale } = this.map
    const { cell, heights, count, floor } = this
    for (let i = 0; i < samples.length; i++) data[samples[i]] = beds[i]
    this.addLake(this.createLake(samples, level, middle, closed))

    // Slope the banks, ring by ring outwards from the shore.
    const distance = new Map<number, number>(samples.map((sample) => [sample, 0]))
    let ring = samples
    for (let away = cell; away <= reach; away += cell) {
      const further: number[] = []
      for (const sample of ring) {
        forNeighbours(sample, resolution, (other) => {
          if (distance.has(other)) return
          distance.set(other, away)
          further.push(other)
          const bank = Math.max(level + (away * LAKE_BANK) / heightScale, floor[other])
          // Leaves room for the river that cuts through the bank.
          const lowest = this.original[other] - (MAX_LAKE_CUT - MAX_RIVER_CUT) / heightScale
          data[other] = Math.min(data[other], Math.max(bank, lowest))
        })
      }
      ring = further
    }
    for (const sample of distance.keys()) {
      const column = sample % resolution
      const row = (sample - column) / resolution
      if (column % this.stride !== 0 || row % this.stride !== 0) continue
      heights[(row / this.stride) * count + column / this.stride] = data[sample]
    }
  }

  /** Turn the flow into river lines with a surface that never climbs. */
  private traceRivers({ next, order }: Drainage, flow: Float32Array): River[] {
    const { count, threshold, outlets, heights, spacing } = this
    const total = next.length
    // Whether water gets from here to a lake or the sea.
    const arrives = new Uint8Array(total)
    const isRiver = new Uint8Array(total)
    /** The largest river node that drains into each node. */
    const main = new Int32Array(total).fill(-1)
    for (const node of order) {
      if (this.lakeOfNode(node) > 0 || this.isSea(heights[node])) arrives[node] = 1
      else if (outlets[node] === 0 && next[node] >= 0) {
        arrives[node] = arrives[next[node]]
        if (arrives[node] === 1 && flow[node] >= threshold) {
          isRiver[node] = 1
          const known = main[next[node]]
          if (known < 0 || flow[node] > flow[known]) main[next[node]] = node
        }
      }
    }

    const rivers: River[] = []
    /** River and point number of every node that is part of a finished river. */
    const riverOf = new Int32Array(total).fill(-1)
    const pointOf = new Int32Array(total)
    const minPoints = Math.max(4, Math.ceil(MIN_RIVER_LENGTH / spacing))
    for (const last of order) {
      if (isRiver[last] === 0) continue
      const end = next[last]
      if (isRiver[end] === 1 && main[end] === last) continue
      const nodes = [end]
      for (let node = last; node >= 0; node = main[node]) nodes.push(node)
      // A river out of a lake starts at its water.
      let source = -1
      forNeighbours(nodes[nodes.length - 1], count, (other) => {
        if (next[other] !== nodes[nodes.length - 1]) return
        const lake = this.lakeOfNode(other)
        if (lake > 0 && !this.lakes[lake - 1].closed) source = other
      })
      if (source >= 0) nodes.push(source)
      nodes.reverse()
      if (nodes.length < minPoints && source < 0) continue

      const intoLake = this.lakeOfNode(end)
      let river: River | null
      if (intoLake > 0) {
        river = this.gradeRiver(nodes, flow, 'lake', intoLake - 1, this.levelOf(intoLake), null)
      } else if (this.isSea(heights[end])) {
        river = this.gradeRiver(nodes, flow, 'sea', -1, heights[end] * this.map.heightScale, null)
      } else {
        const parent = rivers[riverOf[end]]
        if (parent === undefined) continue
        const joint = parent.points[pointOf[end]]
        river = this.gradeRiver(nodes, flow, 'river', riverOf[end], joint.surface, joint)
      }
      if (river === null || river.points.length < Math.min(minPoints, nodes.length)) continue
      const skipped = nodes.length - river.points.length
      for (let i = skipped; i < nodes.length - 1; i++) {
        if (isRiver[nodes[i]] === 0) continue
        riverOf[nodes[i]] = rivers.length
        pointOf[nodes[i]] = i - skipped
      }
      rivers.push(river)
    }
    return rivers
  }

  /**
   * Dig a small lake at the head of every river that does not run out of one.
   * It goes where the first stretch of the river needs the least digging, and
   * the river then starts there.
   */
  private addSources(rivers: readonly River[]): void {
    const { count, spacing } = this
    const nodeOf = ({ x, y }: { x: number; y: number }) =>
      Math.round(y / spacing) * count + Math.round(x / spacing)
    /** Number of the river at each node, counted from 1. */
    const riverAt = new Int32Array(count * count)
    /** First point of each river that another one runs into. */
    const firstJoint = rivers.map(({ points }) => points.length - 1)
    rivers.forEach(({ points, end, endIndex }, i) => {
      for (const point of points) riverAt[nodeOf(point)] = i + 1
      if (end !== 'river') return
      const mouth = points[points.length - 1]
      const joint = rivers[endIndex].points.findIndex(({ x, y }) => x === mouth.x && y === mouth.y)
      firstJoint[endIndex] = Math.min(firstJoint[endIndex], joint)
    })
    const isFree = (middle: number, reach: number, river: number): boolean => {
      const nodes = Math.ceil(reach / spacing)
      const column = middle % count
      const row = (middle - column) / count
      for (let r = Math.max(0, row - nodes); r <= Math.min(count - 1, row + nodes); r++) {
        for (let c = Math.max(0, column - nodes); c <= Math.min(count - 1, column + nodes); c++) {
          const other = riverAt[r * count + c]
          if (other !== 0 && other !== river) return false
        }
      }
      return true
    }

    rivers.forEach((river, index) => {
      const { points } = river
      const head = nodeOf(points[0])
      if (this.lakeOfNode(head) > 0) return
      const wanted = mix(SOURCE_RADIUS[0], SOURCE_RADIUS[1], scatter(head))
      for (const share of [1, 0.75, 0.5]) {
        const radius = Math.max(MIN_SOURCE_RADIUS, wanted * share)
        // Enough of the river has to be left below the lake.
        const last = Math.min(
          firstJoint[index],
          Math.floor(SOURCE_REACH / spacing),
          points.length - 1 - Math.ceil((2 * radius + 40) / spacing),
        )
        let best: { plan: DugLake; start: number; outflow: number; cost: number } | null = null
        for (let start = 0; start <= last; start++) {
          const node = nodeOf(points[start])
          if (!isFree(node, radius * 1.3 + SOURCE_BANK_REACH + 10, index + 1)) continue
          const plan = this.planLake(this.sampleOf(node), radius)
          // Large lakes should not need the deepest pits.
          if (plan === null || plan.cut > (share > 0.5 ? MAX_LAKE_CUT * 0.6 : MAX_LAKE_CUT)) continue
          const cost = plan.cut + start * spacing * SHORTER_COST
          if (best !== null && cost >= best.cost) continue
          const inside = new Set(plan.samples)
          let outflow = start
          while (outflow < points.length && inside.has(this.sampleAt(points[outflow]))) outflow++
          // Other rivers must still find the points they run into.
          if (outflow > firstJoint[index] || outflow >= points.length) continue
          const level = plan.level * this.map.heightScale
          if (points[outflow].surface > level + FREEBOARD) continue
          if (points[points.length - 1].surface > level) continue
          best = { plan, start, outflow, cost }
        }
        if (best === null) continue
        const { plan, start, outflow } = best
        const level = plan.level * this.map.heightScale
        this.dig(plan, false, SOURCE_BANK_REACH)
        for (let i = start; i < points.length; i++) {
          points[i].surface = i < outflow ? level : Math.min(points[i].surface, level)
        }
        points.splice(0, start)
        return
      }
    })
  }

  private sampleAt({ x, y }: { x: number; y: number }): number {
    return Math.round(y / this.cell) * this.map.resolution + Math.round(x / this.cell)
  }

  private levelOf(lake: number): number {
    return this.lakes[lake - 1].level * this.map.heightScale
  }

  /** Ground in metres; the water where there is a lake. */
  private groundAt(x: number, y: number): number {
    const { data, resolution, heightScale } = this.map
    const last = resolution - 1
    const column = Math.min(last, Math.max(0, x / this.cell))
    const row = Math.min(last, Math.max(0, y / this.cell))
    const lake = this.lakeAt[Math.round(row) * resolution + Math.round(column)]
    const c = Math.min(last - 1, Math.floor(column))
    const r = Math.min(last - 1, Math.floor(row))
    const i = r * resolution + c
    const north = mix(data[i], data[i + 1], column - c)
    const south = mix(data[i + resolution], data[i + resolution + 1], column - c)
    const ground = mix(north, south, row - r) * heightScale
    return lake > 0 ? Math.max(ground, this.levelOf(lake)) : ground
  }

  /**
   * Smooth a line of nodes and find a surface that only falls and that the bed
   * can follow without cutting too deep. Where the smooth line cannot, it goes
   * back to the nodes; where even those cannot, the river starts further down.
   */
  private gradeRiver(
    nodes: readonly number[],
    flow: Float32Array,
    end: WaterRiver['end'],
    endIndex: number,
    endLevel: number,
    joint: { x: number; y: number } | null,
  ): River | null {
    const { count, spacing } = this
    const length = nodes.length
    const rawX = nodes.map((node) => (node % count) * spacing)
    const rawY = nodes.map((node) => Math.floor(node / count) * spacing)
    if (joint !== null) {
      rawX[length - 1] = joint.x
      rawY[length - 1] = joint.y
    }
    const smoothX = smooth(rawX)
    const smoothY = smooth(rawY)
    const share = new Float64Array(length).fill(1)
    let widest = 0
    const widths = nodes.map((node, i) => {
      // Lakes and the sea at either end collect more than the river itself.
      const inner = i === length - 1 ? nodes[i - 1] : i === 0 ? nodes[1] : node
      widest = Math.max(widest, Math.min(20, 5 + 5 * Math.sqrt(flow[inner])) * this.riverWidth)
      return widest
    })

    let points: RiverPoint[] = []
    let worst = -1
    for (let attempt = 0; attempt < 4; attempt++) {
      const xs = rawX.map((x, i) => mix(x, smoothX[i], share[i]))
      const ys = rawY.map((y, i) => mix(y, smoothY[i], share[i]))
      const surfaces = new Float64Array(length)
      const ground = new Float64Array(length)
      const lowest = new Float64Array(length)
      let level = Infinity
      for (let i = 0; i < length; i++) {
        const [a, b] = [Math.max(0, i - 1), Math.min(length - 1, i + 1)]
        const away = Math.hypot(xs[b] - xs[a], ys[b] - ys[a]) || 1
        const sideX = (-(ys[b] - ys[a]) / away) * (widths[i] / 2)
        const sideY = ((xs[b] - xs[a]) / away) * (widths[i] / 2)
        ground[i] = this.groundAt(xs[i], ys[i])
        const bank = Math.min(
          ground[i],
          this.groundAt(xs[i] + sideX, ys[i] + sideY),
          this.groundAt(xs[i] - sideX, ys[i] - sideY),
        )
        level = Math.min(level, bank - FREEBOARD)
        surfaces[i] = level
        // The highest ground on the way to the next points sets how deep to cut.
        let top = ground[i]
        for (const other of [a, b]) {
          const parts = Math.max(1, Math.ceil((2 * spacing) / this.cell))
          for (let part = 1; part < parts; part++) {
            const t = (part / parts) * 0.55
            top = Math.max(top, this.groundAt(mix(xs[i], xs[other], t), mix(ys[i], ys[other], t)))
          }
        }
        lowest[i] = top + depthOf(widths[i]) - RIVER_CUT
      }
      let least = endLevel
      worst = -1
      for (let i = length - 1; i >= 0; i--) {
        least = Math.max(least, i === length - 1 ? endLevel : lowest[i])
        surfaces[i] = Math.max(surfaces[i], least)
        if (i < length - 1 && surfaces[i] > ground[i] + 0.05 && worst < 0) worst = i
      }
      points = xs.map((x, i) => ({ x, y: ys[i], width: widths[i], surface: surfaces[i] }))
      if (worst < 0) break
      let changed = false
      for (let i = 0; i < length; i++) {
        if (surfaces[i] <= ground[i] + 0.05) continue
        for (let j = Math.max(0, i - 4); j <= Math.min(length - 1, i + 4); j++) {
          if (share[j] > 0) changed = true
          share[j] = share[j] > 0.5 ? 0.5 : 0
        }
      }
      if (!changed) break
    }
    points = points.slice(worst + 1)
    return points.length < 2 ? null : { points, end, endIndex }
  }

  /** Cut the beds and banks of all rivers. */
  private carve(rivers: readonly River[]): void {
    const { data, resolution, heightScale } = this.map
    const { cell, floor } = this
    const last = resolution - 1
    const before = data.slice()
    for (const { points } of rivers) {
      for (let i = 1; i < points.length; i++) {
        const from = points[i - 1]
        const to = points[i]
        const dx = to.x - from.x
        const dy = to.y - from.y
        const lengthSquared = dx * dx + dy * dy
        const reach = Math.max(from.width, to.width) / 2 + cell + MAX_RIVER_CUT / RIVER_BANK
        const firstRow = Math.max(1, Math.ceil((Math.min(from.y, to.y) - reach) / cell))
        const lastRow = Math.min(last - 1, Math.floor((Math.max(from.y, to.y) + reach) / cell))
        const firstColumn = Math.max(1, Math.ceil((Math.min(from.x, to.x) - reach) / cell))
        const lastColumn = Math.min(last - 1, Math.floor((Math.max(from.x, to.x) + reach) / cell))
        for (let row = firstRow; row <= lastRow; row++) {
          for (let column = firstColumn; column <= lastColumn; column++) {
            const sample = row * resolution + column
            const x = column * cell - from.x
            const y = row * cell - from.y
            const t =
              lengthSquared > 0 ? Math.min(1, Math.max(0, (x * dx + y * dy) / lengthSquared)) : 0
            const distance = Math.hypot(x - t * dx, y - t * dy)
            const width = mix(from.width, to.width, t)
            // Always wide enough to hold at least one sample.
            const half = Math.max(width / 2, cell * 0.75)
            const surface = mix(from.surface, to.surface, t)
            const target =
              distance <= half
                ? surface - depthOf(width) * (1 - (distance / half) ** 2)
                : surface + (distance - half) * RIVER_BANK
            const allowed = Math.max(
              target / heightScale,
              before[sample] - RIVER_CUT / heightScale,
              floor[sample],
            )
            if (allowed < data[sample]) data[sample] = allowed
          }
        }
      }
    }
  }

  private describe(rivers: readonly River[]): WaterData {
    const { data, resolution, size, heightScale, sea } = this.map
    const samples = getSamplesPerCell(resolution, this.cell)
    const columns = (resolution - 1) / samples
    const cells = new Uint16Array(columns * columns)
    /** Mark every cell that has this sample inside it or on its border. */
    const mark = (sample: number, value: number) => {
      const column = sample % resolution
      const row = (sample - column) / resolution
      const lastColumn = Math.min(columns - 1, Math.floor(column / samples))
      const lastRow = Math.min(columns - 1, Math.floor(row / samples))
      const firstColumn = Math.max(0, Math.ceil(column / samples) - 1)
      const firstRow = Math.max(0, Math.ceil(row / samples) - 1)
      for (let r = firstRow; r <= lastRow; r++) {
        for (let c = firstColumn; c <= lastColumn; c++) cells[r * columns + c] = value
      }
    }
    if (sea !== null) {
      // Only cells that are sea as a whole, so that the shore stays dry land.
      for (let row = 0, cell = 0; row < columns; row++) {
        for (let column = 0; column < columns; column++, cell++) {
          let flat = true
          for (let r = 0; r <= samples && flat; r++) {
            const start = (row * samples + r) * resolution + column * samples
            for (let c = 0; c <= samples; c++) if (data[start + c] !== sea) flat = false
          }
          if (flat) cells[cell] = SEA_CELL
        }
      }
    }
    const lakes = this.lakes.map(({ level, area, x, y, samples: inside }, i): WaterLake => {
      for (const sample of inside) mark(sample, i + 1)
      return { id: `lake-${i + 1}`, level, area, x, y }
    })
    return {
      rivers: rivers.map(({ points, end, endIndex }, i): WaterRiver => {
        const toId = end === 'lake' ? `lake-${endIndex + 1}` : end === 'river' ? `river-${endIndex + 1}` : null
        return {
          id: `river-${i + 1}`,
          end,
          endId: toId,
          points: points.map(({ x, y, width, surface }): WaterPoint => ({
            x: x / size,
            y: y / size,
            width,
            level: surface / heightScale,
          })),
        }
      }),
      lakes,
      cells,
      columns,
      cellSize: size / columns,
      seaLevel: sea,
    }
  }
}

interface Hollow {
  label: number
  /** Height at which it runs over. */
  level: number
  deepest: number
  area: number
  depth: number
  /** Most that drains through any of it, in square kilometres. */
  flow: number
}

interface DugLake {
  samples: number[]
  beds: number[]
  level: number
  middle: number
  cut: number
}

/** Metres from the north-west corner; `surface` is an elevation in metres. */
interface RiverPoint {
  x: number
  y: number
  width: number
  surface: number
}

interface River {
  points: RiverPoint[]
  end: WaterRiver['end']
  endIndex: number
}

function depthOf(width: number): number {
  return Math.min(2.5, 0.6 + 0.1 * width)
}

/** A number in [0, 1) that looks random but only depends on the node. */
function scatter(node: number): number {
  let hash = Math.imul(node ^ (node >>> 15), 0x2c1b3c6d)
  hash = Math.imul(hash ^ (hash >>> 12), 0x297a2d39)
  return ((hash ^ (hash >>> 15)) >>> 0) / 2 ** 32
}

/** Round off the steps of the grid. Both ends stay where they are. */
function smooth(values: readonly number[]): number[] {
  let current = [...values]
  for (let pass = 0; pass < 6; pass++) {
    current = current.map((value, i) =>
      i === 0 || i === current.length - 1
        ? value
        : (current[i - 1] + 2 * value + current[i + 1]) / 4,
    )
  }
  return current
}

/** Add rivers and lakes to a terrain. Carves `map.data`; its outermost samples never change. */
export function applyWater(map: WaterMap, settings: WaterSettings): WaterData {
  if (map.size < MIN_WATER_MAP_SIZE) {
    const samples = getSamplesPerCell(map.resolution, map.size / (map.resolution - 1))
    const columns = (map.resolution - 1) / samples
    return {
      rivers: [],
      lakes: [],
      cells: new Uint16Array(columns * columns),
      columns,
      cellSize: map.size / columns,
      seaLevel: map.sea,
    }
  }
  return new WaterBuilder(map, settings).build()
}
