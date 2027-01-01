# Tree planting in Unity

Calls marked *(builder's call)* were made without asking.

## Intent

Fill the forest areas that Strata exports with the user's own tree prefabs, on a whole set of terrains at once, so that a resort gets its forests without painting them by hand. The trees only stand there and are solid.

## Goals

- Plant every terrain of a set from **Strata > Import terrains**, or a single terrain from a component.
- Trees stand only in forest areas, so they keep clear of runs, lift hubs, water and steep ground as the forest settings say.
- The same terrain and settings always give the same trees.

## Not included

- Changes to Strata, its export files or the forest rules.
- Tree models, grass, rocks, or trees that fall, shake or can be cut down.
- Different kinds by height or slope.

## Approaches

1. **Unity's terrain trees (picked by the user's answer).** Made for drawing large forests, and they can have colliders. Single trees cannot easily run scripts.
2. **A GameObject per tree.** Trees could react, but a 4 km terrain with 40% forest and a tree every 8 m has about 100,000 of them, which makes scenes heavy. Not needed, because the trees only have to be solid.

## What the user sees

A **Trees** section in the import window, and the same settings on a new component **Strata Trees**:

| Setting | Default | Range |
| --- | --- | --- |
| List of tree prefabs, each with **How common** | empty | 1-10 |
| **Spacing**, typical distance between trees | 8 m | 3-30 m |
| **Size**, smallest and largest | 80-120% | 50-200% |

- **Plant trees when importing** is a checkbox, on once there is a tree in the list. **Plant trees now** plants without importing. *(builder's call)*
- The window takes over settings from terrains that are there already, as it does for Terrain Layers.
- Before planting, it says about how many trees there will be.

## Rules

1. Every trunk stands in a forest area, on the ground. Crowns may reach over the edge; **Space beside runs** in Strata leaves room for that.
2. Trees are scattered unevenly, never in visible rows. No two are closer than half the spacing, also across the edge of two neighbouring terrains. *(builder's call)*
3. Changing the kinds or how common they are does not move any tree.
4. Planting again replaces the kinds that Strata plants or planted there before. Other kinds stay. Hand-placed trees of the same kinds are replaced too, so the window asks first whenever a terrain has any trees of those kinds. It cannot be undone.
5. A terrain whose saved data has no forest areas gets no trees, and loses those that Strata planted earlier. The result message names it.
6. If something is missing (no prefab, or a single terrain without its data file), it says so and changes nothing. Cancelling leaves every terrain either finished or untouched.
7. With planting off, an import leaves all trees as they are, as now.

## Solid trees

Colliders come from the prefab, with **Enable Tree Colliders** on the terrain's collider, which is on by default. The window warns about prefabs without one, but still plants them. It never changes the user's prefabs.

## Found out in Unity 6000.5, Built-in render pipeline

- Trees turn only if the prefab has an **LOD Group**. Without one they all face the same way.
- Without an LOD Group, a prefab whose mesh is on a child object does not show at all. The window warns about both.
- Colliders follow a tree's size and stop a moving ball in Play mode. Capsule and box colliders work, also on child objects.
- 100,000 trees take less than a second to plant and save. 1.6 million take 58 MB and drew in 31 ms a frame with a very simple tree, against 4 ms without trees. So 16 km terrains are practical; the limit is 4 million trees on one terrain, enough for the default spacing on any 16 km map *(builder's call)*, and above it the window asks for a larger spacing.

## Checks

In a new, temporary Unity project, never an existing one:

- Every tree is in a forest area, and none is in water, on a run or too close to another, also across terrain edges.
- Planting twice gives the same trees. Other kinds stay.
- Something that moves into a tree is stopped by it.
- Missing prefabs, missing forest data, cancelling, and a set saved again without forests.

`README.md` and `AGENTS.md` describe the result. Nothing is pushed to GitHub until the user says so.

## Left to the builder

File layout (a new `unity/StrataTrees.cs`), how positions are scattered, and the exact words in the window.
