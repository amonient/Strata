# Batch export: design

Shown in conversation on 2026-12-31; the user raised no objections and asked how Firefox and Safari would behave. Items marked *(builder's call)* were not discussed and can be changed.

## Why

Getting all 25 terrains into Unity takes 25 clicks, up to 75 saves and 25 imports with typed sizes and positions. It should take one save and one import. This purpose is our reading of the request.

## Goals

- Save any choice of the 5 x 5 terrains straight into a Unity project.
- Create, place, connect, texture and update them in Unity from one window.
- Every file is identical to what a single save with the default file options gives.

## Non-goals

- Changing how terrain is made, or ski runs that cross terrains.
- A ZIP file, or saving several terrains in Firefox and Safari.
- Making Terrain Layers or placing trees.

## Strata

- The export panel gets **Save several terrains**: a 5 x 5 grid of cells, **This one**, **3 x 3**, **All 25**, and an estimate of the space needed.
- Without folder access (Firefox, Safari), the section shows one line instead: "Saving several terrains needs Edge or Chrome." Single saves are unchanged.
- The user picks a folder, normally Unity's `Assets`. Files go into a folder `Strata Terrains` in it, or into the picked folder if it already has that name. *(builder's call)*
- For each terrain: the `.raw`, the ski, forest and water data if there is any, and the textures if they are on. Once per set: the settings file, which Strata can open again.
- Names do not contain the seed: `terrain.raw`, `terrain_tile-e1.raw` and so on. Saving again replaces them.
- Files are always written for Unity on Windows with rows flipped, whatever the file options say. *(builder's call)*
- Progress shows as "Saving terrain 7 of 25" with **Cancel**. The settings are those from when the save started, and the app stays usable.

### Saving over an earlier set *(builder's call)*

- With other settings: Strata asks first. The new list holds only the new terrains. Files of other terrains stay in the folder but are no longer listed.
- With the same settings: no question, and the terrains are added to the list. A cancelled save can be continued this way: `strata-unfinished.json` names the terrains that are finished.
- The list of terrains is taken away first and written last, so an unfinished set cannot be imported. If a save with the same settings stops early, the earlier list is put back, because its files are still right.

## Unity

- One script, `StrataImporter.cs`, adds the window **Strata > Import terrains**. It needs `SkiRunGizmos.cs` and `StrataTextures.cs` in the project.
- The window finds the list, offers one field per Terrain Layer if there are textures, and has an **Import** button. Layers chosen earlier are filled in.
- For each terrain it creates or updates terrain data, size, heights and position, connects neighbours, and adds the two components with their files.
- Importing again updates the same terrains. Objects and trees stay but may need moving. Terrains in the scene that are no longer listed stay, and a message names them.
- It asks before it replaces textures on terrains that exist already.
- It checks all files and layers before it changes anything.

## Limits

- Edge and Chrome only.
- All 25 terrains with everything on took about 1 minute at 4 km (measured) and would take about 3 minutes at 16 km (from three terrains). They need about 200 MB at 4 km, 800 MB at 8 km and 1.4 GB at 16 km.

## Approaches

1. **Save to a folder (chosen).** Unity sees the files at once, and a new version replaces the old one.
2. **One ZIP file.** It works in every browser, but has to be unpacked each time and can reach 1.4 GB.
3. **Separate downloads.** Up to 75 files to move by hand.

## Testing

Unity checks run in a new, temporary project, never in one of the user's own.
