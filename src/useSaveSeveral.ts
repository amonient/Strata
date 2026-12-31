import { useEffect, useRef, useState } from 'react'
import { generateHeightmapInWorker } from './engine/heightmapWorkerClient.ts'
import { createTerrainFilesInWorker } from './engine/terrainFilesClient.ts'
import { listTiles } from './engine/tiles.ts'
import { pickSetFolder, SET_FOLDER } from './folder.ts'
import type { PresetFileState } from './presetFile.ts'
import { holdsOtherSet, LIST_FILE, saveTerrainSet } from './saveTerrainSet.ts'
import type { Folder } from './saveTerrainSet.ts'
import type { TerrainTile } from './types/terrain.ts'

export type SaveSeveralStatus =
  /** `message` tells how the last save ended. */
  | { kind: 'idle'; message: string | null; failed: boolean }
  /** The folder question is open. */
  | { kind: 'picking' }
  /** The folder holds a set with other settings. */
  | { kind: 'asking' }
  | { kind: 'saving'; done: number; total: number }
  | { kind: 'stopping' }

export interface SaveSeveral {
  tiles: readonly TerrainTile[]
  setTiles: (tiles: readonly TerrainTile[]) => void
  status: SaveSeveralStatus
  start: () => void
  /** Answers to "Replace them?" */
  replace: () => void
  keep: () => void
  cancel: () => void
}

interface Job {
  state: PresetFileState
  tiles: readonly TerrainTile[]
  folder: Folder
}

const IDLE: SaveSeveralStatus = { kind: 'idle', message: null, failed: false }

/**
 * Saves several terrains into a folder. It lives in the app rather than in the
 * export panel, so that closing the panel does not stop a save.
 */
export function useSaveSeveral(captureState: () => PresetFileState): SaveSeveral {
  const [tiles, setTiles] = useState<readonly TerrainTile[]>(listTiles)
  const [status, setStatus] = useState<SaveSeveralStatus>(IDLE)
  const jobRef = useRef<Job | null>(null)
  const controllerRef = useRef<AbortController | null>(null)

  const busy = status.kind === 'saving' || status.kind === 'stopping'
  useEffect(() => {
    if (!busy) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy])

  function end(message: string | null, failed = false) {
    jobRef.current = null
    controllerRef.current = null
    setStatus({ kind: 'idle', message, failed })
  }

  function fail(error: unknown, left = '') {
    const reason = (error instanceof Error ? error.message : String(error)).replace(/\.?$/, '.')
    end(`Could not save the terrains: ${reason} ${left}`.trim(), true)
  }

  async function run({ state, tiles: chosen, folder }: Job) {
    const controller = new AbortController()
    controllerRef.current = controller
    const { signal } = controller
    setStatus({ kind: 'saving', done: 0, total: chosen.length })
    try {
      await saveTerrainSet({
        state,
        tiles: chosen,
        folder,
        generate: (params, stop) =>
          generateHeightmapInWorker(params, stop, undefined, { keep: false }),
        createFiles: createTerrainFilesInWorker,
        onProgress: (done, total) => {
          if (!signal.aborted) setStatus({ kind: 'saving', done, total })
        },
        signal,
      })
      const count = chosen.length === 1 ? '1 terrain' : `${chosen.length} terrains`
      end(`Saved ${count} to ${SET_FOLDER}. In Unity, choose Strata > Import terrains.`)
    } catch (error) {
      const complete = await folder.has(LIST_FILE).catch(() => false)
      const left = complete
        ? 'The terrains you had before are still there.'
        : 'The set is not complete, so Unity will not import it. Save again with the same settings to continue.'
      if (signal.aborted) end(`Stopped. ${left}`)
      else fail(error, left)
    }
  }

  async function start() {
    // The settings are those from now, however long the questions take.
    const state = captureState()
    setStatus({ kind: 'picking' })
    try {
      const folder = await pickSetFolder()
      if (folder === null) {
        end(null)
        return
      }
      const job: Job = { state, tiles, folder }
      if (await holdsOtherSet(folder, state)) {
        jobRef.current = job
        setStatus({ kind: 'asking' })
      } else {
        await run(job)
      }
    } catch (error) {
      fail(error)
    }
  }

  return {
    tiles,
    setTiles,
    status,
    start: () => void start(),
    replace: () => {
      if (jobRef.current !== null) void run(jobRef.current)
    },
    keep: () => end(null),
    cancel: () => {
      setStatus({ kind: 'stopping' })
      controllerRef.current?.abort()
    },
  }
}
