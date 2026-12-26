<p align="center"><img src="./STRATA_Png.png" width="100" alt="Strata logo" /></p>

<h1 align="center">Strata</h1>

<p align="center">
  <strong>A lightweight local web app for generating low-poly stylized mountain heightmaps for Unity terrains.</strong>
</p>

<p align="center"> Built with Vite, React, TypeScript, and Tailwind CSS. </p>
<p align="center"> The app includes a full generator UI, a deterministic ridged-multifractal heightmap engine, Unity RAW export, a fast live canvas preview, and Web Worker generation so large grids stay responsive. </p>

## Installation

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
npm test           # engine, export, preview, and preset tests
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

1. Pick a starter preset — **Sharp Alpine Ridges**, **Broad Rolling Peaks**, **Stepped Highland**, **Central Island Peak**, or **Fractured Island & Crags** — then choose a Unity standard resolution (`33`, `65`, `129`, `257`, `513`, `1025`, `2049`, or `4097`) and enter a seed (numbers or text) or press **Randomize Seed**. Presets change sculpting parameters only, keeping your seed and resolution.
2. Dial in the terrain with **Mountain Scale**, **Ridge Sharpness**, **Octaves**, **Valley Floor**, **Domain Warp Strength**, **Warp Scale**, optional **Terracing** (Steps and Strength), optional **Island Mode** (Border Height, Island Radius, Falloff Curve, Shoreline Warp, Coast Detail, Coast Jaggedness, Coastal Shelf Width), and **Fracturing & Cliffs** (Break-Off Strength, Break-Off Scale, Cliff Steepness). Island Mode surrounds the mountain with flat border land at the chosen base height and carves a detailed, jagged coastline with coves, peninsulas, and a configurable coastal shelf, with every outer edge settling exactly on the border height for seamless neighbours. Fracturing breaks elevated ridges into separated fault blocks, rifts, and crags while Cliff Steepness sharpens mid-slope transitions. Generation runs in a Web Worker after a short debounce; switch the preview between **Hillshade** and **Heightmap** at any time.
3. Under **Unity .RAW export**, choose byte order (**Windows** / little-endian or **Mac** / big-endian) and **Flip Y**, then press **Export .RAW**. The status line shows the generation time, target filename, and a confirmation after download.

Generation is deterministic: the same settings and seed always reproduce the same terrain. The status indicator, seed, resolution, and export flags are visible at a glance in the UI, with the preview pinned on desktop while you adjust sliders.

## Engine

```ts
import { generateHeightmap } from './engine/generateHeightmap.ts'
import {
  createRawFileName,
  downloadRawHeightmap,
  encodeRawHeightmap,
} from './engine/exportRaw.ts'
import { renderPreview } from './engine/renderPreview.ts'
import { generateHeightmapInWorker } from './engine/heightmapWorkerClient.ts'
```

- `generateHeightmap(params)` runs synchronously and returns `{ data: Float32Array, width, height }` normalized to `[0, 1]`. Island parameters (`islandMode`, `islandBorderHeight`, `islandRadius`, `islandFalloff`, `islandNoiseWarp`) and coastline parameters (`coastDetail`, `coastJaggedness`, `coastalShelfWidth`) optionally mask the terrain onto flat surrounding land with an irregular shoreline; fracture parameters (`breakOffStrength`, `breakOffScale`) carve rifts and fault blocks, and `cliffSteepness` sharpens mid-slope transitions.
- `generateHeightmapInWorker(params, signal?)` runs the same generator in a dedicated module Web Worker, transfers the resulting buffer, and supports cancellation through an `AbortSignal`.
- `encodeRawHeightmap(heightmap, options?)` produces a headerless 16-bit little- or big-endian RAW `ArrayBuffer` (defaults: Unity-ready little-endian, bottom-to-top rows). `downloadRawHeightmap` encodes and downloads a file named like `mountain_2049x2049_seed-1234.raw`.
- `renderPreview(canvas, heightmap, options?)` draws a fast grayscale or directional hillshade `ImageData` preview, area-downsampling large maps to the canvas size.
- `src/presets.ts` holds the starter presets and pure UI helpers (`parseSeedInput`, `buildTerrainParams`, `findMatchingPresetId`); `src/components/` contains the UI panels and controls built on those helpers, while `src/App.tsx` coordinates state, worker generation, preview, and export.

For Unity, use **Import Raw** with Depth **16 Bit**, the matching resolution, Byte Order **Windows** for the default export, Flip Vertically **Off**, and set Terrain Width/Length/Height in metres (for example 4000 m × 4000 m, 600 m tall). The default `Flip Y` toggle keeps rows bottom-up so Unity's Flip Vertically should stay off; if you turn Flip Y off in the app, turn Flip Vertically on in Unity.

See [AGENTS.md](./AGENTS.md) for the project structure, core data types, heightmap and shaping conventions, and export/preview/worker rules.
