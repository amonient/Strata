<p align="center">
  <img src="/STRATA_Png.png" width="100" alt="Strata logo" />
</p>

<h1 align="center">Strata</h1>

<p align="center">
  <strong>A lightweight local web app for generating low-poly stylized mountain heightmaps for Unity terrains.</strong>
</p>

<p align="center">
  <strong>Built with Vite, React, TypeScript, and Tailwind CSS. The app includes a full generator UI, a deterministic ridged-multifractal heightmap engine, Unity RAW export, a fast live canvas preview, and Web Worker generation so large grids stay responsive.</strong>
</p>


## Getting started

Requires Node.js `^20.19.0` or `>=22.12.0`.

```sh
npm install
npm run dev
```

Other scripts:

```sh
npm run typecheck  # TypeScript check
npm test           # engine, export, preview, and preset unit tests
npm run build      # typecheck + production build to dist/
npm run preview    # preview the production build
```

## Using the app
Ensure server is running by running the following in powershell or the terminal inside the project folder:

```sh
npm run dev
```

1. Pick a starter preset — **Sharp Alpine Ridges**, **Broad Rolling Peaks**, **Stepped Highland**, or **Central Island Peak** — then choose a resolution (`1025`, `2017`, or `4033`) and enter a seed (numbers or text) or press **Randomize Seed**. Presets change sculpting parameters only, keeping your seed and resolution.
2. Dial in the terrain with **Mountain Scale**, **Ridge Sharpness**, **Octaves**, **Valley Floor**, **Domain Warp Strength**, **Warp Scale**, optional **Terracing** (Steps and Strength), and optional **Island Mode** (Border Height, Island Radius, Falloff Curve, Shoreline Warp). Island Mode surrounds the mountain with flat border land at the chosen base height and ramps height smoothly toward the center, with every outer edge settling exactly on the border height for seamless neighbours. Generation runs in a Web Worker after a short debounce; switch the preview between **Hillshade** and **Heightmap** at any time.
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

- `generateHeightmap(params)` runs synchronously and returns `{ data: Float32Array, width, height }` normalized to `[0, 1]`. Island parameters (`islandMode`, `islandBorderHeight`, `islandRadius`, `islandFalloff`, `islandNoiseWarp`) optionally mask the terrain onto flat surrounding land.
- `generateHeightmapInWorker(params, signal?)` runs the same generator in a dedicated module Web Worker, transfers the resulting buffer, and supports cancellation through an `AbortSignal`.
- `encodeRawHeightmap(heightmap, options?)` produces a headerless 16-bit little- or big-endian RAW `ArrayBuffer` (defaults: Unity-ready little-endian, bottom-to-top rows). `downloadRawHeightmap` encodes and downloads a file named like `mountain_2017x2017_seed-1234.raw`.
- `renderPreview(canvas, heightmap, options?)` draws a fast grayscale or directional hillshade `ImageData` preview, area-downsampling large maps to the canvas size.
- `src/presets.ts` holds the starter presets and pure UI helpers (`parseSeedInput`, `buildTerrainParams`, `findMatchingPresetId`); `src/components/` contains the UI panels and controls built on those helpers, while `src/App.tsx` coordinates state, worker generation, preview, and export.

For Unity, use **Import Raw** with Depth **16 Bit**, the matching resolution, Byte Order **Windows** for the default export, Flip Vertically **Off**, and set Terrain Width/Length/Height in metres (for example 4000 m × 4000 m, 600 m tall). The default `Flip Y` toggle keeps rows bottom-up so Unity's Flip Vertically should stay off; if you turn Flip Y off in the app, turn Flip Vertically on in Unity.

See [AGENTS.md](./AGENTS.md) for the project structure, core data types, heightmap and shaping conventions, and export/preview/worker rules.
