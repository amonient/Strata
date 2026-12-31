import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { summarizeSkiRuns } from './skiSummary.ts'
import type { SkiDiagnosticIssue, SkiDifficulty, SkiHub, SkiHubKind, SkiSlopesData } from './types/terrain.ts'

function result(made: SkiDifficulty[], issues: SkiDiagnosticIssue[], requestedRuns = 10): SkiSlopesData {
  return {
    hubs: [],
    topHubs: [],
    bottomHubs: [],
    runs: made.map((difficulty, i) => ({
      id: `run-${i + 1}`,
      topHubId: 't',
      bottomHubId: 'b',
      difficulty,
      points: [],
      width: 45,
      widths: [],
      length: 1000,
      drop: 200,
      averageSlope: 11,
      maxSlope: 13,
    })),
    diagnostics: { requestedRuns, acceptedRuns: made.length, issues },
  }
}

describe('summarizeSkiRuns', () => {
  it('counts runs per difficulty and stays quiet when all were made', () => {
    const summary = summarizeSkiRuns(result(['easy', 'hard', 'hard'], [], 3), 4000, false)
    assert.deepEqual(summary, {
      made: { easy: 1, intermediate: 0, hard: 2 },
      headline: null,
      reasons: [],
      tip: null,
    })
  })

  it('groups missing runs by difficulty and reason', () => {
    const steep = { code: 'no_route', message: 'Too steep.' } as const
    const { headline, reasons, tip } = summarizeSkiRuns(
      result(['hard'], [
        { ...steep, difficulty: 'easy' },
        { ...steep, difficulty: 'intermediate' },
        { ...steep, difficulty: 'easy' },
      ], 4),
      4000,
      true,
    )
    assert.equal(headline, '1 of 4 requested runs fit this terrain.')
    assert.deepEqual(reasons, [
      '2 easy runs missing: Too steep.',
      '1 intermediate run missing: Too steep.',
    ])
    assert.match(tip ?? '', /lower Tallest Summit/)
  })

  it('explains terrain without runs and suggests a larger map', () => {
    const { headline, reasons, tip } = summarizeSkiRuns(
      result([], [{ code: 'no_mountain', message: 'The terrain only rises 20 m.' }]),
      2000,
      false,
    )
    assert.equal(headline, 'No ski runs could be made on this terrain.')
    assert.deepEqual(reasons, ['The terrain only rises 20 m.'])
    assert.match(tip ?? '', /only 2,000 m wide.*1025/)
  })

  it('counts unused hubs by kind, even when every run was made', () => {
    const hub = (id: string, kind: SkiHubKind): SkiHub => ({ id, kind, source: 'manual', x: 0, y: 0 })
    const unused = (hubId: string): SkiDiagnosticIssue => ({ code: 'hub_unused', message: '', hubId })
    const data = {
      ...result(['easy'], [unused('a'), unused('b'), unused('c')], 1),
      hubs: [hub('a', 'top'), hub('b', 'bottom'), hub('c', 'bottom'), hub('d', 'top')],
    }
    const { headline, reasons, tip } = summarizeSkiRuns(data, 4000, false)
    assert.match(headline ?? '', /not every hub/)
    assert.deepEqual(reasons, ['1 of your top hubs has no run.', '2 of your bottom hubs have no run.'])
    assert.equal(tip, null)
  })

  it('explains hubs in water once, and blames rivers for missing runs', () => {
    const hub = { code: 'hub_in_water', message: 'A top hub is in water.' } as const
    const every = summarizeSkiRuns(result(['easy'], [{ ...hub, hubId: 'a' }, { ...hub, hubId: 'b' }], 1), 4000, true)
    assert.deepEqual(every.reasons, [hub.message])
    assert.ok(every.headline)
    const issue = { code: 'water', message: 'Too close to a river.', difficulty: 'hard' } as const
    assert.match(summarizeSkiRuns(result(['easy'], [issue], 2), 4000, true).tip ?? '', /rivers/)
  })

  it('suggests softening the mountains until that is on', () => {
    const steep = { code: 'gradient', message: 'Too steep.', difficulty: 'hard' } as const
    const tipFor = (mapSize: number, softened: boolean, issue: SkiDiagnosticIssue = steep) =>
      summarizeSkiRuns(result(['easy'], [issue], 2), mapSize, softened).tip ?? ''
    assert.match(tipFor(8000, false), /Soften mountains for skiing/)
    assert.match(tipFor(2000, false), /Soften mountains for skiing.*only 2,000 m wide/)
    assert.doesNotMatch(tipFor(8000, true), /Soften/)
    // It does not help where runs only lack room.
    assert.doesNotMatch(tipFor(8000, false, { ...steep, code: 'separation' }), /Soften/)
    assert.equal(summarizeSkiRuns(result(['easy'], [], 1), 8000, false).tip, null)
  })

  it('suggests changing the hubs when all of them are manual', () => {
    const data: SkiSlopesData = {
      ...result([], [{ code: 'no_route', message: 'Too steep.', difficulty: 'easy' }], 1),
      hubs: [{ id: 'a', kind: 'top', source: 'manual', x: 0, y: 0 }],
    }
    assert.match(summarizeSkiRuns(data, 4000, false).tip ?? '', /placing more hubs/)
  })
})
