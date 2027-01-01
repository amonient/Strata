<p align="center">
  <img alt="Strata Logo" src="Strata_Uni.png" width="260">
</p>

<h1 align="center">Strata</h1>


<p align="center">
  <strong>A lightweight local web app for generating low-poly stylized mountain heightmaps for Unity terrains.</strong>
</p>

<p align="center">
  Built with Vite, React, TypeScript, and Tailwind CSS. The app includes a deterministic terrain generator, Unity RAW export, live 2D and 3D previews, ski slopes, and Web Worker generation.
</p>

# Test it out free here - no setup required 
<strong>[amonient.github.io/Strata/](https://amonient.github.io/Strata/)</strong>
# Screenshots

<picture>
  <img alt="Strata Screenshots" src="Strata_Screenshots.png">
</picture>

# Install as an app

Open **https://amonient.github.io/Strata/** in Edge or Chrome and press the install icon at the right of the address bar (in Edge also **⋯ > More tools > Apps > Install this site as an app**). Strata then has its own window, icon and Start menu entry.

- It works offline after the first visit. All terrain is made on your own computer and nothing is uploaded.
- New versions are downloaded while Strata is open and used the next time you start it, after closing all its windows.
- Saved terrain goes to your Downloads folder, as in the browser.

To run it from the source code instead, continue below.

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
npm run ski:report # measure ski runs against SKI_SPEC.md (Ski Resort; -- --preset=all --soften for the others, -- --rain=25 with rain)
npm run typecheck  # TypeScript check
npm run build      # typecheck and create the production build in dist/
npm run preview    # serve the production build after building
```

Open the URL printed by the preview command to view the production build. The preview stores itself for offline use too, so after a new build close all its tabs and open it again to see the changes.

### Publish the app

Every push to `main` builds Strata and publishes it on GitHub Pages (`.github/workflows/deploy.yml`). This needs one setting in the GitHub repository: **Settings > Pages > Source: GitHub Actions**.

### Troubleshooting

- **Node version errors** — Check `node --version` and install a supported version, then reopen the terminal.
- **Missing package or Vite command** — Run `npm ci` from the folder containing `package.json`.
- **PowerShell cannot run npm.ps1** — On Windows, use `npm.cmd ci` and `npm.cmd run dev` instead.
- **Page does not open** — Confirm the server is still running and open the exact local URL printed in the terminal.
- **Large terrain takes time** — Start with a smaller resolution while adjusting settings. Generation runs in a Web Worker.

## Using the app

The terrain fills the window. Pick a group of settings on the left and change it on the right; the terrain updates by itself. Drag sliders or type a number. **Reset** takes a group back to the preset.

1. **Start.** Open **Preset** and pick a landscape: Sharp Alpine Ridges, Broad Rolling Peaks, Stepped Highland, Central Island Peak, Fractured Island & Crags, or Ski Resort. Type a **Seed** (numbers or text) or press **Shuffle** for another terrain. Presets keep your seed and map size. The same menu saves all settings to a file and opens them again.
2. **Map size.** Choose 2, 4, 8 or 16 km (513, 1025, 2049 or 4097 samples along an edge) and the height of the **Tallest summit**. **Lowest summit** sets how much the mountains differ in height; it shows for terrain with real-size mountains, such as Ski Resort. Smaller maps for quick tests are under **Small test maps**.
3. **Shape the land.**
   - **Mountains**: how close, sharp and deep the ridges are.
   - **Cliffs**: steeper faces, broken rock and terraces.
   - **Coast**: turns the terrain into an island on flat land or water.
   - **Erosion**: **Rain** carves gullies into the slopes and leaves sediment below them. Peaks wear down a little too, and large maps take a few seconds longer. **Rockslides** let loose rock slide down steep slopes.
   - **Edges**: levels the outer edge to meet flat land.
4. **Rivers and lakes.** Fills hollows with lakes and cuts shallow river beds. Rivers rise from small lakes. Rivers end in a lake before they reach a neighbouring terrain, or run into the sea with **Coast** on. Ski runs and forests keep clear of them.
5. **Ski runs.** Set how many easy, intermediate and hard runs you want. Each run is checked against limits for gradient, turns, side tilt and spacing. If some do not fit, the panel says why; **Soften mountains for skiing** often helps. Strata picks the lift hubs, or press **Add top hub** or **Add bottom hub** and click the map to place your own.
6. **Forest.** Marks where trees can grow, away from runs, steep slopes and high ground. The terrain itself never changes.
7. **Textures.** Marks what the ground is made of: snow, rock, scree, grass, pistes and shores. **Snow line** at 0% gives a winter map. The terrain itself never changes.
8. **Look around.** Switch between **3D**, **Map** and **Heights**. In 3D, drag to turn, scroll to zoom, and right-drag or Shift-drag to move. **Detail** makes the 3D view finer, up to 1025 × 1025; while you turn a fine view it is drawn more coarsely. Ski runs, lift hubs, forests and water are drawn in every view; textures in 3D and Map.
9. **Neighbours.** The small map in the corner shows your terrain in the centre and what lies around it. Click a cell to make that neighbour at full size. Edges match exactly, so terrains join in Unity without seams. Ski runs stay within their own terrain.
10. **Export.** **Save terrain** saves the `.raw` file, and **Save ski, forest and water data** saves the runs, lift hubs, forests, rivers and lakes as JSON with the same name. **Save textures** saves the ground surfaces as a `.bytes` file. The panel lists every value to enter in Unity, including the position of a neighbour. Byte order and row order are under **File options**.
11. **Save several terrains.** Under **Export**, choose any of the 25 terrains and save them straight into a Unity project, ready to [import together](#several-terrains-in-unity). This needs Edge or Chrome.

The same settings and seed always make the same terrain. Rarely needed settings are under **Advanced** in each group.

## Ski runs, forests and water in Unity

[`unity/SkiRunGizmos.cs`](unity/SkiRunGizmos.cs) draws the exported ski runs, lift hubs, forest areas, rivers and lakes on your terrain as gizmos.

1. Copy the file into your project's `Assets` folder. If you already have an older `SkiRunGizmos.cs`, replace it with this one in the same place; your scenes keep their settings.
2. Import the `.raw` file into a terrain, and put the matching `.json` file into `Assets`.
3. Add **Ski Run Gizmos** to the terrain and drag the `.json` file onto **Ski Data**. Turn on **Gizmos** in the Scene view if nothing shows.

The Inspector can hide the runs, the forests, or just the forest fill or outline, and sets the forest color. If ground shows through the forest layer, raise **Forest Lift**. **Check Heights** in the component's menu compares the file with the terrain. **Show Water** and **Water Color** do the same for rivers and lakes. Your own scripts can call `IsForest(worldPosition)`, for example to place things of your own, and `IsWater(worldPosition)`.

## Textures in Unity

[`unity/StrataTextures.cs`](unity/StrataTextures.cs) paints your terrain with the saved textures.

1. Copy the file into your project's `Assets` folder.
2. Import the `.raw` file into a terrain with the size shown in Strata, and put the matching `.bytes` file into `Assets`.
3. Make a Terrain Layer for each surface (**Assets > Create > Terrain Layer**), using textures of your own. Surfaces may share a layer.
4. Add **Strata Textures** to the terrain, drag the `.bytes` file onto **Textures**, choose the layers and press **Apply**.

**Apply** replaces every texture already painted on that terrain and cannot be undone, so it asks first. If the terrain needs a layer that you have not chosen, it names it and changes nothing. Good to know:

- Texture maps have at most 2048 × 2048 points, about 8 m apart on a 16 km map, so the edges of pistes look softer there.
- Snow lines meet across neighbouring terrains. Rock and scree can be slightly off at a border, because each terrain only knows the slope on its own side.
- Unity's URP and Built-in terrain shaders draw four layers at a time, so more than four cost more. Surfaces that a terrain does not have are left out.

## Trees in Unity

[`unity/StrataTrees.cs`](unity/StrataTrees.cs) fills the forest areas with your own tree prefabs, as Unity terrain trees.

1. Copy `StrataTrees.cs` and `SkiRunGizmos.cs` into your project's `Assets` folder, replacing older versions.
2. Set up **Ski Run Gizmos** on the terrain as described above, with a file that was saved while **Forest** was on.
3. Add **Strata Trees** to the terrain. Put your trees in **Prefabs**, and set **How Common** for each, the spacing and the sizes.
4. Press **Plant trees**.

What a prefab needs:

- **A collider**, such as a Capsule Collider, if the trees should be solid. It grows and shrinks with the tree. Unity ignores Mesh Colliders on terrain trees.
- **An LOD Group** on its top object, if the trees should be turned at random. Without one they all face the same way, and a prefab whose mesh is not on the top object does not show at all.

Good to know:

- Planting again replaces all trees of the kinds in the list, and those from the last planting, also ones you placed by hand. It asks first, naming the kinds, and cannot be undone. Other kinds of trees stay.
- The same terrain and settings always give the same trees. Other prefabs take the same places.
- Trees follow the forest areas and the ground from when they were planted. Plant again after you change either.
- Many trees take longer to draw. On a 16 km terrain the default spacing can give 2 million, so choose a larger **Spacing** if the game gets slow.

## Several terrains in Unity

[`unity/StrataImporter.cs`](unity/StrataImporter.cs) imports everything that **Save several terrains** saved, and puts the terrains side by side.

1. Copy `StrataImporter.cs`, `SkiRunGizmos.cs`, `StrataTextures.cs` and `StrataTrees.cs` from [`unity`](unity) into your project's `Assets` folder, replacing older versions.
2. In Strata, open **Export**, choose the terrains and press **Choose folder and save**. Pick the `Assets` folder. The files go into a folder **Strata Terrains** in it.
3. In Unity, open the scene and choose **Strata > Import terrains**. If you saved textures, choose a Terrain Layer for each surface. If you saved forests, add your tree prefabs under **Trees**. Press **Import**.

To update the terrains, save them again and import again. Good to know:

- The terrains in the scene are updated in place. Objects on them stay, but may need moving. So do trees, unless **Plant when importing** is on. **Plant trees now** plants without importing. Import asks before it replaces heights and textures of terrains imported before, in any scene, and cannot be undone.
- With the same settings, saving adds to the terrains in the folder, and continues a save that you stopped. With other settings, Strata asks before it replaces them.
- Unity cannot import a set until all of it is saved.
- Terrains that are no longer in the set stay in your scene, and Import names them.
- The files are always in the byte and row order that the importer expects, whatever **File options** say. `strata-settings.json` holds the settings, and Strata can open it.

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
- `applyWater(map, settings)` in `water.ts` carves rivers and lakes into a finished terrain and describes them.
- `measureForestGround(heightmap, options)` and `placeForests(ground, settings)` in `forests.ts` find the forest areas of a finished terrain.
- `measureSurfaceGround(heightmap, options)` and `placeSurfaces(ground, settings)` in `surfaces.ts` work out the ground surfaces of a finished terrain; `encodeSurfaces` in `exportSurfaces.ts` turns them into the file for Unity.
- `createSkiDataDocument(heightmap, worldHeight, forest?)` in `exportSkiData.ts` describes the ski runs, lift hubs, forest areas and water in Unity terrain space; `downloadSkiData` saves them as `mountain_2049x2049_seed-1234.json`.
- `saveTerrainSet(options)` in `saveTerrainSet.ts` makes several terrains and saves their files and list into a folder; `createTerrainFiles` in `terrainFiles.ts` makes the files of one.
- `renderPreview(canvas, heightmap, options?)` draws a fast grayscale or directional hillshade `ImageData` preview, area-downsampling large maps to the canvas size. `resampleHeightmap(heightmap, width, height)` exposes that same area-average/bilinear resampling for other previews.
- `createTerrain3DField(heightmap)` downsamples a heightmap to at most 128 × 128 (or the size passed second, up to 1025 in the app), `createTerrain3DMesh(field, { terrainHeightScale })` builds a pre-lit flat-shaded triangle mesh with vertical relief as a fraction of terrain width, and `renderTerrain3D(canvas, mesh, view, options?)` software-rasterizes it on a plain 2D canvas with orbit (`yaw`, `pitch`), `zoom`, and `panX`/`panY` camera state plus cached frame buffers. `renderTerrain3DPixels(mesh, view, width, height)` is the DOM-free core.
- `generateSkiSlopes.ts` exports `applySkiSlopes` and `countRequestedRuns`, and `skiOverlay.ts` provides `renderSkiOverlay`, difficulty colors, and normalized/pointer coordinate mapping for the 2D preview.
- `src/presets.ts` holds the starter presets and pure UI helpers (`parseSeedInput`, `buildTerrainParams`, `findMatchingPresetId`); `src/presetFile.ts` handles versioned JSON preset documents (`serializePresetJson`, `parsePresetJson`, `downloadPresetJson`) with per-field fallback validation; `src/components/` contains the UI panels and controls built on those helpers, while `src/App.tsx` coordinates state, worker generation, preview, ski hub placement, preset files, and export.

For Unity, use **Import Raw** with Depth **16 Bit**, the matching resolution, Byte Order **Windows** for the default export, Flip Vertically **Off**, and set Terrain Width/Length/Height in metres to the values shown in the app (for example 4000 m × 4000 m, 600 m tall for a 1025 map). **Flip rows for Unity** is on by default, so Unity's Flip Vertically should stay off; if you turn it off in the app, turn Flip Vertically on in Unity.

See [AGENTS.md](./AGENTS.md) for the project structure, core data types, heightmap and shaping conventions, and export/preview/worker rules.
