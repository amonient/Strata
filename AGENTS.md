# AGENTS.md

Strata is a local-only Vite + React + TypeScript + Tailwind CSS app for generating low-poly stylized mountain heightmaps for Unity terrains. `SKI_SPEC.md` is the source of truth for map scale and ski slopes. Never loosen one of its rules, thresholds or tests to make something pass. Keep it small and well-typed: no backend, no 3D engine, no node-graph library, and no dependencies unless they clearly earn their place.

## Commands

Requires Node.js `^20.19.0` or `>=22.12.0` (Vite 8).

```sh
npm install        # install dependencies
npm run dev        # start the Vite dev server with HMR
npm run typecheck  # TypeScript project check only
npm test           # Node test runner + tsx engine tests
npm run ski:report # measure the Ski Resort preset against SKI_SPEC.md (append -- 1025 for one size, -- 2049 --runs=50 for more runs, -- --preset=all --soften for the other presets, -- --water with rivers and lakes, -- --rain=25 with rain at a strength in percent)
npm run build      # typecheck, then build to dist/
npm run preview    # serve the production build locally
```

## Project structure

```text
.
├── AGENTS.md                     # this file
├── README.md
├── index.html                    # Vite HTML entry
├── package.json
├── tsconfig.json                 # solution-style references
├── tsconfig.app.json             # strict config for src/
├── tsconfig.node.json            # strict config for vite.config.ts
├── vite.config.ts                # React, Tailwind and offline Vite plugins
├── .github/workflows/deploy.yml  # publishes the app on GitHub Pages after a push to main
├── public/                       # web app manifest and app icons
├── unity/
│   ├── SkiRunGizmos.cs           # Unity script that draws the exported ski, forest and water data as gizmos
│   ├── StrataImporter.cs         # Unity editor window that imports a set of terrains
│   ├── StrataTextures.cs         # Unity script that paints a terrain with the exported ground surfaces
│   └── StrataTrees.cs            # Unity script that plants the user's tree prefabs in the exported forests
├── scripts/
│   ├── skiReport.ts              # npm run ski:report
│   └── offlinePlugin.ts          # Vite plugin that writes the service worker (sw.js)
└── src/
    ├── main.tsx                  # React entry
    ├── App.tsx                   # main generator UI: state, worker orchestration, export
    ├── index.css                 # Tailwind import, font, colors, slider and switch styles
    ├── presets.ts                # starter presets, UI shaping/export types, seed + param builders
    ├── presets.test.ts           # seed parsing, preset matching, param builder tests
    ├── presetFile.ts             # JSON preset export/import schema, validation, filename + download
    ├── presetFile.test.ts        # preset round-trip, fallback validation, filename tests
    ├── saveTerrainSet.ts         # makes several terrains and saves them as a set, with its list
    ├── saveTerrainSet.test.ts
    ├── useSaveSeveral.ts         # state of saving several terrains
    ├── folder.ts                 # the folder the user picks (Edge and Chrome)
    ├── skiSummary.ts             # plain-word summary of missing runs and unused hubs
    ├── skiSummary.test.ts
    ├── format.ts                 # duration / file-size display helpers
    ├── types/
    │   └── terrain.ts            # terrain and heightmap contracts
    ├── components/
    │   ├── PresetPicker.tsx      # preset button and menu with pictures, save / open settings file
    │   ├── SettingsNav.tsx       # list of settings groups (tabs on a phone)
    │   ├── MapSizeControls.tsx   # resolution list, summit heights, small test maps
    │   ├── ShapingControls.tsx   # Mountains, Cliffs (with terraces), Coast, Erosion and Edges groups
    │   ├── SkiSlopesControls.tsx # ski group: runs, missing runs, lift hubs, Advanced limits
    │   ├── ForestControls.tsx    # forest group
    │   ├── TextureControls.tsx   # textures (ground surfaces) group
    │   ├── WaterControls.tsx     # rivers and lakes group
    │   ├── PreviewPanel.tsx      # terrain view: 3D / Map / Heights canvas, camera, legend, hub placement
    │   ├── TileGrid.tsx          # 5x5 mini-map of neighbouring terrains
    │   ├── ExportPanel.tsx       # save buttons, values to enter in Unity, file options
    │   ├── SaveSeveral.tsx       # part of the export panel that saves several terrains
    │   ├── settings.tsx          # shared group, switch, Advanced and button styles
    │   ├── SliderField.tsx       # label, typed number with unit, and slider
    │   └── SegmentedControl.tsx  # joined toggle buttons
    └── engine/
        ├── noise.ts              # seed conversion, PRNG, 2D gradient + cellular noise
        ├── worldScale.ts         # resolution -> map size in metres, terrain height limits
        ├── mountainLayout.ts     # summits and ridges at a real size (mountainSize > 0)
        ├── tiles.ts              # grid of neighbours: names, positions, height easing
        ├── tileEdges.ts          # edge rows of a map and moving them to agreed heights
        ├── tilePreview.ts        # small heightmaps of the whole 5x5 grid and of a preset
        ├── terrainField.ts       # seeded ridged field: warp, ridges, metric mountains, break-off
        ├── sampling.ts           # windows and bands of raw heights, how many helpers to use
        ├── samplePool.ts         # shares the sampling and the rain between helper workers
        ├── sampling.worker.ts    # entry of the helpers that sample
        ├── rain.ts               # rain that carves gullies, block by block
        ├── rain.worker.ts        # entry of the helpers that make rain
        ├── terrainKey.ts         # which settings give the same terrain before ski runs
        ├── generateHeightmap.ts  # generator: height range, neighbours, shaping, coast, fractures, rain, erosion, water, ski slopes
        ├── generateSkiSlopes.ts  # picks hubs, then plans, grades and checks each ski run
        ├── skiRules.ts           # gradient and other limits shared by the ski modules
        ├── softenMountains.ts    # optional reshaping of mountains that are too steep to ski
        ├── skiRouting.ts         # route search that respects gradient, turns, side tilt, cut and fill
        ├── skiProfile.ts         # path resampling and smooth descending elevations
        ├── skiBlending.ts        # fades the terrain change and guarantees both blending limits
        ├── skiChecks.ts          # acceptance checks of a run on the final terrain
        ├── skiMeasure.ts         # independent spec measurements; never import generator validation here
        ├── skiOverlay.ts         # ski run/hub overlay for the map and 3D view, difficulty colors, pointer mapping
        ├── water.ts              # rivers and lakes: chooses, carves and describes them
        ├── drainage.ts           # where water runs on a grid of heights (priority flood)
        ├── waterGround.ts        # distance to water and samples nothing may change, from WaterData alone
        ├── waterOverlay.ts       # water color, lakes and rivers in every view
        ├── mapCells.ts           # size of the cells that forests and lakes are stored in
        ├── forests.ts            # forest areas on the finished terrain; never changes it
        ├── forestOverlay.ts      # forest color, and its tint over the 2D preview
        ├── surfaces.ts           # ground surfaces (snow, rock, ...) on the finished terrain; never changes it
        ├── surfaceOverlay.ts     # surface colors, painted under forests in the map and 3D view
        ├── exportRaw.ts          # 16-bit Unity .raw encoder, filenames, download
        ├── exportSkiData.ts      # ski runs, hubs, forests and water as JSON in Unity terrain space
        ├── exportSurfaces.ts     # ground surfaces as a binary .bytes file for Unity
        ├── terrainFiles.ts       # files of one terrain in a set, and the list Unity reads
        ├── terrainFilesClient.ts # main-thread API of the files worker
        ├── terrainFiles.worker.ts # makes those files
        ├── renderPreview.ts      # fast grayscale / hillshade 2D preview + resampleHeightmap
        ├── renderPreview3d.ts    # pure Canvas 2D 3D preview: 128 to 1025 grid, flat-shaded mesh, rasterizer
        ├── heightmapWorkerClient.ts # main-thread worker API
        ├── heightmap.worker.ts   # Web Worker entry
        ├── workerProtocol.ts     # worker message types
        ├── generateHeightmap.test.ts
        ├── generateSkiSlopes.test.ts
        ├── worldScale.test.ts
        ├── mountainLayout.test.ts
        ├── skiMeasure.test.ts
        ├── skiBlending.test.ts
        ├── skiChecks.test.ts
        ├── skiProfile.test.ts
        ├── skiRouting.test.ts
        ├── softenMountains.test.ts
        ├── tiles.test.ts
        ├── sampling.test.ts
        ├── rain.test.ts          # one block of rain
        ├── rainTerrain.test.ts   # rain on whole terrains and neighbours
        ├── exportRaw.test.ts
        ├── exportSkiData.test.ts
        ├── exportSurfaces.test.ts
        ├── terrainFiles.test.ts
        ├── forests.test.ts
        ├── surfaces.test.ts
        ├── water.test.ts
        ├── waterOverlay.test.ts
        ├── renderPreview.test.ts
        ├── renderPreview3d.test.ts
        └── skiOverlay.test.ts
```

## Installable app

Strata is published at https://amonient.github.io/Strata/ and can be installed from Edge or Chrome. It stays a static site: no backend, and nothing is uploaded.

- **Addresses are relative** (`base: './'`), because GitHub Pages serves the app from `/Strata/`. Never use addresses that start with `/` in code.
- `scripts/offlinePlugin.ts` writes `dist/sw.js` after every build, with all built files and a version made from their contents. The service worker answers from that copy only. A new version waits until all windows are closed, so that an open window never mixes two versions; do not add `skipWaiting`.
- `main.tsx` registers it in production builds only, never in `npm run dev`. `npm run preview` does use it: close its tabs after a new build.
- Cache names start with `strata-`; only those are ever deleted, because other sites share the address.

## Core types (`src/types/terrain.ts`)

| Type | Definition |
| --- | --- |
| `SUPPORTED_RESOLUTIONS` | `[33, 65, 129, 257, 513, 1025, 2049, 4097]` as a readonly tuple: Unity Terrain's standard power-of-two + 1 texel resolutions. |
| `StandardResolution` | Union of the supported resolutions above. |
| `TerrainResolution` | `StandardResolution \| number`; custom square integer sizes >= 2 are also accepted by the engine. |
| `Seed` | `string \| number`. Integer numbers map directly to uint32 (`-1` -> `0xffffffff`); strings and non-integer numbers are hashed. Generation is deterministic for identical parameters. |
| `TerrainTile` | `{ x: number; y: number }`; place in the grid of neighbours, `x` east and `y` south, `{ 0, 0 }` is the centre. |
| `ByteOrder` | `'little' \| 'big'`. |
| `SkiHubMode` | `'auto' \| 'manual' \| 'hybrid'`. |
| `SkiHubKind` | `'top' \| 'bottom'`. |
| `SkiManualHub` | `{ id: string; kind: SkiHubKind; x: number; y: number }` in normalized `[0, 1]` terrain coordinates. |
| `SkiPoint` | `{ x: number; y: number }`; `y = 0` is the north/top edge. |
| `SkiHub` | `SkiPoint & { id: string; kind: SkiHubKind; source: 'auto' \| 'manual' }`; resolved lift hub. |
| `SkiDifficulty` | `'easy' \| 'intermediate' \| 'hard'`. |
| `SkiRun` | `{ id, topHubId, bottomHubId, difficulty, points: SkiPoint[], width, widths: number[], length, drop, averageSlope, maxSlope }`; `points` run top-to-bottom along the centerline about 4 m apart, `width` / `length` / `drop` are metres, `widths` is the piste width at every point (below `width` where it narrows), slopes are degrees. |
| `SkiDiagnostics` | `{ requestedRuns, acceptedRuns, issues: { code, message, hubId?, difficulty? }[] }`; every missing run adds one issue with its `difficulty`, unless the whole map was refused. |
| `SkiSlopesData` | `{ hubs, topHubs, bottomHubs: SkiHub[]; runs: SkiRun[]; diagnostics?: SkiDiagnostics }`. |
| `TerrainParams` | `resolution`, `seed`, optional `tileX` / `tileY` (default 0), `worldHeight`, `mountainSize`, `lowestSummit`, `scale`, `octaves`, `lacunarity`, `gain` (persistence), `ridgeSharpness`, `warpStrength`, `warpScale`, `valleyFloor`, `terraceSteps`, `terraceStrength`, `invert`, `breakOffStrength`, `breakOffScale`, `cliffSteepness`, `rainEnabled`, `rainStrength`, `rainUnevenness`, `erosionIterations`, `erosionTalus`, `erosionStrength`, `islandMode`, `islandBorderHeight`, `islandRadius`, `islandFalloff`, `islandNoiseWarp`, `coastDetail`, `coastJaggedness`, `coastalShelfWidth`, `edgeFlatten`, `waterEnabled`, `waterRivers`, `waterLakes`, `waterRiverWidth`, `skiSlopesEnabled`, `skiHubMode`, `skiEasyRuns`, `skiIntermediateRuns`, `skiHardRuns`, `skiRunWidth`, `skiMinTurnRadius`, `skiMinGap`, `skiMaxSideTilt`, `skiMaxCutFill`, `skiMaxStep`, `skiSteepStep`, `skiNarrowRuns`, `softenMountains`, `skiShowOverlay`, `skiManualHubs`, `byteOrder`, `flipY`. |
| `WaterData` | `{ rivers: { id, end: 'lake' \| 'river' \| 'sea', endId, points: { x, y, width, level }[] }[]; lakes: { id, x, y, level, area }[]; cells: Uint16Array; columns; cellSize; seaLevel: number \| null }`; levels are normalized heights, widths metres. `cells` holds the lake number (from 1), `SEA_CELL` or 0; where a shore crosses a cell, only ground below the lake's level is under water. |
| `Heightmap` | `{ data: Float32Array; width: number; height: number; skiSlopes?: SkiSlopesData; water?: WaterData }`; `skiSlopes` is attached only when `skiSlopesEnabled` is true, `water` only when `waterEnabled` is. |

Parameter intent:

- `resolution`: square edge length, integer >= 2. `scale > 0` sets base feature frequency across the grid; `octaves >= 1` (integer) stacks layers.
- `lacunarity > 0` multiplies frequency per octave (typically > 1); `gain` in `[0, 1]` multiplies amplitude per octave.
- `ridgeSharpness >= 0`: each octave computes `signal = 1 - abs(noise)`, raises it to `1 + ridgeSharpness * 4`, applies octave weighting, and accumulates with octave amplitude. `0` is rounded, `1` is crisp (fifth power).
- `warpStrength >= 0`: domain-warp displacement in normalized grid widths (`0` disables it). A two-octave fBm (frequency `warpScale`, then `warpScale * lacunarity`, 0.5 amplitude ratio) offsets each sample before ridge evaluation. `warpScale` must be `> 0` when warping.
- `terraceSteps >= 0` (integer): `0` disables terracing; `N >= 2` quantizes to `N` levels (`0, 1/(N-1), ..., 1`). `terraceStrength` in `[0, 1]` blends smooth and stepped heights. One step collapses to a flat `0.5` level.
- `valleyFloor` in `[0, 1]`: lowest normalized height retained before optional inversion, applied after terracing as `floor + (1 - floor) * height`.
- `invert`: mirrors the shaped field (`height = 1 - height`) last. With a non-zero `valleyFloor`, the maximum becomes `1 - valleyFloor`.
- `breakOffStrength` in `[0, 1]` (default `0.35`): fractures elevated ridges into fault blocks and carves rifts along cellular cell borders and ridged fault noise; `0` leaves the raw ridged field untouched. `breakOffScale` in `[0.5, 16]` (default `3.5`) sets the fracture pattern frequency across the grid; it is ignored when `breakOffStrength` is `0`. Offsets are drawn unconditionally before island setup, so the raw field stays seed-deterministic and independent of island mode.
- `cliffSteepness` in `[0, 1]` (default `0.4`): blends normalized heights toward a double smoothstep curve after normalization and before terracing, pushing mid-slopes toward low basins and high summits while keeping `0` and `1` fixed.
- `rainEnabled` (boolean, default `false`, off in every preset): rain, see below. `rainStrength` in `[0.05, 1]` (default `0.25`) sets how much falls and how much it carries; `rainUnevenness` in `[0, 1]` (default `0.9`) how much harder some rock is than other. Ranges live in `RAIN_RANGES` (`rain.ts`), shared by the engine, sliders and preset files.
- `erosionIterations` (integer in `[0, 40]`, default `0`), `erosionTalus` in `[0.0005, 0.02]` (default `0.004`), and `erosionStrength` in `[0, 1]` (default `0.45`): optional thermal/talus erosion (**Rockslides** in the UI) after rain and before Island Mode Coastline masking. `erosionIterations = 0` or `erosionStrength = 0` skips the pass entirely; `erosionTalus` is the minimum normalized height gap before material slides from a higher cell to a lower neighbor.
- `islandMode` (boolean, default `false`) and coastline controls: when enabled, masks the shaped field with a coastline-shaped falloff and blends it onto flat border land. `islandBorderHeight` in `[0, 1]` (default `0`) is the flat surrounding height `n`; `islandRadius` in `[0.1, 1]` (default `0.75`) is the normalized distance from center where the mountain mask reaches zero; `islandFalloff` in `[0.1, 5]` (default `2`) is the exponent of the shelf falloff curve; `islandNoiseWarp` in `[0, 0.5]` (default `0.15`) is the low-frequency shoreline perturbation; `coastDetail` in `[0, 1]` (default `0.55`) adds smooth and folded ridged detail for coves, peninsulas, and rocky headlands; `coastJaggedness` in `[0, 1]` (default `0.45`) sharpens shoreline indentations and inlets; `coastalShelfWidth` in `[0, 0.5]` (default `0.12`) sets the transition band from flat border to full inland terrain (`0` is a sheer coastal cliff). When `islandMode` is `false`, the island and coastline parameters are validated but ignored.
- `edgeFlatten` in `[0, 1]` (default `0`): optional edge/seam flattening applied after Island Mode and before the ski slopes pass. `0` skips the pass entirely and leaves output bit-identical to the unflattened pipeline. Positive values smoothly blend heights within the outer 15% border band (`EDGE_FLATTEN_BAND = 0.15`) toward a target height: `islandBorderHeight` when `islandMode` is `true`, otherwise `valleyFloor` (which is `0` by default). `1` pins the outermost border row/column exactly to that target.
- `waterEnabled` (boolean, default `false`, off in every preset): rivers and lakes, see below. `waterRivers` and `waterLakes` in `[0, 1]` (default `0.5`) set how many streams there are, and how many hollows fill and how large lakes get; `waterRiverWidth` in `[0.5, 2.5]` (default `1`) multiplies every width. Ranges live in `WATER_RANGES` (`water.ts`), shared by the engine, sliders and preset files.
- `skiSlopesEnabled` (boolean, default `false`; on in the Ski Resort preset): ski runs, always the last pass. `skiHubMode` is `'auto'`, `'manual'` or `'hybrid'` (default); manual hubs (`skiManualHubs`, normalized `{ id, kind, x, y }`) are ignored in `'auto'`, used exclusively in `'manual'`, and used first in `'hybrid'`. `skiShowOverlay` is preview-only. All ski fields are validated (`RangeError`) even when ski slopes are off. Ranges live in `SKI_RANGES` (`skiRules.ts`), which the engine, sliders and preset files share:

  | Field | Default | Range |
  | --- | --- | --- |
  | `skiEasyRuns` / `skiIntermediateRuns` / `skiHardRuns` | 3 / 4 / 3 | integers 0-100, together 1-100 (`MAX_TOTAL_RUNS`) |
  | `skiRunWidth` | 45 m | 30-60 |
  | `skiMinTurnRadius` | 40 m, never less than half the width + 5 m | 20-200 |
  | `skiMinGap` (edge to edge) | 40 m | 20-200 |
  | `skiMaxSideTilt` | 8 degrees | 2-15 |
  | `skiMaxCutFill` | 15 m | 5-50 |
  | `skiMaxStep` (added between touching pixels) | 1 m | 0.2-3 |
  | `skiSteepStep` (the same where the ground without runs already steps more than 2 m; never less than `skiMaxStep`) | 2 m | 0.2-2 |

  `skiNarrowRuns` (default `true`) lets a piste narrow to 30 m (`MIN_NARROW_WIDTH`), by at most 0.25 m per metre (`MAX_WIDTH_CHANGE`), where its full width does not fit.

  Gradients per difficulty are fixed by the spec in `SKI_GRADIENTS`, not settings.
- `softenMountains` (default `false`): makes over-steep mountains skiable. It is the only ski-related field that also changes terrain while `skiSlopesEnabled` is `false`, and then depends on `worldHeight`. `false` leaves output bit-identical.
- `byteOrder` and `flipY` are serialization-only; `generateHeightmap` ignores them.

## Map scale (`src/engine/worldScale.ts`)

- Map width and depth in metres are derived, never stored: `getMapSizeMeters(resolution)` is the resolution rounded to one significant figure (halves up) times 4, so 513 -> 2000, 1025 -> 4000, 2049 -> 8000, 4097 -> 16000. Custom resolutions use the same rule.
- `worldHeight` (default `600`, range `10..5000`) is the elevation in metres of normalized height 1. It is a `TerrainParams` / `ShapingParams` field; it only affects generated data through rain, ski slopes, water and mountain softening, so the generation key ignores it while all four are off. The UI calls it **Tallest Summit**; it is the only place that height is stored, and what Unity's Terrain Height must be. The spec's terrain and run targets are for 1500 m (`TARGET_WORLD_HEIGHT` in `skiMeasure.ts`), so `npm run ski:report` and the tests of those targets use that height; add `-- --set=worldHeight=600` to measure the default.
- `mountainSize` (metres, `0` = off, otherwise `1000..16000`) replaces the grid-relative ridged field with `createMountainLayout`: summits about one `mountainSize` apart joined by ridges, times `0.7 + 0.3 * ridged noise` sampled at the same real scale, so larger maps hold more mountains instead of stretched ones. Maps smaller than one mountain get proportionally lower relief. Only the Ski Resort preset uses it, and `0` keeps output bit-identical to the grid-relative generator.
- `lowestSummit` (default `0.85`, range `0.3..1`, `MIN_LOWEST_SUMMIT` / `MAX_LOWEST_SUMMIT`) is the height of the lowest summit as a share of the tallest. It is a share rather than metres so that `worldHeight` alone sets the scale. It is only used while `mountainSize > 0`. At exactly the default, `createMountainLayout` draws planned heights at random as it always did; keep that path bit-identical. Ridge noise and overlapping ridges change those, so real default summits can end up near 70% of the tallest. Any other value takes the summits on the map in their default order, spreads them evenly from the tallest to the lowest, and corrects all summits on and around the map (`HEIGHT_ROUNDS`) until the noisy terrain has those heights. Fracturing, cliffs, terracing and softening still change them afterwards. Ridges cut off by the map edge can look like lower summits. `measureSummits` (`skiMeasure.ts`) finds real summits by prominence, and `npm run ski:report` lists them (`-- --set=lowestSummit=0.3` for a wide range).
- Every ski distance is in metres and every ski angle in degrees.
- Preset files that store `worldWidth` / `worldDepth` still load and those values are ignored without an issue. Settings from the old ski generator are ignored too. Run widths stored as a fraction fall outside the range and fall back to the default with an issue.
- The UI shows the size in the footer (`data-testid="map-size-readout"`) and in the export panel.

## Neighbouring terrains (`src/engine/tiles.ts`)

A terrain has 24 neighbours in a 5x5 grid (`tileX` east, `tileY` south, whole numbers in `-2..2`). Rules that must hold, all covered by `tiles.test.ts`:

- The centre is bit-identical to a terrain made without neighbours (hashes in the test). Never change it to suit a neighbour.
- Tiles that share an edge or corner sample have exactly the same Float32 there.
- A tile depends on settings and seed only, never on which tiles were made before.

How it works:

- **Positions** come from sample numbers that count on across the grid (`sampleWindow`), so both sides of an edge evaluate the same coordinates. Never compute them per tile.
- **Height range.** Raw min/max come from the centre map. `easeHeight` widens the range over half a tile to that of the whole grid (`measureGridRange`, a fixed coarse scan) and rounds off taller peaks near the centre. It changes nothing on the centre's border.
- **`lowestSummit`** corrects summits for the centre map; summits that cannot reach that map get uncorrected heights from the same range.
- **Island Mode** gives every tile its own island: the mask is per tile, the coastline noise runs on across the grid.
- **Rain** needs no fitting: both sides of an edge add the same blocks in the same order (see below).
- **Erosion and softening** depend on surrounding ground, so `finishNeighbour` runs them on a window that reaches beyond the tile. Tiles agree on a shared edge by taking it from a strip along it and corners from a square around them, then `moveEdges` fits the tile to those. Edges of the centre come from the centre, and all windows use the centre's softening `shift`. Islands skip this because their edges are flat.
- Erosion lets material pile up on the outermost row of the centre map, which can show as a low ridge where it meets its neighbours. Avoiding it would change the centre.
- **Edge Flatten** and **ski runs** need nothing special: the first depends only on the distance to the edge, the second never changes the outermost samples. Runs do not cross tiles. Manual hubs belong to the centre; neighbours use automatic hubs.
- A neighbour is sampled once, with its margin (`windowOfNeighbour`); the strips and squares for its edges are cut out of that.
- `generateTerrain` returns a `CentreRecord` (raw range, finished edges, shift). `heightmapWorkerClient.ts` keeps the latest one so that neighbours need not make the centre again. It only saves time; results are the same without it.
- **Rivers and lakes** never touch the outermost samples either. Rivers end in a lake before the edge, and every tile has its own.
- `generateGridPreview` makes 49 samples per tile without rain, erosion, softening, water and ski runs.

## Rain (`src/engine/rain.ts`)

Drops run down the shaped ground, take material where they speed up and leave it where they slow down. The UI calls it **Rain**, in the Erosion group next to **Rockslides** (thermal erosion). Rules that must always hold, covered by `rain.test.ts`, `rainTerrain.test.ts` and `sampling.test.ts`:

1. Off leaves output bit-identical, and the settings key of a saved set unchanged.
2. Terrains that share an edge or corner sample have exactly the same Float32 there.
3. The result never depends on the number of cores, on helpers, or on which terrain was made first. No random numbers: drops and rock come from `hash` and the place in the grid.
4. Heights stay within 0 and 1. Flat ground stays as it is.
5. Rain makes no lone samples that stick out more than 1 m above or below all their neighbours, also where blocks or terrains meet (`levelSpikes`). Passes after it, such as the coast, can.

How it works:

- **Blocks.** The ground is worn in squares of 641 samples that start every 512 samples of one grid shared by all terrains. Each is worn with 64 samples of ground around it, and its change fades out over the 128 samples it shares with the next. `addRain` adds the changes from north to south and west to east; that order keeps shared samples equal to the last bit. Then it levels lone samples, reading one sample beyond the area and only heights that are not levelled yet. The two outermost samples of a block count for nothing, so that this needs no further blocks.
- **Strength** decides which of a fixed set of places a drop falls on and how much it carries. More strength adds drops and moves none, so the slider has no jumps.
- **Levels.** Large ravines are worn on every 4th sample, then every 2nd, and small gullies on every sample.
- Rain works in metres, so it depends on `worldHeight`. Patches of harder and softer rock are sized in metres too.
- Each block sees the shaped ground without rain, never another block's result. Keep it so, or blocks can no longer be made in any order.
- `createRainMaker` (`generateHeightmap.ts`) makes single blocks. `generateTerrain` takes finished ones through its `rain` option and makes those that are missing.
- Peaks wear down a little, so the highest sample can lie below `worldHeight`. Heights are not stretched back, because neighbours could not agree on it.
- Rain at 25% should add at most 3 s at 1025, 6 s at 2049 and 15 s at 4097 in the browser.

## Rivers and lakes (`src/engine/water.ts`)

`applyWater` carves the finished terrain after edge flattening and before the ski runs, which count the carved terrain as their original. Off leaves output bit-identical. Rules that must always hold, covered by `water.test.ts` and the ski and forest tests:

1. A river surface never climbs, and every river ends in a lake, another river or the sea.
2. Nothing is raised. River beds are at most 4 m deep (`MAX_RIVER_CUT`) and dug lakes at most 15 m (`MAX_LAKE_CUT`), banks included, both measured from the terrain before anything was dug.
3. The outermost samples never change, and no water touches the map edge.
4. A lake is flat and all ground around it is at least as high, so it cannot run out.
5. The sea is every sample at exactly `islandBorderHeight`; its shore never moves.
6. No piste comes within 10 m of water and no hub within 30 m (`SKI_SPEC.md`). Runs never cross water.
7. No forest cell touches water or the 5 m beside it.
8. The same settings always give the same water; no random numbers are used.

How it works:

- **Drainage** runs on a grid of about 8 m (16 m at 4097). `fillLakes` picks hollows, `growLake` fills them sample by sample at full resolution. Hollows larger than the Lakes setting allows are filled partly and closed: nothing runs out of them, and the ground is drained again.
- **Edges.** `endBeforeEdge` ends rivers that would leave the map in a natural lake near the edge, or digs one where that takes the least. Where nothing fits, the river is left out.
- **Sources.** `addSources` digs a small open lake (12-42 m radius) at the head of every river that does not run out of a lake already, by the same limits as lakes near the edge. The river then starts there. Where the ground is too steep or another river is too close, there is none.
- **Rivers** follow the largest catchment upstream. `gradeRiver` smooths the line and finds a surface; where the bed would need more than 4 m, the river starts further down. That is why steep, broken presets have short rivers.
- `waterGround.ts` works from `WaterData` and the heights alone, because ski runs are often made again on a kept terrain. `SlopeBuilder` never changes samples marked in `kept`.
- Water should add at most 3 s at 2049 and 8 s at 4097.

## Forest areas (`src/engine/forests.ts`)

Forests describe where trees could grow. They are not part of `TerrainParams`, never change the heightmap or the `.raw`, and never trigger generation. `ForestSettings` lives in `App.tsx`; `DEFAULT_FOREST` (off) and `FOREST_RANGES` are shared by the engine, sliders and preset files.

| Setting | Default | Range |
| --- | --- | --- |
| `cover` (share of the suitable ground) | 0.6 | 0.05-1 |
| `maxSlope` | 55 degrees | 10-60 |
| `treeLine` (share of `worldHeight`; 1 = off) | 0.7 | 0.1-1 |
| `pisteClearance` | 10 m | 0-50 |

- The map is divided into square cells of a whole number of samples, at least 7 m wide and at most 1024 along an edge (7.8 m up to 2049, 15.6 m at 4097). A cell is forest as a whole or not at all.
- `measureForestGround` runs once per finished terrain and holds everything the settings do not affect; `placeForests` applies the settings and must stay fast enough for a slider.
- Rules that must hold everywhere in a forest cell, covered by `forests.test.ts`: the steepest terrain triangle is within `maxSlope`, also after Unity rounds the heights (`UNITY_ROUNDING`); no part lies on a piste or within the clearance, measured from the real width there; hubs keep 30 m plus the clearance; none above the tree line; none on the flat land around an island.
- Patches come from noise in metres that runs on across neighbouring terrains, and `ranking` turns cover into a noise limit that is the same on every tile. More cover never removes forest. Patches under 2,500 square metres are dropped unless they touch the map edge.
- Terrain without ski runs or softening can take any `worldHeight` without being made again, so `App.tsx` measures it with the current one (`resultWorldHeight`) and exports with the same value.

## Ground surfaces (`src/engine/surfaces.ts`)

Surfaces say what the ground is made of, for Unity's terrain textures. The UI calls them **Textures**, and so does the `textures` field of settings files. Like forests, they are not part of `TerrainParams`, never change the heightmap or the `.raw`, and never trigger generation. `DEFAULT_SURFACES` (off) and `SURFACE_RANGES` are shared by the engine, sliders and preset files.

| Setting | Default | Range |
| --- | --- | --- |
| `snowLine` (share of `worldHeight`; 0 = everywhere, 1 = no snow) | 0.6 | 0-1 |
| `rockFrom` | 40 degrees | 20-70 |
| `screeFrom` (no scree unless below `rockFrom`) | 32 degrees | 10-60 |
| `softness` (0 = crisp) | 0.3 | 0-1 |

- `SURFACES` lists them from the highest priority to the lowest: shore, piste, rock, snow, scree, grass. Each takes its share of what the ones before it left. The order is also that of the exported file.
- The bytes of every point add up to exactly 255.
- The grid has a power of two points along an edge, at most 2048 (`getSurfaceColumns`). Point `i` of `N` lies at `i / (N - 1)`, because Unity's terrain shaders put the outermost points exactly on the terrain's edge. This differs from the cells of forests and lakes.
- `measureSurfaceGround` runs once per finished terrain; `placeSurfaces` applies the settings and must stay fast enough for a slider. `App.tsx` previews at up to 1024 points and measures again at full size when saving, both with `resultWorldHeight`.
- Snow line noise is in metres and runs on across neighbouring terrains, so snow meets at shared edges. Slopes at an edge only use the terrain's own side, so rock and scree can differ slightly there.
- Shore includes 5 m of bank. The flat land around an island is shore only while rivers and lakes are on, because only then is it known to be sea.

## Heightmap conventions

- **Canonical buffer:** `Heightmap.data` is row-major, `index = row * width + column`, with exactly `width * height` finite `Float32Array` samples. Generated grids are square: `width === height === params.resolution`.
- **Orientation:** row `0` is the top/north edge and column `0` is the left/west edge, matching image and canvas order.
- **Generation pipeline:** raw ridged field -> optional break-off/fracture pass (when `breakOffStrength > 0`) -> normalize by its observed min/max to `[0, 1]` -> optional `cliffSteepness` curve -> terrace blend -> valley-floor blend -> optional invert -> clamp to `[0, 1]` -> optional rain (when `rainEnabled`) -> optional thermal/talus erosion (when `erosionIterations > 0` and `erosionStrength > 0`) -> optional Island Mode coastline + shelf mask -> clamp to `[0, 1]` -> optional mountain softening (when `softenMountains`) -> optional edge/seam flatten pass (when `edgeFlatten > 0`, Pass 5) -> optional rivers and lakes (when `waterEnabled`) -> optional Ski Slopes pass (when `skiSlopesEnabled`, Pass 6). Ski slopes must stay last because runs are checked on the terrain that is returned. With `valleyFloor = 0`, `invert = false`, `islandMode = false`, `skiSlopesEnabled = false`, `edgeFlatten = 0`, and rain and erosion off (0 iterations or 0 strength), output spans exactly `[0, 1]`. With `valleyFloor > 0`, non-inverted output spans `[valleyFloor, 1]`; inverted output spans `[0, 1 - valleyFloor]`. Thermal erosion is conservative and stays within the pre-erosion height envelope, so it can soften the extreme minimum/maximum slightly while keeping every sample inside `[0, 1]`. Never store raw noise or world-unit elevations in `Heightmap`.
- **Break-off / fracturing:** for each raw sample (`u = column / (resolution - 1)`, `v = row / (resolution - 1)`), a low-frequency two-field warp (`CELL_WARP_FREQUENCY = 3.2`, `CELL_WARP_AMOUNT = 0.85`) bends a jittered cellular (Worley) grid evaluated at `breakOffScale` cells across the grid. `cellularNoise2D` returns F1, cell-border distance `F2 - F1`, and a hashed per-cell block value. Cell-border rifts use `smoothstep(edge / CELL_RIFT_WIDTH)` with `CELL_RIFT_WIDTH = 0.2`; a secondary ridged fault noise at `breakOffScale * 1.05` carves zero-crossing rifts with `smoothstep(|fault| / FAULT_RIFT_WIDTH)` (`0.2`). High elevations take a larger per-block height offset (`blockFactor`) and rift cuts (`riftFactor`) than lowlands, scaling with `breakOffStrength`; `breakOffStrength = 0` skips the pass entirely.
- **Cliff steepness:** after normalization, `cliffHeight = smoothstep(smoothstep(height))` and `height += (cliffHeight - height) * cliffSteepness`. Both smoothsteps fix `0` and `1`, so the `[0, 1]` span is preserved.
- **Thermal erosion:** `applyThermalErosion(data, resolution, iterations, talus, strength)` runs in place on the shaped field and returns immediately when `iterations <= 0`, `strength <= 0`, or `resolution < 3`. Each pass sweeps the interior cells (`row`, `column` in `1..resolution - 2`), alternating forward and reverse row/column order per iteration so relaxation is symmetric and deterministic; the boundary ring is a fixed wall that can receive material but never erodes. For each cell it compares all 8 neighbours with `excess = height - neighbour - talus`; lower neighbours with positive excess receive shares proportional to `excess * weight` (orthogonal weight `1`, diagonal `Math.SQRT1_2`), while the cell moves `strength * 0.5 * maxExcess` of its excess, where `maxExcess` is the largest positive excess. Updates apply immediately (Gauss-Seidel) so neighbours see fresh heights, a cell never drops below any receiver, heights stay inside the pre-erosion `[0, 1]` envelope, and total height is conserved up to Float32 rounding; a pass with no movement exits early. Because erosion runs before Island Mode, outer boundary samples still land exactly on `islandBorderHeight` (Float32) and interior terrain is eroded normally.
- **Island Mode & coastline:** normalized distance is `d = 2 * sqrt((u - 0.5)^2 + (v - 0.5)^2)`, so `d = 0` at the center and `d = 1` at edge midpoints (corners reach `sqrt(2)`). `d` is perturbed only in a band near the edge, scaled by `edgeFade = min(1, min(edgeX, edgeY) / ISLAND_EDGE_FADE)` where `edgeX = min(u, 1 - u)`, `edgeY = min(v, 1 - v)`, and `ISLAND_EDGE_FADE = 0.14`; `edgeFade` is `0` on the grid boundary. The perturbation is `islandNoiseWarp * noise(freq 1.6)` plus, when `coastDetail > 0`, a coastline signal: 4 weighted smooth octaves (frequencies `[3.2, 6.7, 14.1, 29]`, weight ratio `0.64`) and 3 folded ridged octaves `2 * |noise| - 1` (frequencies `[2.6, 5.4, 11.3]`, weight ratio `0.68`). The smooth signal is signed-power sharpened by `1 + 1.5 * coastJaggedness`, mixed with ridges by `ridgeMix = 0.7 * coastJaggedness`, then gained (`* 1.5 + 0.22`) and clamped to `[-1, 1]` before scaling by `detailAmplitude = coastDetail * (0.36 + 0.3 * coastJaggedness)`. Coastline noise fields each consume two seeded offsets drawn after the island warp offsets. The shelf factor is `t = clamp((islandRadius - d) / coastalShelfWidth, 0, 1)`, the mask is `m = t ^ islandFalloff` (evaluated through a 1024-segment lookup table), and the final height is `clamp(islandBorderHeight + h * m, 0, 1)`. With `coastalShelfWidth = 0`, the mask is a crisp step: `1` when `d < islandRadius`, else `0`. Fast paths skip coastline noise and mask lookup far outside and far inside the coast. Because `islandRadius <= 1` and the perturbation fades to zero at the edges, every boundary row/column sample equals `islandBorderHeight` exactly (as a Float32), so adjacent terrains and water planes meet without seams. Break-off offsets are drawn before the island offsets; turning island mode off leaves the non-island output bit-identical for the same break-off/cliff settings.
- **Softened mountains (`softenMountains.ts`):** on a 16 m grid, slopes above 18° are squeezed below 33° and the heights that fit those slopes best are found by relaxation from coarse to fine grids (`solve`). A weak pull to the original heights (`KEPT_SCALE`) keeps the large mountains. Finer detail shrinks with the slope it lies on, and `wearDownCliffs` (24 symmetric rounds, separate from the erosion setting) wears down cliffs only a few pixels wide. The coarse grid is read through a smooth curve so it leaves no ribs. Pixels at exactly the island border height keep it. No noise or PRNG draws.
- **Ski slopes (`applySkiSlopes` in `generateSkiSlopes.ts`):** runs are requested one at a time, alternating difficulties, and each goes through these steps:
  1. **Hubs.** Automatic top hubs are the highest points at least 250 m apart in the upper half of the relief; shoulders down to a quarter of the relief are tried only after all of those. Bottom hubs are wherever a route ends low and near the local valley floor. Used hubs may be shared. High points are grouped into mountains 1.8 km apart, and the mountain with the fewest runs always goes next, so runs spread over the whole map. Every top is tried for long descents first (`DROP_SHARES` of the relief), then for shorter ones, down to 150 m (`MIN_DROP`). Unused manual hubs go before all others, in a round of their own (`Round`), and are used exactly where they were placed. A top that failed for a difficulty and round is not tried again for it: later runs only take up more room.
  2. **Route (`skiRouting.ts`).** A least-cost search over position and 24 headings on a smoothed grid of about 16 m, started from up to 255 neighbouring tops at once. It carries the height difference between piste and ground, and only takes steps that keep the gradient, turn radius, side tilt, cut/fill and step limits with some margin. `measureSlopeRange` works out beforehand which slopes the step limits allow at every grid point; that is what forces runs to wind on steep ground. Where the full width does not fit, a step may use the narrow width at extra cost. Ground near accepted runs is closed, except around a hub both runs share. The search is guided by the least cost of the height still to lose (A*, `estimateCosts`) and stops once no other route can be more than `GOOD_ENOUGH` cheaper. Those estimates are kept between searches; that works because later runs only close ground. At a shared hub it only leaves or arrives in directions that suit the slope the first run gave it (`HubSurface`).
  3. **Grade (`skiProfile.ts`).** The route is smoothed and resampled to 4 m; elevations descend within the gradient limits while staying within reach of the ground. The piste narrows only where its full width would need too much change (`gradePiste`). Where it meets an earlier run at a shared hub, it follows that run's surface.
  4. **Blend (`skiBlending.ts`).** The piste prescribes its terrain change; `fadeChange` fades it out around the piste, and `limitChange` then guarantees both blending rules for any input. The allowed step is set per pair of touching pixels (`StepLimits`), from the terrain without runs. There is no fixed blend width.
  5. **Check (`skiChecks.ts`).** Shape, spacing, width, gradient, flat stretches, climbs and side tilt are checked on the finished terrain, and earlier runs are checked again. A failing run is undone exactly, and the search retries away from the failure or from the next hub.

  Nothing here is random: the result depends only on the terrain and settings. Planning margins (`*_SHARE`, `*_MARGIN`) may be tuned; the limits themselves come from the spec. `npm run ski:report` checks results with `skiMeasure.ts`, which shares no code with the generator on purpose.
- **Edge / seam flattening:** for each sample (`u = column / (resolution - 1)`, `v = row / (resolution - 1)`), edge distance is `d = min(u, 1 - u, v, 1 - v)` and normalized band position is `t = d / 0.15`. Samples with `t >= 1` are untouched; closer to the border the blend weight is `edgeFlatten * (1 - t * t * (3 - 2 * t))` (smoothstep falloff from `edgeFlatten` at the boundary to `0` at the band's inner edge), and height becomes `clamp(height + (target - height) * weight, 0, 1)` where `target = islandMode ? islandBorderHeight : valleyFloor`. At `edgeFlatten = 1`, the outermost row and column equal the Float32 target exactly, so adjacent terrains or tiled maps can meet without seams; no noise or PRNG draws are involved, so `edgeFlatten = 0` preserves all existing outputs bit-for-bit. For island mode the border ring was already pinned to `islandBorderHeight`; edge flattening additionally softens any terrain inside the outer band toward that height.
- **Serialization flags:** `byteOrder` and `flipY` affect raw export only and must never mutate the canonical buffer. Raw exports are headerless, unsigned 16-bit samples (`round(height * 65535)`), row by row. `byteOrder: 'little'` is the Unity-on-Windows default. `flipY: true` writes rows bottom-to-top (last buffer row first), which matches Unity's bottom-up raw import order; row `0` remains the top row in memory. Previews never apply these flags.

## RAW export and preview rules

- **Encoding (`exportRaw.ts`):** `encodeRawHeightmap(heightmap, { littleEndian, flipY })` validates the buffer, clamps every sample to `[0, 65535]` (`NaN`/negative -> `0`, `>= 1`/`Infinity` -> `65535`), and writes via `DataView.setUint16` into an `ArrayBuffer` of exactly `width * height * 2` bytes. Defaults are `littleEndian: true` and `flipY: true` (Unity-ready, bottom row first). When wiring UI parameters, map `littleEndian = params.byteOrder === 'little'` and `flipY = params.flipY`.
- **Files and download:** `createRawFileName({ width, height, name, seed })` produces names such as `mountain_2049x2049_seed-1234.raw` (default prefix `mountain`; unsafe characters are sanitized); neighbours add their place, e.g. `_tile-e2-n1`. `downloadRawHeightmap(heightmap, options)` encodes, triggers a browser download via a Blob URL, and returns the filename. Keep blob creation and anchor clicking in the browser only (`downloadBlob`); encoding is pure and Node-testable.
- **Ski data (`exportSkiData.ts`):** `createSkiDataDocument(heightmap, worldHeight, forest?)` describes the runs, hubs and forests for a Unity game, and `downloadSkiData` saves it as compact JSON under the `.raw` filename with a `.json` ending (`createSkiDataFileName`). It only reads the heightmap.
  - With rivers or lakes the document also has `water: { rivers: [{ id, endId, points: [{ x, y, z, width }] }], lakes: [{ id, level, area }], hasSea, seaLevel, cellSize, columns, rows, runs, kinds }`. River `y` and all levels are the water surface in metres, `endId` is empty for the sea, and `runs` / `kinds` give the length and content (0 land, -1 sea, else the lake number) of stretches of cells in the order of `forest.runs`.
  - Document: `format: "strata-ski-data"`, `version: 1`, `terrain: { width, length, height }`, `hubs: [{ id, kind, position: { x, y, z } }]`, `runs: [{ id, difficulty, topHubId, bottomHubId, length, drop, points: [{ x, y, z, width }] }]`, and only with forests `forest: { cellSize, columns, rows, runs }`. `forest.runs` holds the lengths of alternating open and forest stretches, open first, from the south-west corner eastwards and then north. Points run from top to bottom. Raise `SKI_DATA_VERSION` when a field changes meaning or goes away, and keep the file readable by Unity's `JsonUtility` (no dictionaries, no top-level or nested arrays of arrays).
  - Everything is in metres, rounded to millimetres. Positions are relative to the terrain's south-west corner: `x = point.x * size` (east), `z = (1 - point.y) * size` (north, because row 0 is north), `y` up. They do not depend on the Flip Y or byte order settings, which only describe the `.raw` layout.
  - `unity/SkiRunGizmos.cs` reads this file; change both together. Keep its class name and the `skiData` and `lift` fields, because scenes refer to them. Files without forests or water must keep loading. Other scripts may call `IsForest` and `IsWater`.
  - `y` is interpolated bilinearly from the 16-bit heights the `.raw` holds, not from the finer Float32 samples. `length` is the horizontal length.
- **Ground surfaces (`exportSurfaces.ts`):** `downloadSurfaces` saves a `SurfaceMap` under the `.raw` filename with a `.bytes` ending, which Unity loads as a `TextAsset`. Little-endian: `STEX`, uint16 version, uint16 number of surfaces, uint32 points along an edge, float32 map size in metres, then one byte per surface for every point, from the south-west corner eastwards and then north. `unity/StrataTextures.cs` reads this file; change both together, raise `SURFACE_FILE_VERSION` when the layout changes, and keep its class and field names, because scenes refer to them.
- **Terrain sets (`terrainFiles.ts`, `saveTerrainSet.ts`):** several terrains saved into a folder `Strata Terrains` that the user picks. `unity/StrataImporter.cs` reads the list; change both together and raise `TERRAIN_LIST_VERSION` when a field changes meaning or goes away.
  - Files are `terrain.raw`, `.json` and `.bytes`, with `_tile-e2-n1` and so on for neighbours, and always equal single saves with the default file options. They leave out the seed, so a new version replaces the old one and Unity keeps its references.
  - `strata-terrains.json` is the list: `{ format: "strata-terrains", version: 1, resolution, mapSize, worldHeight, settings, terrains: [{ x, y, raw, skiData, textures }] }`, with empty names where there is no file. While it is there, every file it names must be complete and from the same settings. So it goes before the first file is written and comes back last.
  - `strata-unfinished.json` has the same shape and names the finished terrains of a save that has not ended, so that it can be continued. Unity ignores it.
  - `settingsKey` decides whether two sets fit together; add settings there that change any file. Never delete other files in the folder.
  - Terrains for a set are made with `keep: false`, because their buffers move to the files worker. The remembered terrain of `heightmapWorkerClient.ts` must never be transferred.
- **Trees in Unity (`unity/StrataTrees.cs`):** plants Unity terrain trees in the forest areas that `SkiRunGizmos` reads. `StrataImporter` gives all terrains of a set the same settings. Keep its class and field names, because scenes refer to them.
  - Trees stand on one endless grid of squares, 0.9 spacings wide, that counts from the terrain's position in its parent. Each square has one place from an integer hash. Of two places closer than half the spacing, the lower rank is left out. That choice never looks at forests or terrain edges, so neighbours agree. Changing the grid, `Hash` or what its numbers are for moves every tree in the user's projects.
  - The list of prefabs decides only which kind stands at a place. Which kinds Strata planted is recorded as a text inside the terrain's own asset, so that it is saved together with the trees and not with the scene. Kinds that are neither in the list nor in the record are never touched.
  - Nothing changes before every check has passed. At most `MostTrees` on one terrain, which allows the default spacing on any map.
  - `StrataImporter` saves each terrain's data before it makes the next one. Otherwise Unity can read a terrain that was deleted and made again back from its still empty file.
  - Test Unity scripts in a new, temporary project, never in one of the user's.
- **Unity Terrain Import Raw checklist (also documented at the top of `exportRaw.ts`):**
  - Depth: **16 Bit** (headerless unsigned 16-bit; file size must be `resolution * resolution * 2`).
  - Resolution: exact exported `width x height`. Supported presets use Unity's standard power-of-two + 1 sizes (`33`, `65`, `129`, `257`, `513`, `1025`, `2049`, `4097`), and the importer field must match the file.
  - Byte Order: **Windows** for `littleEndian: true` (default), **Mac** for `littleEndian: false` (big-endian).
  - Flip Vertically: leave **Off** when exporting with the default `flipY: true` because rows are already bottom-up. If exporting `flipY: false` (top row first), turn **Flip Vertically On** to compensate.
  - Terrain Size: raw values are normalized. Unity maps `0` to terrain base and `65535` to full Terrain Height. Set Terrain Width/Length/Height in metres; match the size shown in the app, e.g. `4000` / `4000` / `600` for a 1025 map; these are scene settings and do not change the file.
- **Preview (`renderPreview.ts`):** `renderPreview(canvas, heightmap, options)` builds an `ImageData` and draws it with `putImageData`. Modes: `'hillshade'` (default, directional lambert shading from height gradients; default sun azimuth `315°`, altitude `45°`, ambient `0.2`, exaggeration `1`) and `'grayscale'` (height mapped directly to gray). `palette: 'snow'` draws the hillshade in white with blue shadows; the default `'gray'` does not. `renderPreviewPixels(heightmap, width, height, options)` is the DOM-free core used by tests.
- **Preview sizing:** target size is `options.width` / `options.height` when passed, otherwise the canvas backing-store size. The app fits the canvas to the window, at most 1.6 million pixels. Downscaling (`target <= source` on both axes) uses exact area averaging so ridges survive and 4097x4097 -> 512 stays fast; upscaling uses bilinear interpolation. `resampleHeightmap(heightmap, targetWidth, targetHeight)` exposes that same resampling without shading. Never serialize canvas pixels; export from the canonical `Heightmap` only.
- **3D preview (`renderPreview3d.ts`):** pure Canvas 2D, no WebGL and no 3D dependency. `createTerrain3DField(heightmap, maxGridSize = DEFAULT_TERRAIN_3D_GRID_SIZE)` validates the heightmap, calls `resampleHeightmap` to cap the preview grid at `maxGridSize` vertices per edge; the app offers `TERRAIN_3D_GRID_SIZES` (128, 257, 513, 1025) (minimum 2x2; smaller maps keep their own resolution), and clamps/sanitizes heights to `[0, 1]`. `createTerrain3DMesh(field, { terrainHeightScale })` maps the grid onto world space `x, z in [-0.5, 0.5]` (row 0 = north = `-z`) with `y = height * terrainHeightScale`, alternating the cell diagonal in a checkerboard, and pre-lights two flat-normal triangles per cell with a fixed north-west light (azimuth `315°`, altitude `45°`, ambient `0.42`) and a 256-step height palette whose shadows turn blue. `terrainHeightScale` is the preview-only vertical relief as a fraction of terrain width: default `DEFAULT_TERRAIN_HEIGHT_SCALE = 0.25`, range `MIN_TERRAIN_HEIGHT_SCALE = 0.03` to `MAX_TERRAIN_HEIGHT_SCALE = 1.0`, must be finite `> 0` in the mesh builder (`RangeError` otherwise). It is never part of `TerrainParams`, never changes generation, and never affects export.
- **Ski overlay (`skiOverlay.ts`):** `renderSkiOverlay(canvas, skiSlopes, options?)` draws generated runs and hubs on top of a finished map or 3D view (`options.width` / `options.height`, defaulting to the canvas backing store; non-positive-integer dimensions throw `RangeError`). Runs are stroked with a white outline plus the color of `run.difficulty` from `SKI_OVERLAY_COLORS` (`getSkiRunColor`): `easy` green `#0f8f45`, `intermediate` blue `#1c5fd0`, `hard` red `#d3202c`, with line width scaling slightly with `run.width`. Above 20 runs, `getSkiOverlayScale` draws lines and markers finer, down to half size, so they stay apart. Top hubs are navy (`#14233c`) upward triangles, bottom hubs are slate (`#44546e`) circles, and manual hubs (`source === 'manual'`) add an orange inner ring. `options.scale` (default 1) sizes lines and markers for canvases with more pixels. `normalizedToCanvasPoint(point, width, height)` maps normalized terrain coords to `[0, width - 1]` / `[0, height - 1]` pixels; `clientPointToNormalized(clientX, clientY, rect)` maps a pointer click to clamped `[0, 1]` terrain coords (returns `{ x: 0, y: 0 }` for zero-size rects). `options.project` places points on another view and returns null for hidden ones, which splits the line there; the 3D view passes the projector that `renderTerrain3D` returns. The overlay is drawn when `skiSlopesEnabled`, `skiShowOverlay` and `heightmap.skiSlopes` are present; it never affects RAW export.
- **Water in the views (`waterOverlay.ts`):** one pale teal (`WATER_OVERLAY_COLOR`), never the blue of intermediate runs. `createWaterCover` works out once per terrain which share of each cell is under a lake or the sea; `renderWaterOverlay` colors it on the map. `renderRivers` draws rivers as lines with a minimum width so that they stay visible on large maps, in 3D through the projector. `createTerrain3DField` raises lake beds to the surface so lakes look flat. Order in every view: forest, water, ski runs.
- **Ground surfaces in the views (`surfaceOverlay.ts`):** `createSurfacePaint` mixes the colors once per map. `paintSurface` puts them on a drawn pixel and keeps its light and shadow; the map uses it through `renderSurfaceOverlay` and 3D through the `paint` option of `renderTerrain3D`, below everything else. **Heights** stays plain gray and shows no surface legend.
- **3D camera and rasterizer (`renderPreview3d.ts`):** `Terrain3DView` holds `yaw` (radians, unwrapped; 0 looks from the south), `pitch` (clamped to `[MIN_TERRAIN_3D_PITCH = 0.1, MAX_TERRAIN_3D_PITCH = 1.45]`), `zoom` (clamped to `[MIN_TERRAIN_3D_ZOOM = 0.55, MAX_TERRAIN_3D_ZOOM = 1.75]` around base camera distance `2.55`), and `panX` / `panY` (target offset in the camera's right/up basis, clamped to radius `MAX_TERRAIN_3D_PAN = 0.6`). `DEFAULT_TERRAIN_3D_VIEW` is yaw `-0.55`, pitch `0.6`, zoom `1`, pan `0`. `normalizeTerrain3DView` clamps the view and throws `RangeError` on non-finite values; `getTerrain3DPanScale(zoom, width, height)` returns target pan units per pointer pixel. `renderTerrain3D(canvas, mesh, view, options)` projects all mesh vertices once (FOV `TERRAIN_3D_FOV_DEGREES = 38`, look-at target at `y = terrainHeightScale * 0.35`), paints a pale vertical gradient and a ground shadow plate, then software-rasterizes every triangle with barycentric edge functions into a cached RGBA `Uint32Array` framebuffer and `1/depth` buffer (flat triangle color, per-pixel depth test) before one `putImageData`. Near-plane vertices are skipped (`depth <= 0.05`). Pixel, depth, and projection scratch buffers are cached per canvas in a `WeakMap`, so orbit/pan/zoom frames allocate nothing grid-sized and stay fast. `renderTerrain3DPixels(mesh, view, width, height)` is the pure DOM-free core used by tests and returns opaque row-major RGBA. Width/height must be positive integers; invalid options throw `RangeError`. Forests (`createTerrain3DForest`) and lakes (`createTerrain3DWater`), each made once, are passed as `tints` and colored after the triangles: `tintTerrain` works out the map position of every drawn pixel from the depth buffer, so patches keep their real outline on the coarse mesh. The returned `Terrain3DProjector` gives the canvas position of a map point on the drawn surface, or null where the depth buffer shows something nearer; it is only valid until the next frame. `renderTerrain3DFrame` is the DOM-free version of both. Like the 2D preview, 3D previews always read the canonical heightmap orientation and never apply export flags.

## UI rules (`src/App.tsx`, `src/components/`, `src/presets.ts`)

- **Layout:** the app fills the window and only the settings panel scrolls. From `md` (768px) up: a top bar (preset, seed, export), the groups on the left, the terrain in the middle, the open group on the right, and a footer with size and status. On a phone: top bar, terrain (42% of the height), groups as tabs, settings; no footer. Inside the view, sizes follow its own width (container queries, 600px), not the window's.
- **Style:** printed ski map. Light only, Barlow from `@fontsource/barlow` (bundled, so the app works offline), navy `ink` for text and for what is selected, thin `line` dividers, no cards or shadows except the preset menu. Colors are theme tokens in `index.css`. Green, blue and red are only for ski runs. There is no component library.
- **Words:** plain names from the user's side ("Raise valleys", not "Valley Floor"), sentence case. Rarely needed settings go under Advanced (`MoreSettings`). Code, presets and preset files keep the engine's names.
- **State and worker flow:** `App.tsx` owns `resolution` (`StandardResolution`, default `1025`), seed text, `shaping`, `exportSettings`, `previewMode` (`'hillshade' | 'grayscale'`), `previewKind` (`'2d' | '3d'`, default `'3d'`), `group` and `exportOpen` (which panel is open), `startShaping` (the preset or settings file that Reset goes back to), `presetNotice`, `hubPlacementMode` (`SkiHubKind | null`), and the latest `{ heightmap, seed, worldHeight, softened, rained, generationMs }` result. Preview state (`previewKind`, `previewMode`) is deliberately excluded from `generationParams`, so switching 2D/3D, changing shading, or orbiting never triggers generation and never disables export. `MapSizeControls` offers `513`, `1025`, `2049`, and `4097` plus, under **Small test maps**, `33`, `65`, `129`, and `257`; all options come from Unity's standard resolution list. The worker effect is keyed by `createGenerationKey(generationParams)` (using a `generationParamsRef` so the latest params are passed): it normalizes away preview-only ski changes (but keeps `softenMountains`, and `worldHeight` while rain, softening or water is on), water settings while water is off and rain settings while rain is off, so toggling `skiShowOverlay`, editing `skiManualHubs` while `skiHubMode === 'auto'`, or changing any ski setting while `skiSlopesEnabled === false` never spawns a worker, while all generation-affecting ski edits do. Any generation-key change sets status to `'generating'`, debounces for 120 ms, then calls `generateHeightmapInWorker(params, signal)`. Effect cleanup cancels the timer and aborts the in-flight worker. Status is `'idle' | 'generating' | 'ready' | 'error'`. The previous terrain stays visible, with a "Making terrain" label over it, until the new result arrives.
- **Export flags never trigger generation:** `generationParams` is built with fixed `DEFAULT_EXPORT_SETTINGS`; `byteOrder` and `flipY` live in separate `exportSettings` state. `terrainParams` layers the current export settings on top, and `handleExport` maps them as `littleEndian = terrainParams.byteOrder === 'little'` and `flipY = terrainParams.flipY` when calling `downloadRawHeightmap`. Export is enabled only when `status === 'ready'`, so the file always matches the displayed preview and seed. `generationMs` is measured around the worker call (worker startup + compute + transfer) and shown in the footer.
- **Seed input:** `parseSeedInput` trims the field; safe integer strings become numeric seeds, everything else (non-integers, text, empty -> `0`) is passed as a string for deterministic hashing. **Shuffle** fills a random 6-digit integer. The seed field keeps the raw text; generation and filenames use the parsed seed.
- **Preset file save / load (`src/presetFile.ts`, `PresetPicker.tsx`):** `PresetPicker` hosts **Save settings to file** and **Open settings file** in the preset menu, with a hidden `<input type="file" accept=".json,application/json">` triggered by the open button (its value is cleared after each pick so the same file can be re-imported). `PresetFileState` captures `{ resolution, seedInput, tile, shaping, forest, textures, exportSettings, preview: { kind, mode, terrainHeightScale, detail } }`; `createPresetDocument` / `serializePresetJson` emit a pretty-printed JSON document with `format: "strata-preset"`, `version: 1`, `resolution`, `seed` (raw seed input text), `tile`, `shaping`, `forest`, `textures`, `exportSettings`, and `preview`. `parsePresetJson(text)` throws only for invalid JSON, non-object JSON, an explicit foreign `format`, or an unsupported explicit `version`; inside a recognised preset every missing or invalid field (resolution must be in `SUPPORTED_RESOLUTIONS`, numbers must be finite and within the same UI slider/engine ranges used by the controls, integers must be whole, enum/boolean types must match) falls back to its default and is listed in `issues`. `forest` or `textures` missing from an older file means the defaults, without an issue. `tile` missing from an older file means the centre, without an issue. `lowestSummit` missing from an older file takes `0.85` without an issue, and missing water or rain settings mean no water and no rain. Ski fields use `SKI_RANGES`; a ski number missing from an older file takes its default without an issue, and run counts that do not add up to 1-100 are all replaced; `shaping.skiManualHubs` must be an array, and each entry is validated for non-empty string `id`, `kind` `top`/`bottom`, and finite `x`/`y` in `[0, 1]` — invalid entries are dropped with an issue path `shaping.skiManualHubs[i]`, a missing/non-array value falls back to `[]` with issue `shaping.skiManualHubs`, and exported documents deep-copy the hubs array so loading/editing never shares objects. `App.tsx` applies the validated state in one batched update (so the worker regenerates at most once), clears the RAW export notice and any active hub placement mode, and shows `Saved <filename>` / `Opened <filename>` or a warning listing the fallback fields at the top of the settings panel; selecting a starter preset clears the preset notice and placement mode. `downloadPresetJson(state)` builds a browser Blob download named `strata-preset_<sanitized-seed>.json` (or `strata-preset.json` when the seed has no usable characters). Imported `preview` settings restore the 2D/3D choice and shading but remain preview-only; `terrainHeightScale` stays in the format, but the app always shows true proportions and ignores it; imported `shaping` still does not match a starter preset when `edgeFlatten`, any ski field, or any other field differs.
- **Presets (`src/presets.ts`):** `TERRAIN_PRESETS` defines Sharp Alpine Ridges, Broad Rolling Peaks, Stepped Highland, Central Island Peak, Fractured Island & Crags, and Ski Resort (metric mountains, ski slopes on) as complete `ShapingParams` (including `lacunarity`, `gain`, terracing, island/coast, fracture, erosion, edge-flatten, and ski settings). `DEFAULT_ISLAND` holds the off-by-default island values (`islandBorderHeight: 0`, `islandRadius: 0.75`, `islandFalloff: 2`, `islandNoiseWarp: 0.15`); `DEFAULT_COAST` holds `coastDetail: 0.55`, `coastJaggedness: 0.45`, `coastalShelfWidth: 0.12`; `DEFAULT_FRACTURE` holds `breakOffStrength: 0.35`, `breakOffScale: 3.5`, `cliffSteepness: 0.4`; `DEFAULT_EROSION` holds `erosionIterations: 0`, `erosionTalus: 0.004`, `erosionStrength: 0.45`; `DEFAULT_RAIN` holds `rainEnabled: false`, `rainStrength: 0.25`, `rainUnevenness: 0.9`; `DEFAULT_EDGE` holds `edgeFlatten: 0` (every starter preset starts with edge flattening off); `DEFAULT_SKI` holds the disabled ski defaults (`skiSlopesEnabled: false`, `skiHubMode: 'hybrid'`, 3 easy, 4 intermediate and 3 hard runs, and the spec's limits, `skiShowOverlay: true`, `skiManualHubs: []`), spread into every starter preset with its own empty `skiManualHubs`. Central Island Peak enables island mode; Fractured Island & Crags enables island mode with higher coast detail/jaggedness, stronger break-off at a finer scale, steeper cliffs, and `erosionIterations: 8` (every other starter preset keeps erosion off at `0`). Selecting a preset replaces all shaping values (so terracing, island mode, coastline, fracture, erosion, edge, or ski settings cannot leak between presets) while keeping seed, resolution, and export settings. `buildTerrainParams` clones `skiManualHubs` entries so engine params never alias UI state. `findMatchingPresetId` compares every shaping field, including erosion controls, `edgeFlatten`, all ski fields, and deep manual-hub equality, and returns `null` after manual slider/overlay/hub edits.
- **Preset menu (`PresetPicker.tsx`):** a native popover (`#preset-menu`). Its pictures are real 3D renders of each preset with the default seed, made in workers (`generateThumbnailInWorker`, 129 samples of an 8 km map, no ski runs) the first time it opens. The button shows **Custom** when `findMatchingPresetId` returns `null`.
- **Groups (`SettingsNav.tsx`):** Map size, Mountains, Cliffs, Coast, Erosion, Edges, Rivers and lakes, Ski runs, Forest, Textures. Coast, Erosion, Rivers and lakes, Ski runs, Forest and Textures are optional: the list shows On or Off, and their settings appear only while on. Erosion has two switches, **Rain** (`rainEnabled`) and **Rockslides** (off at `erosionIterations = 0`, switches on with 8), and is On while either is. Turning off terraces or the coast keeps the stored values. **Reset** appears once a group differs from `startShaping` and puts back the fields in `GROUP_KEYS` (`App.tsx`; add new shaping fields there); it never touches manual hubs. Forest resets to `DEFAULT_FOREST` and Textures to `DEFAULT_SURFACES`.
- **Settings:** every number is a `SliderField` with id `param-<name>` for the slider and `param-<name>-number` for the typed value, which is applied on Enter or blur, clamped and rounded to the step; Escape cancels. `factor` and `unit` change only how a value is shown (shares as percent, talus times 1000). Controls update React state, never the engine directly.
- **Map size (`MapSizeControls.tsx`):** **Tallest summit** (`param-world-height`, 100-5000 m) and **Lowest summit** (`param-lowest-summit`, 30-100%), shown only while `mountainSize > 0`.
- **Ski runs (`SkiSlopesControls.tsx`):** run counts are kept between 1 and 100 together (`data-testid="ski-layout-readout"`). **Soften mountains for skiing** stays available while ski runs are off. If runs are missing or manual hubs are unused, `summarizeSkiRuns` explains it at the top of the group (`data-testid="ski-missing-runs"`), and the legend in the view links there. Lift hubs are **Automatic**, **Both** or **Only mine** (`skiHubMode` `auto`, `hybrid`, `manual`).
- **Hub placement:** a toggle (`handleHubPlacementModeChange`) that switches to the map and turns `skiShowOverlay` on; `handlePlaceManualHub` appends a hub with a unique `manual-<kind>-<n>` ID and clamped `[0, 1]` coordinates. It ends when ski runs are turned off, hubs become automatic, another group, the 3D view or the export panel opens, or a preset is picked or opened. Neighbours cannot have manual hubs.
- **Neighbouring terrains (`TileGrid.tsx`):** a mini-map in the corner of the view: one canvas of the whole grid under 25 buttons (north up, `aria-pressed`, arrow keys move the focus), with the selected place in `data-testid="tile-readout"`. `App.tsx` keeps `tile` in state and in `generationParams`, so a click generates that terrain like any other change; the grid preview has its own key without the tile and its own worker call. The selection stays when settings change.
- **Terrain view (`PreviewPanel.tsx`):** one segmented control picks **3D**, **Map** (hillshade) or **Heights** (grayscale). `placeCanvas` gives 3D the whole view and centres a square map clear of the legend and mini-map; a `ResizeObserver` redraws it. 3D uses true proportions: `terrainHeightScale` is the summit height divided by the map size, clamped to the renderer's range. **Detail** (`view-3d-detail`, `previewDetail` in `App.tsx`, `preview.detail` in settings files) sets the mesh size, 128 by default; above `MOVING_TERRAIN_3D_GRID_SIZE` (257) that coarser mesh stands in until the camera has been still for `SETTLE_MS`. The field is resampled once per heightmap and detail; the camera never causes a redraw of the map. Dragging orbits, right-, middle- or Shift-drag pans, the wheel zooms (native non-passive listener), and double-click or **Reset view** goes back to the start. Runs and forests are drawn in every view: on the map with `renderSurfaceOverlay`, `renderForestOverlay`, then water, then `renderSkiOverlay`; in 3D with the `paint` and `tints` options of `renderTerrain3D`, then `renderRivers` and `renderSkiOverlay` with its projector. The legend (`ski-run-legend`, `forest-legend`, `water-legend`) shows in every view, `surface-legend` in 3D and Map. The view never applies export flags, and export always encodes `result.heightmap`, never canvas pixels.
- **Export panel (`ExportPanel.tsx`):** opens in place of the settings group. **Save terrain** is enabled only when `status === 'ready'`; **Save ski, forest and water data** also needs `hasSkiData(result.heightmap, forest)`, and **Save textures** needs Textures to be on. They use the seed stored with the result and `resultWorldHeight`, so the files always match the terrain on screen. **Save several terrains** (`SaveSeveral.tsx`) shows one line instead of its controls without `showDirectoryPicker`. Its state lives in `useSaveSeveral`, called by `App.tsx`, so closing the panel or changing settings does not disturb a save. **Enter these in Unity** lists the Import Raw values, Terrain Size and Transform position (`data-testid="unity-terrain-position"`, `x = tile.x * size`, `z = -tile.y * size`) and follows the resolution and file options at once. **File options** hold byte order (Windows by default) and **Flip rows for Unity** (on by default). Keep `index.html`'s inline SVG favicon so there is no missing-asset 404.

## Engine and worker rules

- `noise.ts`: `seedToUint32`, `mulberry32` (setup-only PRNG), `createPermutation`, allocation-free 2D gradient noise in `[-1, 1]`, and allocation-free jittered cellular noise `cellularNoise2D(x, y, permutation, out)` writing `[F1, F2 - F1, nearestCellValue]` into a reusable `out` buffer (9-cell neighborhood, jitter within `[0.08, 0.92]` per cell). Keep all noise dependencies in-house.
- `generateHeightmap.ts`: validates parameters with `RangeError` (including erosion bounds: integer `erosionIterations` in `0..40`, `erosionTalus` in `0.0005..0.02`, `erosionStrength` in `0..1`; `edgeFlatten` in `0..1`; and ski bounds regardless of `skiSlopesEnabled`: booleans for `skiSlopesEnabled` / `skiShowOverlay`, `skiHubMode` in `auto` / `manual` / `hybrid`, every number in `SKI_RANGES`, whole run counts adding up to 1-100, `skiManualHubs` an array of objects with string `id`, `kind` `top`/`bottom`, and finite `x`/`y` in `0..1`). It allocates one `Float32Array(resolution * resolution)`, precomputes octave matrices/offsets, a 4096-segment power lookup table, and (in island mode) a 1024-segment falloff lookup table, and does no per-sample object allocation or PRNG calls (reusable `Float64Array(3)` for cellular noise; reusable `Float64Array(8)` for erosion shares; a setup-time `Float64Array(resolution)` of column edge distances for edge flattening). Thermal erosion updates the height buffer in place with no extra grid-sized scratch buffer, skips the pass entirely when disabled, and alternates sweep direction per iteration. Pass 5 edge flattening skips entirely when `edgeFlatten <= 0`, updates the buffer in place, and reads `valleyFloor` / `islandBorderHeight` as its target without touching PRNG state. Pass 6 calls `applySkiSlopes` (skipped when `skiSlopesEnabled` is false) and attaches its returned `SkiSlopesData` to the result. Same parameters must produce bit-identical output. Avoid `Math.random`, time, or unordered parallelism inside generation. Ski runs, break-off, coastline, and erosion are the heaviest parts; keep their per-sample math allocation-free and preserve the interior/border fast paths so 4097×4097 stays practical in the Web Worker.
- `generateSkiSlopes.ts` and the `ski*.ts` engine files: keep them deterministic and free of PRNG draws, and keep `skiSlopesEnabled = false` height-bit-identical. Only recompute the window around a run (`SlopeBuilder.rebuild`); per-run grid-sized allocations are too slow at `4097x4097`. Keep `limitChange` as the last step of every terrain change, and never write to the heightmap after the checks. Generation should stay under 20 s at 2049 and 90 s at 4097 with the default runs; many more runs take longer. `checkSurface` must average gradients over exactly `GRADIENT_WINDOW`, like `skiMeasure.ts` does.
- **Web Worker:** UI code should call `generateHeightmapInWorker(params, signal?)` from `heightmapWorkerClient.ts`, not `generateHeightmap` directly for large grids. Each call uses a dedicated module worker (`heightmap.worker.ts`) and, for large maps, helpers that sample and make rain; it transfers the ~67 MB buffer at 4097x4097 instead of copying it, and terminates on settle. The optional `skiSlopes` payload rides along via structured clone while only `heightmap.data.buffer` is in the transfer list. While ski runs are made, the worker posts `{ id, progress: { done, total } }` messages, which reach the UI through `onProgress` and show as "Trying ski run 12 of 50" over the terrain (`data-testid="ski-progress"`). Aborting the `AbortSignal` terminates the worker and rejects with an `AbortError`. Workers are the only place generation should run in the browser.
- **Several cores (`samplePool.ts`, `sampling.ts`):** sampling the raw field is the slowest part of a large map, and every sample depends only on its own position. `countHelpers` picks 2-8 helpers from `navigator.hardwareConcurrency` and the map size, or none on one core, on small maps without rain and where the browser does not tell. Helpers take bands of rows one at a time, so slow cores do not hold up fast ones. The number of cores must never affect the result. If helpers cannot start or one fails, `sampleInParallel` resolves to null and the main worker samples everything itself; keep that fallback. Rain is shared the same way, block by block, once the samples are there (`rainInParallel`); blocks that no helper made are made by the main worker. Erosion and ski runs stay on one core because each step depends on the ones before.
- **Reuse:** `heightmapWorkerClient.ts` keeps the latest terrain from before ski runs, so changing ski settings only makes the runs again. `terrainKey` decides whether it still fits; it counts every field that is not named `ski*` or known to be harmless. Raw samples and reused terrain are options of `generateTerrain` that save work and never change its result.
- **Route search speed (`skiRouting.ts`):** `expand` runs millions of times per map. Keep it a function of its own with no calls through changing closures, or the engine stops optimising it. A search leaves notes in `blocked` that later searches read, so skipping or reordering searches can change the runs.
- Keep `npm test` green when changing noise, shaping order, seeding, export layout, preview sampling, ski generation, ski overlay, starter presets, or preset file schema; add cases for new behavior and preserve the exact `[width, height, Float32Array]` (plus optional `skiSlopes`) contract. `npm test` runs all twenty-nine test files listed in `package.json` (heightmap engine, ski slopes, map scale, mountain layout, neighbouring terrains, shared sampling, rain, rain on whole terrains, water, ski measurements, ski blending, ski checks, ski profiles, ski routing, mountain softening, export, ski data export, surface export, files of terrain sets, forests, ground surfaces, 2D preview, 3D preview, water overlay, ski overlay, presets, preset file, saving terrain sets, ski summary).
