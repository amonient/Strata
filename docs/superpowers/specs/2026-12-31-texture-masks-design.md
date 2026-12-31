# Texture masks: design

Approved in conversation on 2026-12-31. Items marked *(builder's call)* were not discussed and can be changed.

## Why

Strata gives Unity the shape of a mountain but not what its surface is made of. Mountains should arrive in Unity already textured, without painting by hand. This purpose is our reading; the user approved the design without correcting it.

## Goals

- Six surfaces worked out from the finished terrain, previewed in Strata, saved as one file and applied by a small Unity script.
- The same terrain and settings always give the same textures.

## Non-goals

- Changing the heightmap or the `.raw`, or triggering generation.
- Supplying textures, PNG export, a forest floor surface, or custom surfaces.
- Exact matching of rock and scree across neighbouring terrains.

## Surfaces

Where rules overlap, the higher row wins. The weights at every point add up to 1.

| Surface | Where it goes |
|---|---|
| Shore | Lake and river beds, the sea floor, and 5 m of bank |
| Piste | Ski runs, using their real width at each point |
| Rock | Steep ground, from about 40 degrees |
| Snow | Above a snow line with a ragged edge |
| Scree | Ground just less steep than rock, from about 32 degrees |
| Grass | Everything else |

## Settings

A **Textures** group, off by default: **Snow line** (share of the terrain height), **Rock from** and **Scree from** (degrees), and **Edge softness**.

- A snow line of 0% covers the whole map in snow, with rock still showing on steep faces.
- Scree never starts above the rock angle; if it is set higher, there is no scree. *(builder's call)*
- Settings files include the group. Older files open with the defaults and no warning.

## Preview

While on, 3D and Map show the surfaces in color with a legend. Heights stays plain grayscale. *(builder's call)* Forest, water and ski runs are drawn on top as before.

## File

- One file per terrain, named like the `.raw`, ending in `.bytes` so that Unity loads it as a `TextAsset`. *(builder's call)*
- One byte per point and surface, with a small header. Rows run from south to north, as Unity expects.
- The map has as many points along an edge as the terrain has cells, at most 2048.
- Unity's terrain shader puts the outermost points exactly on the terrain's edge, so point `i` of `N` lies at `i / (N - 1)`.

## Unity

A **Strata Textures** component: drop in the file, choose a Terrain Layer for each surface, press **Apply**. It replaces the textures already painted on that terrain and asks first. Surfaces that the terrain does not use are left out, because Unity's URP and Built-in terrain shaders draw four per pass.

## Limits

- About 8 m per point on a 16 km map, so piste edges look softer there.
- Snow lines meet across neighbouring terrains. Rock and scree can be slightly off at a border, because each terrain only knows the slope on its own side.
- The Unity script cannot be tested in this repository and has to be tried in a Unity project.

## Approaches

1. **Strata works it out, a Unity script applies it (chosen).** It has a preview and one copy of the rules.
2. **PNG images.** They work in more programs, but saving through a browser canvas can corrupt blend values, and Unity's import settings can change them again.
3. **Working it out in Unity.** It needs no extra file, but there is no preview and the rules would exist twice.
