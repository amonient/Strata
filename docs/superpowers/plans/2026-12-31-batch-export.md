# Batch Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Save any of the 25 terrains into a Unity project in one go, and import them there from one window.

**Architecture:** A pure module turns a finished heightmap into files, in a worker so the app stays usable. `saveTerrainSet` makes the terrains one after another and writes them through a small folder interface that tests replace with one in memory. A Unity editor window reads the list written at the end.

**Tech Stack:** Existing TypeScript and React code, Web Workers, the File System Access API, Node test runner with tsx, one Unity C# editor script. No new dependencies.

**Spec:** [2026-12-31-batch-export-design.md](../specs/2026-12-31-batch-export-design.md)

## Global Constraints

- Never change how terrain is made. Never loosen a rule or test from `SKI_SPEC.md`.
- Every file equals a single save with the default file options, byte for byte.
- Folder `Strata Terrains`; list `strata-terrains.json`; settings `strata-settings.json`; files `terrain[_tile-...].raw`, `.json`, `.bytes`.
- The list is taken away before the first file is written and written after the last.
- Never delete any other file in the user's folder.
- Without `showDirectoryPicker`: "Saving several terrains needs Edge or Chrome."
- Interface words are plain and in sentence case. Relative imports end in `.ts` or `.tsx`.
- Work on the branch `texture-masks`; the user wants both features merged together.
- Unity runs only in a new temporary project, never in an existing one.

## Review Focus

1. **Settings changed while saving:** all files come from the settings at the start. Task 2.
2. **Cancel, a full disk or a failed terrain halfway:** no list for a mixed set, and a message that says what happened. Task 2.
3. **Second save with textures or ski runs now off:** the list no longer names the old files, and Unity clears them from the components. Tasks 2 and 4.
4. **Import again after moving the parent object or changing the resolution:** terrains stay together and get the new size, without copies. Task 4.
5. **The user closes the folder question or refuses access:** nothing happens and no error shows. Task 3.

## Files

| File | Responsibility |
|---|---|
| `src/engine/terrainFiles.ts` (new) | Files of one terrain, their names, the list |
| `src/engine/terrainFiles.worker.ts`, `terrainFilesClient.ts` (new) | Run it off the main thread |
| `src/saveTerrainSet.ts` (new) | Order of work, same or other settings, cancel |
| `src/folder.ts` (new) | Browser folder behind the `Folder` interface |
| `src/components/SaveSeveral.tsx` (new) | The section in the export panel |
| `unity/StrataImporter.cs` (new) | The Unity window |
| `src/engine/terrainFiles.test.ts`, `src/saveTerrainSet.test.ts` (new) | Tests |

---

### Task 1: Files of one terrain

**Files:** Create `src/engine/terrainFiles.ts`, `terrainFiles.worker.ts`, `terrainFilesClient.ts`; modify `package.json`; test `src/engine/terrainFiles.test.ts`

**Interfaces:**
- Consumes: `encodeRawHeightmap`, `createSkiDataDocument`, `hasSkiData`, `measureForestGround`, `placeForests`, `measureSurfaceGround`, `placeSurfaces`, `encodeSurfaces`, `tileFileSuffix`, `getMapSizeMeters`
- Produces:

```ts
export interface TerrainFilesOptions {
  tile: TerrainTile
  seed: Seed
  worldHeight: number
  islandBorderHeight: number | null
  forest: ForestSettings
  textures: SurfaceSettings
}
export interface TerrainFile { name: string; data: ArrayBuffer }
/** Names are empty where there is no such file, as Unity's JsonUtility has no null. */
export interface ListedTerrain { x: number; y: number; raw: string; skiData: string; textures: string }
export interface TerrainFiles { listed: ListedTerrain; files: TerrainFile[] }
export function createTerrainFiles(heightmap: Heightmap, options: TerrainFilesOptions): TerrainFiles
export function estimateTerrainBytes(resolution: number, withTextures: boolean): number // .raw + .bytes

export interface TerrainList {
  format: 'strata-terrains'
  version: 1
  resolution: number
  mapSize: number
  worldHeight: number
  settings: string // key of the settings, see Task 2
  terrains: ListedTerrain[] // sorted by y, then x
}
export function parseTerrainList(text: string): TerrainList | null // null when it is not a valid version 1 list

// terrainFilesClient.ts; transfers the heightmap, which cannot be used afterwards
export function createTerrainFilesInWorker(
  heightmap: Heightmap, options: TerrainFilesOptions, signal?: AbortSignal): Promise<TerrainFiles>
```

- [ ] **Step 1: Write the failing tests**
  - `'makes the same files as single saves'`: Ski Resort at 513, water, forest and textures on, tile `{ x: 1, y: -1 }`. The three files equal `encodeRawHeightmap(map)`, the UTF-8 of `JSON.stringify(createSkiDataDocument(map, worldHeight, forest))` and `encodeSurfaces(...)`, byte for byte. Names are `terrain_tile-e1-n1.raw`, `.json` and `.bytes`.
  - `'leaves out what a terrain does not have'`: a flat 33 map with forest and textures off gives one file, `terrain.raw`, and `skiData` and `textures` are `''`.
  - `'reads only its own lists'`: a list survives `JSON.stringify` and `parseTerrainList`; `'{'`, `'[]'`, another format, version 2 and a terrain without `raw` give null.
  - `'knows the size'`: `estimateTerrainBytes(1025, true) === 1025 * 1025 * 2 + 6_291_472`.
- [ ] **Step 2: Run to see them fail** — `node --import tsx --test src/engine/terrainFiles.test.ts`; module not found.
- [ ] **Step 3: Implement.** The worker and client follow `heightmap.worker.ts` and `runWorker`: one worker per call, ended when it settles or is aborted, file buffers transferred back.
- [ ] **Step 4: Run again and typecheck** — Expected: PASS, and `npx tsc -b` prints nothing.
- [ ] **Step 5: Commit** — `git commit -m "Make the files of one terrain in a worker"`

---

### Task 2: Saving a set

**Files:** Create `src/saveTerrainSet.ts`; modify `package.json`; test `src/saveTerrainSet.test.ts`

**Interfaces:**
- Consumes: Task 1; `PresetFileState`, `serializePresetJson`, `parseSeedInput`, `buildTerrainParams`, `DEFAULT_EXPORT_SETTINGS`
- Produces:

```ts
export interface Folder {
  read(name: string): Promise<string | null> // null when there is no such file
  write(name: string, data: ArrayBuffer | string): Promise<void>
  remove(name: string): Promise<void> // fine when there is no such file
}
export interface SaveTerrainSetOptions {
  state: PresetFileState
  tiles: readonly TerrainTile[]
  folder: Folder
  generate: (params: TerrainParams, signal?: AbortSignal) => Promise<Heightmap>
  createFiles: typeof createTerrainFilesInWorker
  onProgress?: (done: number, total: number) => void
  signal?: AbortSignal
}
export function settingsKey(state: PresetFileState): string
export function holdsOtherSet(folder: Folder, state: PresetFileState): Promise<boolean>
export function saveTerrainSet(options: SaveTerrainSetOptions): Promise<TerrainList>
```

`settingsKey` is the JSON of resolution, parsed seed, shaping without `skiShowOverlay`, forest and textures. Tile, view and file options do not count.

Order of work:

1. Copy `state` with `structuredClone`, and sort the tiles, centre first.
2. Read the old list and remove it. Keep it in memory if its `settings` equal the key.
3. For each tile: `onProgress(done, total)`, `generate`, `createFiles`, then write its files.
4. Write `strata-settings.json` with the tile set to the centre, then the list: kept terrains, replaced by new ones at the same place.
5. If anything throws and an old list was kept, write it back unchanged, then throw the same error again. If writing it back also fails, still throw the first error.

- [ ] **Step 1: Write the failing tests**, with a `Folder` made from a `Map`, `generateHeightmap` at resolution 33 as `generate`, and `createTerrainFiles` as `createFiles`
  - `'lists every terrain once the files are there'`: tiles `(1,0)`, `(0,0)`, `(0,-1)`. A folder that records its calls shows `remove` of the list first and `write` of the list last. The list has three terrains sorted by y then x, and every name in it exists.
  - `'adds to a set with the same settings'`: save `(0,0)`, then `(1,0)`; the list has both.
  - `'starts again with other settings'`: save `(0,0)` with textures on, then `(1,0)` with textures off. `holdsOtherSet` is true before the second save, the list has only `(1,0)` with `textures: ''`, and the first terrain's files are still there.
  - `'does not mind the view, tile or file options'`: `settingsKey` is equal for states that differ only in those.
  - `'leaves no list when a new set stops early'`: `generate` fails on the second tile; it rejects with that error and the list is gone.
  - `'puts the list back when the same set stops early'`: the same after a finished save with equal settings; the old list is back, byte for byte. Also when `signal` is aborted.
  - `'keeps the settings from the start'`: `state.shaping.scale` is changed during the first `generate`; every `generate` call got the old value.
  - `'gives settings that Strata can open'`: `parsePresetJson` of `strata-settings.json` gives no issues and equal shaping.
- [ ] **Step 2: Run to see them fail** — `node --import tsx --test src/saveTerrainSet.test.ts`
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run again** — Expected: PASS
- [ ] **Step 5: Commit** — `git commit -m "Save a set of terrains into a folder"`

---

### Task 3: Folder access and interface

**Files:** Create `src/folder.ts`, `src/components/SaveSeveral.tsx`; modify `src/App.tsx`, `src/components/ExportPanel.tsx`

**Interfaces:**
- Consumes: Task 2; `listTiles`, `describeTile`, `estimateTerrainBytes`, `formatFileSize`
- Produces:

```ts
export const SET_FOLDER = 'Strata Terrains'
export const canPickFolder: () => boolean
/** Null when the user closes the question or refuses. */
export function pickSetFolder(): Promise<Folder | null>
```

- [ ] **Step 1: `folder.ts`.** Declare the type of `showDirectoryPicker`, which TypeScript lacks. Call it with `{ id: 'strata-terrains', mode: 'readwrite' }`. Use the picked folder itself if it is named `Strata Terrains`, else that folder inside it. Return null on `AbortError` and `NotAllowedError` from the picker. `write` closes the stream on success and aborts it on failure, so a broken file never replaces a good one. `read` and `remove` treat `NotFoundError` as no file.
- [ ] **Step 2: `SaveSeveral.tsx`**, below the three save buttons, titled "Save several terrains"
  - A 5 x 5 grid of toggle buttons with `describeTile` labels, `aria-pressed` and north up; then **This one**, **3 × 3** and **All 25**. It starts with all 25.
  - Text under the grid: "{n} terrains, about {size}." Lead: "Choose the Assets folder of your Unity project. Strata makes a folder Strata Terrains in it."
  - Main button **Choose folder and save**, off when nothing is chosen.
  - If `holdsOtherSet`: "This folder has terrains made with other settings. Replace them?" with **Replace** and **Cancel**.
  - While saving: "Saving terrain 7 of 25" in an `aria-live="polite"` line, a bar, and **Cancel**.
  - Results: "Saved 25 terrains to Strata Terrains." / "Stopped. The set is not complete, so Unity will not import it." / "Stopped. The terrains you had before are still there." / "Could not save the terrains: …"
  - Without `canPickFolder()`: only the title and "Saving several terrains needs Edge or Chrome."
- [ ] **Step 3: `App.tsx`** holds the running save, so that closing the export panel does not stop it. It passes `capturePresetState()` and `generateHeightmapInWorker`. A `beforeunload` handler is there only while saving.
- [ ] **Step 4: Check** — `npm run typecheck`, and every test file, run in parallel.
- [ ] **Step 5: Check in the browser.** The folder question needs a person, so replace `showDirectoryPicker` with the browser's private storage folder (`navigator.storage.getDirectory()`), which has the same interface.
  - Ski Resort at 1025 with everything on: save 3 x 3, change a slider while saving, and compare one saved `.raw` with a single save made before.
  - Cancel halfway, save the same set again, then save with another seed; each shows the right words.
  - Without `showDirectoryPicker`, only the one line shows. The layout is right at 375 x 812.
  - Time all 25 at 1025 and 3 at 4097. Correct the numbers in the design if they are off.
- [ ] **Step 6: Commit** — `git commit -m "Save several terrains from the export panel"`

---

### Task 4: Unity window and documentation

**Files:** Create `unity/StrataImporter.cs`; modify `README.md`, `AGENTS.md`

**Interfaces:**
- Consumes: the list from Task 1; `StrataTextures` fields `textures`, `shore`, `piste`, `rock`, `snow`, `scree`, `grass` and `Apply()`; `SkiRunGizmos` field `skiData`

- [ ] **Step 1: Write the window**, all of it inside `#if UNITY_EDITOR`
  - `[MenuItem("Strata/Import terrains")]` opens it. It refreshes the asset database and finds `strata-terrains.json`; with several, the user picks one from a list.
  - `public static bool Import(string listPath, TerrainLayer[] layers, bool replaceTextures)` does the work without questions, so that it can be tested in batch mode. The window asks first, then calls it.
  - It checks everything first: format, version, that all files exist, and that every `.raw` is `resolution * resolution * 2` bytes. Surfaces that need a layer but have none are named, and nothing changes.
  - Terrain data is `<list folder>/<raw name>.asset`, loaded if it exists. Set `heightmapResolution` only if it differs, then `size`, then the heights in blocks of rows with `SetHeightsDelayLOD` and `SyncHeightmap`.
  - Terrain objects are found in the open scene by their terrain data, else created under a parent named `Strata Terrains`. Local position is `(x * mapSize, 0, -y * mapSize)`. Give all the same `groupingID` and `allowAutoConnect`, then call `Terrain.SetConnectivityDirty()`.
  - `SkiRunGizmos` and `StrataTextures` are added when there is a file. When there is none, an existing component's file field is cleared. Set private fields through `SerializedObject`.
  - A progress bar that can be cancelled between terrains. At the end, save assets, mark the scene as changed, and name scene terrains under the parent that are no longer listed.
- [ ] **Step 2: Test in a new temporary Unity project** in batch mode, with a 3 x 3 set at 513 written by a small script through `saveTerrainSet`
  - 9 terrains; positions and sizes are right; shared edges have equal heights; `rightNeighbor` and `topNeighbor` are the expected terrains.
  - Heights match the `.raw` within one 16-bit step pair, and texture weights match the `.bytes`.
  - A second import makes no copies and keeps a child object placed on a terrain, also after the parent was moved. A second set at 257 without textures changes the resolution and clears the texture file.
  - A missing `.raw` and a missing layer are refused, and nothing changes.
- [ ] **Step 3: Update `README.md`** (a step under "Using the app", and "Import several terrains in Unity" with the three scripts to copy) and `AGENTS.md` (project tree, a "Terrain sets" section with the file names, list format and the rule about taking the list away first, the export panel, and the number of test files: twenty-seven).
- [ ] **Step 4: Final check** — every test file in parallel, and `npm run build`; all pass.
- [ ] **Step 5: Commit** — `git commit -m "Import sets of terrains in Unity"`

**Check for the user:** one real save from Edge or Chrome into a project's `Assets` folder, since the folder question itself cannot be tested here.
