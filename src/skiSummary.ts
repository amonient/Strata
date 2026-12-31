import { formatMeters } from './format.ts'
import type { SkiDiagnosticCode, SkiDifficulty, SkiSlopesData } from './types/terrain.ts'

/** Maps below this width rarely have room for a full ski run. */
const SMALL_SKI_MAP_METERS = 4000

/** Reasons that come from the slopes being too steep to grade gently. */
const STEEPNESS_CODES: ReadonlySet<SkiDiagnosticCode> = new Set([
  'no_route',
  'gradient',
  'side_tilt',
  'height_limit',
  'width',
])

export interface SkiSummary {
  /** Runs made per difficulty. */
  made: Record<SkiDifficulty, number>
  /** What happened, or null when every requested run was made. */
  headline: string | null
  /** One plain sentence per kind of missing run or unused hub. */
  reasons: string[]
  /** Something to try, or null. */
  tip: string | null
}

/** Explain in plain words which runs were made and why others were not. */
export function summarizeSkiRuns(
  skiSlopes: SkiSlopesData,
  mapSize: number,
  softened: boolean,
): SkiSummary {
  const { runs, hubs, diagnostics } = skiSlopes
  const issues = diagnostics?.issues ?? []
  const made = { easy: 0, intermediate: 0, hard: 0 }
  for (const run of runs) made[run.difficulty]++

  const missing = new Map<string, { difficulty: SkiDifficulty; message: string; count: number }>()
  const unusedHubs = { top: 0, bottom: 0 }
  const reasons: string[] = []
  for (const { code, message, difficulty, hubId } of issues) {
    if (difficulty !== undefined) {
      const known = missing.get(difficulty + message)
      if (known === undefined) missing.set(difficulty + message, { difficulty, message, count: 1 })
      else known.count++
    } else {
      const hub = code === 'hub_unused' ? hubs.find(({ id }) => id === hubId) : undefined
      if (hub === undefined) {
        if (!reasons.includes(message)) reasons.push(message)
      }
      else unusedHubs[hub.kind]++
    }
  }
  for (const { difficulty, message, count } of missing.values()) {
    reasons.push(`${count} ${difficulty} ${count === 1 ? 'run' : 'runs'} missing: ${message}`)
  }
  for (const kind of ['top', 'bottom'] as const) {
    const count = unusedHubs[kind]
    if (count > 0) {
      reasons.push(`${count} of your ${kind} hubs ${count === 1 ? 'has' : 'have'} no run.`)
    }
  }

  const requested = diagnostics?.requestedRuns ?? runs.length
  const headline =
    runs.length === 0
      ? 'No ski runs could be made on this terrain.'
      : runs.length < requested
        ? `${runs.length} of ${requested} requested runs fit this terrain.`
        : unusedHubs.top + unusedHubs.bottom > 0 || issues.some(({ code }) => code === 'hub_in_water')
          ? 'All requested runs were made, but not every hub is used.'
          : null
  const tips: string[] = []
  if (runs.length < requested) {
    const tooSteep = issues.some(({ code }) => STEEPNESS_CODES.has(code))
    if (tooSteep && !softened) {
      tips.push('Turn on “Soften mountains for skiing” to make steep ground gentle enough for runs.')
    }
    if (mapSize < SMALL_SKI_MAP_METERS) {
      tips.push(
        `This map is only ${formatMeters(mapSize)} wide, which leaves little room for ski runs. Try a resolution of 1025 or higher.`,
      )
    } else if (hubs.length > 0 && hubs.every(({ source }) => source === 'manual')) {
      tips.push('Try placing more hubs, or moving them to gentler ground.')
    } else if (tooSteep) {
      tips.push(
        'A lower Tallest Summit makes the slopes gentler, and a larger map gives runs more room.',
      )
    }
  }
  if (runs.length < requested && issues.some(({ code }) => code === 'water')) {
    tips.push('Fewer or narrower rivers leave more room for runs.')
  }
  const tip = tips.length > 0 ? tips.join(' ') : null
  return { made, headline, reasons, tip }
}
