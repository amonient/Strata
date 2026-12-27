/**
 * Unity Terrain's standard power-of-two + 1 heightmap sizes, in texels per edge.
 * Listed from smallest to largest.
 */
export const SUPPORTED_RESOLUTIONS = [33, 65, 129, 257, 513, 1025, 2049, 4097] as const

export type StandardResolution = (typeof SUPPORTED_RESOLUTIONS)[number]

/**
 * Edge length of a square heightmap.
 *
 * `StandardResolution` covers Unity Terrain's standard power-of-two + 1
 * resolutions. Plain integers allow other custom square grids >= 2.
 */
export type TerrainResolution = StandardResolution | number

/** Deterministic terrain seed: strings are hashed, integers are used directly. */
export type Seed = string | number

/** Byte order used when encoding raw heightmap exports. */
export type ByteOrder = 'little' | 'big'

/** How ski lift hubs are chosen: auto, manual-only, or hybrid (manual + auto fill). */
export type SkiHubMode = 'auto' | 'manual' | 'hybrid'

/** Whether a lift hub sits at the top or bottom of a ski run. */
export type SkiHubKind = 'top' | 'bottom'

/** A user-placed lift hub in normalized [0, 1] terrain coordinates. */
export interface SkiManualHub {
  id: string
  kind: SkiHubKind
  x: number
  y: number
}

/** A normalized 2D point on the terrain; row 0 / y = 0 is the north edge. */
export interface SkiPoint {
  x: number
  y: number
}

/** A resolved lift hub produced by the ski generator. */
export interface SkiHub extends SkiPoint {
  id: string
  kind: SkiHubKind
  source: 'auto' | 'manual'
}

/** A generated ski run polyline linking a top hub to a bottom hub. */
export interface SkiRun {
  id: string
  topHubId: string
  bottomHubId: string
  /** Sampled centerline points from the top hub to the bottom hub, in order. */
  points: SkiPoint[]
  /** Effective steepness multiplier for this run (varies around skiBaseSteepness). */
  steepness: number
  /** Relative steepness class in [0, 1], used for color-coding and ordering. */
  difficulty: number
  /** Full corridor width as a fraction of terrain width. */
  width: number
  /** Normalized ground length of the polyline. */
  length: number
}

/** Generated ski-run layout attached to a heightmap when ski slopes are enabled. */
export interface SkiSlopesData {
  hubs: SkiHub[]
  topHubs: SkiHub[]
  bottomHubs: SkiHub[]
  runs: SkiRun[]
}

/**
 * Tunable inputs for heightmap generation.
 *
 * The canonical heightmap is always within [0, 1] with row 0 at the top.
 * `byteOrder` and `flipY` describe raw serialization only and never mutate it.
 */
export interface TerrainParams {
  /** Output grid edge length; generated heightmaps are square. Integer >= 2. */
  resolution: TerrainResolution

  /** Seed for repeatable output. Integer numbers map directly to uint32; other values are hashed. */
  seed: Seed

  /** Base noise frequency: higher values produce more, smaller mountain features. Must be > 0. */
  scale: number

  /** Number of stacked noise layers (octaves). Integer >= 1. */
  octaves: number

  /** Frequency multiplier applied to each successive octave. Must be > 0; typically > 1, e.g. 2. */
  lacunarity: number

  /** Persistence: amplitude multiplier applied to each successive octave, in [0, 1], e.g. 0.5. */
  gain: number

  /**
   * Ridge sharpness control, >= 0. Each octave's `1 - |noise|` signal is raised
   * to the power `1 + ridgeSharpness * 4`: 0 is rounded (linear), 1 is crisp
   * (fifth power). Typical UI values are in [0, 1].
   */
  ridgeSharpness: number

  /** Domain-warp displacement in normalized grid widths; 0 disables warping. */
  warpStrength: number

  /** Feature frequency of the two-octave domain warp across the grid. Must be > 0 when `warpStrength` > 0. */
  warpScale: number

  /**
   * Lowest normalized height retained before optional inversion, in [0, 1].
   * Applied after terracing as `valleyFloor + (1 - valleyFloor) * height`.
   */
  valleyFloor: number

  /**
   * Number of stepped height levels. 0 disables terracing. Non-negative integer;
   * a fully terraced map with N >= 2 steps uses levels 0, 1/(N-1), ..., 1.
   * A single step collapses to a flat 0.5 level when fully applied.
   */
  terraceSteps: number

  /** Blend between smooth and terraced heights, in [0, 1]. 0 is fully smooth; 1 is fully terraced. */
  terraceStrength: number

  /**
   * Mirror the shaped heights (`height = 1 - height`) after valley floor and
   * terracing. With a non-zero `valleyFloor`, the maximum becomes `1 - valleyFloor`.
   */
  invert: boolean

  /**
   * How strongly mountains fracture into severed ridges, fault blocks, and
   * abrupt drop-offs, in [0, 1]. `0` leaves the ridged field untouched. Default `0.35`.
   */
  breakOffStrength: number

  /**
   * Scale/frequency of the fault-block and rift pattern across the grid, in
   * [0.5, 16]. Higher values create smaller, more numerous broken blocks. Default `3.5`.
   */
  breakOffScale: number

  /**
   * Steepness shaping applied to normalized heights, in [0, 1]. Pushes
   * mid-to-high slopes toward sharper cliff transitions while keeping `0` and
   * `1` fixed. Default `0.4`.
   */
  cliffSteepness: number

  /**
   * Number of thermal/talus erosion relaxation passes, integer in [0, 40].
   * `0` disables erosion entirely. Default `0`.
   */
  erosionIterations: number

  /**
   * Talus angle threshold: minimum normalized height difference, in
   * [0.0005, 0.02], before material slides from a cell to a lower neighbor.
   * Default `0.004`.
   */
  erosionTalus: number

  /**
   * Fraction of excess height moved per erosion step, in [0, 1]. `0` disables
   * movement even when iterations are non-zero. Default `0.45`.
   */
  erosionStrength: number

  /**
   * Surround the terrain with flat border land and ramp the mountain height up
   * toward the center. When false, the island and coastline parameters are ignored.
   */
  islandMode: boolean

  /**
   * Flat surrounding land height `n`, in [0, 1]. Default `0`.
   * Every boundary sample of an island-mode heightmap equals this value.
   */
  islandBorderHeight: number

  /**
   * Normalized distance from the center, in [0.1, 1], at which the mountain
   * mask reaches zero and the flat border begins. Default `0.75`.
   */
  islandRadius: number

  /**
   * Coastal shelf falloff exponent, in [0.1, 5]. Higher values steepen the
   * drop-off along the shelf and keep the mountain tighter to the center. Default `2`.
   */
  islandFalloff: number

  /**
   * Low-frequency radial distance perturbation, in [0, 0.5], that makes the
   * shoreline and foothills irregular instead of a perfect circle. Default `0.15`.
   */
  islandNoiseWarp: number

  /**
   * Higher-frequency smooth and ridged coastline detail, in [0, 1], that adds
   * coves, peninsulas, and rocky headlands around the island perimeter. Default `0.55`.
   */
  coastDetail: number

  /**
   * Sharpening control, in [0, 1], that folds and angles shoreline
   * indentations and inlets for a more jagged, fractured coast. Default `0.45`.
   */
  coastJaggedness: number

  /**
   * Width of the transition band, in [0, 0.5], between the flat border height
   * and full inland terrain just inside `islandRadius`. `0` gives a sheer
   * coastal cliff. Default `0.12`.
   */
  coastalShelfWidth: number

  /**
   * Edge/seam flattening strength, in [0, 1]. `0` disables the pass. Positive
   * values smoothly blend heights within the outer border band toward
   * `islandBorderHeight` when island mode is enabled, or toward `valleyFloor`
   * otherwise; `1` pins the outermost border row/column exactly to that target.
   * Applied after island masking and before the final clamp. Default `0`.
   */
  edgeFlatten: number

  /** Enable the optional ski-slope generator (hubs, linked runs, carving). Default `false`. */
  skiSlopesEnabled: boolean

  /** How lift hubs are chosen: `'auto'`, `'manual'`, or `'hybrid'` (manual + auto fill). */
  skiHubMode: SkiHubMode

  /** Mountain system size in [0, 1]: scales hub and run counts. Default `0.5`. */
  skiMountainScale: number

  /** Full ski run/piste width as a fraction of terrain width, in [0.005, 0.06]. Default `0.018`. */
  skiRunWidth: number

  /** Target slope steepness multiplier for graded runs, in [0.1, 2.5]. Default `1`. */
  skiBaseSteepness: number

  /** Per-run steepness variety in [0, 1]: 0 uniform, 1 gentler-to-steeper pitches. Default `0.55`. */
  skiSteepnessVariation: number

  /** How much runs weave/switchback instead of running straight, in [0, 1]. Default `0.65`. */
  skiWinding: number

  /** Carve/grading strength in [0, 1]; curves and contour crossings carve deeper. Default `0.55`. */
  skiCarveDepth: number

  /** Toggle the 2D preview overlay for runs and lift hubs. Default `true`. */
  skiShowOverlay: boolean

  /** User-placed lift hubs in normalized [0, 1] coordinates, honored by manual/hybrid modes. */
  skiManualHubs: SkiManualHub[]

  /** Endianness for raw 16-bit exports. */
  byteOrder: ByteOrder

  /** Reverse row order for raw exports so the last buffer row is written first. */
  flipY: boolean
}

/**
 * A square or rectangular scalar height field.
 *
 * `data` is row-major (index = row * width + column), has exactly
 * `width * height` finite Float32 samples, and each sample is normalized to [0, 1].
 */
export interface Heightmap {
  /** Normalized elevation samples in [0, 1], laid out row by row from the top. */
  data: Float32Array

  /** Grid width in samples (columns). */
  width: number

  /** Grid height in samples (rows). */
  height: number

  /**
   * Generated ski-run layout (resolved top/bottom hubs and run polylines).
   * Present when `skiSlopesEnabled` is true; used by the 2D preview overlay.
   */
  skiSlopes?: SkiSlopesData
}
