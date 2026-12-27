import type {
  SkiHub,
  SkiHubKind,
  SkiHubMode,
  SkiManualHub,
  SkiRun,
  SkiSlopesData,
  TerrainParams,
} from '../types/terrain.ts'
import { createPermutation, gradientNoise2D, mulberry32, seedToUint32 } from './noise.ts'

/** Minimum number of top/bottom hubs generated per kind at small mountain scale. */
export const SKI_MIN_HUBS_PER_KIND = 2
/** Maximum number of top/bottom hubs generated per kind at large mountain scale. */
export const SKI_MAX_HUBS_PER_KIND = 6
/** Target run count at skiMountainScale = 0. */
export const SKI_MIN_RUNS = 6
/** Target run count at skiMountainScale = 1. */
export const SKI_MAX_RUNS = 26

/** Points sampled along each run polyline for overlay drawing and carving metadata. */
const PATH_POINT_COUNT = 72
/** Candidate grid resolution used when scoring auto hub positions. */
const HUB_CANDIDATE_GRID = 40
/** Normalized margin from the outer border for auto hubs. */
const HUB_MARGIN = 0.08
/** Probe distance used to measure local prominence around candidate hubs. */
const HUB_PROMINENCE_PROBE = 0.035
/** Minimum spacing between same-kind hubs at small and large mountain scales. */
const HUB_MIN_SEPARATION_SMALL = 0.26
const HUB_MIN_SEPARATION_LARGE = 0.14
/** Minimum spacing between auto hubs and any manual/other-kind hub when possible. */
const HUB_AVOID_SEPARATION = 0.1
/** Piste flat core radius and outer bank radius, as multiples of half-width. */
const PISTE_CORE_START = 0.45
const PISTE_FADE_END = 1.0
const BANK_INNER_START = 0.94
const BANK_OUTER_END = 1.68
/** Small proximity tie-break so overlapping stamps pick the nearest sample. */
const STAMP_PROXIMITY_BIAS = 0.02
/** Turn curvature (radians per normalized distance) treated as a full curve boost. */
const CURVATURE_REFERENCE = 8
/** Finite-difference probe distance floor for slope/contour probing. */
const MIN_GRADIENT_PROBE = 0.006
/** Lattice period matching the noise helpers. */
const LATTICE_PERIOD = 256
/** Join disks fill the outer wedge at polyline bends sharper than ~0.35 rad. */
const SHARP_JOIN_COS_THRESHOLD = Math.cos(0.35)
/** Precomputed radial weight lookup resolution. */
const RADIAL_TABLE_SIZE = 1024
/** Post-carve relaxation passes and blend strength for smooth corridor edges. */
const CARVE_SMOOTH_PASSES = 2
const CARVE_SMOOTH_STRENGTH = 0.3

/** Terrain-aware route stepping controls (normalized terrain units). */
const ROUTE_STEP = 0.011
const ROUTE_MIN_STEP = 0.006
const ROUTE_CANDIDATE_COUNT = 11
const ROUTE_FAN_HALF_ANGLE = 0.52
const ROUTE_BOUND_MARGIN = 0.002
const ROUTE_GOAL_STOP_FACTOR = 1.35
const ROUTE_MIN_STOP_DISTANCE = 0.012
/** Low-pass sampling radius for steering decisions; filters per-texel noise. */
const ROUTE_SAMPLE_RADIUS = 0.028
const ROUTE_CENTER_WEIGHT = 0.4
/** Distance bands near the top and bottom hubs where lateral weave fades out. */
const ROUTE_START_LINK_FRACTION = 0.14
const ROUTE_START_LINK_MIN = 0.035
const ROUTE_START_LINK_MAX = 0.1
const ROUTE_END_LINK_FRACTION = 0.24
const ROUTE_END_LINK_MIN = 0.055
const ROUTE_END_LINK_MAX = 0.15
/** Flow-field weights for downhill pull, hub attraction, and contour traverse. */
const ROUTE_DOWNHILL_WEIGHT = 0.5
const ROUTE_GOAL_WEIGHT = 0.95
const ROUTE_END_LINK_GOAL_BOOST = 2.4
const ROUTE_TRAVERSE_MIN = 0.075
const ROUTE_LANE_BIAS = 0.4
const ROUTE_LANE_BIAS_WINDING = 0.14
const ROUTE_ORGANIC_AMPLITUDE = 0.2
/** Max contour-bend contribution as a fraction of the primary flow vector. */
const ROUTE_CONTOUR_STRENGTH = 0.62
const ROUTE_EDGE_SOFT = 0.065
const ROUTE_EDGE_FLOW_PUSH = 2.2
const ROUTE_EDGE_COST = 1.7
/** Island-mode radial containment (fractions of islandRadius) and water avoidance. */
const ROUTE_ISLAND_SOFT_START_FRACTION = 0.76
const ROUTE_ISLAND_PUSH_FRACTION = 0.95
const ROUTE_ISLAND_HARD_FRACTION = 0.99
const ROUTE_ISLAND_PUSH_BOOST = 1.5
const ROUTE_ISLAND_COST = 3.8
const ROUTE_WATER_DEPTH = 0.006
const ROUTE_WATER_COST = 4.5
/** Stall detection that relaxes uphill/steep penalties if a route gets trapped. */
const ROUTE_ESCAPE_STALL_DISTANCE = 0.06
const ROUTE_ESCAPE_STALL_WINDOW = 0.1
const ROUTE_ESCAPE_RECOVERY_STREAK = 12
const ROUTE_ESCAPE_RECOVERY_RATE = 0.07
const ROUTE_ESCAPE_LATE_FRACTION = 0.78
const ROUTE_ESCAPE_LATE_WINDOW = 0.22
/** Coarse global potential grid and edge-cost weights guiding routes to a hub. */
const ROUTE_POTENTIAL_GRID = 56
/** Central-difference stencil, in potential grid cells, for descent guidance. */
const ROUTE_POTENTIAL_STENCIL = 1.3
const ROUTE_POTENTIAL_SMOOTH_PASSES = 3
const ROUTE_PLAN_UPHILL_LINEAR = 1.5
const ROUTE_PLAN_UPHILL_QUADRATIC = 0.12
const ROUTE_PLAN_STEEP_LINEAR = 0.06
const ROUTE_PLAN_STEEP_QUADRATIC = 0.07
const ROUTE_PLAN_CLIFF_WEIGHT = 0.25
const ROUTE_PLAN_RIDGE_WEIGHT = 0.35
const ROUTE_PLAN_EDGE_WEIGHT = 2.5
const ROUTE_PLAN_ISLAND_WEIGHT = 4
const ROUTE_PLAN_WATER_WEIGHT = 7
/** How strongly the local uphill penalty yields when the global aim itself climbs. */
const ROUTE_NECESSARY_UPHILL_RELIEF = 0.8
/** Candidate scoring weights. */
const ROUTE_TURN_WEIGHT = 1.25
const ROUTE_FLOW_WEIGHT = 0.4
const ROUTE_GOAL_PROGRESS_WEIGHT = 0.55
const ROUTE_UPHILL_LINEAR = 2.2
const ROUTE_UPHILL_QUADRATIC = 5
const ROUTE_STEEP_LINEAR = 0.05
const ROUTE_STEEP_QUADRATIC = 0.055
const ROUTE_CLIFF_WEIGHT = 0.3
const ROUTE_RIDGE_WEIGHT = 0.45
/** Extra smoothing passes over the raw steering polyline before resampling. */
const ROUTE_SMOOTH_PASSES = 3
/**
 * Packed per-cell scratch layout (32 bits):
 * bits 31..27 run stamp (1..31), bits 26..16 priority (0..2047),
 * bits 15..0 signed quantized delta.
 */
const STAMP_SHIFT = 27
const PRIORITY_SHIFT = 16
const PRIORITY_MASK = 0x7ff
const PRIORITY_QUANT_SCALE = 512
const DELTA_QUANT_SCALE = 32767
/** Maximum number of distinct run stamps before a scratch buffer reset is needed. */
const RUN_STAMP_COUNT = 31
/** Quantized q index scale for the radial lookup table. */
const RADIAL_TABLE_INDEX_SCALE = (RADIAL_TABLE_SIZE - 1) / BANK_OUTER_END

interface HubCandidate {
  x: number
  y: number
  height: number
  score: number
}

interface CarveScratch {
  /** Packed `(stamp, priority, signedDelta)` per grid cell; cleared lazily via stamps. */
  best: Int32Array
  /** Reused per-run list of grid indices written during the current run. */
  touched: Int32Array
  /** Reused per-run snapshot values for the corridor relaxation pass. */
  nextValues: Float32Array
}

interface RadialProfileTable {
  piste: Float64Array
  bank: Float64Array
  priorityQuant: Uint16Array
}

function buildRadialProfileTable(): RadialProfileTable {
  const piste = new Float64Array(RADIAL_TABLE_SIZE)
  const bank = new Float64Array(RADIAL_TABLE_SIZE)
  const priorityQuant = new Uint16Array(RADIAL_TABLE_SIZE)
  for (let i = 0; i < RADIAL_TABLE_SIZE; i++) {
    const q = (i / (RADIAL_TABLE_SIZE - 1)) * BANK_OUTER_END
    let pisteWeight = 0
    if (q <= PISTE_CORE_START) {
      pisteWeight = 1
    } else if (q < PISTE_FADE_END) {
      const t = (q - PISTE_CORE_START) / (PISTE_FADE_END - PISTE_CORE_START)
      // Quintic smootherstep keeps the corridor shoulder C2-continuous so the
      // graded piste blends into the mountain without hard bench edges.
      pisteWeight = 1 - t * t * t * (t * (t * 6 - 15) + 10)
    }
    let bankWeight = 0
    if (q > BANK_INNER_START && q < BANK_OUTER_END) {
      const bankT = (q - BANK_INNER_START) / (BANK_OUTER_END - BANK_INNER_START)
      bankWeight = Math.sin(Math.PI * bankT)
    }
    const priority =
      pisteWeight * 1.25 +
      bankWeight +
      (1 - q / BANK_OUTER_END) * STAMP_PROXIMITY_BIAS
    piste[i] = pisteWeight
    bank[i] = bankWeight
    priorityQuant[i] = Math.min(
      PRIORITY_MASK,
      Math.max(0, Math.round(priority * PRIORITY_QUANT_SCALE)),
    )
  }
  return { piste, bank, priorityQuant }
}

const RADIAL_PROFILE = buildRadialProfileTable()

export interface SkiCountInput {
  skiHubMode: SkiHubMode
  skiMountainScale: number
  skiManualHubs: readonly SkiManualHub[]
}

export interface SkiLayoutCounts {
  topHubs: number
  bottomHubs: number
  runs: number
  manualTop: number
  manualBottom: number
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

function smoothstep01(value: number): number {
  if (value <= 0) {
    return 0
  }
  if (value >= 1) {
    return 1
  }
  return value * value * (3 - 2 * value)
}

/** Scaled top/bottom hub counts for a mountain scale in [0, 1]. */
export function getSkiHubTargets(scale: number): { top: number; bottom: number } {
  const clamped = clamp(scale, 0, 1)
  const count = Math.round(
    SKI_MIN_HUBS_PER_KIND + (SKI_MAX_HUBS_PER_KIND - SKI_MIN_HUBS_PER_KIND) * clamped,
  )
  return { top: count, bottom: count }
}

/**
 * Scaled run target for a mountain scale and resolved hub counts.
 *
 * Auto mountains scale from ~6 runs to ~26 runs. Sparse manual hub setups are
 * capped by the number of hub pairs so a single top/bottom pair still gets
 * several runs without exploding into dozens of overlapping lines.
 */
export function getSkiRunTarget(
  scale: number,
  topHubCount: number,
  bottomHubCount: number,
): number {
  if (topHubCount <= 0 || bottomHubCount <= 0) {
    return 0
  }
  const clamped = clamp(scale, 0, 1)
  const baseRuns = Math.round(SKI_MIN_RUNS + (SKI_MAX_RUNS - SKI_MIN_RUNS) * clamped)
  const runsPerPair = 5 + Math.round(clamped * 4)
  const capacity = topHubCount * bottomHubCount * runsPerPair
  return Math.max(1, Math.min(baseRuns, capacity))
}

/**
 * Predict the resolved hub and run counts for UI readouts without generating
 * terrain. Mirrors the counts `applySkiSlopes` resolves for each hub mode.
 */
export function estimateSkiCounts(input: SkiCountInput): SkiLayoutCounts {
  const targets = getSkiHubTargets(input.skiMountainScale)
  let manualTop = 0
  let manualBottom = 0
  for (const hub of input.skiManualHubs) {
    if (hub.kind === 'top') {
      manualTop++
    } else {
      manualBottom++
    }
  }

  let topHubs: number
  let bottomHubs: number
  if (input.skiHubMode === 'auto') {
    topHubs = targets.top
    bottomHubs = targets.bottom
  } else if (input.skiHubMode === 'manual') {
    topHubs = manualTop
    bottomHubs = manualBottom
  } else {
    topHubs = Math.max(targets.top, manualTop)
    bottomHubs = Math.max(targets.bottom, manualBottom)
  }

  return {
    topHubs,
    bottomHubs,
    runs: getSkiRunTarget(input.skiMountainScale, topHubs, bottomHubs),
    manualTop,
    manualBottom,
  }
}

function createSampleHelpers(data: Float32Array, resolution: number) {
  const maxIndex = resolution - 1

  function sampleHeight(x: number, y: number): number {
    const fx = clamp(x, 0, 1) * maxIndex
    const fy = clamp(y, 0, 1) * maxIndex
    const x0 = Math.floor(fx)
    const y0 = Math.floor(fy)
    const x1 = x0 < maxIndex ? x0 + 1 : maxIndex
    const y1 = y0 < maxIndex ? y0 + 1 : maxIndex
    const tx = fx - x0
    const ty = fy - y0
    const row0 = y0 * resolution
    const row1 = y1 * resolution
    const top = data[row0 + x0] + (data[row0 + x1] - data[row0 + x0]) * tx
    const bottom = data[row1 + x0] + (data[row1 + x1] - data[row1 + x0]) * tx
    return top + (bottom - top) * ty
  }

  return { maxIndex, sampleHeight }
}

function resolveManualHubs(rawHubs: readonly SkiManualHub[]): SkiHub[] {
  const usedIds = new Set<string>()
  const hubs: SkiHub[] = []
  let topFallback = 1
  let bottomFallback = 1

  for (const raw of rawHubs) {
    const kind: SkiHubKind = raw.kind
    let id = raw.id.trim()
    if (id === '') {
      id = kind === 'top' ? `manual-top-${topFallback++}` : `manual-bottom-${bottomFallback++}`
    }
    if (usedIds.has(id)) {
      const base = id
      let suffix = 2
      while (usedIds.has(`${base}-${suffix}`)) {
        suffix++
      }
      id = `${base}-${suffix}`
    }
    usedIds.add(id)
    hubs.push({
      id,
      kind,
      x: clamp(raw.x, 0, 1),
      y: clamp(raw.y, 0, 1),
      source: 'manual',
    })
  }

  return hubs
}

function buildHubCandidates(
  params: TerrainParams,
  sampleHeight: (x: number, y: number) => number,
): { top: HubCandidate[]; bottom: HubCandidate[] } {
  const top: HubCandidate[] = []
  const bottom: HubCandidate[] = []
  const span = 1 - HUB_MARGIN * 2
  const islandMode = params.islandMode
  const islandBorder = params.islandBorderHeight
  const islandLandLimit = params.islandRadius * 0.95
  const bottomRingRadius = clamp(
    params.islandRadius - Math.max(0.04, params.coastalShelfWidth * 0.5 + 0.02),
    0.18,
    0.9,
  )

  for (let gy = 0; gy < HUB_CANDIDATE_GRID; gy++) {
    const y = HUB_MARGIN + (gy / (HUB_CANDIDATE_GRID - 1)) * span
    for (let gx = 0; gx < HUB_CANDIDATE_GRID; gx++) {
      const x = HUB_MARGIN + (gx / (HUB_CANDIDATE_GRID - 1)) * span
      const height = sampleHeight(x, y)
      const averageNeighbor =
        (sampleHeight(x + HUB_PROMINENCE_PROBE, y) +
          sampleHeight(x - HUB_PROMINENCE_PROBE, y) +
          sampleHeight(x, y + HUB_PROMINENCE_PROBE) +
          sampleHeight(x, y - HUB_PROMINENCE_PROBE)) /
        4
      const prominence = height - averageNeighbor

      // Peaks and ridges: high elevation plus local prominence.
      let topScore = height + 0.25 * prominence

      // Low valleys / foothills, preferring low-lying foothill terrain.
      let bottomScore = 1 - height + 0.25 * (averageNeighbor - height)

      if (islandMode) {
        const dx = x - 0.5
        const dy = y - 0.5
        const radialDistance = 2 * Math.sqrt(dx * dx + dy * dy)

        // Keep auto hubs on the island's land rather than the flat border ring.
        if (radialDistance > islandLandLimit) {
          const excess = radialDistance - islandLandLimit
          const penalty = 0.5 + excess * 6
          topScore -= penalty
          bottomScore -= penalty
        }
        const aboveBorder = height - islandBorder
        if (aboveBorder <= 1e-5) {
          // Flat border land (or a bay below the shoreline) is not a ski hub site.
          topScore -= 1.2
          bottomScore -= 1.5
        } else if (aboveBorder < 0.05) {
          // Avoid foothill hubs hugging the shoreline shelf where nearest
          // texels still belong to the pinned border ring.
          bottomScore -= (0.05 - aboveBorder) * 22
        }

        const radialBonus = Math.max(
          0,
          1 - Math.abs(radialDistance - bottomRingRadius) / 0.24,
        )
        bottomScore += radialBonus * 0.2
      }

      top.push({ x, y, height, score: topScore })
      bottom.push({ x, y, height, score: bottomScore })
    }
  }

  return { top, bottom }
}

function pickAutoHubs(
  candidates: readonly HubCandidate[],
  kind: SkiHubKind,
  count: number,
  avoid: readonly SkiHub[],
  minSeparation: number,
  random: () => number,
  nextAutoId: () => string,
): SkiHub[] {
  if (count <= 0) {
    return []
  }

  const jitter = new Float64Array(candidates.length)
  for (let i = 0; i < candidates.length; i++) {
    jitter[i] = (random() - 0.5) * 0.025
  }

  const selected: SkiHub[] = []
  const used = new Uint8Array(candidates.length)
  let separation = minSeparation
  let avoidSeparation = HUB_AVOID_SEPARATION

  for (let slot = 0; slot < count; slot++) {
    let bestIndex = -1
    let bestScore = -Infinity

    for (let attempt = 0; attempt < 12 && bestIndex < 0; attempt++) {
      for (let i = 0; i < candidates.length; i++) {
        if (used[i] === 1) {
          continue
        }
        const candidate = candidates[i]
        let blocked = false

        if (separation > 0) {
          for (const hub of selected) {
            const dx = candidate.x - hub.x
            const dy = candidate.y - hub.y
            if (dx * dx + dy * dy < separation * separation) {
              blocked = true
              break
            }
          }
        }

        if (!blocked && avoidSeparation > 0) {
          for (const hub of avoid) {
            const dx = candidate.x - hub.x
            const dy = candidate.y - hub.y
            if (dx * dx + dy * dy < avoidSeparation * avoidSeparation) {
              blocked = true
              break
            }
          }
        }

        if (blocked) {
          continue
        }

        const score = candidate.score + jitter[i]
        if (score > bestScore) {
          bestScore = score
          bestIndex = i
        }
      }

      if (bestIndex < 0) {
        separation *= 0.55
        avoidSeparation *= 0.55
        if (separation < 0.012) {
          separation = 0
        }
        if (avoidSeparation < 0.012) {
          avoidSeparation = 0
        }
      }
    }

    if (bestIndex < 0) {
      // All candidates are used; extremely unlikely with a 40x40 grid.
      break
    }

    used[bestIndex] = 1
    const candidate = candidates[bestIndex]
    selected.push({
      id: nextAutoId(),
      kind,
      x: candidate.x,
      y: candidate.y,
      source: 'auto',
    })
  }

  return selected
}

function resolveHubs(
  params: TerrainParams,
  sampleHeight: (x: number, y: number) => number,
  random: () => number,
): { topHubs: SkiHub[]; bottomHubs: SkiHub[] } {
  const targets = getSkiHubTargets(params.skiMountainScale)
  const manualHubs = params.skiHubMode === 'auto' ? [] : resolveManualHubs(params.skiManualHubs)
  const manualTop = manualHubs.filter((hub) => hub.kind === 'top')
  const manualBottom = manualHubs.filter((hub) => hub.kind === 'bottom')

  if (params.skiHubMode === 'manual') {
    return { topHubs: manualTop, bottomHubs: manualBottom }
  }

  const candidates = buildHubCandidates(params, sampleHeight)
  const minSeparation =
    HUB_MIN_SEPARATION_SMALL +
    (HUB_MIN_SEPARATION_LARGE - HUB_MIN_SEPARATION_SMALL) * clamp(params.skiMountainScale, 0, 1)

  let autoTopCount = targets.top
  let autoBottomCount = targets.bottom
  if (params.skiHubMode === 'hybrid') {
    autoTopCount = Math.max(0, targets.top - manualTop.length)
    autoBottomCount = Math.max(0, targets.bottom - manualBottom.length)
  }

  let topCounter = 1
  let bottomCounter = 1
  const nextTopId = () => `auto-top-${topCounter++}`
  const nextBottomId = () => `auto-bottom-${bottomCounter++}`

  const autoTop = pickAutoHubs(
    candidates.top,
    'top',
    autoTopCount,
    manualHubs,
    minSeparation,
    random,
    nextTopId,
  )
  const topHubs = params.skiHubMode === 'hybrid' ? [...manualTop, ...autoTop] : autoTop

  const avoidBottom: SkiHub[] = [...manualBottom, ...topHubs]
  const autoBottom = pickAutoHubs(
    candidates.bottom,
    'bottom',
    autoBottomCount,
    avoidBottom,
    minSeparation,
    random,
    nextBottomId,
  )
  const bottomHubs =
    params.skiHubMode === 'hybrid' ? [...manualBottom, ...autoBottom] : autoBottom

  return { topHubs, bottomHubs }
}

/**
 * Sample a low-pass terrain field at a normalized point.
 *
 * Output layout: `[dh/dx, dh/dy, averageNeighbor - center, smoothedHeight]`.
 * The 5-tap cross filters per-texel noise so steering reacts to broad terrain
 * features (ridge shoulders, bowls, cliffs) instead of high-frequency jitter.
 * `convexity` is positive on ridge crests / knife edges and negative in bowls.
 */
function sampleSmoothField(
  sampleHeight: (x: number, y: number) => number,
  x: number,
  y: number,
  radius: number,
  out: Float64Array,
): void {
  const center = sampleHeight(x, y)
  const east = sampleHeight(x + radius, y)
  const west = sampleHeight(x - radius, y)
  const south = sampleHeight(x, y + radius)
  const north = sampleHeight(x, y - radius)
  out[0] = (east - west) / (2 * radius)
  out[1] = (south - north) / (2 * radius)
  const average = (east + west + south + north) * 0.25
  out[2] = average - center
  out[3] = ROUTE_CENTER_WEIGHT * center + (1 - ROUTE_CENTER_WEIGHT) * average
}

/** Shortest signed angular difference from `from` to `to`, in radians. */
function angleDifference(to: number, from: number): number {
  let delta = to - from
  while (delta > Math.PI) {
    delta -= Math.PI * 2
  }
  while (delta < -Math.PI) {
    delta += Math.PI * 2
  }
  return delta
}

/**
 * Reusable coarse terrain grid used to compute a global cost-to-goal potential
 * for each bottom hub. Steering follows the negative gradient of this field so
 * routes pick the least-cost descent corridor between hubs instead of getting
 * trapped in local hollows or choosing a fall line that dead-ends in a basin.
 */
interface RoutePlanner {
  gridSize: number
  nodeCount: number
  heights: Float64Array
  slopes: Float64Array
  ridges: Float64Array
  radials: Float64Array
  rawHeights: Float64Array
  dist: Float64Array
  heapNodes: Int32Array
  heapCosts: Float64Array
}

export function createRoutePlanner(
  params: TerrainParams,
  sampleHeight: (x: number, y: number) => number,
  resolution: number,
): RoutePlanner {
  const gridSize = ROUTE_POTENTIAL_GRID
  const nodeCount = gridSize * gridSize
  const heights = new Float64Array(nodeCount)
  const slopes = new Float64Array(nodeCount)
  const ridges = new Float64Array(nodeCount)
  const radials = new Float64Array(nodeCount)
  const rawHeights = new Float64Array(nodeCount)
  const probe = Math.max(ROUTE_SAMPLE_RADIUS, 1.25 / Math.max(resolution - 1, 1))
  const field = new Float64Array(4)
  const scale = gridSize - 1

  for (let row = 0; row < gridSize; row++) {
    const y = row / scale
    for (let col = 0; col < gridSize; col++) {
      const x = col / scale
      const index = row * gridSize + col
      sampleSmoothField(sampleHeight, x, y, probe, field)
      heights[index] = field[3]
      slopes[index] = Math.sqrt(field[0] * field[0] + field[1] * field[1])
      ridges[index] = Math.max(0, field[2]) / probe
      radials[index] = 2 * Math.hypot(x - 0.5, y - 0.5)
      rawHeights[index] = sampleHeight(x, y)
    }
  }

  const heapCapacity = nodeCount * 8 + 8
  void params
  return {
    gridSize,
    nodeCount,
    heights,
    slopes,
    ridges,
    radials,
    rawHeights,
    dist: new Float64Array(nodeCount),
    heapNodes: new Int32Array(heapCapacity),
    heapCosts: new Float64Array(heapCapacity),
  }
}

/**
 * Compute the cost-to-goal potential for one bottom hub over the coarse grid.
 *
 * Edges are directional: descending along a comfortable slope is cheap, while
 * uphill climbs, cliff-steep descents, sharp ridge crests, borders, island
 * water, and steep cross-slopes add cost. Costs are always finite for
 * reachable land nodes, so a hub over a ridge stays connected via the cheapest
 * saddle. Returns a freshly allocated potential array (cost per grid node).
 */
export function computeRoutePotential(
  planner: RoutePlanner,
  params: TerrainParams,
  bottom: SkiHub,
  islandActive: boolean,
): Float64Array {
  const gridSize = planner.gridSize
  const scale = gridSize - 1
  const dist = planner.dist
  const heapNodes = planner.heapNodes
  const heapCosts = planner.heapCosts
  const heights = planner.heights
  const slopes = planner.slopes
  const ridges = planner.ridges
  const radials = planner.radials
  const rawHeights = planner.rawHeights
  dist.fill(Infinity)

  const baseSteepness = params.skiBaseSteepness
  const comfortRate = 0.9 + 2.1 * baseSteepness
  const cliffLimit = 6.8 + 1.4 * baseSteepness
  const islandSoftStart = params.islandRadius * ROUTE_ISLAND_SOFT_START_FRACTION
  const islandHardLimit = params.islandRadius * ROUTE_ISLAND_HARD_FRACTION
  const islandBorder = params.islandBorderHeight
  const applyIsland = params.islandMode
  const diagonalStep = Math.SQRT2 / scale
  const straightStep = 1 / scale

  const sourceCol = clamp(Math.round(bottom.x * scale), 0, scale)
  const sourceRow = clamp(Math.round(bottom.y * scale), 0, scale)
  const source = sourceRow * gridSize + sourceCol
  dist[source] = 0

  let heapSize = 1
  heapNodes[0] = source
  heapCosts[0] = 0

  function heapPush(node: number, cost: number): void {
    let index = heapSize++
    heapNodes[index] = node
    heapCosts[index] = cost
    while (index > 0) {
      const parent = (index - 1) >> 1
      if (heapCosts[parent] <= cost) {
        break
      }
      heapNodes[index] = heapNodes[parent]
      heapCosts[index] = heapCosts[parent]
      index = parent
    }
    heapNodes[index] = node
    heapCosts[index] = cost
  }

  function heapPop(): number {
    const top = heapNodes[0]
    heapSize--
    if (heapSize > 0) {
      const lastNode = heapNodes[heapSize]
      const lastCost = heapCosts[heapSize]
      let index = 0
      for (;;) {
        const left = index * 2 + 1
        if (left >= heapSize) {
          break
        }
        const right = left + 1
        let child = left
        if (right < heapSize && heapCosts[right] < heapCosts[left]) {
          child = right
        }
        if (heapCosts[child] >= lastCost) {
          break
        }
        heapNodes[index] = heapNodes[child]
        heapCosts[index] = heapCosts[child]
        index = child
      }
      heapNodes[index] = lastNode
      heapCosts[index] = lastCost
    }
    return top
  }

  // Relaxation must evaluate the directed cost of stepping FROM the neighbour
  // TO the popped node (the node closer to the goal).
  function edgeFactor(from: number, to: number, stepLen: number): number {
    const dh = heights[to] - heights[from]
    const grade = dh / stepLen
    let factor = 1
    if (grade > 0) {
      factor +=
        ROUTE_PLAN_UPHILL_LINEAR * grade +
        ROUTE_PLAN_UPHILL_QUADRATIC * grade * grade
    } else {
      const excess = -grade - comfortRate
      if (excess > 0) {
        factor +=
          ROUTE_PLAN_STEEP_LINEAR * excess +
          ROUTE_PLAN_STEEP_QUADRATIC * excess * excess
      }
    }
    const cliffExcess = slopes[from] - cliffLimit
    if (cliffExcess > 0) {
      factor += ROUTE_PLAN_CLIFF_WEIGHT * cliffExcess * cliffExcess
    }
    const ridge = ridges[from]
    if (ridge > 0) {
      factor += ROUTE_PLAN_RIDGE_WEIGHT * ridge
    }
    const toX = to % gridSize
    const toY = (to - toX) / gridSize
    const edgeDistance = Math.min(
      toX / scale,
      1 - toX / scale,
      toY / scale,
      1 - toY / scale,
    )
    if (edgeDistance < ROUTE_EDGE_SOFT) {
      const edgeT = (ROUTE_EDGE_SOFT - edgeDistance) / ROUTE_EDGE_SOFT
      factor += ROUTE_PLAN_EDGE_WEIGHT * edgeT * edgeT
    }
    if (applyIsland) {
      if (islandActive) {
        const radial = radials[to]
        if (radial > islandHardLimit) {
          return Infinity
        }
        const islandT = clamp(
          (radial - islandSoftStart) /
            Math.max(islandHardLimit - islandSoftStart, 1e-6),
          0,
          1,
        )
        factor += ROUTE_PLAN_ISLAND_WEIGHT * islandT * islandT
      }
      if (rawHeights[to] - islandBorder < ROUTE_WATER_DEPTH) {
        factor += ROUTE_PLAN_WATER_WEIGHT
      }
    }
    return factor
  }

  while (heapSize > 0) {
    const current = heapPop()
    const currentCost = dist[current]
    const currentRow = Math.floor(current / gridSize)
    const currentCol = current - currentRow * gridSize

    for (let dy = -1; dy <= 1; dy++) {
      const row = currentRow + dy
      if (row < 0 || row >= gridSize) {
        continue
      }
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) {
          continue
        }
        const col = currentCol + dx
        if (col < 0 || col >= gridSize) {
          continue
        }
        const neighbour = row * gridSize + col
        const stepLen = dx !== 0 && dy !== 0 ? diagonalStep : straightStep
        const factor = edgeFactor(neighbour, current, stepLen)
        if (!Number.isFinite(factor)) {
          continue
        }
        const candidate = currentCost + factor * stepLen
        if (candidate < dist[neighbour]) {
          dist[neighbour] = candidate
          heapPush(neighbour, candidate)
        }
      }
    }
  }

  // Smooth the piecewise-linear cost field so its finite-difference gradient
  // does not snap back and forth across creases between competing valleys.
  const nodeCount = gridSize * gridSize
  let current = dist.slice()
  let scratch = new Float64Array(nodeCount)
  for (let pass = 0; pass < ROUTE_POTENTIAL_SMOOTH_PASSES; pass++) {
    for (let row = 0; row < gridSize; row++) {
      for (let col = 0; col < gridSize; col++) {
        const index = row * gridSize + col
        if (!Number.isFinite(current[index])) {
          scratch[index] = current[index]
          continue
        }
        let sum = 0
        let weightSum = 0
        for (let dy = -1; dy <= 1; dy++) {
          const rs = row + dy
          if (rs < 0 || rs >= gridSize) {
            continue
          }
          const rowWeight = dy === 0 ? 2 : 1
          for (let dx = -1; dx <= 1; dx++) {
            const cs = col + dx
            if (cs < 0 || cs >= gridSize) {
              continue
            }
            const value = current[rs * gridSize + cs]
            if (!Number.isFinite(value)) {
              continue
            }
            const weight = rowWeight * (dx === 0 ? 2 : 1)
            sum += value * weight
            weightSum += weight
          }
        }
        scratch[index] = weightSum > 0 ? sum / weightSum : current[index]
      }
    }
    const swap = current
    current = scratch
    scratch = swap
  }
  return current
}

/**
 * Bilinearly sample the cost-to-goal potential at a normalized point, returning
 * NaN if any surrounding node is unreachable.
 */
function samplePotential(
  potential: Float64Array,
  gridSize: number,
  x: number,
  y: number,
): number {
  const scale = gridSize - 1
  const gx = clamp(x, 0, 1) * scale
  const gy = clamp(y, 0, 1) * scale
  let col = Math.floor(gx)
  let row = Math.floor(gy)
  if (col > scale - 1) col = scale - 1
  if (row > scale - 1) row = scale - 1
  const tx = gx - col
  const ty = gy - row
  const row0 = row * gridSize
  const row1 = row0 + gridSize
  const p00 = potential[row0 + col]
  const p10 = potential[row0 + col + 1]
  const p01 = potential[row1 + col]
  const p11 = potential[row1 + col + 1]
  if (
    !Number.isFinite(p00) ||
    !Number.isFinite(p10) ||
    !Number.isFinite(p01) ||
    !Number.isFinite(p11)
  ) {
    return Number.NaN
  }
  return (
    p00 * (1 - tx) * (1 - ty) +
    p10 * tx * (1 - ty) +
    p01 * (1 - tx) * ty +
    p11 * tx * ty
  )
}

/**
 * Sample the descent direction of the cost-to-goal potential with a wide
 * central-difference stencil across the coarse grid. The wider stencil blends
 * across the piecewise-linear creases of the grid potential so the guidance
 * heading turns smoothly instead of snapping between competing valleys.
 */
function samplePotentialDirection(
  potential: Float64Array,
  gridSize: number,
  x: number,
  y: number,
  out: Float64Array,
): boolean {
  const h = ROUTE_POTENTIAL_STENCIL / (gridSize - 1)
  const cxHigh = samplePotential(potential, gridSize, x + h, y)
  const cxLow = samplePotential(potential, gridSize, x - h, y)
  const cyHigh = samplePotential(potential, gridSize, x, y + h)
  const cyLow = samplePotential(potential, gridSize, x, y - h)
  if (
    !Number.isFinite(cxHigh) ||
    !Number.isFinite(cxLow) ||
    !Number.isFinite(cyHigh) ||
    !Number.isFinite(cyLow)
  ) {
    return false
  }
  const gx = (cxHigh - cxLow) / (2 * h)
  const gy = (cyHigh - cyLow) / (2 * h)
  const length = Math.sqrt(gx * gx + gy * gy)
  if (!(length > 1e-12)) {
    return false
  }
  out[0] = -gx / length
  out[1] = -gy / length
  return true
}

/**
 * Trace a least-cost route from a top hub to a bottom hub across the coarse
 * potential grid, returning normalized waypoints with the exact hubs as
 * endpoints. Greedy descent along the cost-to-goal potential is guaranteed to
 * terminate at the hub because every reachable node has a strictly cheaper
 * neighbour; the coarse corners are smoothed later during run construction.
 * Returns null if the hubs are not reachable on the grid.
 */
export function extractRoutePath(
  potential: Float64Array,
  gridSize: number,
  top: SkiHub,
  bottom: SkiHub,
): { xs: Float64Array; ys: Float64Array } | null {
  const scale = gridSize - 1
  const nodeCount = gridSize * gridSize
  const startCol = clamp(Math.round(top.x * scale), 0, scale)
  const startRow = clamp(Math.round(top.y * scale), 0, scale)
  const goalCol = clamp(Math.round(bottom.x * scale), 0, scale)
  const goalRow = clamp(Math.round(bottom.y * scale), 0, scale)
  let col = startCol
  let row = startRow
  const xs = new Float64Array(nodeCount + 2)
  const ys = new Float64Array(nodeCount + 2)
  let count = 0
  xs[count] = top.x
  ys[count] = top.y
  count++
  const visited = new Uint8Array(nodeCount)
  for (let guard = 0; guard < nodeCount * 2; guard++) {
    const index = row * gridSize + col
    if (visited[index]) {
      return null
    }
    visited[index] = 1
    if (col === goalCol && row === goalRow) {
      break
    }
    const currentCost = potential[index]
    if (!Number.isFinite(currentCost)) {
      return null
    }
    let bestCost = currentCost
    let bestCol = col
    let bestRow = row
    let bestTie = Infinity
    for (let dy = -1; dy <= 1; dy++) {
      const nextRow = row + dy
      if (nextRow < 0 || nextRow >= gridSize) {
        continue
      }
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) {
          continue
        }
        const nextCol = col + dx
        if (nextCol < 0 || nextCol >= gridSize) {
          continue
        }
        const nextIndex = nextRow * gridSize + nextCol
        const cost = potential[nextIndex]
        if (!Number.isFinite(cost)) {
          continue
        }
        // Prefer the cheapest neighbour; break near-ties toward the hub so
        // flat saddles still produce a direct, tidy trace.
        const tie =
          Math.hypot(goalCol - nextCol, goalRow - nextRow) * 1e-6
        if (cost + tie < bestCost + bestTie - 1e-12) {
          bestCost = cost
          bestCol = nextCol
          bestRow = nextRow
          bestTie = tie
        }
      }
    }
    if (bestCol === col && bestRow === row) {
      return null
    }
    col = bestCol
    row = bestRow
    xs[count] = col / scale
    ys[count] = row / scale
    count++
  }
  xs[count] = bottom.x
  ys[count] = bottom.y
  count++
  return { xs: xs.slice(0, count), ys: ys.slice(0, count) }
}

/**
 * Build a terrain-aware downhill run centerline from a top hub to a bottom hub.
 *
 * A smoothed flow field combines the local downhill gradient, attraction to the
 * bottom hub, and a contour/traverse bias driven by `skiWinding` and seeded
 * per-run waves. At each step a narrow fan of headings around that flow is
 * scored using the smoothed terrain: uphill climbs, cliff-steep descents, and
 * knife-edge ridge crests are penalised, while hub progress and heading
 * continuity are rewarded. Runs therefore follow fall lines on gentle terrain,
 * traverse or switchback across steep faces, and keep clean convergence zones
 * at both hubs. If a route stalls in a bowl or saddle, a gradual escape ramp
 * relaxes the uphill/cliff penalties so it can still reach the bottom hub.
 * The raw steering polyline is corner-smoothed and arc-length resampled to
 * `PATH_POINT_COUNT` points with exact hub endpoints.
 */
function buildRunPath(
  top: SkiHub,
  bottom: SkiHub,
  params: TerrainParams,
  random: () => number,
  permutation: Uint8Array,
  laneIndex: number,
  sampleHeight: (x: number, y: number) => number,
  resolution: number,
  potential: Float64Array | null,
): { xs: Float64Array; ys: Float64Array } {
  const xs = new Float64Array(PATH_POINT_COUNT)
  const ys = new Float64Array(PATH_POINT_COUNT)
  const dxGoal = bottom.x - top.x
  const dyGoal = bottom.y - top.y
  const straightLength = Math.sqrt(dxGoal * dxGoal + dyGoal * dyGoal)

  if (straightLength < 1e-6) {
    for (let i = 0; i < PATH_POINT_COUNT; i++) {
      xs[i] = top.x
      ys[i] = top.y
    }
    return { xs, ys }
  }

  const winding = params.skiWinding
  const baseSteepness = params.skiBaseSteepness
  const dirGoalX = dxGoal / straightLength
  const dirGoalY = dyGoal / straightLength

  const hTop = sampleHeight(top.x, top.y)
  const hBottom = sampleHeight(bottom.x, bottom.y)
  const overallDrop = Math.max(0, hTop - hBottom)
  const averageGrade = overallDrop / Math.max(straightLength, 0.05)
  const overallSteep = smoothstep01(clamp((averageGrade - 0.6) / 5.5, 0, 1))

  // Seeded per-run traits. The draw count is fixed so runs sharing hubs stay
  // deterministic and diversified; alternating the base lane side by run index
  // spreads sibling runs across both sides of the fall line.
  const phase = random() * Math.PI * 2
  const laneFlip = random() < 0.36 ? -1 : 1
  const laneSign = (laneIndex % 2 === 0 ? 1 : -1) * laneFlip
  const waveJitter = 0.82 + random() * 0.36
  const waveCycles = 0.9 + random() * 0.45 + winding * (1.25 + 0.35 * overallSteep)
  const noiseOffsetX = random() * LATTICE_PERIOD
  const noiseOffsetY = random() * LATTICE_PERIOD
  const progressJitter = 0.95 + random() * 0.1

  const stepLen = clamp(straightLength / 52, ROUTE_MIN_STEP, ROUTE_STEP)
  const probe = Math.max(ROUTE_SAMPLE_RADIUS, 1.25 / Math.max(resolution - 1, 1))
  const startLink = clamp(
    straightLength * ROUTE_START_LINK_FRACTION,
    ROUTE_START_LINK_MIN,
    ROUTE_START_LINK_MAX,
  )
  const endLink = clamp(
    straightLength * ROUTE_END_LINK_FRACTION,
    ROUTE_END_LINK_MIN,
    ROUTE_END_LINK_MAX,
  )
  const estimatedPathLength =
    Math.max(straightLength, 0.05) * (1 + winding * (0.68 + 0.55 * overallSteep))
  const comfortRate = 0.9 + 2.1 * baseSteepness
  const cliffLimit = 6.8 + 1.4 * baseSteepness
  const stopDistance = Math.max(
    stepLen * ROUTE_GOAL_STOP_FACTOR,
    ROUTE_MIN_STOP_DISTANCE,
  )

  // Island containment only applies when both hubs already sit on island
  // land; manual hubs placed outside the island are left unconstrained.
  const islandConstrained =
    params.islandMode &&
    2 * Math.hypot(top.x - 0.5, top.y - 0.5) <= params.islandRadius + 0.012 &&
    2 * Math.hypot(bottom.x - 0.5, bottom.y - 0.5) <= params.islandRadius + 0.012
  const islandSoftStart = params.islandRadius * ROUTE_ISLAND_SOFT_START_FRACTION
  const islandPushEnd = params.islandRadius * ROUTE_ISLAND_PUSH_FRACTION
  const islandHardLimit = params.islandRadius * ROUTE_ISLAND_HARD_FRACTION
  const islandBorder = params.islandBorderHeight

  const plannedSteps = Math.max(
    24,
    Math.ceil(
      Math.max(estimatedPathLength * 1.9, straightLength * 2.4) / stepLen,
    ),
  )
  const lateEscapeStart = Math.ceil(plannedSteps * ROUTE_ESCAPE_LATE_FRACTION)
  const lateEscapeWindow = Math.max(12, Math.ceil(plannedSteps * ROUTE_ESCAPE_LATE_WINDOW))
  const maxSteps =
    plannedSteps + Math.ceil((straightLength * 1.7) / stepLen) + 180

  const rawX = new Float64Array(maxSteps + 4)
  const rawY = new Float64Array(maxSteps + 4)
  rawX[0] = top.x
  rawY[0] = top.y
  let rawCount = 1

  const fieldNow = new Float64Array(4)
  const fieldNext = new Float64Array(4)
  const potentialDir = new Float64Array(2)

  let x = top.x
  let y = top.y
  let travelled = 0
  let headingAngle = Math.atan2(dirGoalY, dirGoalX)
  let hasHeading = false
  let bestRemaining = straightLength
  let distanceSinceProgress = 0
  let progressStreak = 0
  let escape = 0

  for (let stepIndex = 0; stepIndex < maxSteps; stepIndex++) {
    const toGoalX = bottom.x - x
    const toGoalY = bottom.y - y
    const remaining = Math.sqrt(toGoalX * toGoalX + toGoalY * toGoalY)
    if (remaining <= stopDistance) {
      break
    }

    // Track progress toward the hub by travelled distance rather than per-step
    // straight-line progress, so legitimate contour traverses do not count as
    // stalls. If real distance passes without getting closer to the hub, relax
    // uphill/steep penalties; once sustained progress resumes, ease them back.
    if (remaining < bestRemaining - stepLen * 0.15) {
      bestRemaining = remaining
      distanceSinceProgress = 0
      progressStreak++
      if (progressStreak >= ROUTE_ESCAPE_RECOVERY_STREAK && escape > 0) {
        escape = Math.max(0, escape - ROUTE_ESCAPE_RECOVERY_RATE)
      }
    } else {
      distanceSinceProgress += stepLen
      progressStreak = 0
    }
    const stallEscape = smoothstep01(
      clamp(
        (distanceSinceProgress - ROUTE_ESCAPE_STALL_DISTANCE) /
          ROUTE_ESCAPE_STALL_WINDOW,
        0,
        1,
      ),
    )
    const lateEscape = smoothstep01(
      clamp((stepIndex - lateEscapeStart) / lateEscapeWindow, 0, 1),
    )
    if (stallEscape > escape) escape = stallEscape
    if (lateEscape > escape) escape = lateEscape

    const startLinkT = 1 - smoothstep01(clamp(travelled / startLink, 0, 1))
    const endLinkT = 1 - smoothstep01(clamp(remaining / endLink, 0, 1))
    const wanderFade =
      (1 - 0.9 * startLinkT) * (1 - 0.88 * endLinkT) * (1 - 0.93 * escape)

    sampleSmoothField(sampleHeight, x, y, probe, fieldNow)
    const hNow = fieldNow[3]
    const slopeNow = Math.sqrt(fieldNow[0] * fieldNow[0] + fieldNow[1] * fieldNow[1])
    let downX = dirGoalX
    let downY = dirGoalY
    if (slopeNow > 1e-6) {
      downX = -fieldNow[0] / slopeNow
      downY = -fieldNow[1] / slopeNow
    }
    const contourX = -downY
    const contourY = downX

    const steepFactor = smoothstep01(clamp((slopeNow - 1.2) / 8, 0, 1))
    const steepAvoid = smoothstep01(
      clamp(
        (slopeNow - comfortRate * 0.85) /
          Math.max(cliffLimit - comfortRate * 0.85, 0.5),
        0,
        1,
      ),
    )

    // Contour/traverse signal: winding drives alternating S-curves and
    // switchbacks; even at winding = 0, steep faces bias runs across the slope
    // and sibling runs offset to either lane side.
    const progress = travelled / Math.max(estimatedPathLength, 1e-4)
    const organic = gradientNoise2D(
      progress * 5.2 * progressJitter + noiseOffsetX,
      phase * 0.37 + noiseOffsetY,
      permutation,
    )
    const oscillation =
      Math.sin(Math.PI * 2 * waveCycles * progress + phase) +
      ROUTE_ORGANIC_AMPLITUDE * organic
    const laneBias =
      ROUTE_TRAVERSE_MIN +
      ROUTE_LANE_BIAS_WINDING * winding +
      ROUTE_LANE_BIAS * steepAvoid * (0.55 + 0.45 * steepFactor)
    const traverseAmount =
      clamp(
        winding * (0.5 + 0.65 * steepFactor) * oscillation * waveJitter +
          laneSign * laneBias,
        -1.35,
        1.35,
      ) * wanderFade

    // Global aim: follow the negative gradient of the cost-to-goal potential
    // (which routes around basins, cliffs, water, and steep faces), blending
    // into the exact hub direction inside the final link zone.
    let goalX = toGoalX / remaining
    let goalY = toGoalY / remaining
    let usingPotential = false
    if (potential !== null && endLinkT < 0.999) {
      if (
        samplePotentialDirection(
          potential,
          ROUTE_POTENTIAL_GRID,
          x,
          y,
          potentialDir,
        )
      ) {
        usingPotential = true
        const potentialX = potentialDir[0]
        const potentialY = potentialDir[1]
        const blend = smoothstep01(clamp(endLinkT, 0, 1))
        goalX = potentialX * (1 - blend) + goalX * blend
        goalY = potentialY * (1 - blend) + goalY * blend
        const aimLength = Math.sqrt(goalX * goalX + goalY * goalY)
        if (aimLength > 1e-9) {
          goalX /= aimLength
          goalY /= aimLength
        } else {
          goalX = potentialX
          goalY = potentialY
        }
      }
    }

    // When the least-cost global route itself climbs out of a hollow or over a
    // saddle, soften the local uphill penalty along the necessary direction so
    // the walk can follow it without fighting the terrain filter.
    let necessaryUphill = 0
    if (usingPotential && slopeNow > 0.25) {
      const aimUphill =
        (goalX * fieldNow[0] + goalY * fieldNow[1]) / slopeNow
      if (aimUphill > 0) {
        necessaryUphill = smoothstep01(clamp(aimUphill / 0.4, 0, 1))
      }
    }

    // Soft inward push near terrain borders keeps runs away from x/y = 0..1.
    let pushX = 0
    let pushY = 0
    if (x < ROUTE_EDGE_SOFT) {
      const t = (ROUTE_EDGE_SOFT - x) / ROUTE_EDGE_SOFT
      pushX += ROUTE_EDGE_FLOW_PUSH * t * t
    } else if (x > 1 - ROUTE_EDGE_SOFT) {
      const t = (x - (1 - ROUTE_EDGE_SOFT)) / ROUTE_EDGE_SOFT
      pushX -= ROUTE_EDGE_FLOW_PUSH * t * t
    }
    if (y < ROUTE_EDGE_SOFT) {
      const t = (ROUTE_EDGE_SOFT - y) / ROUTE_EDGE_SOFT
      pushY += ROUTE_EDGE_FLOW_PUSH * t * t
    } else if (y > 1 - ROUTE_EDGE_SOFT) {
      const t = (y - (1 - ROUTE_EDGE_SOFT)) / ROUTE_EDGE_SOFT
      pushY -= ROUTE_EDGE_FLOW_PUSH * t * t
    }
    let currentRadial = 0
    if (islandConstrained) {
      const centerX = 0.5 - x
      const centerY = 0.5 - y
      const centerDistance = Math.sqrt(centerX * centerX + centerY * centerY)
      currentRadial = 2 * centerDistance
      if (currentRadial > islandSoftStart && centerDistance > 1e-9) {
        const t = Math.min(
          (currentRadial - islandSoftStart) /
            Math.max(islandPushEnd - islandSoftStart, 1e-6),
          1.35,
        )
        const strength =
          ROUTE_EDGE_FLOW_PUSH * ROUTE_ISLAND_PUSH_BOOST * t * t
        pushX += (centerX / centerDistance) * strength
        pushY += (centerY / centerDistance) * strength
      }
    }

    const goalWeight =
      (ROUTE_GOAL_WEIGHT + ROUTE_GOAL_WEIGHT * ROUTE_END_LINK_GOAL_BOOST * endLinkT) *
      (1 + 1.8 * escape)
    const downhillWeight = ROUTE_DOWNHILL_WEIGHT * (1 - 0.92 * escape)
    const primaryX = downX * downhillWeight + goalX * goalWeight + pushX
    const primaryY = downY * downhillWeight + goalY * goalWeight + pushY
    const primaryLength = Math.sqrt(primaryX * primaryX + primaryY * primaryY)
    // Blend contouring relative to the primary flow strength so winding bends
    // the route into S-curves and steep faces traverse sideways, without ever
    // rotating the base heading backwards into a loop.
    const contourScale =
      ROUTE_CONTOUR_STRENGTH * (0.8 + 0.35 * winding)
    const contourBend =
      clamp(traverseAmount, -1.35, 1.35) * contourScale * primaryLength
    const flowX = primaryX + contourX * contourBend
    const flowY = primaryY + contourY * contourBend
    const flowLength = Math.sqrt(flowX * flowX + flowY * flowY)
    let baseAngle = headingAngle
    if (flowLength > 1e-9) {
      baseAngle = Math.atan2(flowY, flowX)
    } else if (!hasHeading) {
      baseAngle = Math.atan2(dirGoalY, dirGoalX)
    }

    const uphillScale =
      (1 - 0.97 * escape) *
      (1 - 0.93 * endLinkT) *
      (1 - ROUTE_NECESSARY_UPHILL_RELIEF * necessaryUphill)
    const steepScale = (1 - 0.95 * escape) * (1 - 0.88 * endLinkT)
    const cliffScale = (1 - 0.82 * escape) * (1 - 0.7 * endLinkT)
    const ridgeScale = (1 - 0.86 * escape) * (1 - 0.78 * endLinkT)
    const goalCostWeight = ROUTE_GOAL_PROGRESS_WEIGHT * (1 + 3.1 * endLinkT)

    let bestCost = Infinity
    let bestX = x
    let bestY = y
    let bestAngle = baseAngle
    let found = false

    for (let k = 0; k < ROUTE_CANDIDATE_COUNT; k++) {
      const fanT = (k / (ROUTE_CANDIDATE_COUNT - 1)) * 2 - 1
      const angle = baseAngle + fanT * ROUTE_FAN_HALF_ANGLE
      const dirX = Math.cos(angle)
      const dirY = Math.sin(angle)
      const nextX = x + dirX * stepLen
      const nextY = y + dirY * stepLen
      if (
        nextX < ROUTE_BOUND_MARGIN ||
        nextX > 1 - ROUTE_BOUND_MARGIN ||
        nextY < ROUTE_BOUND_MARGIN ||
        nextY > 1 - ROUTE_BOUND_MARGIN
      ) {
        continue
      }
      let nextRadial = 0
      if (islandConstrained) {
        nextRadial = 2 * Math.hypot(nextX - 0.5, nextY - 0.5)
        // Never step further outward past the island footprint.
        if (nextRadial > islandHardLimit && nextRadial > currentRadial) {
          continue
        }
      }

      sampleSmoothField(sampleHeight, nextX, nextY, probe, fieldNext)
      const hNext = fieldNext[3]
      const slopeRate = (hNext - hNow) / stepLen
      const uphillRate = slopeRate > 0 ? slopeRate : 0
      const downhillRate = slopeRate < 0 ? -slopeRate : 0
      const slopeNext = Math.sqrt(
        fieldNext[0] * fieldNext[0] + fieldNext[1] * fieldNext[1],
      )
      const ridgeCrest = Math.max(0, fieldNext[2]) / probe
      const nextGoalX = bottom.x - nextX
      const nextGoalY = bottom.y - nextY
      const nextRemaining = Math.sqrt(
        nextGoalX * nextGoalX + nextGoalY * nextGoalY,
      )
      const progressMetric = (remaining - nextRemaining) / stepLen
      const nextEndLink =
        1 - smoothstep01(clamp(nextRemaining / endLink, 0, 1))

      let cost =
        goalCostWeight *
        (1 + ROUTE_END_LINK_GOAL_BOOST * nextEndLink) *
        (1 - progressMetric)

      // Stay close to the smooth flow field so terrain penalties deflect the
      // heading gradually without letting the walk chatter between candidates.
      const flowDeviation = angleDifference(angle, baseAngle)
      cost += ROUTE_FLOW_WEIGHT * flowDeviation * flowDeviation
      if (hasHeading) {
        const turn = angleDifference(angle, headingAngle)
        cost += ROUTE_TURN_WEIGHT * turn * turn
      }

      // Penalise uphill climbs; on constrained terrain (link zones, escape)
      // this fades so hubs remain reachable over higher ground.
      if (uphillRate > 0) {
        cost +=
          (ROUTE_UPHILL_LINEAR * uphillRate +
            ROUTE_UPHILL_QUADRATIC * uphillRate * uphillRate) *
          uphillScale
      }
      // Penalise overly steep fall-line drops so steep faces encourage a
      // traverse instead of plunging straight down a cliff.
      const steepExcess = downhillRate - comfortRate
      if (steepExcess > 0) {
        cost +=
          (ROUTE_STEEP_LINEAR * steepExcess +
            ROUTE_STEEP_QUADRATIC * steepExcess * steepExcess) *
          steepScale
      }
      // Penalise extreme cliff gradients and sharp ridge crests locally.
      const cliffExcess = slopeNext - cliffLimit
      if (cliffExcess > 0) {
        cost += ROUTE_CLIFF_WEIGHT * cliffExcess * cliffExcess * cliffScale
      }
      if (ridgeCrest > 0) {
        cost += ROUTE_RIDGE_WEIGHT * ridgeCrest * ridgeScale
      }

      const edgeDistance = Math.min(nextX, 1 - nextX, nextY, 1 - nextY)
      if (edgeDistance < ROUTE_EDGE_SOFT) {
        const edgeT = (ROUTE_EDGE_SOFT - edgeDistance) / ROUTE_EDGE_SOFT
        cost += ROUTE_EDGE_COST * edgeT * edgeT
      }
      if (islandConstrained) {
        const islandT = clamp(
          (nextRadial - islandSoftStart) /
            Math.max(islandHardLimit - islandSoftStart, 1e-6),
          0,
          1,
        )
        cost += ROUTE_ISLAND_COST * islandT * islandT
      }
      if (params.islandMode) {
        // Flat border land / shoreline bays (exact border height) get a strong
        // penalty, softened only right next to a hub so flat-land manual hubs
        // can still be reached.
        const rawNext = sampleHeight(nextX, nextY)
        const aboveBorder = rawNext - islandBorder
        if (aboveBorder < ROUTE_WATER_DEPTH) {
          const water = 1 - clamp(aboveBorder / ROUTE_WATER_DEPTH, 0, 1)
          cost += ROUTE_WATER_COST * water * (1 - 0.5 * nextEndLink)
        }
      }

      if (cost < bestCost) {
        bestCost = cost
        bestX = nextX
        bestY = nextY
        bestAngle = angle
        found = true
      }
    }

    if (!found) {
      break
    }

    x = bestX
    y = bestY
    headingAngle = bestAngle
    hasHeading = true
    travelled += stepLen
    rawX[rawCount] = x
    rawY[rawCount] = y
    rawCount++
  }

  if (
    rawCount === 0 ||
    rawX[rawCount - 1] !== bottom.x ||
    rawY[rawCount - 1] !== bottom.y
  ) {
    rawX[rawCount] = bottom.x
    rawY[rawCount] = bottom.y
    rawCount++
  }

  // Relax the steering polyline corners (endpoints fixed) so the final path
  // flows smoothly around switchbacks before arc-length resampling.
  let srcX = rawX
  let srcY = rawY
  let dstX = new Float64Array(rawCount)
  let dstY = new Float64Array(rawCount)
  for (let pass = 0; pass < ROUTE_SMOOTH_PASSES; pass++) {
    dstX[0] = srcX[0]
    dstY[0] = srcY[0]
    for (let i = 1; i < rawCount - 1; i++) {
      dstX[i] = srcX[i - 1] * 0.25 + srcX[i] * 0.5 + srcX[i + 1] * 0.25
      dstY[i] = srcY[i - 1] * 0.25 + srcY[i] * 0.5 + srcY[i + 1] * 0.25
    }
    dstX[rawCount - 1] = srcX[rawCount - 1]
    dstY[rawCount - 1] = srcY[rawCount - 1]
    const swapX = srcX
    const swapY = srcY
    srcX = dstX
    srcY = dstY
    dstX = swapX
    dstY = swapY
  }

  // Arc-length resample to the canonical overlay/carving point count.
  const cumulative = new Float64Array(rawCount)
  for (let i = 1; i < rawCount; i++) {
    const stepX = srcX[i] - srcX[i - 1]
    const stepY = srcY[i] - srcY[i - 1]
    cumulative[i] = cumulative[i - 1] + Math.sqrt(stepX * stepX + stepY * stepY)
  }
  const totalLength = cumulative[rawCount - 1]
  if (totalLength <= 1e-9) {
    for (let i = 0; i < PATH_POINT_COUNT; i++) {
      const s = i / (PATH_POINT_COUNT - 1)
      xs[i] = top.x + dxGoal * s
      ys[i] = top.y + dyGoal * s
    }
    return { xs, ys }
  }

  let segment = 1
  for (let i = 0; i < PATH_POINT_COUNT; i++) {
    if (i === 0) {
      xs[i] = top.x
      ys[i] = top.y
      continue
    }
    if (i === PATH_POINT_COUNT - 1) {
      xs[i] = bottom.x
      ys[i] = bottom.y
      continue
    }
    const targetDistance = (totalLength * i) / (PATH_POINT_COUNT - 1)
    while (segment < rawCount - 1 && cumulative[segment] < targetDistance) {
      segment++
    }
    const previousDistance = cumulative[segment - 1]
    const segmentLength = cumulative[segment] - previousDistance
    const t =
      segmentLength > 1e-12
        ? clamp((targetDistance - previousDistance) / segmentLength, 0, 1)
        : 0
    const xSample = srcX[segment - 1] + (srcX[segment] - srcX[segment - 1]) * t
    const ySample = srcY[segment - 1] + (srcY[segment] - srcY[segment - 1]) * t
    xs[i] = clamp(xSample, 0, 1)
    ys[i] = clamp(ySample, 0, 1)
  }

  return { xs, ys }
}

function polylineLength(xs: Float64Array, ys: Float64Array): number {
  let total = 0
  for (let i = 1; i < xs.length; i++) {
    const dx = xs[i] - xs[i - 1]
    const dy = ys[i] - ys[i - 1]
    total += Math.sqrt(dx * dx + dy * dy)
  }
  return total
}

/** Moving-average smoothing in place, optionally holding both endpoints fixed. */
function smoothSeries(
  values: Float64Array,
  passes: number,
  preserveEnds: boolean,
  scratch: Float64Array,
): void {
  const count = values.length
  if (count < 3 || passes <= 0) {
    return
  }
  for (let pass = 0; pass < passes; pass++) {
    scratch[0] = values[0]
    scratch[count - 1] = values[count - 1]
    const first = preserveEnds ? 1 : 0
    const last = preserveEnds ? count - 2 : count - 1
    for (let i = first; i <= last; i++) {
      const prev = i > 0 ? values[i - 1] : values[i]
      const next = i < count - 1 ? values[i + 1] : values[i]
      scratch[i] = prev * 0.25 + values[i] * 0.5 + next * 0.25
    }
    values.set(scratch)
  }
}

/**
 * Compute a smooth, monotonically graded target height profile and bank
 * heights along a run centerline.
 *
 * The target profile blends a gamma-shaped descent rate (from per-run
 * steepness / variation) with the broad natural descent rate of the mountain
 * along the path, integrates that rate to guarantee a monotonic top-to-bottom
 * drop, then blends toward the path height by `gradeMix` (controlled by carve
 * depth) and subtracts a smooth cut scaled by curvature, contour crossing, and
 * side-slope steepness. Curvature / contour / target series are relaxed along
 * the path so carving produces a continuous bench rather than per-point steps.
 */
function computeRunCarveMetadata(
  xs: Float64Array,
  ys: Float64Array,
  params: TerrainParams,
  steepness: number,
  gamma: number,
  sampleHeight: (x: number, y: number) => number,
  resolution: number,
): { targets: Float64Array; bankHeights: Float64Array } {
  const count = xs.length
  const targets = new Float64Array(count)
  const bankHeights = new Float64Array(count)
  const natural = new Float64Array(count)
  const naturalSmooth = new Float64Array(count)
  const arc = new Float64Array(count)
  const s = new Float64Array(count)
  const curvature = new Float64Array(count)
  const contour = new Float64Array(count)
  const sideSlope = new Float64Array(count)
  const effectiveDepth = new Float64Array(count)

  for (let i = 0; i < count; i++) {
    natural[i] = sampleHeight(xs[i], ys[i])
    if (i > 0) {
      const stepX = xs[i] - xs[i - 1]
      const stepY = ys[i] - ys[i - 1]
      arc[i] = arc[i - 1] + Math.sqrt(stepX * stepX + stepY * stepY)
    }
  }
  const totalArc = arc[count - 1]
  for (let i = 0; i < count; i++) {
    s[i] = totalArc > 1e-9 ? arc[i] / totalArc : i / (count - 1)
  }
  naturalSmooth.set(natural)
  const scratch = new Float64Array(count)
  smoothSeries(naturalSmooth, 3, true, scratch)

  const hTop = natural[0]
  const hBottom = natural[count - 1]
  const drop = Math.max(0, hTop - hBottom)
  const depth = params.skiCarveDepth
  const steepNorm = clamp((steepness - 0.1) / 2.4, 0, 1)
  const probe = Math.max(MIN_GRADIENT_PROBE, 1.2 / (resolution - 1))

  for (let i = 0; i < count; i++) {
    const x = xs[i]
    const y = ys[i]

    // Heading tangent (central difference, one-sided at endpoints).
    const prev = i > 0 ? i - 1 : i
    const next = i < count - 1 ? i + 1 : i
    let tx = xs[next] - xs[prev]
    let ty = ys[next] - ys[prev]
    const tangentLength = Math.sqrt(tx * tx + ty * ty)
    if (tangentLength > 1e-9) {
      tx /= tangentLength
      ty /= tangentLength
    } else {
      tx = 0
      ty = 1
    }

    // Curvature from heading change between incoming and outgoing segments.
    let curvFactor = 0
    if (i > 0 && i < count - 1) {
      const ax = x - xs[i - 1]
      const ay = y - ys[i - 1]
      const bx = xs[i + 1] - x
      const by = ys[i + 1] - y
      const lenA = Math.sqrt(ax * ax + ay * ay)
      const lenB = Math.sqrt(bx * bx + by * by)
      if (lenA > 1e-9 && lenB > 1e-9) {
        const dot = clamp((ax * bx + ay * by) / (lenA * lenB), -1, 1)
        const turn = Math.acos(dot)
        const averageStep = 0.5 * (lenA + lenB)
        curvFactor = clamp(
          turn / Math.max(averageStep, 1e-4) / CURVATURE_REFERENCE,
          0,
          1,
        )
      }
    }

    // Natural terrain gradient (low-pass over a probe radius so per-texel
    // noise does not thrash curvature/contour boost along the run).
    const gx =
      (sampleHeight(x + probe, y) - sampleHeight(x - probe, y)) / (2 * probe)
    const gy =
      (sampleHeight(x, y + probe) - sampleHeight(x, y - probe)) / (2 * probe)
    const slopeMagnitude = Math.sqrt(gx * gx + gy * gy)
    const crossProduct = Math.abs(tx * gy - ty * gx)
    const contourAlignValue = crossProduct / (slopeMagnitude + 0.05)
    const slopeFactor = clamp(slopeMagnitude * 0.55, 0, 1)
    curvature[i] = curvFactor
    contour[i] = clamp(contourAlignValue * slopeFactor, 0, 1)
    sideSlope[i] = slopeFactor
  }

  // Relax the derived factors along the path so the corridor width/depth
  // changes gradually through bends and across steep side slopes.
  smoothSeries(curvature, 2, true, scratch)
  smoothSeries(contour, 2, true, scratch)
  smoothSeries(sideSlope, 2, true, scratch)

  for (let i = 0; i < count; i++) {
    // Curves, contour crossings, and steeper side slopes all carve deeper.
    effectiveDepth[i] =
      depth *
      (1 + 0.72 * curvature[i] + 0.85 * contour[i] + 0.25 * sideSlope[i])
  }
  smoothSeries(effectiveDepth, 2, true, scratch)

  // Smooth monotonic elevation profile: mix the power-law descent rate chosen
  // by per-run steepness/variation with the mountain's own descent rate along
  // the path, then integrate and normalise to the exact hub height drop.
  const rate = new Float64Array(count)
  const profile = new Float64Array(count)
  if (drop > 1e-7) {
    for (let i = 0; i < count; i++) {
      const rampRate = gamma * Math.pow(Math.max(s[i], 0.02), gamma - 1)
      const lo = i > 0 ? i - 1 : i
      const hi = i < count - 1 ? i + 1 : i
      const span = s[hi] - s[lo]
      const terrainRate =
        span > 1e-9
          ? Math.max(0, -(naturalSmooth[hi] - naturalSmooth[lo]) / span)
          : 0
      const clampedTerrainRate = Math.min(terrainRate, drop * 4.5)
      rate[i] = 0.45 * clampedTerrainRate + 0.55 * drop * rampRate
    }
    smoothSeries(rate, 2, true, scratch)
    let cumulative = 0
    profile[0] = hTop
    for (let i = 1; i < count; i++) {
      const span = s[i] - s[i - 1]
      cumulative += 0.5 * (rate[i - 1] + rate[i]) * span
      profile[i] = cumulative
    }
    const total = cumulative
    for (let i = 0; i < count; i++) {
      profile[i] =
        total > 1e-12
          ? hTop - drop * (profile[i] / total)
          : hTop - drop * s[i]
    }
    profile[0] = hTop
    profile[count - 1] = hBottom
  } else {
    for (let i = 0; i < count; i++) {
      profile[i] = hTop + (hBottom - hTop) * s[i]
    }
  }

  for (let i = 0; i < count; i++) {
    const gradeMix = Math.min(0.9, 0.16 + 0.6 * effectiveDepth[i])
    const cut =
      effectiveDepth[i] *
      (0.02 + 0.016 * steepNorm) *
      (1 + 0.12 * (curvature[i] + contour[i] + 0.5 * sideSlope[i]))
    targets[i] =
      naturalSmooth[i] + (profile[i] - naturalSmooth[i]) * gradeMix - cut
    bankHeights[i] =
      effectiveDepth[i] *
      (0.014 + 0.007 * (curvature[i] + contour[i] + 0.5 * sideSlope[i]))
  }
  // Final relaxation removes residual kinks where terrain roughness and the
  // graded profile meet, keeping the corridor free of saw-tooth steps.
  smoothSeries(targets, 2, true, scratch)
  smoothSeries(bankHeights, 2, true, scratch)
  for (let i = 0; i < count; i++) {
    targets[i] = clamp(targets[i], 0, 1)
    if (bankHeights[i] < 0) {
      bankHeights[i] = 0
    }
  }

  return { targets, bankHeights }
}

/**
 * Rasterize one run corridor into the height buffer.
 *
 * Each polyline segment is scan-converted as a capsule strip: for every grid
 * row in the strip, the horizontal column span is derived analytically from
 * the projection and perpendicular-distance inequalities, so only corridor
 * cells are touched. End caps and sharp bends rasterize disks. Every cell
 * keeps the strongest influence in a reusable packed scratch grid tagged with
 * the current run stamp; stale entries from earlier runs are ignored, so the
 * scratch grid never needs clearing. Deltas apply once per touched cell at
 * the end of the run.
 */
function carveRun(
  data: Float32Array,
  resolution: number,
  params: TerrainParams,
  xs: Float64Array,
  ys: Float64Array,
  targets: Float64Array,
  bankHeights: Float64Array,
  scratch: CarveScratch,
  runStamp: number,
): void {
  if (params.skiCarveDepth <= 0 || resolution < 3) {
    return
  }

  const maxIndex = resolution - 1
  const halfWidthPx = params.skiRunWidth * 0.5 * maxIndex
  const outerRadiusPx = halfWidthPx * BANK_OUTER_END
  if (outerRadiusPx <= 0) {
    return
  }

  const outerRadiusSq = outerRadiusPx * outerRadiusPx
  const invHalfWidthPx = 1 / halfWidthPx
  const minInterior = 1
  const maxInterior = maxIndex - 1
  const islandBorderStored = params.islandMode ? Math.fround(params.islandBorderHeight) : NaN
  const skipIslandBorder = params.islandMode

  const best = scratch.best
  let touched = scratch.touched
  let nextValues = scratch.nextValues
  let touchedCount = 0
  const pisteTable = RADIAL_PROFILE.piste
  const bankTable = RADIAL_PROFILE.bank
  const priorityTable = RADIAL_PROFILE.priorityQuant

  function writeCell(
    row: number,
    col: number,
    distSq: number,
    target: number,
    bankHeight: number,
  ): void {
    if (distSq > outerRadiusSq) {
      return
    }
    const q = Math.sqrt(distSq) * invHalfWidthPx
    let tableIndex = (q * RADIAL_TABLE_INDEX_SCALE) | 0
    if (tableIndex >= RADIAL_TABLE_SIZE) {
      tableIndex = RADIAL_TABLE_SIZE - 1
    }
    const priorityQuant = priorityTable[tableIndex]
    if (priorityQuant <= 0) {
      return
    }

    const gridIndex = row * resolution + col
    const existing = best[gridIndex]
    const existingStamp = existing >>> STAMP_SHIFT
    if (
      existingStamp === runStamp &&
      priorityQuant <= ((existing >>> PRIORITY_SHIFT) & PRIORITY_MASK)
    ) {
      return
    }

    const baseHeight = data[gridIndex]
    if (skipIslandBorder && Math.abs(baseHeight - islandBorderStored) < 1e-7) {
      return
    }

    if (existingStamp !== runStamp) {
      if (touchedCount === touched.length) {
        const nextCapacity = touched.length * 2
        const grown = new Int32Array(nextCapacity)
        grown.set(touched)
        touched = grown
        scratch.touched = touched
        nextValues = new Float32Array(nextCapacity)
        scratch.nextValues = nextValues
      }
      touched[touchedCount++] = gridIndex
    }

    const pisteWeight = pisteTable[tableIndex]
    const bankWeight = bankTable[tableIndex]
    const delta =
      (target - baseHeight) * pisteWeight + bankHeight * bankWeight * (1 - pisteWeight)
    let deltaQuant = Math.round(delta * DELTA_QUANT_SCALE)
    if (deltaQuant > DELTA_QUANT_SCALE) {
      deltaQuant = DELTA_QUANT_SCALE
    } else if (deltaQuant < -DELTA_QUANT_SCALE) {
      deltaQuant = -DELTA_QUANT_SCALE
    }
    best[gridIndex] =
      (runStamp << STAMP_SHIFT) |
      (priorityQuant << PRIORITY_SHIFT) |
      (deltaQuant & 0xffff)
  }

  function rasterizeDisk(cx: number, cy: number, target: number, bankHeight: number): void {
    const firstRow = Math.max(minInterior, Math.floor(cy - outerRadiusPx))
    const lastRow = Math.min(maxInterior, Math.ceil(cy + outerRadiusPx))
    for (let row = firstRow; row <= lastRow; row++) {
      const dy = row - cy
      const dySq = dy * dy
      if (dySq > outerRadiusSq) {
        continue
      }
      const halfSpan = Math.sqrt(outerRadiusSq - dySq)
      const firstCol = Math.max(minInterior, Math.ceil(cx - halfSpan))
      const lastCol = Math.min(maxInterior, Math.floor(cx + halfSpan))
      for (let col = firstCol; col <= lastCol; col++) {
        const dx = col - cx
        writeCell(row, col, dx * dx + dySq, target, bankHeight)
      }
    }
  }

  function rasterizeSegment(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    target0: number,
    target1: number,
    bank0: number,
    bank1: number,
  ): void {
    const segDx = x1 - x0
    const segDy = y1 - y0
    const lenSq = segDx * segDx + segDy * segDy
    const segLen = Math.sqrt(lenSq)
    if (segLen < 1e-9) {
      return
    }

    const absDx = Math.abs(segDx)
    const absDy = Math.abs(segDy)
    const yHalf = (outerRadiusPx * absDx) / segLen
    const firstRow = Math.max(
      minInterior,
      Math.floor(Math.min(y0, y1) - yHalf),
    )
    const lastRow = Math.min(
      maxInterior,
      Math.ceil(Math.max(y0, y1) + yHalf),
    )
    if (firstRow > lastRow) {
      return
    }

    const horizontal = absDy < 1e-9
    const vertical = absDx < 1e-9
    const minX = Math.min(x0, x1)
    const maxX = Math.max(x0, x1)
    const minY = Math.min(y0, y1)
    const maxY = Math.max(y0, y1)
    const projSpan = horizontal ? 0 : (0.5 * lenSq) / absDx
    const perpHalf =
      horizontal || vertical ? 0 : (outerRadiusPx * segLen) / absDy
    const invLenSq = 1 / lenSq

    for (let row = firstRow; row <= lastRow; row++) {
      let lo = 0
      let hi = -1
      if (horizontal) {
        const dy = row - y0
        if (dy < -outerRadiusPx || dy > outerRadiusPx) {
          continue
        }
        lo = minX
        hi = maxX
      } else if (vertical) {
        if (row < minY || row > maxY) {
          continue
        }
        lo = x0 - outerRadiusPx
        hi = x0 + outerRadiusPx
      } else {
        const ty = row - y0
        const projCenter = x0 + (0.5 * lenSq - ty * segDy) / segDx
        const perpCenter = x0 + (ty * segDx) / segDy
        lo = Math.max(projCenter - projSpan, perpCenter - perpHalf)
        hi = Math.min(projCenter + projSpan, perpCenter + perpHalf)
        if (lo > hi) {
          continue
        }
      }

      const firstCol = Math.max(minInterior, Math.ceil(lo))
      const lastCol = Math.min(maxInterior, Math.floor(hi))
      if (firstCol > lastCol) {
        continue
      }

      const rowTy = row - y0
      for (let col = firstCol; col <= lastCol; col++) {
        const tCol = col - x0
        let t = (tCol * segDx + rowTy * segDy) * invLenSq
        if (t < 0) {
          t = 0
        } else if (t > 1) {
          t = 1
        }
        const closestX = x0 + segDx * t
        const closestY = y0 + segDy * t
        const ddx = col - closestX
        const ddy = row - closestY
        const distSq = ddx * ddx + ddy * ddy
        if (distSq > outerRadiusSq) {
          continue
        }
        writeCell(
          row,
          col,
          distSq,
          target0 + (target1 - target0) * t,
          bank0 + (bank1 - bank0) * t,
        )
      }
    }
  }

  const count = xs.length
  const px = new Float64Array(count)
  const py = new Float64Array(count)
  for (let i = 0; i < count; i++) {
    px[i] = xs[i] * maxIndex
    py[i] = ys[i] * maxIndex
  }

  // Start cap.
  rasterizeDisk(px[0], py[0], targets[0], bankHeights[0])

  for (let i = 0; i < count - 1; i++) {
    const x0 = px[i]
    const y0 = py[i]
    const x1 = px[i + 1]
    const y1 = py[i + 1]
    rasterizeSegment(
      x0,
      y0,
      x1,
      y1,
      targets[i],
      targets[i + 1],
      bankHeights[i],
      bankHeights[i + 1],
    )
    if (i < count - 2) {
      const nx = px[i + 2]
      const ny = py[i + 2]
      const ax = x1 - x0
      const ay = y1 - y0
      const bx = nx - x1
      const by = ny - y1
      const lenA = Math.sqrt(ax * ax + ay * ay)
      const lenB = Math.sqrt(bx * bx + by * by)
      if (lenA > 1e-9 && lenB > 1e-9) {
        const joinCosine = (ax * bx + ay * by) / (lenA * lenB)
        if (joinCosine < SHARP_JOIN_COS_THRESHOLD) {
          rasterizeDisk(x1, y1, targets[i + 1], bankHeights[i + 1])
        }
      }
    }
  }

  // End cap.
  rasterizeDisk(px[count - 1], py[count - 1], targets[count - 1], bankHeights[count - 1])

  for (let i = 0; i < touchedCount; i++) {
    const gridIndex = touched[i]
    const packed = best[gridIndex]
    let deltaQuant = packed & 0xffff
    if (deltaQuant >= 0x8000) {
      deltaQuant -= 0x10000
    }
    const next = data[gridIndex] + deltaQuant / DELTA_QUANT_SCALE
    data[gridIndex] = next < 0 ? 0 : next > 1 ? 1 : next
  }

  // Relax the freshly carved corridor with a Jacobi 8-neighbour smoothing pass
  // (applied twice, border ring excluded) so steep cross-slopes and fine
  // rasterisation steps do not leave saw-tooth walls along the piste edges.
  // Only touched cells are read/written; untouched terrain and the border ring
  // stay bit-identical.
  if (CARVE_SMOOTH_PASSES > 0 && touchedCount > 0 && resolution >= 3) {
    for (let pass = 0; pass < CARVE_SMOOTH_PASSES; pass++) {
      for (let i = 0; i < touchedCount; i++) {
        const gridIndex = touched[i]
        const north = gridIndex - resolution
        const south = gridIndex + resolution
        const orth =
          data[gridIndex - 1] +
          data[gridIndex + 1] +
          data[north] +
          data[south]
        const diag =
          data[north - 1] +
          data[north + 1] +
          data[south - 1] +
          data[south + 1]
        const average = (orth + 0.5 * diag) / 6
        const center = data[gridIndex]
        let smoothed = center + (average - center) * CARVE_SMOOTH_STRENGTH
        if (smoothed < 0) {
          smoothed = 0
        } else if (smoothed > 1) {
          smoothed = 1
        }
        nextValues[i] = smoothed
      }
      for (let i = 0; i < touchedCount; i++) {
        data[touched[i]] = nextValues[i]
      }
    }
  }
}

/**
 * Generate ski hubs and linked runs, carving them into `data` in place.
 *
 * Returns the resolved hubs (top/bottom) and run polylines for previewing.
 * Deterministic for identical parameters; consumes its own seeded PRNG and
 * permutation so the base terrain PRNG stream is untouched. When carve depth
 * is 0 the height samples are left bit-identical.
 */
export function applySkiSlopes(
  data: Float32Array,
  resolution: number,
  params: TerrainParams,
): SkiSlopesData {
  const seed32 = seedToUint32(params.seed)
  const random = mulberry32((seed32 ^ 0x6c8e9cf5) >>> 0)
  const permutation = createPermutation((seed32 ^ 0x3c6ef372) >>> 0)
  const { sampleHeight } = createSampleHelpers(data, resolution)

  const { topHubs, bottomHubs } = resolveHubs(params, sampleHeight, random)
  const hubs = [...topHubs, ...bottomHubs]
  const targetRuns = getSkiRunTarget(
    params.skiMountainScale,
    topHubs.length,
    bottomHubs.length,
  )

  interface PreparedRun {
    xs: Float64Array
    ys: Float64Array
    targets: Float64Array | null
    bankHeights: Float64Array | null
  }

  const runs: SkiRun[] = []
  const prepared: PreparedRun[] = []
  const topCount = topHubs.length
  const bottomCount = bottomHubs.length
  const baseSteepness = params.skiBaseSteepness
  const variation = params.skiSteepnessVariation
  const initialTouched = Math.min(resolution * resolution, 4096)
  const carveScratch: CarveScratch | null =
    params.skiCarveDepth > 0
      ? {
          best: new Int32Array(resolution * resolution),
          touched: new Int32Array(initialTouched),
          nextValues: new Float32Array(initialTouched),
        }
      : null

  // Phase 1: route every run and pre-compute carve targets against the same
  // untouched mountain field, so earlier carved pistes never distort the
  // elevation/slope sampling of later runs.
  const planner = createRoutePlanner(params, sampleHeight, resolution)
  const potentialCache = new Map<string, Float64Array>()
  for (let runIndex = 0; runIndex < targetRuns; runIndex++) {
    const topIndex = runIndex % topCount
    const cycle = Math.floor(runIndex / topCount)
    const bottomIndex = (cycle + runIndex) % bottomCount
    const topHub = topHubs[topIndex]
    const bottomHub = bottomHubs[bottomIndex]

    const steepJitter = random() * 2 - 1
    const steepness = clamp(baseSteepness * (1 + steepJitter * variation * 0.65), 0.1, 3.5)
    const relativeScore = variation <= 0 ? 0.5 : 0.5 + 0.5 * steepJitter
    const absoluteScore = clamp((steepness - 0.45) / 1.8, 0, 1)
    const difficulty = clamp(0.65 * relativeScore + 0.35 * absoluteScore, 0, 1)

    const profileJitter = random() * 2 - 1
    const relativeSteepness = steepness / Math.max(baseSteepness, 0.1)
    const gamma = clamp(
      1.55 - 0.55 * relativeSteepness + profileJitter * 0.18,
      0.5,
      1.85,
    )

    const islandConstrained =
      params.islandMode &&
      2 * Math.hypot(topHub.x - 0.5, topHub.y - 0.5) <= params.islandRadius + 0.012 &&
      2 * Math.hypot(bottomHub.x - 0.5, bottomHub.y - 0.5) <= params.islandRadius + 0.012
    const potentialKey = `${bottomHub.id}:${islandConstrained ? 1 : 0}`
    let potential = potentialCache.get(potentialKey)
    if (!potential) {
      potential = computeRoutePotential(planner, params, bottomHub, islandConstrained)
      potentialCache.set(potentialKey, potential)
    }
    const { xs, ys } = buildRunPath(
      topHub,
      bottomHub,
      params,
      random,
      permutation,
      runIndex,
      sampleHeight,
      resolution,
      potential,
    )
    const length = polylineLength(xs, ys)
    const points = new Array<{ x: number; y: number }>(xs.length)
    for (let i = 0; i < xs.length; i++) {
      points[i] = { x: xs[i], y: ys[i] }
    }

    let targets: Float64Array | null = null
    let bankHeights: Float64Array | null = null
    if (carveScratch !== null) {
      const metadata = computeRunCarveMetadata(
        xs,
        ys,
        params,
        steepness,
        gamma,
        sampleHeight,
        resolution,
      )
      targets = metadata.targets
      bankHeights = metadata.bankHeights
    }
    prepared.push({ xs, ys, targets, bankHeights })

    runs.push({
      id: `run-${runIndex + 1}`,
      topHubId: topHub.id,
      bottomHubId: bottomHub.id,
      points,
      steepness,
      difficulty,
      width: params.skiRunWidth,
      length,
    })
  }

  // Phase 2: carve the prepared corridors into the height buffer in run order.
  if (carveScratch !== null) {
    for (let runIndex = 0; runIndex < prepared.length; runIndex++) {
      const entry = prepared[runIndex]
      if (entry.targets === null || entry.bankHeights === null) {
        continue
      }
      if (runIndex > 0 && runIndex % RUN_STAMP_COUNT === 0) {
        carveScratch.best.fill(0)
      }
      carveRun(
        data,
        resolution,
        params,
        entry.xs,
        entry.ys,
        entry.targets,
        entry.bankHeights,
        carveScratch,
        (runIndex % RUN_STAMP_COUNT) + 1,
      )
    }
  }

  return { hubs, topHubs, bottomHubs, runs }
}
