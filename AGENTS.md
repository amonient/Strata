# AGENTS.md

Strata is a local-only Vite + React + TypeScript + Tailwind CSS app for generating low-poly stylized mountain heightmaps for Unity terrains. Keep it small and well-typed: no backend, no 3D engine, no node-graph library, and no dependencies unless they clearly earn their place.

## Commands

Requires Node.js `^20.19.0` or `>=22.12.0` (Vite 8).

```sh
npm install        # install dependencies
npm run dev        # start the Vite dev server with HMR
npm run typecheck  # TypeScript project check only
npm test           # Node test runner + tsx engine tests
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
├── vite.config.ts                # React + Tailwind Vite plugins
└── src/
    ├── main.tsx                  # React entry
    ├── App.tsx                   # main generator UI: state, worker orchestration, export
    ├── index.css                 # Tailwind import + base styles
    ├── presets.ts                # starter presets, UI shaping/export types, seed + param builders
    ├── presets.test.ts           # seed parsing, preset matching, param builder tests
    ├── format.ts                 # duration / file-size display helpers
    ├── types/
    │   └── terrain.ts            # terrain and heightmap contracts
    ├── components/
    │   ├── PresetPicker.tsx      # starter preset cards
    │   ├── OutputControls.tsx    # resolution buttons + seed input / Randomize Seed
    │   ├── ShapingControls.tsx   # sculpting sliders + terracing, island/coast, fracture panels
    │   ├── PreviewPanel.tsx      # 512px canvas preview + Hillshade/Heightmap toggle
    │   ├── ExportPanel.tsx       # byte order, Flip Y, Export .RAW, status + timing
    │   ├── SliderField.tsx       # labelled range slider primitive
    │   └── SegmentedControl.tsx  # segmented toggle button group primitive
    └── engine/
        ├── noise.ts              # seed conversion, PRNG, 2D gradient + cellular noise
        ├── generateHeightmap.ts  # ridged multifractal generator + shaping, coast, fractures
        ├── exportRaw.ts          # 16-bit Unity .raw encoder, filenames, download
        ├── renderPreview.ts      # fast grayscale / hillshade canvas preview
        ├── heightmapWorkerClient.ts # main-thread worker API
        ├── heightmap.worker.ts   # Web Worker entry
        ├── workerProtocol.ts     # worker message types
        ├── generateHeightmap.test.ts
        ├── exportRaw.test.ts
        └── renderPreview.test.ts
```

## Core types (`src/types/terrain.ts`)

| Type | Definition |
| --- | --- |
| `SUPPORTED_RESOLUTIONS` | `[33, 65, 129, 257, 513, 1025, 2049, 4097]` as a readonly tuple: Unity Terrain's standard power-of-two + 1 texel resolutions. |
| `StandardResolution` | Union of the supported resolutions above. |
| `TerrainResolution` | `StandardResolution \| number`; custom square integer sizes >= 2 are also accepted by the engine. |
| `Seed` | `string \| number`. Integer numbers map directly to uint32 (`-1` -> `0xffffffff`); strings and non-integer numbers are hashed. Generation is deterministic for identical parameters. |
| `ByteOrder` | `'little' \| 'big'`. |
| `TerrainParams` | `resolution`, `seed`, `scale`, `octaves`, `lacunarity`, `gain` (persistence), `ridgeSharpness`, `warpStrength`, `warpScale`, `valleyFloor`, `terraceSteps`, `terraceStrength`, `invert`, `breakOffStrength`, `breakOffScale`, `cliffSteepness`, `islandMode`, `islandBorderHeight`, `islandRadius`, `islandFalloff`, `islandNoiseWarp`, `coastDetail`, `coastJaggedness`, `coastalShelfWidth`, `byteOrder`, `flipY`. |
| `Heightmap` | `{ data: Float32Array; width: number; height: number }`. |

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
- `islandMode` (boolean, default `false`) and coastline controls: when enabled, masks the shaped field with a coastline-shaped falloff and blends it onto flat border land. `islandBorderHeight` in `[0, 1]` (default `0`) is the flat surrounding height `n`; `islandRadius` in `[0.1, 1]` (default `0.75`) is the normalized distance from center where the mountain mask reaches zero; `islandFalloff` in `[0.1, 5]` (default `2`) is the exponent of the shelf falloff curve; `islandNoiseWarp` in `[0, 0.5]` (default `0.15`) is the low-frequency shoreline perturbation; `coastDetail` in `[0, 1]` (default `0.55`) adds smooth and folded ridged detail for coves, peninsulas, and rocky headlands; `coastJaggedness` in `[0, 1]` (default `0.45`) sharpens shoreline indentations and inlets; `coastalShelfWidth` in `[0, 0.5]` (default `0.12`) sets the transition band from flat border to full inland terrain (`0` is a sheer coastal cliff). When `islandMode` is `false`, the island and coastline parameters are validated but ignored.
- `byteOrder` and `flipY` are serialization-only; `generateHeightmap` ignores them.

## Heightmap conventions

- **Canonical buffer:** `Heightmap.data` is row-major, `index = row * width + column`, with exactly `width * height` finite `Float32Array` samples. Generated grids are square: `width === height === params.resolution`.
- **Orientation:** row `0` is the top/north edge and column `0` is the left/west edge, matching image and canvas order.
- **Generation pipeline:** raw ridged field -> optional break-off/fracture pass (when `breakOffStrength > 0`) -> normalize by its observed min/max to `[0, 1]` -> optional `cliffSteepness` curve -> terrace blend -> valley-floor blend -> optional invert -> clamp to `[0, 1]` -> optional Island Mode coastline + shelf mask -> clamp to `[0, 1]`. With `valleyFloor = 0`, `invert = false`, and `islandMode = false`, output spans exactly `[0, 1]`. With `valleyFloor > 0`, non-inverted output spans `[valleyFloor, 1]`; inverted output spans `[0, 1 - valleyFloor]`. Never store raw noise or world-unit elevations in `Heightmap`.
- **Break-off / fracturing:** for each raw sample (`u = column / (resolution - 1)`, `v = row / (resolution - 1)`), a low-frequency two-field warp (`CELL_WARP_FREQUENCY = 3.2`, `CELL_WARP_AMOUNT = 0.85`) bends a jittered cellular (Worley) grid evaluated at `breakOffScale` cells across the grid. `cellularNoise2D` returns F1, cell-border distance `F2 - F1`, and a hashed per-cell block value. Cell-border rifts use `smoothstep(edge / CELL_RIFT_WIDTH)` with `CELL_RIFT_WIDTH = 0.2`; a secondary ridged fault noise at `breakOffScale * 1.05` carves zero-crossing rifts with `smoothstep(|fault| / FAULT_RIFT_WIDTH)` (`0.2`). High elevations take a larger per-block height offset (`blockFactor`) and rift cuts (`riftFactor`) than lowlands, scaling with `breakOffStrength`; `breakOffStrength = 0` skips the pass entirely.
- **Cliff steepness:** after normalization, `cliffHeight = smoothstep(smoothstep(height))` and `height += (cliffHeight - height) * cliffSteepness`. Both smoothsteps fix `0` and `1`, so the `[0, 1]` span is preserved.
- **Island Mode & coastline:** normalized distance is `d = 2 * sqrt((u - 0.5)^2 + (v - 0.5)^2)`, so `d = 0` at the center and `d = 1` at edge midpoints (corners reach `sqrt(2)`). `d` is perturbed only in a band near the edge, scaled by `edgeFade = min(1, min(edgeX, edgeY) / ISLAND_EDGE_FADE)` where `edgeX = min(u, 1 - u)`, `edgeY = min(v, 1 - v)`, and `ISLAND_EDGE_FADE = 0.14`; `edgeFade` is `0` on the grid boundary. The perturbation is `islandNoiseWarp * noise(freq 1.6)` plus, when `coastDetail > 0`, a coastline signal: 4 weighted smooth octaves (frequencies `[3.2, 6.7, 14.1, 29]`, weight ratio `0.64`) and 3 folded ridged octaves `2 * |noise| - 1` (frequencies `[2.6, 5.4, 11.3]`, weight ratio `0.68`). The smooth signal is signed-power sharpened by `1 + 1.5 * coastJaggedness`, mixed with ridges by `ridgeMix = 0.7 * coastJaggedness`, then gained (`* 1.5 + 0.22`) and clamped to `[-1, 1]` before scaling by `detailAmplitude = coastDetail * (0.36 + 0.3 * coastJaggedness)`. Coastline noise fields each consume two seeded offsets drawn after the island warp offsets. The shelf factor is `t = clamp((islandRadius - d) / coastalShelfWidth, 0, 1)`, the mask is `m = t ^ islandFalloff` (evaluated through a 1024-segment lookup table), and the final height is `clamp(islandBorderHeight + h * m, 0, 1)`. With `coastalShelfWidth = 0`, the mask is a crisp step: `1` when `d < islandRadius`, else `0`. Fast paths skip coastline noise and mask lookup far outside and far inside the coast. Because `islandRadius <= 1` and the perturbation fades to zero at the edges, every boundary row/column sample equals `islandBorderHeight` exactly (as a Float32), so adjacent terrains and water planes meet without seams. Break-off offsets are drawn before the island offsets; turning island mode off leaves the non-island output bit-identical for the same break-off/cliff settings.
- **Serialization flags:** `byteOrder` and `flipY` affect raw export only and must never mutate the canonical buffer. Raw exports are headerless, unsigned 16-bit samples (`round(height * 65535)`), row by row. `byteOrder: 'little'` is the Unity-on-Windows default. `flipY: true` writes rows bottom-to-top (last buffer row first), which matches Unity's bottom-up raw import order; row `0` remains the top row in memory. Previews never apply these flags.

## RAW export and preview rules

- **Encoding (`exportRaw.ts`):** `encodeRawHeightmap(heightmap, { littleEndian, flipY })` validates the buffer, clamps every sample to `[0, 65535]` (`NaN`/negative -> `0`, `>= 1`/`Infinity` -> `65535`), and writes via `DataView.setUint16` into an `ArrayBuffer` of exactly `width * height * 2` bytes. Defaults are `littleEndian: true` and `flipY: true` (Unity-ready, bottom row first). When wiring UI parameters, map `littleEndian = params.byteOrder === 'little'` and `flipY = params.flipY`.
- **Files and download:** `createRawFileName({ width, height, name, seed })` produces names such as `mountain_2049x2049_seed-1234.raw` (default prefix `mountain`; unsafe characters are sanitized). `downloadRawHeightmap(heightmap, options)` encodes, triggers a browser download via a Blob URL, and returns the filename. Keep blob creation and anchor clicking in the browser only; encoding is pure and Node-testable.
- **Unity Terrain Import Raw checklist (also documented at the top of `exportRaw.ts`):**
  - Depth: **16 Bit** (headerless unsigned 16-bit; file size must be `resolution * resolution * 2`).
  - Resolution: exact exported `width x height`. Supported presets use Unity's standard power-of-two + 1 sizes (`33`, `65`, `129`, `257`, `513`, `1025`, `2049`, `4097`), and the importer field must match the file.
  - Byte Order: **Windows** for `littleEndian: true` (default), **Mac** for `littleEndian: false` (big-endian).
  - Flip Vertically: leave **Off** when exporting with the default `flipY: true` because rows are already bottom-up. If exporting `flipY: false` (top row first), turn **Flip Vertically On** to compensate.
  - Terrain Size: raw values are normalized. Unity maps `0` to terrain base and `65535` to full Terrain Height. Set Terrain Width/Length/Height in metres, e.g. Width `4000`, Length `4000`, Height `600`; these are scene settings and do not change the file.
- **Preview (`renderPreview.ts`):** `renderPreview(canvas, heightmap, options)` builds an `ImageData` and draws it with `putImageData`. Modes: `'hillshade'` (default, directional lambert shading from height gradients; default sun azimuth `315°`, altitude `45°`, ambient `0.2`, exaggeration `1`) and `'grayscale'` (height mapped directly to gray). `renderPreviewPixels(heightmap, width, height, options)` is the DOM-free core used by tests.
- **Preview sizing:** target size is `options.width` / `options.height` when passed, otherwise the canvas backing-store size. Prefer `512x512` or `768x768` canvases; CSS may scale them up. Downscaling (`target <= source` on both axes) uses exact area averaging so ridges survive and 4097x4097 -> 512 stays fast; upscaling uses bilinear interpolation. Never serialize canvas pixels; export from the canonical `Heightmap` only.

## UI rules (`src/App.tsx`, `src/components/`, `src/presets.ts`)

- **Layout:** desktop (`lg` and up) is a two-column dashboard: controls on the left (presets -> output -> shape -> export) and a sticky 420px preview on the right. Below `lg`, the preview comes first, then the controls (CSS order), and the export panel sits at the bottom. Styling is Tailwind utility classes on stone/emerald tones; there is no component library.
- **State and worker flow:** `App.tsx` owns `resolution` (`StandardResolution`, default `1025`), seed text, `shaping`, `exportSettings`, `previewMode` (`'hillshade' | 'grayscale'`), and the latest `{ heightmap, seed, generationMs }` result. `OutputControls` offers quick resolution buttons for `513`, `1025`, `2049`, and `4097` plus a secondary group for small test grids `33`, `65`, `129`, and `257`; all options come from Unity's standard resolution list. Any change to generation parameters sets status to `'generating'`, debounces for 120 ms, then calls `generateHeightmapInWorker(generationParams, signal)`. Effect cleanup cancels the timer and aborts the in-flight worker. Status is `'idle' | 'generating' | 'ready' | 'error'`. The previous preview stays visible (dimmed with an "Updating terrain…" overlay) until the new result arrives.
- **Export flags never trigger generation:** `generationParams` is built with fixed `DEFAULT_EXPORT_SETTINGS`; `byteOrder` and `flipY` live in separate `exportSettings` state. `terrainParams` layers the current export settings on top, and `handleExport` maps them as `littleEndian = terrainParams.byteOrder === 'little'` and `flipY = terrainParams.flipY` when calling `downloadRawHeightmap`. Export is enabled only when `status === 'ready'`, so the file always matches the displayed preview and seed. `generationMs` is measured around the worker call (worker startup + compute + transfer) and shown in the Export panel status line.
- **Seed input:** `parseSeedInput` trims the field; safe integer strings become numeric seeds, everything else (non-integers, text, empty -> `0`) is passed as a string for deterministic hashing. `Randomize Seed` fills a random 6-digit integer. The seed field keeps the raw text; generation and filenames use the parsed seed.
- **Presets (`src/presets.ts`):** `TERRAIN_PRESETS` defines Sharp Alpine Ridges, Broad Rolling Peaks, Stepped Highland, Central Island Peak, and Fractured Island & Crags as complete `ShapingParams` (including `lacunarity`, `gain`, terracing, island/coast, and fracture settings). `DEFAULT_ISLAND` holds the off-by-default island values (`islandBorderHeight: 0`, `islandRadius: 0.75`, `islandFalloff: 2`, `islandNoiseWarp: 0.15`); `DEFAULT_COAST` holds `coastDetail: 0.55`, `coastJaggedness: 0.45`, `coastalShelfWidth: 0.12`; `DEFAULT_FRACTURE` holds `breakOffStrength: 0.35`, `breakOffScale: 3.5`, `cliffSteepness: 0.4`. Central Island Peak enables island mode; Fractured Island & Crags enables island mode with higher coast detail/jaggedness, stronger break-off at a finer scale, and steeper cliffs. Selecting a preset replaces all shaping values (so terracing, island mode, coastline, or fracture settings cannot leak between presets) while keeping seed, resolution, and export settings. `findMatchingPresetId` drives the active preset highlight and returns `null` after manual slider edits.
- **Sliders:** Mountain Scale, Ridge Sharpness, Octaves, Valley Floor, Domain Warp Strength, Warp Scale; optional Terrace Steps / Terrace Strength; optional Island Mode controls (Border Height, Island Radius, Falloff Curve, Shoreline Warp, Coast Detail, Coast Jaggedness, Coastal Shelf Width); and a Fracturing & Cliffs panel (Break-Off Strength, Break-Off Scale, Cliff Steepness) that applies to the mountain field regardless of island mode. Disabling the terracing toggle passes `terraceSteps: 0` and `terraceStrength: 0` to the engine while keeping the stored slider values. Disabling Island Mode passes `islandMode: false` (island and coastline sliders are disabled but keep their stored values). Slider inputs update React state, never the engine directly.
- **Preview:** `PreviewPanel` renders a fixed 512x512 backing-store canvas with `renderPreview` and `exaggeration: 0.6`; the "Hillshade" toggle maps to `'hillshade'` and "Heightmap" maps to `'grayscale'`. Previews never apply export byte order or flip Y. Export always encodes `result.heightmap`, never canvas pixels.
- **Export panel:** defaults to Windows / little-endian and Flip Y on; the helper copy tracks the Flip Y setting (on -> leave Unity's Flip Vertically off; off -> turn it on). Shows the 16-bit RAW size, target filename, generation status/time, and a `Saved <filename>` notice after a download. Keep `index.html`'s inline SVG favicon so there is no missing-asset 404.

## Engine and worker rules

- `noise.ts`: `seedToUint32`, `mulberry32` (setup-only PRNG), `createPermutation`, allocation-free 2D gradient noise in `[-1, 1]`, and allocation-free jittered cellular noise `cellularNoise2D(x, y, permutation, out)` writing `[F1, F2 - F1, nearestCellValue]` into a reusable `out` buffer (9-cell neighborhood, jitter within `[0.08, 0.92]` per cell). Keep all noise dependencies in-house.
- `generateHeightmap.ts`: validates parameters with `RangeError`, allocates one `Float32Array(resolution * resolution)`, precomputes octave matrices/offsets, a 4096-segment power lookup table, and (in island mode) a 1024-segment falloff lookup table, and does no per-sample object allocation or PRNG calls (reusable `Float64Array(3)` for cellular noise). Same parameters must produce bit-identical output. Avoid `Math.random`, time, or unordered parallelism inside generation. Break-off and coastline passes are the heaviest additions; keep their per-sample math allocation-free and preserve the interior/border fast paths so 4097×4097 stays practical in the Web Worker.
- **Web Worker:** UI code should call `generateHeightmapInWorker(params, signal?)` from `heightmapWorkerClient.ts`, not `generateHeightmap` directly for large grids. Each call uses a dedicated module worker (`heightmap.worker.ts`), transfers the ~67 MB buffer at 4097x4097 instead of copying it, and terminates on settle. Aborting the `AbortSignal` terminates the worker and rejects with an `AbortError`. Workers are the only place generation should run in the browser.
- Keep `npm test` green when changing noise, shaping order, seeding, export layout, preview sampling, or starter presets; add cases for new behavior and preserve the exact `[width, height, Float32Array]` contract. `npm test` runs all four test files listed in `package.json`.
