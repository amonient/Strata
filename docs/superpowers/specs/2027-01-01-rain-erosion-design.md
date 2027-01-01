# Rain erosion

Calls marked *(builder's call)* were made without asking.

## Intent

Mountains should look as if rain had worn them: gullies and ravines that run down the slopes and join, and sediment at their feet. Mainly for how the terrain looks in the user's game, without costing ski runs.

## Goals

- Believable gullies on every preset at every map size, unevenly spread like in hard and soft rock.
- Neighbouring terrains meet exactly, with no visible join.
- Off by default. While off, every terrain, file and saved set is exactly what it was.

## Not included

- Running water to look at; that is Rivers and lakes. Rain does not steer where rivers go, except through the ground it leaves.
- Changes to today's erosion, to presets, or to any rule of `SKI_SPEC.md`.
- Sediment as a texture of its own.
- Rain in the 5 x 5 mini-map, which leaves out today's erosion too. The pictures in the preset menu need nothing, because every preset has rain off.

## Approaches

1. **Drops of rain in overlapping blocks (picked).** All terrains share one grid of blocks. Each block is worn on its own, with extra ground around it, and fades into the next. Neighbours work out the same blocks, so they agree without any fitting. More to compute, but blocks can run on several cores. In the prototype all 1,025 shared points were equal on both presets tried, and no join showed.
2. **Rain on each terrain, then bend the edges to match,** as today's erosion does. Less to compute, but it left faint straight stripes along the join.
3. **Gullies drawn with noise.** Fastest, but they do not follow the slopes or leave sediment.

## What the user sees

The **Erosion** group has two switches:

| Setting | Default | Range |
| --- | --- | --- |
| **Rain** | off | |
| **Strength** | 25% when switched on | 5-100% |
| **Unevenness** (under Advanced *(builder's call)*) | 90% | 0-100% |
| **Rockslides** (today's "Use erosion", with its settings) | off | |

- The group shows On while either is on. **Reset** covers both.
- 25% is the "light" and 50% the "medium" of the prototype. Strength sets both how much rain falls and how deep it cuts.
- Settings files store both. Older files open with rain off and without a warning.

## Rules

1. With rain off, the output is bit-identical to before, and a set of terrains saved earlier still counts as having the same settings. Changing rain's other settings while it is off never makes the terrain again.
2. The same settings give the same terrain, whatever the number of cores, and whether or not other terrains were made before.
3. With rain as the only erosion, terrains that share an edge or corner have equal heights there without any fitting. With rockslides or softening also on, today's edge matching handles those as now.
4. Rain works in real metres, so gullies have the same size on every map. That makes the result depend on the height of the tallest summit, as with rivers: while rain is on, changing that height makes the terrain again, and the view and every saved file use the height it was made with.
5. Heights stay within 0 and 1. Peaks may wear down, so the tallest summit can end up lower than set; the hint under **Strength** says so.
6. Rain comes before rockslides, the coast, softening, flat edges, rivers and ski runs. All of those work on the worn ground and keep their own rules. The flat land around an island stays flat. **Soften mountains for skiing** smooths steep ground after the rain, so gullies there get shallower; that is its job and stays so.
7. No ski rule is loosened. Where a run no longer fits, the app says so as it does now.

## How it works

- Each drop starts at a place from a hash of its position in the whole grid, runs downhill, takes ground where it is fast and leaves it where it slows or climbs. It works on a coarse copy first (every 4th point, then every 2nd), then at full detail, so that large ravines come before small gullies.
- The hardness of the rock is noise in metres (patches of about 400, 150 and 55 m) that runs on across all terrains.
- Blocks in the prototype: 512 samples apart, overlapping by 128, each with 64 more around it. The centre terrain needs ground beyond its own edges for this, but its height range still comes from its own samples only. Ground outside it is fitted to that range as it is for neighbours today, which is continuous at the edge.
- The changes of overlapping blocks are added in a fixed order, not in the order in which cores finish, because sums of rounded numbers depend on it.
- The prototype's numbers are the starting point. They may be tuned for looks and speed, not for passing a check.

## Speed

Measured before the rest is built, at 25% on the user's computer (16 cores): at most 3 s more at 1025, 6 s at 2049 and 15 s at 4097. If that cannot be reached, the user decides. Where helper workers cannot be used, one worker does everything, slower but with the same result.

## Checks

- Rain off: the existing hashes of the centre terrain, and the settings key of a saved set.
- Equal edges and corners for neighbours, diagonal ones and islands; with rockslides and with softening too.
- Same result with and without helpers, and for a neighbour made first.
- Gullies are really cut: more ground is taken from slopes than from flats, sediment gathers lower than where it came from, and no spikes or pits of a single sample appear.
- `npm run ski:report` on the Ski Resort preset with rain at 25% and 50% for several seeds, at summits of 600 and 1500 m. Each is compared with the same map without rain. If 25% loses a run on any of them, the user decides what to do; neither the rules nor the choice of seeds change to avoid it. Losses at 50% are reported.
- Before and after pictures of every preset, looked at by eye, and a join between two terrains.

`README.md` and `AGENTS.md` describe the result. Nothing is pushed to GitHub until the user says so.

## Left to the builder

File layout, block sizes, how blocks are shared between cores, and the exact words of hints.
