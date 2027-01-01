# Tree Planting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fill Strata's forest areas with the user's own tree prefabs, on a whole set of terrains or a single one.

**Architecture:** A component `StrataTrees` holds the settings, works out the trees from the forest areas that `SkiRunGizmos` already reads, and stores them as Unity terrain trees. `StrataImporter` gets a Trees section that gives the same settings to every terrain and calls the component. Strata itself does not change.

**Tech Stack:** Unity C# (tested with 6000.5.10f1), IMGUI like the existing window. No packages.

**Spec:** [2027-01-01-tree-planting-design.md](../specs/2027-01-01-tree-planting-design.md)

## Global Constraints

- No change to `src/`, the export files or the forest rules. Files without forests or water must keep loading.
- Keep class names and serialized field names of the existing scripts; scenes refer to them.
- Defaults and ranges: How common 1 (1-10), Spacing 8 m (3-30), Size 80-120% (50-200). At most 2,000,000 trees on one terrain.
- The same terrain and settings give the same trees. No `UnityEngine.Random`, no time.
- Never change the user's prefabs.
- Unity runs only in a new temporary project in the scratchpad, never in an existing one.
- Work on the local branch `plant-trees`. Push nothing.

## Review Focus

1. **Set saved again in Strata but not imported, then Plant trees now:** the new forest would go on the old ground. The window says so before planting. Task 2.
2. **The same prefab twice in the list, or an empty row:** the first counts as one kind with both shares; the second is refused with a message that says which row. Task 1.
3. **A kind taken off the list, then planted again:** its old trees go, and trees the user placed of other kinds keep their kind although the numbering changes. Task 1.
4. **Terrains moved as a group, or far from the origin:** same trees, still inside forest areas. Task 1.
5. **Prefab without a collider, or that Unity would not show:** a warning in the window. Task 2.

## Files

| File | Responsibility |
| --- | --- |
| `unity/StrataTrees.cs` (new) | Settings, scattering, planting one terrain, Inspector |
| `unity/SkiRunGizmos.cs` | Says which ground is forest, in terrain coordinates |
| `unity/StrataImporter.cs` | Trees section, planting a whole set |
| `README.md`, `AGENTS.md` | How to use it; rules for later changes |

The checks live in the scratchpad: a script `TreeChecks.cs` with a static `Run()` that logs `PASS`/`FAIL` lines, run in batch mode. Its terrains come from a 2 x 1 set at 513 (`x` 0 and 1) of the Ski Resort preset with forests and water, made by a small script through `createTerrainFiles`. A second copy of the set is saved without forests.

---

### Task 1: Plant one terrain

**Files:** Create `unity/StrataTrees.cs`; modify `unity/SkiRunGizmos.cs`

**Interfaces (produces):**

```csharp
// SkiRunGizmos
public bool HasData { get; }          // a readable file is assigned
public float ForestArea { get; }      // square metres, 0 without forests
public bool IsForestAt(float x, float z); // metres from the south-west corner

[Serializable] public class StrataTreeKind { public GameObject prefab; [Range(1, 10)] public int howCommon = 1; }
[Serializable] public class StrataTreeSettings {
  public List<StrataTreeKind> kinds; [Range(3, 30)] public float spacing = 8;
  [Range(50, 200)] public int smallest = 80, largest = 120;
  public StrataTreeSettings Copy();
  public string FindProblem();                 // null if it can be planted
  public List<string> FindWarnings();          // one line per prefab and problem
}
public class StrataTrees : MonoBehaviour {     // requires Terrain and SkiRunGizmos
  public StrataTreeSettings Settings { get; set; } // copies both ways
  public int Estimate();                       // ForestArea / spacing^2
  public bool HasPlantedKinds(StrataTreeSettings next); // trees that planting would replace
  public bool Plant(out string message);       // false: nothing was changed
}
```

- [ ] **Step 1: Write the failing checks** in `TreeChecks.cs`:
  - `every tree is in a forest area`: `IsForestAt(position.x * size.x, position.z * size.z)` for all, and more than 0 trees.
  - `no tree in water or on a run`: `IsWater` is false; the distance to every run segment is at least half its width.
  - `on the ground`: `position.y * size.y` is within 0.05 m of `SampleHeight`.
  - `half the spacing apart, also across the edge`: trees of both terrains together, for spacing 3, 8 and 30, tolerance 0.01 m.
  - `count is near the estimate`: within 10% at spacing 8.
  - `same twice`: planting again gives equal arrays. `moved parent`: the same after moving the parent by (5000, 50, -3000).
  - `kinds do not move trees`: other kinds and shares leave every position, size and turn equal.
  - `shares`: kinds set to 3 and 1 get 75% and 25%, within 2 points.
  - `sizes`: all between 0.8 and 1.2, width equal to height, and both ends within 0.02 reached.
  - `others stay`: 50 hand-placed trees of another prefab keep position and prefab after planting, after planting again, and after a kind is taken off the list; no tree of the removed kind is left.
  - `same prefab twice` is one kind with the shares added.
  - `problems change nothing`: an empty list, a row without prefab, no data file, and spacing 3 on a terrain with a made-up 16 km forest each return false with a message and equal trees before and after.
  - `no forest areas`: planted trees go, others stay, returns true.

- [ ] **Step 2: Run** in a new project. Expected: does not compile, `StrataTrees` not found.

- [ ] **Step 3: `SkiRunGizmos`.** Add the three members; `IsForest` calls `IsForestAt`. Count the forest cells once, in `Load`.

- [ ] **Step 4: Scattering and planting** in `StrataTrees`.
  - Squares of `0.9 * spacing` on one endless grid through the set: whole-number square `(column, row)`, counted from the terrain's `localPosition.x` and `.z`, in `double`. Each square has one point anywhere in it. It is dropped if the point of one of the 8 squares around it is closer than half the spacing and ranks higher (ties: the lower row, then column). That decision ignores forests, so both sides of an edge agree. This averages one tree per spacing squared.
  - A terrain owns points from its south-west edge up to, but not on, its north-east edge. Test the forest on the position after it is rounded to the `float` that Unity stores.
  - Place, rank, kind, size and turn each come from their own integer hash of `(column, row)`; the kind alone depends on the list.

```csharp
static uint Hash(int x, int y, uint salt) { unchecked {
  uint h = (uint)x * 0x27d4eb2d ^ (uint)y * 0x165667b1 ^ salt * 0x9e3779b1;
  h = (h ^ h >> 15) * 0x85ebca6b; h = (h ^ h >> 13) * 0xc2b2ae35; return h ^ h >> 16; } }
```

  - Work everything out first, then change the terrain: keep trees whose prefab is neither in the list nor in the hidden serialized list `planted`; keep the existing `TreePrototype` of a prefab, so its bending stays; renumber; empty the trees, set the prototypes, then `SetTreeInstances(all, true)`. Update `planted`, `SetDirty` the data and the component.
  - Message: `"Planted 12,345 trees."`, or `"{name} has no forest areas, so it has no trees from Strata."`

- [ ] **Step 5: Inspector**: the settings, warnings from `FindWarnings`, `"About 12,345 trees"`, and **Plant trees**, which asks before it replaces trees: `"This replaces all trees of these kinds on the terrain, also those placed by hand, and cannot be undone."`

- [ ] **Step 6: Run the checks.** Expected: all `PASS`, no errors or warnings in the log from the three scripts.

- [ ] **Step 7: Commit**: `git commit -m "Plant trees in Strata's forest areas"`

### Task 2: Plant a whole set from the import window

**Files:** Modify `unity/StrataImporter.cs`

**Interfaces:**
- Consumes: everything Task 1 produces.
- Produces: `Import(listPath, layers, replaceTextures, StrataTreeSettings trees, out message)`, where `trees` null leaves trees alone; the existing four-argument `Import` calls it with null. `PlantTrees(listPath, trees, out message)` plants the terrains in the open scene.

- [ ] **Step 1: Write the failing checks:**
  - `import with trees`: both terrains have trees; the import without trees leaves them exactly as they are.
  - `plant now`: only trees change, heights are equal before and after. With no terrain in the scene it returns false with `"Import the terrains first."`
  - `a problem stops the import first`: an empty row returns false and no terrain or asset is made.
  - `too many trees` on one terrain of the set returns false and changes none of them.
  - `saved again without forests`: import with trees removes them, leaves others, and the message names both terrains.
  - `heights differ`: false right after an import, true after one `.raw` is replaced.
  - `warnings`: a cube without collider says it is not solid; without an LOD Group it says all face the same way; with the mesh on a child and no LOD Group it says it will not show. A prefab with an LOD Group and a collider gives none.
  - `Play mode`: a ball moving at 20 m/s is stopped by a planted tree.
  - `settings come back`: a new window reads the settings of terrains in the scene.

- [ ] **Step 2: Run.** Expected: does not compile, no overload of `Import` with trees.

- [ ] **Step 3: Window.** A **Trees** section when any listed terrain has ski data: the settings through `SerializedObject(this)`, warnings, **Plant trees when importing** (starts on, disabled while the list is empty) and **Plant trees now**. Settings come from the first terrain in the scene that has `StrataTrees`, when the window's list is empty.

- [ ] **Step 4: Questions, all before anything changes.** If planting would replace trees, in the scene or in the data of terrains imported before, ask **Replace trees** / **Cancel** with the words of Task 1 for "these terrains". **Plant trees now** also compares the ground with the `.raw` files (17 evenly spaced rows, tolerance 2 steps of 65,535) and adds: `"The ground of some terrains is not the same as in the saved files. If you saved them again in Strata, import them first."`

- [ ] **Step 5: Planting.** Check settings and the estimate of every terrain before the first change. For each terrain add `StrataTrees` if missing, give it the settings, call `Plant` after the heights and data file are set. A listed terrain without a data file counts as one without forests. Planting one terrain is never interrupted halfway; Cancel works between terrains. The message adds the number of trees and names terrains without forests.

- [ ] **Step 6: Run all checks of both tasks**, and the importer's earlier cases: new import, import again, textures kept, cancelled question. Expected: all `PASS`.

- [ ] **Step 7: Look at it.** Render the planted set from above and from the ground to a PNG, and check that no rows show and that runs are clear. Time planting a 4097 terrain with forests at spacing 8. Expected: under 15 s.

- [ ] **Step 8: Commit**: `git commit -m "Plant trees when importing a set of terrains"`

### Task 3: Documentation

**Files:** Modify `README.md`, `AGENTS.md`

- [ ] **Step 1: `README.md`.** A section "Trees in Unity" after "Textures in Unity": copy `StrataTrees.cs` and `SkiRunGizmos.cs`, add the component, choose prefabs, plant. What a prefab needs: a collider to be solid, an LOD Group to be turned, and the mesh on the top object if there is no LOD Group. What planting again replaces. More than about 100,000 trees on a terrain cost drawing time; raise **Spacing**. In "Several terrains in Unity": four scripts to copy instead of three, and the Trees section.
- [ ] **Step 2: `AGENTS.md`.** The file in the project tree, and a "Trees in Unity" paragraph: the seven rules, the shared grid, the hash, and that changing any of them moves every tree in the user's scenes.
- [ ] **Step 3: Run** the full test suite and `npm run build`. Expected: 358 pass, build exit 0; nothing in `src/` changed.
- [ ] **Step 4: Commit**: `git commit -m "Describe tree planting in Unity"`
