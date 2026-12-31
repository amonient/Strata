import { estimateTerrainBytes } from '../engine/terrainFiles.ts'
import { describeTile, listTiles } from '../engine/tiles.ts'
import { canPickFolder, SET_FOLDER } from '../folder.ts'
import { formatFileSize } from '../format.ts'
import type { TerrainTile } from '../types/terrain.ts'
import type { SaveSeveral as SaveSeveralState } from '../useSaveSeveral.ts'
import { MAIN_BUTTON, PLAIN_BUTTON } from './settings.tsx'

export interface SaveSeveralProps {
  save: SaveSeveralState
  /** The terrain on screen. */
  tile: TerrainTile
  resolution: number
  hasTextures: boolean
}

const ALL = listTiles()
const NEAREST = ALL.filter(({ x, y }) => Math.abs(x) <= 1 && Math.abs(y) <= 1)

const isSame = (a: TerrainTile, b: TerrainTile) => a.x === b.x && a.y === b.y

/** Saves any of the 25 terrains into a Unity project at once. */
export function SaveSeveral({ save, tile, resolution, hasTextures }: SaveSeveralProps) {
  const { tiles, setTiles, status } = save
  const title = <h3 className="py-1.5 font-semibold">Save several terrains</h3>
  if (!canPickFolder()) {
    return (
      <section className="mt-3 border-t border-line pt-2">
        {title}
        <p className="text-[15px] text-mute">Saving several terrains needs Edge or Chrome.</p>
      </section>
    )
  }

  const locked = status.kind !== 'idle'
  const count = tiles.length === 1 ? '1 terrain' : `${tiles.length} terrains`
  const bytes = tiles.length * estimateTerrainBytes(resolution, hasTextures)
  const choices: readonly [label: string, tiles: readonly TerrainTile[]][] = [
    ['This one', [tile]],
    ['3 × 3', NEAREST],
    ['All 25', ALL],
  ]

  function toggle(option: TerrainTile) {
    setTiles(
      tiles.some((chosen) => isSame(chosen, option))
        ? tiles.filter((chosen) => !isSame(chosen, option))
        : [...tiles, option],
    )
  }

  return (
    <section className="mt-3 border-t border-line pt-2" data-testid="save-several">
      {title}
      <p className="mb-2 text-[15px] text-mute">
        Choose the Assets folder of your Unity project. Strata makes a folder {SET_FOLDER} in it.
      </p>
      <div className="flex gap-3">
        <div
          role="group"
          aria-label="Terrains to save, north at the top"
          className="grid w-40 shrink-0 grid-cols-5 gap-0.5"
        >
          {ALL.map((option) => {
            const chosen = tiles.some((other) => isSame(other, option))
            return (
              <button
                key={`${option.x},${option.y}`}
                type="button"
                aria-label={describeTile(option)}
                aria-pressed={chosen}
                title={describeTile(option)}
                disabled={locked}
                onClick={() => toggle(option)}
                className={`aspect-square rounded-sm border disabled:cursor-not-allowed disabled:opacity-60 ${
                  chosen ? 'border-ink bg-ink' : 'border-edge bg-white enabled:hover:bg-soft'
                }`}
              />
            )
          })}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {choices.map(([label, choice]) => (
            <button
              key={label}
              type="button"
              disabled={locked}
              onClick={() => setTiles(choice)}
              className={PLAIN_BUTTON}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-2 text-[15px] text-mute" data-testid="save-several-size">
        {tiles.length === 0 ? 'Choose at least one terrain.' : `${count}, about ${formatFileSize(bytes)}.`}
      </p>

      {(status.kind === 'idle' || status.kind === 'picking') && (
        <button
          type="button"
          disabled={locked || tiles.length === 0}
          onClick={save.start}
          className={`mt-2 w-full ${MAIN_BUTTON}`}
        >
          Choose folder and save
        </button>
      )}
      {status.kind === 'asking' && (
        <div role="alert" className="mt-2 rounded bg-soft px-3 py-2.5">
          <p className="text-[15px]">
            This folder has terrains made with other settings. Replace them?
          </p>
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={save.replace} className={MAIN_BUTTON}>
              Replace
            </button>
            <button type="button" onClick={save.keep} className={PLAIN_BUTTON}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {(status.kind === 'saving' || status.kind === 'stopping') && (
        <button
          type="button"
          disabled={status.kind === 'stopping'}
          onClick={save.cancel}
          className={`mt-2 w-full ${PLAIN_BUTTON}`}
        >
          Cancel
        </button>
      )}
      <p
        aria-live="polite"
        data-testid="save-several-status"
        className={`mt-2 font-medium break-words empty:hidden ${
          status.kind === 'idle' && status.failed ? 'text-bad' : ''
        }`}
      >
        {status.kind === 'saving' && `Saving terrain ${status.done + 1} of ${status.total}`}
        {status.kind === 'stopping' && 'Stopping'}
        {status.kind === 'idle' && status.message}
      </p>
      {status.kind === 'saving' && (
        <div aria-hidden="true" className="mt-1.5 h-1.5 overflow-hidden rounded bg-line">
          <div
            className="h-full bg-ink"
            style={{ width: `${(status.done / status.total) * 100}%` }}
          />
        </div>
      )}
    </section>
  )
}
