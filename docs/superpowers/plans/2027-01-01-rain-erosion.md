# Rain Erosion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rain that carves gullies and leaves sediment, off by default, equal on shared edges of neighbouring terrains.

**Architecture:** A new module `src/engine/rain.ts` wears one block of ground at a time. Blocks lie on one grid that all terrains share and fade into each other, so a shared sample gets the same changes, added in the same order, on both sides. `generateHeightmap.ts` adds the changes after shaping and before rockslides; on large maps helper workers make the blocks beforehand, as they do the raw samples.

**Tech Stack:** TypeScript, Web Workers, Node test runner with tsx. No new dependencies.

**Spec:** `docs/superpowers/specs/2027-01-01-rain-erosion-design.md`

**Prototype (throwaway, for reference only):** `rain/rain.mts` and `rain/blocks.mts` in the session's scratchpad.

## Global Constraints

- With rain off: output bit-identical, and the settings key of a saved set unchanged. Never edit an existing hash.
- Same result for any number of cores, with or without helpers, whichever terrain was made first. No `Math.random`, no time.
- Heights stay within 0 and 1.
- Order: shaping, rain, rockslides, coast, softening, flat edges, rivers, ski runs.
- Never loosen a rule, threshold or test of `SKI_SPEC.md`.
- Strength 25% by default, range 5-100%. Unevenness 90% by default, range 0-100%. All presets have rain off.
- Extra time at 25% in the browser on the user's computer: at most 3 s at 1025, 6 s at 2049, 15 s at 4097.
- Work on the local branch `rain-erosion`. Push nothing.

## Review Focus

1. Tiny maps (33 samples, 120 m): a block reaches far beyond the whole grid of terrains. Heights stay finite and edges still meet. (Task 2)
2. Completely flat ground: rain changes nothing and gives no NaN. (Task 1)
3. Changing **Tallest summit** while rain is on: the view and the saved files use the height the terrain was made with. (Task 4)
4. A neighbour made first, then the centre, then only a ski setting changed: nothing stale is reused. (Tasks 2 and 3)
5. A helper that fails halfway through the rain: the terrain is still made, with the same result. (Task 3)

---

### Task 1: Rain on blocks

**Files:** Create `src/engine/rain.ts`, `src/engine/rain.test.ts`. Modify `package.json` (add the test file to `test`).

**Interfaces:**
- Consumes: `SampleWindow` from `sampling.ts`.
- Produces:

```ts
export const RAIN_RANGES = { rainStrength: [0.05, 1], rainUnevenness: [0, 1] } as const
export interface RainBlock { x: number; y: number }
export interface RainChange extends RainBlock { change: Float32Array } // normalized heights, faded
export interface RainSettings { strength: number; unevenness: number; seed: number; cell: number; worldHeight: number }
export const BLOCK_SAMPLES: number                                     // samples along a block's edge, 641
export function fadeOfBlock(sample: number): number                    // 0 at both ends of a block, 1 inside
export function listRainBlocks(areas: readonly SampleWindow[]): RainBlock[] // each once, by y and then x
export function windowOfBlock(block: RainBlock): SampleWindow          // the block and its margin, 769 x 769
export function windowWithRain(area: SampleWindow): SampleWindow       // covers every block that touches `area`
export function makeRainChange(ground: Float32Array, block: RainBlock, settings: RainSettings): RainChange
export function addRain(data: Float32Array, area: SampleWindow, changes: readonly RainChange[]): void
```

Blocks start every 512 samples, cover 640 steps, and have 64 samples of margin. The fade is a smoothstep over the 128 samples of overlap. A block touches an area only where its fade is above 0.

- [ ] **Step 1: Write failing tests** in `rain.test.ts`, on made-up ground (a cone, a plane, a flat field) at `cell: 4`, `worldHeight: 600`:
  - `covers every sample once`: the `fadeOfBlock` values of all blocks over each of 2,000 positions along a line add up to 1 within 1e-12.
  - `lists blocks once, in a fixed order`: two overlapping areas give no duplicates, sorted by `y`, then `x`; a 1025 area at 0,0 gives the 9 blocks from -1 to 1.
  - `does not change flat ground`: every change is exactly 0.
  - `gives the same change every time`, and a different one for another seed.
  - `cuts slopes and leaves sediment lower down`: on a cone standing on a plane, the mean height of samples that lost ground is above the mean height of samples that gained, and the sum of losses on the cone is over 10 times that on the plane.
  - `leaves no spikes or pits`: on the cone, no changed sample differs from the mean of its 8 neighbours by more than 1.5 times `cell` after rain, and every height is finite, at strength 1.
  - `cuts deeper with more strength`: mean absolute change at 0.5 is greater than at 0.25, which is greater than at 0.05.
  - `spreads unevenly`: split the cone's slope into 100 m squares; the spread (standard deviation over mean) of their absolute change at unevenness 0.9 is greater than at 0.
  - `agrees where two areas meet`: `addRain` on windows 0..1024 and 1024..2048 of one larger ground gives identical Float32 values in the shared column, and clamps to 0..1.

- [ ] **Step 2: Run** `node --import tsx --test src/engine/rain.test.ts`. Expected: FAIL, `rain.ts` not found.

- [ ] **Step 3: Implement `rain.ts`.** The algorithm of each block, in metres, on levels of 4, 2 and 1 samples:
  - For levels 4 and 2: average the ground to that grid (points at multiples of the level in the whole grid), wear it, and add the difference back through a cubic B-spline. Level 1 works on the ground itself.
  - Drops: 8 passes over a lattice with a stride of `round(sqrt(8 / (0.6 * strength)))` samples; each drop's place within its lattice cell is hashed from lattice position, pass, level and seed.
  - A drop makes up to 48 steps of one sample, with inertia 0.08, capacity `min(0.7, slope) * speed * water * 5 * strength * rock`, takes 0.3 of what it can still carry (at most half the fall) with a brush of radius 3, leaves 0.3 of what is too much, and loses 2% of its water per step. Where it would climb it fills the hollow.
  - `rock = 1 - u + 1.9 * u * softness`, with `u` the unevenness and `softness` value noise in metres at 420, 150 and 55 m (weights 0.55, 0.3, 0.15), seeded, stretched by a smoothstep from 0.3 to 0.7.
  - Use `Math.sqrt`, not `Math.hypot`. No allocation per drop or step.
  - `addRain` adds in the order of `listRainBlocks` and clamps once at the end.

- [ ] **Step 4: Run** the same command. Expected: PASS. If a test about shape fails, find out why; do not change its limit.

- [ ] **Step 5: Commit** `Wear ground with rain, block by block`.

### Task 2: Rain in the generator

**Files:** Modify `src/types/terrain.ts`, `src/presets.ts`, `src/engine/generateHeightmap.ts`, `src/engine/sampling.ts`, `src/engine/terrainKey.ts`, `src/engine/tilePreview.ts`, `src/presetFile.ts`, `src/saveTerrainSet.ts`. Test: `tiles.test.ts`, `generateHeightmap.test.ts`, `sampling.test.ts`, `presets.test.ts`, `presetFile.test.ts`, `saveTerrainSet.test.ts`.

**Interfaces:**
- Consumes: everything from Task 1.
- Produces:
  - `TerrainParams` and `ShapingParams` get `rainEnabled: boolean; rainStrength: number; rainUnevenness: number`; `DEFAULT_RAIN` in `presets.ts` is `{ rainEnabled: false, rainStrength: 0.25, rainUnevenness: 0.9 }`, spread into every preset.
  - `GenerateTerrainOptions.rain?: readonly RainChange[]`: blocks made beforehand; missing ones are made here.
  - `listSampleAreas` returns `windowWithRain` of every area that gets rain.
  - `listRainedAreas(params, mapSize, hasCentre): SampleWindow[]` in `sampling.ts`: the areas blocks are needed for, empty while rain is off. The centre is included for a neighbour only if `needsSharedEdges(params)` and there is no record of it.
  - `createGroundShaper(params, mapSize, range: HeightRange): (raw: Float32Array, area: SampleWindow) => void` in `generateHeightmap.ts`: shapes raw heights in place, with the range of the whole grid.
  - `measureRange` and `HeightRange` move to `sampling.ts` and are exported, so that the page can use them without loading the generator.

- [ ] **Step 1: Write down today's settings key** before any other change, because new shaping fields alter it: the SHA-256 of `settingsKey(createDefaultPresetFileState())`.

- [ ] **Step 2: Write failing tests.**
  - `saveTerrainSet.test.ts`, `keeps the key of sets saved before there was rain`: the hash from Step 1; rain strength changes the key only while rain is on.
  - `presetFile.test.ts`: rain settings round-trip; a file without them means the defaults without an issue; strength 3, unevenness `'x'` and `rainEnabled: 'yes'` fall back and are listed as `shaping.rainStrength`, `shaping.rainUnevenness` and `shaping.rainEnabled`; both ends of each range are accepted.
  - `tiles.test.ts`: add `rain: { rainEnabled: true, rainStrength: 0.5 }`, `'rain and rockslides': {..., erosionIterations: 12 }` and `'rain and softening': {..., softenMountains: true }` to the edge tests, for one mountain preset and one island, plus `rain` on the Ski Resort at 33 and 513 samples. Assert also that every height is finite and within 0..1, and that rain changed the terrain.
  - `tiles.test.ts`: with rain and rockslides, a neighbour is the same with and without the centre's record.
  - `tiles.test.ts`: no step at a shared edge: the mean absolute second difference across it is at most 1.5 times that one sample to either side (`rain`, 513).
  - `generateHeightmap.test.ts`: `RangeError` for strength 0 and 1.1, unevenness -0.1, and `rainEnabled: 1`, also while rain is off; with rain on, another `worldHeight` gives other heights; while it is off, strength and unevenness change nothing; an island's border stays exactly `islandBorderHeight`.
  - `sampling.test.ts`: `terrainKey` counts `worldHeight` while rain is on, and ignores `rainStrength` and `rainUnevenness` while it is off.
  - `presets.test.ts`: every preset has rain off, and a changed rain setting no longer matches the preset.

- [ ] **Step 3: Run** those six files. Expected: the new tests FAIL, the rest pass.

- [ ] **Step 4: Implement.** `readRain` goes beside `readWater`; `settingsKey` leaves out the three rain fields while rain is off. With rain, the centre samples its larger window, measures the range from its own samples only, shapes the whole window with the grid's range, adds rain and cuts out its own part. A neighbour shapes and rains its whole window (margin included) once; `shapedWindow` then only cuts from it. A neighbour that needs only the centre's range never makes rain for the centre. `cell` is `mapSize / (resolution - 1)` and the seed comes from `seedToUint32`. `generateGridPreview` and `generateThumbnail` turn rain off. The path without rain stays as it is.

- [ ] **Step 5: Run** the whole suite and `npm run typecheck`. Expected: PASS, every hash in `CENTRE_HASHES` untouched.

- [ ] **Step 6: Commit** `Add rain to the terrain`.

### Task 3: Rain on several cores, and the speed gate

**Files:** Create `src/engine/rain.worker.ts`. Modify `src/engine/samplePool.ts`, `heightmapWorkerClient.ts`, `heightmap.worker.ts`, `workerProtocol.ts`. Test: `sampling.test.ts`.

**Interfaces:**
- Consumes: `listRainedAreas`, `createGroundShaper`, `measureRange`, `makeRainChange`, `listRainBlocks`, `windowOfBlock`.
- Produces `answerRainRequest(request: RainBlockRequest): RainChange` in `generateHeightmap.ts` (pure; used by `rain.worker.ts` and the tests; never import it into `samplePool.ts`, which the page loads), and in `samplePool.ts`:

```ts
export interface RainBlockRequest { params: TerrainParams; range: HeightRange; block: RainBlock; raw: Float32Array }
export function rainInParallel(
  params: TerrainParams, range: HeightRange, samples: readonly SampledArea[],
  blocks: readonly RainBlock[], helperCount: number, createHelper: () => Helper, signal?: AbortSignal,
): Promise<RainChange[] | null>
```

- [ ] **Step 1: Write failing tests** next to those of `sampleInParallel`, with its fake helpers:
  - `gives the same rain for any number of helpers`: `generateTerrain` with `samples` and `rain` from 2, 3 and 8 fake helpers deep-equals the one without, for a centre, a neighbour, an island, and a neighbour with rockslides.
  - `makes missing rain itself`: the same with only half of the blocks given.
  - `gives up without an error when a helper fails during the rain`: resolves to null, all helpers terminated.
  - `stops the rain when it is aborted`.

- [ ] **Step 2: Run** `node --import tsx --test src/engine/sampling.test.ts`. Expected: the new tests FAIL.

- [ ] **Step 3: Implement.** Take the queue, failure and abort handling out of `sampleInParallel` into one private function that both use; `sampleInParallel` keeps its signature. Each block's raw heights are cut out only when a helper is free. In the client, rain follows sampling: the range comes from the centre's record, or else from the centre's own part of the samples. Changes are transferred to the heightmap worker as `rain`. Without sampling helpers there are none for rain either.

- [ ] **Step 4: Run** the whole suite and the typecheck. Expected: PASS.

- [ ] **Step 5: Measure the speed gate in the browser.** Build, serve `dist` on a free port (not 5173, which is the user's), and time `generateHeightmapInWorker` for the Ski Resort without ski runs, rain off and at 25%, at 1025, 2049 and 4097, three times each. Expected: the extra time of the middle run is at most 3, 6 and 15 s. Also time one neighbour at 2049. If a limit is missed after looking for waste (block size, copies, helpers), stop and ask the user.

- [ ] **Step 6: Commit** `Share the rain between cores`, with the measured times in the message.

### Task 4: Settings in the app

**Files:** Modify `src/App.tsx`, `src/components/ShapingControls.tsx`.

**Interfaces:** Consumes `DEFAULT_RAIN` and the three fields.

- [ ] **Step 1: Implement the settings.**
  - Erosion group, lead: "Wears the mountains down with rain and sliding rock."
  - Switch **Rain** (`rainEnabled`), then while on: **Strength** (`param-rain-strength`, percent, step 1%, hint "Peaks wear down a little too, so the tallest summit can end up lower than set."), and under Advanced **Unevenness** (`param-rain-unevenness`, percent, step 5%, hint "Hard rock keeps some slopes smooth while others are cut deeply.").
  - Switch **Rockslides** in place of "Use erosion", with its three settings as they are.
  - The list of groups shows On while either is on. `GROUP_KEYS.erosion` gets the three fields.
  - `createGenerationKey` replaces rain's settings by `DEFAULT_RAIN` while it is off and keeps `worldHeight` while it is on; `createGridParams` turns rain off. In the result, `softened` becomes `fixedHeight` (softening or rain), which `resultWorldHeight` uses.

- [ ] **Step 2: Run** the whole suite and `npm run build`. Expected: PASS, exit 0.

- [ ] **Step 3: Try it in the browser** at desktop and phone width: both switches, both sliders, Reset, On/Off in the list, a neighbour with rain, changing **Tallest summit** with rain on (the terrain is made again) and off (it is not), saving and opening a settings file, rain with rivers, forest and textures. Expected: no console errors, nothing cut off.

- [ ] **Step 4: Commit** `Add rain to the erosion settings`.

### Task 5: Looks, ski runs and documents

**Files:** Modify `scripts/skiReport.ts`, `README.md`, `AGENTS.md`.

- [ ] **Step 1: Add `--rain=<percent>`** to the ski report: turns rain on at that strength, 90% unevenness, and describe it in the header comment.

- [ ] **Step 2: Measure ski runs.** For rain off, 25% and 50%, at `worldHeight` 600 and 1500, with the report's three seeds at 1025 and 2049, separate processes at once (at most 6). Expected: no failed check, and at 25% as many accepted runs as without rain in each of the 12 cases. A case that loses a run goes to the user with its numbers; change neither rules nor seeds. Write down the losses at 50%.

- [ ] **Step 3: Look at pictures** of all six presets without rain and at 25%, 50% and 100%, in 3D and as a map, and of a join between two terrains on two presets. Expected: gullies that follow the slopes and join, smooth and cut slopes side by side, no grid, no straight stripes, no block borders. Tune numbers of Task 1 only for looks or speed, then repeat Step 2, the suite and Task 3 Step 5.

- [ ] **Step 4: Write the documents.** `README.md`: rain in the erosion settings, and what it does to summits and the time it takes. `AGENTS.md`: file list, `TerrainParams`, a section "Rain (`src/engine/rain.ts`)" with the rules of the spec and how blocks work, the pipeline, `worldHeight`, neighbours (rain needs no edge matching), helpers, reuse, UI, `--rain`, and twenty-eight test files.

- [ ] **Step 5: Run** the whole suite and `npm run build` once more. Expected: PASS, exit 0.

- [ ] **Step 6: Commit** `Describe rain, and measure ski runs with it`.
