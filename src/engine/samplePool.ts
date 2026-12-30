import type { TerrainParams } from '../types/terrain.ts'
import { splitIntoBands } from './sampling.ts'
import type { SampledArea, SampleWindow } from './sampling.ts'

/** Main thread -> helper. The helper answers with the raw heights of the band. */
export interface SampleBandRequest {
  params: TerrainParams
  band: SampleWindow
}

/** The part of `Worker` the pool needs. */
export type Helper = Pick<
  Worker,
  'onmessage' | 'onerror' | 'onmessageerror' | 'postMessage' | 'terminate'
>

/**
 * Sample `areas` with several helpers at once. Resolves to null when helpers
 * cannot be used or one of them fails, for example for lack of memory; the
 * caller then does the work without them. All helpers are gone once this
 * settles. Aborting rejects with the signal's reason.
 */
export function sampleInParallel(
  params: TerrainParams,
  areas: readonly SampleWindow[],
  helperCount: number,
  createHelper: () => Helper,
  signal?: AbortSignal,
): Promise<SampledArea[] | null> {
  const samples: SampledArea[] = areas.map((area) => ({ area, bands: [] }))
  const waiting = areas.flatMap((area, a) =>
    splitIntoBands(area, helperCount).map((band, b) => ({ band, bands: samples[a].bands, b })),
  )
  const helpers: Helper[] = []

  return new Promise<SampledArea[] | null>((resolve, reject) => {
    let missing = waiting.length
    let settled = false
    const settle = (finish: () => void) => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', handleAbort)
      for (const helper of helpers) {
        helper.onmessage = null
        helper.onerror = null
        helper.onmessageerror = null
        helper.terminate()
      }
      finish()
    }
    const handleAbort = () => settle(() => reject(signal?.reason))
    const giveUp = () => settle(() => resolve(null))

    const giveWork = (helper: Helper) => {
      const next = waiting.shift()
      if (next === undefined) return
      const { band, bands, b } = next
      helper.onmessage = (event: MessageEvent<Float32Array>) => {
        if (event.data.length !== band.width * band.height) {
          giveUp()
          return
        }
        bands[b] = event.data
        if (--missing === 0) settle(() => resolve(samples))
        else giveWork(helper)
      }
      const request: SampleBandRequest = { params, band }
      helper.postMessage(request)
    }

    if (signal?.aborted) {
      handleAbort()
      return
    }
    signal?.addEventListener('abort', handleAbort, { once: true })
    try {
      for (let i = 0; i < helperCount && waiting.length > 0; i++) {
        const helper = createHelper()
        helpers.push(helper)
        helper.onerror = (event) => {
          // Handled here, so the browser need not report it as well.
          event.preventDefault()
          giveUp()
        }
        helper.onmessageerror = giveUp
        giveWork(helper)
      }
    } catch {
      giveUp()
    }
  })
}
