# Texture Masks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Work out six ground surfaces from a finished terrain, show them in Strata, and save them as one file that a Unity script applies.

**Architecture:** Like forests, surfaces only read the finished `Heightmap`. `measureSurfaceGround` does the slow work once per terrain; `placeSurfaces` applies the settings and follows sliders. The app previews at up to 1024 points along an edge and measures again at up to 2048 when saving.

**Tech Stack:** Existing TypeScript, React and Canvas 2D code, Node test runner with tsx, one Unity C# script. No new dependencies.

**Spec:** [2026-12-31-texture-masks-design.md](../specs/2026-12-31-texture-masks-design.md)

## Global Constraints

- Never change the heightmap or the `.raw`, and never trigger generation.
- Never loosen a rule, threshold or test from `SKI_SPEC.md`.
- Surface order everywhere, highest priority first: `shore`, `piste`, `rock`, `snow`, `scree`, `grass`.
- The weights at every point are bytes that add up to exactly 255.
- At most 2048 points along an edge, always a power of two. Point `i` of `N` lies at `i / (N - 1)` of the map.
- Off by default. Rock from 40 degrees, scree from 32 degrees, 5 m of bank.
- The same terrain and settings always give the same result: no `Math.random`, no time.
- Interface words are plain and in sentence case. Relative imports end in `.ts` or `.tsx`.
- Work on a branch named `texture-masks`, not on `main`.

## Review Focus

1. **Snow line at 0% or 100%:** at 0% everything but rock is snow, at 100% nothing is; soft edges must not leave half-covered valleys. Task 1.
2. **Terrain without runs or water, including an island with Rivers and lakes off:** it works, with no piste or shore. Task 1.
3. **The smallest (33) and largest (4097) maps:** 32 and 2048 points, with weights that still add up. Task 1.
4. **Tallest summit changed without making the terrain again:** slopes, and so rock and scree, follow the new height. Tasks 1 and 4.
5. **A surface with no Terrain Layer chosen in Unity:** Apply names it and changes nothing. Task 5, checked by hand.

## Files

| File | Responsibility |
|---|---|
| `src/engine/surfaces.ts` (new) | Settings, ranges, measuring and weights |
| `src/engine/surfaceOverlay.ts` (new) | Colors, and painting a map or 3D frame |
| `src/engine/exportSurfaces.ts` (new) | File encoding, name and download |
| `src/components/TextureControls.tsx` (new) | The Textures settings group |
| `unity/StrataTextures.cs` (new) | Applies the file to a Unity terrain |
| `src/engine/surfaces.test.ts`, `src/engine/exportSurfaces.test.ts` (new) | Tests |

---

### Task 1: Surface rules

**Files:**
- Create: `src/engine/surfaces.ts`
- Modify: `src/engine/forests.ts` (`createPatchNoise`), `package.json` (add the test file to `test`)
- Test: `src/engine/surfaces.test.ts`

**Interfaces:**
- Consumes: `sampleElevation`, `DEGREES` (`skiRules.ts`), `forWetSamples` (`waterGround.ts`), `getMapSizeMeters`, `CENTRE_TILE`
- Produces:

```ts
export const SURFACES = ['shore', 'piste', 'rock', 'snow', 'scree', 'grass'] as const
export type Surface = (typeof SURFACES)[number]
export interface SurfaceSettings {
  enabled: boolean
  snowLine: number // share of the terrain height; 0 = everywhere, 1 = no snow
  rockFrom: number // degrees
  screeFrom: number // degrees
  softness: number // 0 = crisp
}
export const DEFAULT_SURFACES: Readonly<SurfaceSettings> =
  { enabled: false, snowLine: 0.6, rockFrom: 40, screeFrom: 32, softness: 0.3 }
export const SURFACE_RANGES =
  { snowLine: [0, 1], rockFrom: [20, 70], screeFrom: [10, 60], softness: [0, 1] } as const
export const MAX_SURFACE_COLUMNS = 2048
export interface SurfaceGround {
  columns: number
  slope: Float32Array  // degrees
  height: Float32Array // normalized
  piste: Float32Array  // metres to the piste edge, negative on it, Infinity when far
  water: Float32Array  // metres to water, 0 in it, Infinity when far
  ragged: Float32Array // noise in about [-1, 1]
}
export interface SurfaceMap {
  columns: number
  weights: Uint8Array // columns * columns * 6, row 0 = north, surfaces side by side
  shares: Record<Surface, number> // share of the map, adding up to 1
}
export interface SurfaceGroundOptions {
  worldHeight: number
  seed: Seed
  tile?: TerrainTile
  maxColumns?: number // default MAX_SURFACE_COLUMNS
}
export function getSurfaceColumns(resolution: number, maxColumns?: number): number
export function measureSurfaceGround(heightmap: Heightmap, options: SurfaceGroundOptions): SurfaceGround
export function placeSurfaces(ground: SurfaceGround, settings: SurfaceSettings): SurfaceMap
```

- [ ] **Step 1: Create the branch and check the starting point**

Run: `git switch -c texture-masks`, then `npm test`
Expected: all tests pass. If not, stop and report it.

- [ ] **Step 2: Write the failing tests**

Fixture: resolution 129 (a 400 m map with 128 points), `worldHeight` 1000, seed 1. `ramp(degrees)` rises steadily to the east from height 0. `weight(map, surface, column, row)` returns the byte divided by 255. `run` goes from `{ x: 0.25, y: 0.5 }` to `{ x: 0.75, y: 0.5 }`, 40 m wide, narrowing to 30 m at its end. `CRISP` is the defaults with `enabled: true, softness: 0`.

```ts
it('has a power of two points along an edge', () => {
  assert.deepEqual([33, 1025, 2049, 4097].map((r) => getSurfaceColumns(r)), [32, 1024, 2048, 2048])
  assert.equal(getSurfaceColumns(4097, 1024), 1024)
})
it('puts rock, scree and grass by slope', () => {
  const noSnow = { ...CRISP, snowLine: 1 }
  for (const [degrees, surface] of [[45, 'rock'], [36, 'scree'], [20, 'grass']] as const) {
    assert.equal(weight(place(ramp(degrees), noSnow), surface, 64, 64), 1)
  }
})
it('leaves out scree when it would start above rock', () => {
  assert.equal(place(ramp(45), { ...CRISP, screeFrom: 60 }).shares.scree, 0)
})
it('covers everything but rock at a snow line of 0, also with soft edges', () => {
  assert.equal(place(flat(0), { ...CRISP, softness: 1, snowLine: 0 }).shares.snow, 1)
  assert.equal(weight(place(ramp(45), { ...CRISP, snowLine: 0 }), 'rock', 64, 64), 1)
})
it('has no snow at a snow line of 1, also with soft edges', () => {
  assert.equal(place(flat(1), { ...CRISP, softness: 1, snowLine: 1 }).shares.snow, 0)
})
it('follows the real width of a run', () => {
  const map = place(withRun(flat(0.2)), CRISP)
  assert.equal(weight(map, 'piste', 34, 64), 1) // middle, near the start
  assert.equal(weight(map, 'piste', 34, 69), 1) // about 17 m off the middle, 20 m half width
  assert.equal(weight(map, 'piste', 93, 69), 0) // the same place where it is 15 m
})
it('puts shore on water and 5 m beside it, above every other surface', () => {
  // A river 20 m wide along the run, and a lake in one cell.
  assert.equal(weight(wet, 'shore', 64, 64), 1)
  assert.equal(weight(wet, 'shore', 64, 68), 1) // about 14 m off the middle, 10 m half width
  assert.equal(weight(wet, 'shore', 64, 70), 0) // about 20 m
  assert.equal(weight(wet, 'shore', lakeColumn, lakeRow), 1)
})
it('has no piste or shore without runs and water', () => {
  const { shares } = place(flat(0.2), CRISP)
  assert.deepEqual([shares.piste, shares.shore], [0, 0])
})
it('follows the height of the terrain', () => {
  // The same samples: 45 degrees at 1000 m are about 27 degrees at 500 m.
  assert.ok(place(ramp(45), { ...CRISP, snowLine: 1 }, 1000).shares.rock > 0.99)
  assert.equal(place(ramp(45), { ...CRISP, snowLine: 1 }, 500).shares.rock, 0)
})
```

Also, with full assertions:
- `'adds up to 255 at every point'`: loop over every point of the Ski Resort preset (`generateHeightmap`) at resolutions 33 and 513 with softness 0, 0.3 and 1. The six bytes sum to 255 every time, and `shares` sum to 1 within 1e-6.
- `'meets the snow line of the next terrain'`: two gentle maps with equal heights on the shared edge, tiles `{ 0, 0 }` and `{ 1, 0 }`. For every row, the snow byte in the last column equals that in the neighbour's first column.
- `'changes nothing and repeats exactly'`: `heightmap.data` equals a copy taken before, and two calls give equal `weights`.
- `'refuses settings out of range'`: `assert.throws(..., RangeError)` one step outside each entry of `SURFACE_RANGES`, for `NaN`, and for `worldHeight: 0`.

- [ ] **Step 3: Run them to see them fail**

Run: `node --import tsx --test src/engine/surfaces.test.ts`
Expected: FAIL, `Cannot find module './surfaces.ts'`

- [ ] **Step 4: Implement**

- `getSurfaceColumns`: the largest power of two up to `resolution - 1`, between 16 and `maxColumns`.
- Export `createPatchNoise(seed, salt, layers)` from `forests.ts`; forests pass their present `FOREST_SEED` and `PATCH_LAYERS`. Surfaces use their own salt and layers of 220 m (weight 1) and 70 m (weight 0.45). Noise positions are `(tile.x + column / (columns - 1)) * size`, and the same for rows, so tiles agree on a shared edge.
- Slope: central differences of `sampleElevation` one point spacing to each side, one-sided at the map edge.
- Piste: for every stretch of a run, visit only points within reach, and take the least of distance to the line minus the half width interpolated along it. Reach is the half width plus 20 m.
- Water: mark points whose nearest sample is wet (`forWetSamples`), spread the distance with a two-pass chamfer transform, then take the least of that and the distance to each river stretch as for pistes. River half width is at least 0.75 of a sample spacing. Distances over 32 m become `Infinity`.
- `placeSurfaces` uses `ramp(value, width) = width > 0 ? clamp(value / width + 0.5, 0, 1) : value >= 0 ? 1 : 0`:

| Surface | Cover |
|---|---|
| shore | `ramp(5 - water, softness * 20)` |
| piste | `ramp(-piste, softness * 20)` |
| rock | `ramp(slope - rockFrom, softness * 10)` |
| snow | 1 at a snow line of 0, 0 at 1, else `ramp(height + ragged * 0.04 - snowLine, softness * 0.1)` |
| scree | `screeFrom < rockFrom ? ramp(slope - screeFrom, softness * 10) : 0` |

Each surface in turn takes its cover of what is left; grass takes the rest. Turn the running total into bytes so that rounding never breaks the sum:

```ts
taken += left * cover
left = 1 - taken
const end = Math.round(taken * 255)
weights[at + s] = end - start
start = end
// after the loop: weights[at + 5] = 255 - start
```

- [ ] **Step 5: Run the tests**

Run: `node --import tsx --test src/engine/surfaces.test.ts src/engine/forests.test.ts`
Expected: PASS, with the forest tests unchanged.

- [ ] **Step 6: Commit** — `git commit -m "Work out ground surfaces from a finished terrain"`

---

### Task 2: File for Unity

**Files:**
- Create: `src/engine/exportSurfaces.ts`
- Modify: `package.json`
- Test: `src/engine/exportSurfaces.test.ts`

**Interfaces:**
- Consumes: `SurfaceMap`, `SURFACES`; `createRawFileName`, `downloadBlob`, `RawFileNameOptions`
- Produces:

```ts
export const SURFACE_FILE_VERSION = 1
export const SURFACE_HEADER_BYTES = 16
export function encodeSurfaces(map: SurfaceMap, mapSize: number): ArrayBuffer
export function createSurfaceFileName(options: RawFileNameOptions): string
export function downloadSurfaces(map: SurfaceMap, options: RawFileNameOptions & { mapSize: number }): string
```

File layout, little-endian: bytes 0-3 ASCII `STEX`, uint16 version, uint16 number of surfaces, uint32 columns, float32 map size in metres, then `columns * columns * 6` weight bytes. Rows run from south to north and points from west to east, with the six surfaces side by side.

- [ ] **Step 1: Write the failing tests**

```ts
it('writes the header and the southern row first', () => {
  const buffer = encodeSurfaces(map, 4000) // 16 x 16: all snow in the north row, else all grass
  const view = new DataView(buffer)
  assert.equal(buffer.byteLength, 16 + 16 * 16 * 6)
  assert.equal(String.fromCharCode(...new Uint8Array(buffer, 0, 4)), 'STEX')
  assert.deepEqual([view.getUint16(4, true), view.getUint16(6, true)], [1, 6])
  assert.deepEqual([view.getUint32(8, true), view.getFloat32(12, true)], [16, 4000])
  assert.deepEqual([...new Uint8Array(buffer, 16, 6)], [0, 0, 0, 0, 0, 255])
  assert.deepEqual([...new Uint8Array(buffer, 16 + 15 * 16 * 6, 6)], [0, 0, 0, 255, 0, 0])
})
it('is named like the terrain file', () => {
  const file = { width: 1025, height: 1025, seed: 7, tile: { x: 1, y: 0 } }
  assert.equal(createSurfaceFileName(file), createRawFileName(file).replace('.raw', '.bytes'))
})
```

- [ ] **Step 2: Run to see it fail** — `node --import tsx --test src/engine/exportSurfaces.test.ts`; module not found.
- [ ] **Step 3: Implement** the three functions, copying whole rows with `Uint8Array.set`. `encodeSurfaces` throws a `RangeError` if `weights.length` does not match.
- [ ] **Step 4: Run again** — Expected: PASS
- [ ] **Step 5: Commit** — `git commit -m "Encode ground surfaces for Unity"`

---

### Task 3: Colors in the views

**Files:**
- Create: `src/engine/surfaceOverlay.ts`
- Modify: `src/engine/renderPreview3d.ts` (`renderTerrain3D`, `renderTerrain3DFrame`, `renderTerrain3DInto`, `tintTerrain`)
- Test: `src/engine/surfaces.test.ts`, `src/engine/renderPreview3d.test.ts`

**Interfaces:**
- Consumes: `SurfaceMap`, `SURFACES`
- Produces:

```ts
export const SURFACE_COLORS: Record<Surface, readonly [number, number, number]> = {
  shore: [196, 178, 138], piste: [205, 220, 238], rock: [122, 118, 116],
  snow: [250, 251, 253], scree: [168, 158, 146], grass: [150, 160, 112],
}
export interface SurfacePaint { size: number; colors: Uint8Array } // mixed RGB per point
export function createSurfacePaint(map: SurfaceMap): SurfacePaint
export function blendSurfaces(pixels: Uint8ClampedArray, width: number, height: number, paint: SurfacePaint): void
export function renderSurfaceOverlay(canvas: HTMLCanvasElement, paint: SurfacePaint): void
```

`renderTerrain3D` gets the option `paint?: SurfacePaint`; `renderTerrain3DFrame` gets it as its last, optional parameter. It is applied before `tints`.

Painting keeps the light and shadow already drawn: `channel = color * min(1, luminance / 230)`, with luminance `0.299 r + 0.587 g + 0.114 b` of the drawn pixel. Read colors bilinearly at `x * (size - 1)`, because points lie on the map edge. This differs from `coverAt`.

- [ ] **Step 1: Write the failing tests**
  - `'paints a surface in its color and keeps shadows'`: an all-rock paint over a pixel of 230 gray gives `SURFACE_COLORS.rock` within 1; over 115 gray it gives half of it within 1; alpha stays 255.
  - `'mixes colors by weight'`: a point of 128 snow and 127 grass gives the weighted mean within 1.
  - In `renderPreview3d.test.ts`, `'paints only the terrain'`: a frame with an all-rock paint differs from the plain frame at the canvas centre and is identical at the top-left background pixel. A frame without paint is identical to one made before with the same arguments.
- [ ] **Step 2: Run to see them fail** — `node --import tsx --test src/engine/surfaces.test.ts src/engine/renderPreview3d.test.ts`
- [ ] **Step 3: Implement.** Paint inside the existing pixel loop of `tintTerrain`, which already knows the map position of every pixel. Return early only when there are neither tints nor paint. Allocate nothing per pixel.
- [ ] **Step 4: Run again** — Expected: PASS
- [ ] **Step 5: Commit** — `git commit -m "Show ground surfaces on the map and in 3D"`

---

### Task 4: Settings, legend, saving and settings files

**Files:**
- Create: `src/components/TextureControls.tsx`
- Modify: `src/App.tsx`, `src/components/SettingsNav.tsx`, `src/components/PreviewPanel.tsx`, `src/components/ExportPanel.tsx`, `src/presetFile.ts`
- Test: `src/presetFile.test.ts`

**Interfaces:**
- Consumes: everything produced by Tasks 1-3
- Produces: `textures: SurfaceSettings` in `PresetFileState` and `PresetFileDocument`; the settings group id `'textures'`, labelled **Textures**, after Forest

- [ ] **Step 1: Write the failing settings file tests**, next to `'preset forests'`
  - Add `textures: { enabled: true, snowLine: 0.4, rockFrom: 45, screeFrom: 30, softness: 0.5 }` to the round-trip state.
  - A file without `textures` gives `DEFAULT_SURFACES` and no issues.
  - `{ enabled: 'yes', snowLine: 2, rockFrom: 45, screeFrom: 30 }` gives the defaults with `rockFrom: 45, screeFrom: 30`, and the issues `textures.enabled`, `textures.snowLine`, `textures.softness`.
  - `textures: []` gives the defaults and the issue `textures`.
- [ ] **Step 2: Run to see them fail** — `node --import tsx --test src/presetFile.test.ts`
- [ ] **Step 3: Implement `readTextures`** in the style of `readForest`, and run the test again. Expected: PASS
- [ ] **Step 4: Add `TextureControls`**, built like `ForestControls`. Title "Textures", lead "Marks where snow, rock and grass go. The terrain stays the same.", switch "Use textures".

| Label | Id | Step | Unit | Hint |
|---|---|---|---|---|
| Snow line | `param-snow-line` | 0.01 | % | 0: "Snow everywhere but on rock." 1: "No snow." Else: "Snow above {metres}." |
| Rock from | `param-rock-from` | 1 | ° | |
| Scree from | `param-scree-from` | 1 | ° | "No scree, because rock starts first." when not below Rock from |
| Edge softness | `param-surface-softness` | 0.05 | % | |

- [ ] **Step 5: Wire up `App.tsx`**
  - State `textureSettings`, a Reset like the forest one, `inUse.textures`, and saving and opening settings files.
  - `surfaceGround`: a memo on `[result, resultWorldHeight, textureSettings.enabled]` with `maxColumns: 1024`. `surfaces`: a memo that places them. Keep both out of `generationParams`.
  - `handleExportSurfaces`: does nothing unless `status === 'ready'`. Measures `result` at full size with `resultWorldHeight`, then calls `downloadSurfaces` with the seed and tile of `result`. Error text: "Could not save the textures: …".
- [ ] **Step 6: Draw them in `PreviewPanel`** through a prop `surfaces: SurfaceMap | null`. Make the paint once per map. Order: surfaces, forest, water, ski runs. Heights shows neither the surfaces nor their legend. The legend (`data-testid="surface-legend"`) lists surfaces with a share above 0 as swatch and name, in two columns below 600 px and one above.
- [ ] **Step 7: Add the export button** "Save textures ({size})" under the ski data button, with the filename below it. It is off unless the terrain is ready and textures are on; when they are off, the line reads "Turn on Textures to save them."
- [ ] **Step 8: Check** — `npm run typecheck` and `npm test`; both pass.
- [ ] **Step 9: Check in the browser** with `npm run dev` and the Ski Resort preset
  - Turning textures on and moving each slider never shows "Making terrain".
  - 3D and Map show all surfaces; Heights is unchanged; turning the 3D view stays smooth.
  - With Ski runs, Rivers and lakes and softening off, changing Tallest summit moves rock and scree.
  - Snow line 0% and 100%, map sizes 33 and 4097, and a neighbouring terrain look right.
  - The legend does not cover the mini-map at 375 x 812.
  - The saved file at 1025 is exactly 6,291,472 bytes.
- [ ] **Step 10: Commit** — `git commit -m "Add texture settings, legend and export"`

---

### Task 5: Unity script and documentation

**Files:**
- Create: `unity/StrataTextures.cs`
- Modify: `README.md`, `AGENTS.md`

**Interfaces:**
- Consumes: the file layout from Task 2

- [ ] **Step 1: Write `StrataTextures`**, a `MonoBehaviour` with `[RequireComponent(typeof(Terrain))]`
  - Fields: `TextAsset textures`, and `TerrainLayer shore, piste, rock, snow, scree, grass`.
  - `public bool Apply()` checks everything before it changes anything: `STEX`, version 1, 6 surfaces, and the exact file length. It finds the surfaces with any weight. If one of those has no Terrain Layer, it logs an error that names it and returns false. If the terrain's width or length differs from the file's map size, it logs a warning and goes on.
  - It then sets `terrainLayers` to the used surfaces only, sets `alphamapResolution` to the columns, and calls `SetAlphamaps(0, row, block)` in blocks of 64 rows, indexed `[row, column, layer]`, so that a 2048 map does not need one huge array.
  - In the same file under `#if UNITY_EDITOR`, a custom inspector draws the default fields and an **Apply** button. It first asks: "Replace the textures on this terrain? Anything painted by hand is lost, and this cannot be undone." It marks the `TerrainData` dirty after a successful Apply.
- [ ] **Step 2: Compare it with Task 2 by reading**: byte offsets, surface order and row direction. It cannot be compiled here, so say so in the handover.
- [ ] **Step 3: Update `README.md`**: a **Textures** step under "Using the app", the new file under "Export", and a "Textures in Unity" section with the steps and the three limits from the spec.
- [ ] **Step 4: Update `AGENTS.md`**: the project tree, a "Ground surfaces" section with the rules from Global Constraints and the file layout, the settings file field, the group list, the legend, and the number of test files (twenty-five).
- [ ] **Step 5: Final check** — `npm test` and `npm run build`; both pass.
- [ ] **Step 6: Commit** — `git commit -m "Add Unity script and documentation for textures"`

**Checks for the user in Unity:** import a 1025 `.raw` and its `.bytes` file, choose six layers and press Apply. North and south are the right way round, pistes match the lines of `SkiRunGizmos`, an empty layer gives a clear error, and two neighbouring terrains meet at the snow line.
