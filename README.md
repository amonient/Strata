<p align="center"><img src="./STRATA_Png.png" width="100" alt="Strata logo" /></p>

<h1 align="center">Strata</h1>

<p align="center">
  <strong>A lightweight local web app for generating low-poly stylized mountain heightmaps for Unity terrains.</strong>
</p>

<p align="center">
  Built with Vite, React, TypeScript, and Tailwind CSS. The app includes a deterministic terrain generator, Unity RAW export, live 2D and 3D previews, ski slopes, and Web Worker generation.
</p>

# Installation

### Prerequisites

- Install [Git](https://git-scm.com/downloads) to clone the repository.
- Install [Node.js](https://nodejs.org/) with npm. Use Node.js 22.12.0 or newer, or Node.js 20.19.x. The project uses Vite 8.
- Use a modern browser with Web Worker support, such as Chrome, Edge, Firefox, or Safari.

Strata runs locally in your browser. No backend, database, API keys, or Unity installation is required. Unity is only needed to import exported terrain files.

### Set up on a fresh machine

1. Open PowerShell on Windows or Terminal on macOS or Linux. Verify the tools are available:

   ```sh
   git --version
   node --version
   npm --version
   ```

   If a command is missing after installation, close and reopen the terminal.

2. Clone the repository and enter the project folder:

   ```sh
   git clone https://github.com/amonient/Strata.git
   cd Strata
   ```

3. Install the locked dependencies:

   ```sh
   npm ci
   ```

4. Start the development server:

   ```sh
   npm run dev
   ```

5. Open the local URL printed in the terminal, usually http://localhost:5173. Keep the terminal running while using Strata. Press Ctrl+C to stop the server.

If port 5173 is already in use, Vite may print a different URL. Use the one shown in the terminal.

### Verify or build

From the project folder, run any of the following:

```sh
npm test           # engine, ski slopes, export, 2D/3D preview, ski overlay, preset, and preset-file tests
npm run ski:report # measure ski runs against SKI_SPEC.md (Ski Resort; -- --preset=all --soften for the others)
npm run typecheck  # TypeScript check
npm run build      # typecheck and create the production build in dist/
npm run preview    # serve the production build after building
```

Open the URL printed by the preview command to view the production build.

### Troubleshooting

- **Node version errors** — Check `node --version` and install a supported version, then reopen the terminal.
- **Missing package or Vite command** — Run `npm ci` from the folder containing `package.json`.
- **PowerShell cannot run npm.ps1** — On Windows, use `npm.cmd ci` and `npm.cmd run dev` instead.
- **Page does not open** — Confirm the server is still running and open the exact local URL printed in the terminal.
- **Large terrain takes time** — Start with a smaller resolution while adjusting settings. Generation runs in a Web Worker.

## Using the app

1. Pick a starter preset — **Sharp Alpine Ridges**, **Broad Rolling Peaks**, **Stepped Highland**, **Central Island Peak**, **Fractured Island & Crags**, or **Ski Resort** — then choose a Unity standard resolution (`33`, `65`, `129`, `257`, `513`, `1025`, `2049`, or `4097`) and enter a seed (numbers or text) or press **Randomize Seed**. The map's width and depth follow from the resolution (513 → 2 km, 1025 → 4 km, 2049 → 8 km, 4097 → 16 km) and **Tallest Summit** (1500 m by default) sets its elevation; both are shown under the resolution buttons. **Lowest Summit** (30–100% of the tallest) sets how much the mountains differ in height; it works on terrain with real-size mountains, such as Ski Resort. Presets change shaping settings, including the summit heights, and keep your seed and resolution. Use **Export Preset JSON** and **Import Preset JSON** to save or restore a full setup (seed, resolution, all shaping controls, export flags, and preview settings); imported files are validated field by field and missing or invalid values fall back to defaults.
2. Dial in the terrain with **Mountain Scale**, **Ridge Sharpness**, **Octaves**, **Valley Floor**, **Domain Warp Strength**, **Warp Scale**, optional **Terracing** (Steps and Strength), optional **Island Mode** (Border Height, Island Radius, Falloff Curve, Shoreline Warp, Coast Detail, Coast Jaggedness, Coastal Shelf Width), **Fracturing & Cliffs** (Break-Off Strength, Break-Off Scale, Cliff Steepness), **Edges & Seams** (Edge Flatten), optional **Ski Slopes**, and **Erosion** (Erosion Iterations, Talus Threshold, Erosion Strength). Island Mode surrounds the mountain with flat border land at the chosen base height and carves a detailed, jagged coastline with coves, peninsulas, and a configurable coastal shelf, with every outer edge settling exactly on the border height for seamless neighbours. Fracturing breaks elevated ridges into separated fault blocks, rifts, and crags while Cliff Steepness sharpens mid-slope transitions. Edge Flatten (off at 0) smoothly blends the outer 15% border band toward Island Border Height in island mode or Valley Floor otherwise, pinning every border sample exactly at 1.0 for clean seams when stitching neighboring terrains. Thermal erosion (off at 0 iterations) slides steep-slope material into talus skirts and smooths rough spikes while keeping ridges recognizable. **Ski Slopes** (off by default) grades ski runs from high ground down to the valleys. Choose how many **Easy**, **Intermediate**, and **Hard Runs** to make and their **Piste Width**; an **Advanced** section holds the turn radius, spacing, side tilt, cut/fill, and blending limits, including the larger **Added Step on Steep Ground**; **Narrow pistes where needed** (on by default) lets a piste narrow to 30 m where its full width does not fit; **Soften mountains for skiing** (off by default) lowers and widens mountains that are too steep to ski while keeping their summits and ridges in place, and also changes the terrain while ski slopes are off; every run is checked against gradient, side-tilt, turn, spacing, and cut/fill limits on the final terrain, and the preview explains any run that does not fit. **Hub Mode** chooses **Auto** terrain-picked hubs, **Manual** hubs only, or **Hybrid** (manual hubs plus automatic ones). **Show 2D Overlay** draws color-coded runs (green Easy, blue Intermediate, red Hard) with amber triangle top hubs and cyan circle bottom hubs. Use **Place Top Hub** / **Place Bottom Hub** (with **Undo Hub** and **Clear Manual Hubs**) and click the 2D preview to place custom hubs; manual hubs get a white ring. The overlay and hub placement are 2D preview only and never change the exported elevation data, and toggling the overlay alone does not regenerate terrain. Generation runs in a Web Worker after a short debounce. Switch the preview between **2D** (with **Hillshade** / **Heightmap** shading) and **3D** at any time: the 3D preview uses a fast flat-shaded mesh downsampled to at most 128 × 128, supports drag-to-orbit, scroll-to-zoom, right-drag (or Shift-drag) to pan, and double-click or **Reset view** to recenter, and includes a preview-only **Terrain Height Scale** slider (0.1–1.0 of terrain width) so you can match your Unity Terrain Height before exporting.
3. Pick a terrain under **Neighbouring terrains**. The 5×5 grid shows your terrain in the centre and what lies around it; click any cell to generate that neighbour at full resolution. Neighbours continue the same landscape and share their edge heights exactly, so they join in Unity without seams. Export them one at a time and place each at the **Terrain position** shown in the Unity card, with the same Terrain Size for all. The centre never changes: taller neighbours are eased down to fit under the same Tallest Summit. With Island Mode on, every cell gets its own island. Ski runs stay within their own terrain.
4. Turn on **Forest Areas** to mark where forests could grow. They stay off slopes above **Maximum Slope** (55° by default), off ski runs and lift hubs, and below the **Tree Line**. **Forest Cover** sets how much of the remaining ground they fill. The 2D preview shows them in green; the terrain itself never changes.
5. Under **Unity .RAW export**, choose byte order (**Windows** / little-endian or **Mac** / big-endian) and **Flip Y**, then press **Export .RAW**. The status line shows the generation time, target filename, and a confirmation after download. **Export Ski & Forest Data** saves the ski runs, lift hubs and forest areas as JSON next to it, with the same name: positions are in metres from the terrain's south-west corner (x east, y up, z north), and every run lists its centerline from top to bottom with the piste width at each point. See [Ski runs and forests in Unity](#ski-runs-and-forests-in-unity). The **Unity import reference** card below summarizes the active resolution, exact `.raw` byte size, 16-bit format, byte order and Flip Vertically reminders, and the Terrain Width/Length/Height settings to match in Unity's Terrain Inspector.

Generation is deterministic: the same settings and seed always reproduce the same terrain. The status indicator, seed, resolution, and export flags are visible at a glance in the UI, with the preview pinned on desktop while you adjust sliders.

## Ski runs and forests in Unity

[`unity/SkiRunGizmos.cs`](unity/SkiRunGizmos.cs) draws the exported ski runs, lift hubs and forest areas on your terrain as gizmos.

1. Copy the file into your project's `Assets` folder. If you already have an older `SkiRunGizmos.cs`, replace it with this one in the same place; your scenes keep their settings.
2. Import the `.raw` file into a terrain, and put the matching `.json` file into `Assets`.
3. Add **Ski Run Gizmos** to the terrain and drag the `.json` file onto **Ski Data**. Turn on **Gizmos** in the Scene view if nothing shows.

The Inspector can hide the runs, the forests, or just the forest fill or outline, and sets the forest color. If ground shows through the forest layer, raise **Forest Lift**. **Check Heights** in the component's menu compares the file with the terrain. Your own scripts can call `IsForest(worldPosition)`, for example to place trees.

## Engine

```ts
import { generateHeightmap } from './engine/generateHeightmap.ts'
import {
  createRawFileName,
  downloadRawHeightmap,
  encodeRawHeightmap,
} from './engine/exportRaw.ts'
import { renderPreview, resampleHeightmap } from './engine/renderPreview.ts'
import {
  createTerrain3DField,
  createTerrain3DMesh,
  renderTerrain3D,
} from './engine/renderPreview3d.ts'
import { generateHeightmapInWorker } from './engine/heightmapWorkerClient.ts'
import {
  downloadPresetJson,
  parsePresetJson,
  serializePresetJson,
} from './presetFile.ts'
```

- `generateHeightmap(params)` runs synchronously and returns `{ data: Float32Array, width, height, skiSlopes? }` normalized to `[0, 1]`. Island parameters (`islandMode`, `islandBorderHeight`, `islandRadius`, `islandFalloff`, `islandNoiseWarp`) and coastline parameters (`coastDetail`, `coastJaggedness`, `coastalShelfWidth`) optionally mask the terrain onto flat surrounding land with an irregular shoreline; fracture parameters (`breakOffStrength`, `breakOffScale`) carve rifts and fault blocks, `cliffSteepness` sharpens mid-slope transitions, thermal erosion (`erosionIterations`, `erosionTalus`, `erosionStrength`) relaxes steep slopes into talus while keeping island borders exact, `softenMountains` reshapes over-steep mountains so that they can be skied, ski slope parameters (`skiSlopesEnabled`, `skiHubMode`, `skiEasyRuns`, `skiIntermediateRuns`, `skiHardRuns`, `skiRunWidth`, `skiMinTurnRadius`, `skiMinGap`, `skiMaxSideTilt`, `skiMaxCutFill`, `skiMaxStep`, `skiSteepStep`, `skiNarrowRuns`, `skiManualHubs`) grade ski runs as the last pass and attach `skiSlopes` (`hubs`, `topHubs`, `bottomHubs`, `runs` with polyline points, difficulty, width, width at every point, length, drop, and slopes, plus `diagnostics` for runs that did not fit), and `edgeFlatten` (`0`–`1`) smoothly flattens the outer 15% border band toward `islandBorderHeight` (island mode) or `valleyFloor`, pinning the border exactly at `edgeFlatten = 1`.
- `tileX` and `tileY` (`-2` to `2`, default `0`) make a neighbour of the terrain instead, counted to the east and south. `generateGridPreview(params)` in `tilePreview.ts` returns a small heightmap of the whole 5×5 grid.
- `generateHeightmapInWorker(params, signal?)` runs the same generator in a dedicated module Web Worker, transfers the resulting buffer, and supports cancellation through an `AbortSignal`.
- `encodeRawHeightmap(heightmap, options?)` produces a headerless 16-bit little- or big-endian RAW `ArrayBuffer` (defaults: Unity-ready little-endian, bottom-to-top rows). `downloadRawHeightmap` encodes and downloads a file named like `mountain_2049x2049_seed-1234.raw`, or `mountain_2049x2049_seed-1234_tile-e2-n1.raw` for the neighbour two tiles east and one north.
- `measureForestGround(heightmap, options)` and `placeForests(ground, settings)` in `forests.ts` find the forest areas of a finished terrain.
- `createSkiDataDocument(heightmap, worldHeight, forest?)` in `exportSkiData.ts` describes the ski runs, lift hubs and forest areas in Unity terrain space; `downloadSkiData` saves them as `mountain_2049x2049_seed-1234.json`.
- `renderPreview(canvas, heightmap, options?)` draws a fast grayscale or directional hillshade `ImageData` preview, area-downsampling large maps to the canvas size. `resampleHeightmap(heightmap, width, height)` exposes that same area-average/bilinear resampling for other previews.
- `createTerrain3DField(heightmap)` downsamples a heightmap to at most 128 × 128, `createTerrain3DMesh(field, { terrainHeightScale })` builds a pre-lit flat-shaded triangle mesh with vertical relief as a fraction of terrain width, and `renderTerrain3D(canvas, mesh, view, options?)` software-rasterizes it on a plain 2D canvas with orbit (`yaw`, `pitch`), `zoom`, and `panX`/`panY` camera state plus cached frame buffers. `renderTerrain3DPixels(mesh, view, width, height)` is the DOM-free core.
- `generateSkiSlopes.ts` exports `applySkiSlopes` and `countRequestedRuns`, and `skiOverlay.ts` provides `renderSkiOverlay`, difficulty colors, and normalized/pointer coordinate mapping for the 2D preview.
- `src/presets.ts` holds the starter presets and pure UI helpers (`parseSeedInput`, `buildTerrainParams`, `findMatchingPresetId`); `src/presetFile.ts` handles versioned JSON preset documents (`serializePresetJson`, `parsePresetJson`, `downloadPresetJson`) with per-field fallback validation; `src/components/` contains the UI panels and controls built on those helpers, while `src/App.tsx` coordinates state, worker generation, preview, ski hub placement, preset files, and export.

For Unity, use **Import Raw** with Depth **16 Bit**, the matching resolution, Byte Order **Windows** for the default export, Flip Vertically **Off**, and set Terrain Width/Length/Height in metres to the values shown in the app (for example 4000 m × 4000 m, 1500 m tall for a 1025 map). The default `Flip Y` toggle keeps rows bottom-up so Unity's Flip Vertically should stay off; if you turn Flip Y off in the app, turn Flip Vertically on in Unity.

See [AGENTS.md](./AGENTS.md) for the project structure, core data types, heightmap and shaping conventions, and export/preview/worker rules.
