import type { TerrainParams } from '../types/terrain.ts'
import { BLOCK_SAMPLES, windowOfBlock } from './rain.ts'
import type { RainBlock, RainChange } from './rain.ts'
import { cropSamples, splitIntoBands } from './sampling.ts'
import type { HeightRange, SampledArea, SampleWindow } from './sampling.ts'

/** Main thread -> helper. The helper answers with the raw heights of the band. */
export interface SampleBandRequest {
  params: TerrainParams
  band: SampleWindow
}

/** Main thread -> helper. The helper answers with what rain changes in the block. */
export interface RainBlockRequest {
  params: TerrainParams
  /** Of the centre map. */
  range: HeightRange
  block: RainBlock
  /** Raw heights of the block's window. */
  raw: Float32Array
}

/** The part of `Worker` the pool needs. */
export type Helper = Pick<
  Worker,
  'onmessage' | 'onerror' | 'onmessageerror' | 'postMessage' | 'terminate'
>

/** One request to a helper, and how many numbers its answer must have. */
interface Job {
  request: SampleBandRequest | RainBlockRequest
  transfer?: Transferable[]
  size: number
}

/**
 * Sample `areas` with several helpers at once. Resolves to null when helpers
 * cannot be used or one of them fails, for example for lack of memory; the
 * caller then does the work without them. All helpers are gone once this
 * settles. Aborting rejects with the signal's reason.
 */
export async function sampleInParallel(
  params: TerrainParams,
  areas: readonly SampleWindow[],
  helperCount: number,
  createHelper: () => Helper,
  signal?: AbortSignal,
): Promise<SampledArea[] | null> {
  const bandsOf = areas.map((area) => splitIntoBands(area, helperCount))
  const jobs = bandsOf.flat().map((band) => (): Job => ({
    request: { params, band },
    size: band.width * band.height,
  }))
  const answers = await shareWork(jobs, helperCount, createHelper, signal)
  if (answers === null) return null
  let used = 0
  return areas.map((area, a) => ({ area, bands: answers.slice(used, (used += bandsOf[a].length)) }))
}

/**
 * Let rain fall on `blocks` with several helpers at once. `samples` must hold the
 * ground of every block. Gives up and aborts like `sampleInParallel`.
 */
export async function rainInParallel(
  params: TerrainParams,
  range: HeightRange,
  samples: readonly SampledArea[],
  blocks: readonly RainBlock[],
  helperCount: number,
  createHelper: () => Helper,
  signal?: AbortSignal,
): Promise<RainChange[] | null> {
  const jobs = blocks.map((block) => (): Job => {
    const window = windowOfBlock(block)
    const around = samples.find(({ area }) => covers(area, window))
    if (around === undefined) throw new RangeError('samples must hold the ground of every block.')
    const raw = cropSamples(around, window)
    return {
      request: { params, range, block, raw },
      transfer: [raw.buffer as ArrayBuffer],
      size: BLOCK_SAMPLES * BLOCK_SAMPLES,
    }
  })
  const answers = await shareWork(jobs, helperCount, createHelper, signal)
  return answers?.map((change, i) => ({ ...blocks[i], change })) ?? null
}

function covers(area: SampleWindow, window: SampleWindow): boolean {
  return (
    area.column <= window.column &&
    area.row <= window.row &&
    area.column + area.width >= window.column + window.width &&
    area.row + area.height >= window.row + window.height
  )
}

/**
 * Hand out jobs one at a time, so that fast cores do more of them, and return
 * the answers in the order of the jobs. A job is only made once a helper is free
 * for it, because it can hold a lot of memory.
 */
function shareWork(
  jobs: readonly (() => Job)[],
  helperCount: number,
  createHelper: () => Helper,
  signal?: AbortSignal,
): Promise<Float32Array[] | null> {
  const answers: Float32Array[] = new Array(jobs.length)
  const helpers: Helper[] = []

  return new Promise<Float32Array[] | null>((resolve, reject) => {
    let started = 0
    let missing = jobs.length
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
      if (started === jobs.length) return
      const index = started++
      const { request, transfer = [], size } = jobs[index]()
      helper.onmessage = (event: MessageEvent<Float32Array>) => {
        if (event.data.length !== size) {
          giveUp()
          return
        }
        answers[index] = event.data
        if (--missing === 0) {
          settle(() => resolve(answers))
          return
        }
        try {
          giveWork(helper)
        } catch {
          giveUp()
        }
      }
      helper.postMessage(request, transfer)
    }

    if (signal?.aborted) {
      handleAbort()
      return
    }
    if (missing === 0) {
      settle(() => resolve(answers))
      return
    }
    signal?.addEventListener('abort', handleAbort, { once: true })
    try {
      for (let i = 0; i < helperCount && started < jobs.length; i++) {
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
