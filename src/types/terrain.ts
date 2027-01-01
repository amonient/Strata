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

/**
 * Position of a terrain in the grid of neighbours: `x` counts tiles to the east,
 * `y` to the south, like columns and rows. The centre is `{ x: 0, y: 0 }`.
 */
export interface TerrainTile {
  x: number
  y: number
}

/** Byte order used when encoding raw heightmap exports. */
export type ByteOrder = 'little' | 'big'

/** How ski lift hubs are chosen: auto, manual-only, or hybrid (manual + auto fill). */
export type SkiHubMode = 'auto' | 'manual' | 'hybrid'

/** Difficulty of a ski run; sets its target and maximum gradient. */
export type SkiDifficulty = 'easy' | 'intermediate' | 'hard'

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

/** Machine-readable reason a requested run or hub was left out. */
export type SkiDiagnosticCode =
  | 'no_mountain'
  | 'no_hubs'
  | 'no_route'
  | 'hub_unused'
  | 'hub_in_water'
  | 'water'
  | 'gradient'
  | 'flat_stretch'
  | 'uphill'
  | 'side_tilt'
  | 'height_limit'
  | 'turn_radius'
  | 'self_intersection'
  | 'separation'
  | 'added_step'
  | 'width'

/** One reason, in plain words, for UI display and automated inspection. */
export interface SkiDiagnosticIssue {
  code: SkiDiagnosticCode
  message: string
  hubId?: string
  /** Difficulty of the run that could not be made. */
  difficulty?: SkiDifficulty
}

/** How many runs were asked for, how many were made, and why any are missing. */
export interface SkiDiagnostics {
  requestedRuns: number
  acceptedRuns: number
  issues: SkiDiagnosticIssue[]
}

/** A generated ski run linking a top hub to a bottom hub. */
export interface SkiRun {
  id: string
  topHubId: string
  bottomHubId: string
  difficulty: SkiDifficulty
  /** Evenly spaced centreline points from the top hub to the bottom hub. */
  points: SkiPoint[]
  /** Requested piste width in metres. */
  width: number
  /** Piste width in metres at every point; below `width` where it narrows. */
  widths: number[]
  /** Horizontal length of the centreline in metres. */
  length: number
  /** Elevation lost from top to bottom in metres. */
  drop: number
  /** Average gradient on the finished terrain in degrees. */
  averageSlope: number
  /** Steepest gradient over any 30 m of the finished terrain in degrees. */
  maxSlope: number
}

/** Generated ski-run layout attached to a heightmap when ski slopes are enabled. */
export interface SkiSlopesData {
  hubs: SkiHub[]
  topHubs: SkiHub[]
  bottomHubs: SkiHub[]
  runs: SkiRun[]
  /** Planning diagnostics; present on freshly generated layouts. */
  diagnostics?: SkiDiagnostics
}

/** A place on a river; `x` and `y` are normalized like `SkiPoint`. */
export interface WaterPoint extends SkiPoint {
  /** Width of the water in metres. */
  width: number
  /** Normalized height of the water surface. */
  level: number
}

/** A river from its source to where it ends. Its surface never climbs. */
export interface WaterRiver {
  id: string
  end: 'lake' | 'river' | 'sea'
  /** Lake or river it ends in, or null for the sea. */
  endId: string | null
  points: WaterPoint[]
}

/** A lake; `x` and `y` are a place in it. */
export interface WaterLake extends SkiPoint {
  id: string
  /** Normalized height of its flat surface. */
  level: number
  /** Area in square metres. */
  area: number
}

/** Rivers and lakes attached to a heightmap when water is enabled. */
export interface WaterData {
  rivers: WaterRiver[]
  lakes: WaterLake[]
  /**
   * Square cells that hold any lake water, row by row from the north-west: the
   * number of the lake counted from 1, `SEA_CELL` for the sea, or 0. Where the
   * shore crosses a cell, only the ground below the lake's level is under water.
   */
  cells: Uint16Array
  /** Cells along each edge of the map. */
  columns: number
  /** Edge length of a cell in metres. */
  cellSize: number
  /** Normalized height of the sea around an island, or null without one. */
  seaLevel: number | null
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

  /**
   * Which neighbour of the terrain to make: whole tiles to the east and south of
   * it, in [-2, 2]. Neighbours share their edge samples exactly. Default `0`,
   * the terrain itself.
   */
  tileX?: number
  tileY?: number

  /**
   * Physical elevation of normalized height 1 in world metres, in [10, 5000].
   * Default `600`. The map width and depth are not parameters: they follow
   * from `resolution` (see `getMapSizeMeters`).
   */
  worldHeight: number

  /**
   * Mountain spacing in world metres, or `0` to size features as a fraction of
   * the map. When positive, summits sit about this far apart and every noise
   * frequency counts features per mountain instead of per map, so larger maps
   * hold more mountains rather than stretched ones. Maps smaller than one
   * mountain get a proportionally lower one. Default `0`.
   */
  mountainSize: number

  /**
   * Height of the lowest summit as a share of the tallest one, which is
   * `worldHeight` metres high; in [0.3, 1]. Default `0.85`. Only used while
   * `mountainSize` is positive.
   */
  lowestSummit: number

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

  /** Add rivers and lakes, which carve the terrain a little. Default `false`. */
  waterEnabled: boolean

  /** How many streams there are, in [0, 1]. Default `0.5`. */
  waterRivers: number

  /** How many hollows become lakes, and how large they may get, in [0, 1]. Default `0.5`. */
  waterLakes: number

  /** Factor on the width of every river, in [0.5, 2.5]. Default `1`. */
  waterRiverWidth: number

  /** Let rain wear gullies into the slopes and leave sediment below. Default `false`. */
  rainEnabled: boolean

  /** How much rain falls and how deep it cuts, in [0.05, 1]. Default `0.25`. */
  rainStrength: number

  /** How much softer some rock is than other, in [0, 1]. `0` wears all slopes alike. Default `0.9`. */
  rainUnevenness: number

  /** Enable the optional ski-slope generator. Default `false`. */
  skiSlopesEnabled: boolean

  /** How lift hubs are chosen: `'auto'`, `'manual'`, or `'hybrid'` (manual + auto fill). */
  skiHubMode: SkiHubMode

  /** Number of easy runs to make, integer in [0, 100]. Default `3`. */
  skiEasyRuns: number

  /** Number of intermediate runs to make, integer in [0, 100]. Default `4`. */
  skiIntermediateRuns: number

  /** Number of hard runs to make, integer in [0, 100]; all three add up to 1-100. Default `3`. */
  skiHardRuns: number

  /** Piste width in world metres, in [30, 60]. Default `45`. */
  skiRunWidth: number

  /**
   * Minimum turn radius in world metres, in [20, 200]. Never less than half the
   * piste width plus 5 m. Default `40`.
   */
  skiMinTurnRadius: number

  /** Minimum edge-to-edge gap between pistes in world metres, in [20, 200]. Default `40`. */
  skiMinGap: number

  /** Largest slope across a piste in degrees, in [2, 15]. Default `8`. */
  skiMaxSideTilt: number

  /** Largest cut or fill in world metres, in [5, 50]. Default `15`. */
  skiMaxCutFill: number

  /** Largest height step the pistes may add between touching pixels in metres, in [0.2, 3]. Default `1`. */
  skiMaxStep: number

  /**
   * The same where the terrain without runs already steps more than 2 m between
   * the two pixels, in [0.2, 2]. Never less than `skiMaxStep`. Default `2`.
   */
  skiSteepStep: number

  /** Let pistes narrow to 30 m where their full width does not fit. Default `true`. */
  skiNarrowRuns: boolean

  /**
   * Reshape over-steep ground so that it can be skied. Unlike the other ski
   * settings this also applies while ski slopes are off. Default `false`.
   */
  softenMountains: boolean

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

  /** Rivers and lakes. Present when `waterEnabled` is true. */
  water?: WaterData
}
