# Ski slope specification

This is the source of truth for the ski slope work. Where it disagrees with `AGENTS.md`, the current code, existing tests or older prompts, this file wins.

## Goal

Generate Unity heightmaps with ski pistes that start high on a mountain, wind down to the bottom, and look like part of the mountain rather than trenches cut into it.

## State of the code on 2026-12-29

Measured with seed 1234 at 1025, 4000 m wide. Check again before relying on it.

- Much of the engine exists: `generateSkiSlopes.ts`, `skiHubs.ts`, `skiRouting.ts`, `skiCarving.ts`, `skiMetrics.ts`.
- `npm run build` fails with 3 TypeScript errors, and several ski tests fail.
- Starter presets produce 0 or 1 of 16 requested runs at 600 m high, and none at 1500 m.
- Carving leaves steps of up to 19 m between neighbouring pixels, beyond the natural slope.
- At 1500 m high, about two thirds of the Sharp Alpine and Broad Rolling terrain is steeper than 45°.
- The new ski settings exist in types, presets and preset files, but have no UI controls.
- `AGENTS.md` describes an older ski generator.

Reuse what works. Replacing a ski module is fine if it is the simpler route.

## Scale

- Map width and depth in metres = (resolution rounded to 1 significant figure) × 4.

  | Resolution | Map width |
  |---|---|
  | 513 | 2,000 m |
  | 1025 | 4,000 m |
  | 2049 | 8,000 m |
  | 4097 | 16,000 m |

- The rule applies to custom resolutions too. Derive the size automatically and show it in the UI. Old preset files that store a width or depth still load, and the stored values are ignored.
- Terrain height (normalised height 1) defaults to 600 m and stays configurable. The UI calls it "Tallest summit". The terrain figures and acceptance targets below are measured at 1500 m, unless they name another height.
- Every distance, angle, width and radius is calculated in metres.
- The Unity import card must show the derived width, depth and height.
- 2049 is the main target. 1025 must work with fewer runs. Smaller maps may produce no runs, with a plain explanation.
- Changing resolution changes the physical size of the map, so do not expect two resolutions to give the same mountain.

## Terrain

- Add a starter preset called **Ski Resort**. Leave the other presets' terrain unchanged.
- Keep the stylised mountain look, with ridges and summits, but make it skiable:
  - Summits reach at least 1400 m above the base.
  - On ground more than 150 m above the base, the median slope is 18–30°, and no more than 10% is steeper than 45° (measured over about 45 m).
- Set the size of the mountain features in metres, so 4, 8 and 16 km maps all have believable mountains instead of one stretched or squashed shape.

### Range of summit heights

"Lowest summit" sets how high the lowest mountain is, from 30% to 100% of the tallest, for terrain with real-size mountains.

- The default, 85%, gives the same terrain as before the control existed. Its summits are planned between 85% and 100%, but ridges and noise can lower the real ones further.
- With any other value the summits on the map are spread evenly over the whole range, measured on the terrain itself. With enough mountains there is one near each end.
- Ridges cut off by the map edge do not count as summits. Fracturing, cliffs, terracing and softening may still change the heights.
- The ski rules and the acceptance targets are the same for every range. The targets are measured at the default.

### Soften mountains for skiing

Winding cannot fix terrain that is mostly cliffs. This checkbox, off by default, reshapes over-steep ground before runs are placed.

- Summits, ridges and valleys keep their place and stay recognisable. Steep mountains get lower.
- Ground that is gentle enough already hardly changes. Water around an island and flattened edges keep their exact height.
- It works with every preset, also while ski slopes are off. With it off, terrain without ski runs is unchanged.
- When a map gets few or no runs because it is too steep, the UI suggests this checkbox.
- The softened terrain counts as the original terrain in the blending rules below.

## Runs

| Setting | Default | Configurable |
|---|---|---|
| Number of runs | 10 (3 easy, 4 intermediate, 3 hard) | yes, 1–100 and the mix |
| Piste width | 45 m | yes, 30–60 m |
| Minimum turn radius | 40 m, and at least half the width + 5 m | yes |
| Gap between pistes | 40 m edge to edge | yes |
| Maximum side tilt (across the piste) | 8° | yes |
| Maximum cut or fill | 15 m | yes |
| Maximum step added per pixel | 1 m | yes |
| Added step on steep ground | 2 m | yes, 0.2–2 m; 1 m gives the old rule |
| Narrow pistes where needed | on, to no less than 30 m | on or off |

### Gradient along the centreline

| Difficulty | Aim for | Never above |
|---|---|---|
| Easy | 10° | 14° |
| Intermediate | 17° | 22° |
| Hard | 27° | 35° |

- Never stay below 6° for more than 50 m.
- No uphill sections greater than 0.5 m of rise.
- The first and last 40 m at a lift hub may be flatter than 6°, but never steeper than the run's maximum.
- Measure on the final terrain, averaged over a 30 m window.
- These limits replace the old 5°/45° settings and the "base steepness" and "steepness variation" sliders.

### Shape of the route

- Where going straight down is steeper than the run's target, the run traverses across the slope and turns back and forth.
- Where the fall line is already within the target, the run may follow it with gentle curves. Do not force zigzags.
- Turns are smooth, the route never crosses itself, and switchbacks do not stack so closely that their blend areas cut into each other.
- Runs start at an upper hub on high ground and end at a lower hub at the base. They may share the hubs and merge near them.

### Narrow places

- Where the full width does not fit, a piste may narrow to no less than 30 m, and then widens again. Everywhere else it has its full width.
- The width changes smoothly: by at most 0.25 m per metre along the run.
- Side tilt and the gap to other pistes are measured between the edges at that place.
- With the setting off, every piste keeps its full width.

## Blending (the most important rule)

Let `change = final height − original height`, in metres.

1. `|change|` never exceeds the maximum cut or fill.
2. For any two pixels that touch side by side, their `change` values differ by no more than 1 m. Where the original terrain already steps more than 2 m between those two pixels, they may differ by up to 2 m.

The larger step is the setting "Added step on steep ground". Whether ground is steep depends only on the original heights of the two pixels, never on the change. The step on steep ground is never less than the step elsewhere.

Rule 2 applies everywhere: across the piste, in the blend area, at junctions, hubs and map edges. A large cut therefore fades out over a wide area (15 m of cut needs at least 60 m of blend, and more with a rounded falloff). There is no fixed blend width.

The natural slope itself may step more than 1 m per pixel. That is expected.

If a route cannot meet the gradient and both blending rules, find another route. Never break a rule to force a run through.

## Water

Rivers and lakes are optional and off by default. With them on:

- No piste comes within 10 m of a river, a lake or the sea, measured from the edge of the piste, and no lift hub within 30 m.
- Runs never cross water, not even small streams.
- Blending never changes a lake or a river bed. The terrain with its rivers and lakes counts as the original terrain in the blending rules above.
- A lift hub placed by hand in or beside water is not used, and the UI says so.
- The acceptance targets are the same with water on.

## Refusing and succeeding

- Every check runs on the final heightmap, after all later passes (including edge flattening).
- A run that fails a check is removed, its terrain changes are undone, and the reason is reported in the UI.
- Producing nothing is not success. See the acceptance targets.

## Acceptance targets

With the Ski Resort preset at 1500 m high and otherwise default settings, for seeds 1, 42 and 1234:

- At 2049: at least 8 of 10 runs, at least one of each difficulty.
- At 1025: at least 4 runs.
- Every run shown passes every rule above, and the blending rules hold for every pixel.
- Generation with ski slopes takes under 20 s at 2049 and under 90 s at 4097.

Steeper mountains, at 2049 with default run settings, for the same seeds:

- The Ski Resort preset still gets at least 8 of 10 runs with fracturing (strength 0.35, scale 3.5), with cliff steepness 0.4, and at 2500 m high.
- Every other starter preset gets at least 4 runs with "Soften mountains for skiing" on.

With more runs requested (up to 100), on the Ski Resort preset:

- Runs are spread over all the mountains of the map instead of crowding the first few.
- A map that cannot fit the number asked for keeps the runs that pass, and says how many fitted and why the rest did not.
- Aim for the same time limits with 100 runs.

With other presets and softening off, zero runs is acceptable if the reason is clear. A rule-breaking run is not.

If a target cannot be met without breaking a rule, say which target, show the numbers, and say what you would change. Do not loosen a rule, a threshold or a test on your own.

## Unchanged

- RAW export format, dimensions, byte order and Flip Y.
- Terrain output with ski slopes and softening turned off, for the existing presets.
- Deterministic output: the same seed and settings give identical results.
- No new runtime dependencies. Generation stays in the Web Worker.
