/**
 * Measures generated ski runs against SKI_SPEC.md.
 *
 *   npm run ski:report                     Ski Resort, seeds 1, 42, 1234 at 1025 and 2049
 *   npm run ski:report -- 1025             only the given resolutions
 *   npm run ski:report -- 2049 --runs=50   ask for 50 runs, in the default mix
 *   npm run ski:report -- --preset=all     every starter preset, or one by its id
 *   npm run ski:report -- --soften         with "Soften mountains for skiing" on
 *   npm run ski:report -- --water          with rivers and lakes
 *   npm run ski:report -- --rain=25        with rain at a strength in percent
 *   npm run ski:report -- --set=worldHeight=2500,cliffSteepness=0.4   change any number
 *
 * The spec's targets are for summits of 1500 m, so that is the height used here.
 * Add --set=worldHeight=600 for the app's default.
 */
import { generateHeightmap } from '../src/engine/generateHeightmap.ts'
import {
  measureChange,
  measureGap,
  measureRun,
  measureSummits,
  measureTerrain,
  measureWaterGap,
  ROUNDING_TOLERANCE,
  SKI_RULES,
  TARGET_WORLD_HEIGHT,
  TERRAIN_RULES,
} from '../src/engine/skiMeasure.ts'
import type { MapPoint, MeasuredMap, RunMeasurement } from '../src/engine/skiMeasure.ts'
import { getMapSizeMeters } from '../src/engine/worldScale.ts'
import { buildTerrainParams, TERRAIN_PRESETS } from '../src/presets.ts'
import type { SkiRun } from '../src/types/terrain.ts'

const SEEDS = [1, 42, 1234]
const DEFAULT_RESOLUTIONS = [1025, 2049]
/** Acceptance targets: minimum runs, all difficulties required, seconds allowed. */
const TARGETS: Record<number, { runs: number; allDifficulties: boolean; seconds: number }> = {
  1025: { runs: 4, allDifficulties: false, seconds: Infinity },
  2049: { runs: 8, allDifficulties: true, seconds: 20 },
  4097: { runs: 0, allDifficulties: false, seconds: 90 },
}
const DIFFICULTIES = ['easy', 'intermediate', 'hard'] as const

const args = process.argv.slice(2)
const flag = (name: string) =>
  args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
/** Total runs asked for with `--runs`, or null for the preset's own. */
const requestedRuns = flag('runs') === undefined ? null : Number(flag('runs'))
const soften = args.includes('--soften')
const withWater = args.includes('--water')
/** Strength of the rain in percent, or null without rain. */
const rain = flag('rain') === undefined ? null : Number(flag('rain'))
const edits = Object.fromEntries(
  (flag('set') ?? '')
    .split(',')
    .filter(Boolean)
    .map((edit) => [edit.split('=')[0], Number(edit.split('=')[1])]),
)
const presetId = flag('preset') ?? 'ski-resort'
const presets = TERRAIN_PRESETS.filter(({ id }) => presetId === 'all' || id === presetId)
if (presets.length === 0) {
  throw new Error(`Use --preset=all or one of ${TERRAIN_PRESETS.map(({ id }) => id).join(', ')}.`)
}

type Check = { label: string; value: string; pass: boolean | null }

interface MeasuredRun {
  run: SkiRun
  difficulty: (typeof DIFFICULTIES)[number]
  points: MapPoint[]
  measured: RunMeasurement
}

function worst(runs: readonly MeasuredRun[], pick: (run: RunMeasurement) => number): number {
  return Math.max(...runs.map(({ measured }) => pick(measured)))
}

function measureCase(preset: (typeof TERRAIN_PRESETS)[number], resolution: number, seed: number) {
  const share = Math.round((requestedRuns ?? 10) * 0.3)
  const mix =
    requestedRuns === null
      ? {}
      : {
          skiEasyRuns: share,
          skiIntermediateRuns: requestedRuns - 2 * share,
          skiHardRuns: share,
        }
  const params = buildTerrainParams(
    {
      ...preset.shaping,
      worldHeight: TARGET_WORLD_HEIGHT,
      ...mix,
      ...edits,
      softenMountains: soften,
      waterEnabled: withWater,
      ...(rain === null ? {} : { rainEnabled: true, rainStrength: rain / 100 }),
      skiSlopesEnabled: true,
    },
    resolution,
    seed,
  )
  const size = getMapSizeMeters(resolution)
  const toMap = (data: Float32Array): MeasuredMap => ({
    data,
    resolution,
    size,
    heightScale: params.worldHeight,
  })

  const original = generateHeightmap({ ...params, skiSlopesEnabled: false })
  const startedAt = performance.now()
  const final = generateHeightmap(params)
  const seconds = (performance.now() - startedAt) / 1000
  const ski = final.skiSlopes
  if (ski === undefined) {
    throw new Error('No ski data was returned with ski slopes enabled.')
  }

  const terrain = measureTerrain(toMap(original.data))
  // The terrain rules are about the Ski Resort preset as it comes.
  const isResort = preset.id === 'ski-resort' && !soften && rain === null && Object.keys(edits).length === 0
  const resortOnly = (pass: boolean) => (isResort ? pass : null)
  const terrainChecks: Check[] = [
    {
      label: `summit above base (>= ${TERRAIN_RULES.minSummit} m)`,
      value: `${terrain.summit.toFixed(0)} m`,
      pass: resortOnly(terrain.summit >= TERRAIN_RULES.minSummit),
    },
    {
      label: `median slope (${TERRAIN_RULES.minMedianSlope}-${TERRAIN_RULES.maxMedianSlope}°)`,
      value: `${terrain.medianSlope.toFixed(1)}°`,
      pass: resortOnly(
        terrain.medianSlope >= TERRAIN_RULES.minMedianSlope &&
          terrain.medianSlope <= TERRAIN_RULES.maxMedianSlope,
      ),
    },
    {
      label: `steeper than ${TERRAIN_RULES.steepSlope}° (<= ${TERRAIN_RULES.maxSteepShare * 100}%)`,
      value: `${(terrain.steepShare * 100).toFixed(1)}%`,
      pass: resortOnly(terrain.steepShare <= TERRAIN_RULES.maxSteepShare),
    },
    {
      label: 'summits, 150 m or more prominent',
      value: `${measureSummits(toMap(original.data), 150)
        .map(({ height }) => height.toFixed(0))
        .join(' ')} m`,
      pass: null,
    },
  ]

  const finalMap = toMap(final.data)
  const runs: MeasuredRun[] = ski.runs.map((run) => {
    const points = run.points.map(({ x, y }) => ({ x: x * size, y: y * size }))
    return {
      run,
      difficulty: run.difficulty,
      points,
      measured: measureRun(finalMap, points, run.widths),
    }
  })
  let minGap = Infinity
  for (const a of runs) {
    for (const b of runs) {
      if (a === b) continue
      const shared: MapPoint[] = []
      if (a.run.topHubId === b.run.topHubId) shared.push(a.points[0])
      if (a.run.bottomHubId === b.run.bottomHubId) shared.push(a.points[a.points.length - 1])
      minGap = Math.min(minGap, measureGap(a.points, b.points, shared, a.run.widths, b.run.widths))
    }
  }
  const { water } = final
  const waterGaps =
    water === undefined
      ? []
      : runs.map(({ points, run }) => measureWaterGap(finalMap, water, points, run.widths))
  const describeGap = (gap: number) => (Number.isFinite(gap) ? `${gap.toFixed(0)} m` : 'no water')
  const change = measureChange(original.data, final.data, resolution, params.worldHeight)
  const none = runs.length === 0
  /** A rule about runs has nothing to measure when there are none. */
  const runCheck = (label: string, value: () => string, pass: () => boolean): Check => ({
    label,
    value: none ? 'no runs' : value(),
    pass: none ? null : pass(),
  })
  const softened = soften && preset.id !== 'ski-resort'
  const target =
    softened && resolution === 2049
      ? { runs: 4, allDifficulties: false, seconds: 20 }
      : preset.id === 'ski-resort'
        ? TARGETS[resolution]
        : undefined
  const counts = DIFFICULTIES.map(
    (name) => runs.filter(({ difficulty }) => difficulty === name).length,
  )
  const gradients = DIFFICULTIES.map((name) => {
    const group = runs.filter(({ difficulty }) => difficulty === name)
    return group.length > 0 ? `${name} ${worst(group, (run) => run.maxGradient).toFixed(1)}°` : ''
  }).filter(Boolean)

  const skiChecks: Check[] = [
    {
      label: `runs accepted (>= ${target?.runs ?? 0})`,
      value: `${runs.length} of ${ski.diagnostics?.requestedRuns ?? '?'} requested`,
      pass: runs.length >= (target?.runs ?? 0),
    },
    {
      label: `easy / intermediate / hard${target?.allDifficulties ? ' (>= 1 each)' : ''}`,
      value: counts.join(' / '),
      pass: target?.allDifficulties ? counts.every((count) => count > 0) : null,
    },
    runCheck(
      `worst gradient (<= ${SKI_RULES.maxGradient.easy} / ${SKI_RULES.maxGradient.intermediate} / ${SKI_RULES.maxGradient.hard}°)`,
      () => gradients.join(', '),
      () =>
        runs.every(
          ({ difficulty, measured }) => measured.maxGradient <= SKI_RULES.maxGradient[difficulty],
        ),
    ),
    runCheck(
      `longest stretch below ${SKI_RULES.flatGradient}° (<= ${SKI_RULES.maxFlatLength} m)`,
      () => `${worst(runs, (run) => run.longestFlat).toFixed(0)} m`,
      () => worst(runs, (run) => run.longestFlat) <= SKI_RULES.maxFlatLength,
    ),
    runCheck(
      `largest uphill rise (<= ${SKI_RULES.maxRise} m)`,
      () => `${worst(runs, (run) => run.maxRise).toFixed(2)} m`,
      () => worst(runs, (run) => run.maxRise) <= SKI_RULES.maxRise,
    ),
    runCheck(
      `side tilt (<= ${SKI_RULES.maxSideTilt}°)`,
      () => `${worst(runs, (run) => run.maxSideTilt).toFixed(1)}°`,
      () => worst(runs, (run) => run.maxSideTilt) <= SKI_RULES.maxSideTilt,
    ),
    runCheck(
      `piste width (${SKI_RULES.minPisteWidth}-${SKI_RULES.pisteWidth} m)`,
      () => {
        const narrowed = runs.filter(({ measured }) => measured.minWidth < SKI_RULES.pisteWidth)
        const least = Math.min(...runs.map(({ measured }) => measured.minWidth))
        return `at least ${least.toFixed(0)} m, ${narrowed.length} runs narrowed`
      },
      () =>
        runs.every(
          ({ measured }) =>
            measured.minWidth >= SKI_RULES.minPisteWidth &&
            measured.maxWidth <= SKI_RULES.pisteWidth,
        ),
    ),
    runCheck(
      `change of width per metre (<= ${SKI_RULES.maxWidthChange} m)`,
      () => `${worst(runs, (run) => run.maxWidthChange).toFixed(2)} m`,
      () => worst(runs, (run) => run.maxWidthChange) <= SKI_RULES.maxWidthChange + 1e-6,
    ),
    runCheck(
      `tightest turn radius (>= ${SKI_RULES.minTurnRadius} m)`,
      () => `${Math.min(...runs.map(({ measured }) => measured.minTurnRadius)).toFixed(0)} m`,
      () => runs.every(({ measured }) => measured.minTurnRadius >= SKI_RULES.minTurnRadius),
    ),
    runCheck(
      'runs crossing themselves (0)',
      () => String(runs.filter(({ measured }) => measured.selfCrossing).length),
      () => runs.every(({ measured }) => !measured.selfCrossing),
    ),
    runCheck(
      `smallest gap between switchbacks (>= ${SKI_RULES.minPisteGap} m)`,
      () => {
        const gap = Math.min(...runs.map(({ measured }) => measured.switchbackGap))
        return Number.isFinite(gap) ? `${gap.toFixed(0)} m` : 'no switchbacks'
      },
      () => runs.every(({ measured }) => measured.switchbackGap >= SKI_RULES.minPisteGap),
    ),
    {
      label: `smallest gap between pistes (>= ${SKI_RULES.minPisteGap} m)`,
      value: Number.isFinite(minGap) ? `${minGap.toFixed(0)} m` : 'fewer than 2 runs',
      pass: Number.isFinite(minGap) ? minGap >= SKI_RULES.minPisteGap : null,
    },
    ...(final.water === undefined
      ? []
      : [
          runCheck(
            `piste to water (>= ${SKI_RULES.minWaterGap} m)`,
            () => describeGap(Math.min(...waterGaps.map(({ piste }) => piste))),
            () => waterGaps.every(({ piste }) => piste >= SKI_RULES.minWaterGap),
          ),
          runCheck(
            `hub to water (>= ${SKI_RULES.minHubWaterGap} m)`,
            () => describeGap(Math.min(...waterGaps.map(({ ends }) => ends))),
            () => waterGaps.every(({ ends }) => ends >= SKI_RULES.minHubWaterGap),
          ),
        ]),
    {
      label: `largest cut / fill (<= ${SKI_RULES.maxCutFill} m)`,
      value: `${change.maxCut.toFixed(1)} / ${change.maxFill.toFixed(1)} m`,
      pass: none ? null : Math.max(change.maxCut, change.maxFill) <= SKI_RULES.maxCutFill + ROUNDING_TOLERANCE,
    },
    {
      label: `largest added step per pixel (<= ${SKI_RULES.maxAddedStep} m)`,
      value: `${change.maxAddedStep.toFixed(2)} m`,
      pass: none ? null : change.maxAddedStep <= SKI_RULES.maxAddedStep + ROUNDING_TOLERANCE,
    },
    {
      label: `the same on steep ground (<= ${SKI_RULES.maxAddedStepOnSteepGround} m)`,
      value: `${change.maxAddedStepOnSteepGround.toFixed(2)} m (${change.stepsOverLimit} pairs over)`,
      pass: none ? null : change.stepsOverLimit === 0,
    },
    {
      label: `time${target && Number.isFinite(target.seconds) ? ` (< ${target.seconds} s)` : ''}`,
      value: `${seconds.toFixed(1)} s`,
      // The app shares rain between cores, which this report does not.
      pass: target && Number.isFinite(target.seconds) && rain === null ? seconds < target.seconds : null,
    },
  ]
  // Without runs the terrain must be exactly the terrain without ski slopes.
  if (none) {
    const untouched = change.maxCut === 0 && change.maxFill === 0
    skiChecks.push({
      label: 'terrain untouched without runs',
      value: untouched ? 'yes' : 'no',
      pass: untouched,
    })
  }

  // Messages with the same code differ only in their numbers, so show one each.
  const reasons = new Map<string, { count: number; example: string }>()
  for (const { code, message } of ski.diagnostics?.issues ?? []) {
    const reason = reasons.get(code)
    if (reason === undefined) reasons.set(code, { count: 1, example: message })
    else reason.count++
  }
  return { size, seconds, requested: ski.diagnostics?.requestedRuns ?? 0, terrainChecks, skiChecks, reasons, runs }
}

function printChecks(checks: readonly Check[]): void {
  for (const { label, value, pass } of checks) {
    const status = pass === null ? ' --  ' : pass ? ' ok  ' : 'FAIL '
    console.log(`  ${status} ${label.padEnd(46)} ${value}`)
  }
}

const requested = args.filter((arg) => !arg.startsWith('--')).map(Number)
const resolutions = requested.length > 0 ? requested : DEFAULT_RESOLUTIONS
const summary: string[] = []
const cases = resolutions.flatMap((resolution) =>
  presets.flatMap((preset) => SEEDS.map((seed) => ({ resolution, preset, seed }))),
)
for (const { resolution, preset, seed } of cases) {
  const result = measureCase(preset, resolution, seed)
  const km = result.size / 1000
  console.log(`\n=== ${preset.name} · ${resolution} (${km} × ${km} km) · seed ${seed} ===`)
  printChecks(result.terrainChecks)
  printChecks(result.skiChecks)
  for (const { run, difficulty, measured } of result.runs) {
    console.log(
      `        ${run.id} ${difficulty}: ${measured.length.toFixed(0)} m long, ` +
        `${measured.drop.toFixed(0)} m drop, max ${measured.maxGradient.toFixed(1)}°, ` +
        `flat ${measured.longestFlat.toFixed(0)} m, rise ${measured.maxRise.toFixed(1)} m, ` +
        `tilt ${measured.maxSideTilt.toFixed(1)}°, radius ${measured.minTurnRadius.toFixed(0)} m, ` +
        `width ${measured.minWidth.toFixed(0)}-${measured.maxWidth.toFixed(0)} m`,
    )
  }
  console.log(result.reasons.size > 0 ? '  Rejection reasons:' : '  No rejection reasons given.')
  for (const [code, { count, example }] of result.reasons) {
    console.log(`    ${count}× ${code}, e.g. ${example}`)
  }
  const verdict = (checks: readonly Check[]) => {
    const failed = checks.filter(({ pass }) => pass === false).length
    if (failed > 0) return `FAIL (${failed} checks)`
    return checks.some(({ pass }) => pass) ? 'PASS' : '--'
  }
  summary.push(
    `  ${preset.name.padEnd(26)} ${String(resolution).padEnd(5)} seed ${String(seed).padEnd(5)} ` +
      `terrain ${verdict(result.terrainChecks)}   ski ${verdict(result.skiChecks)}   ` +
      `${result.runs.length} of ${result.requested} runs, ${result.seconds.toFixed(1)} s`,
  )
}
console.log(`\n=== Summary ===\n${summary.join('\n')}`)
