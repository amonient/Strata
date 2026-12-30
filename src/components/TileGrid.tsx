import { useLayoutEffect, useRef } from 'react'
import type { KeyboardEvent } from 'react'
import { renderPreview } from '../engine/renderPreview.ts'
import { describeTile, isCentreTile, listTiles, TILE_REACH, TILES_PER_SIDE } from '../engine/tiles.ts'
import type { Heightmap, TerrainTile } from '../types/terrain.ts'

export interface TileGridProps {
  tile: TerrainTile
  onTileChange: (tile: TerrainTile) => void
  /** Small heightmap of the whole grid; null until the first one is ready. */
  preview: Heightmap | null
  updating: boolean
  failed: boolean
}

const PREVIEW_PIXELS = 480
const TILES = listTiles()
const ARROWS: Record<string, TerrainTile | undefined> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
}

/** Pick the terrain, or one of its neighbours, from a 5x5 grid seen from above. */
export function TileGrid({ tile, onTileChange, preview, updating, failed }: TileGridProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const buttonsRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (canvasRef.current !== null && preview !== null) {
      renderPreview(canvasRef.current, preview, { exaggeration: 0.6 })
    }
  }, [preview])

  /** Arrow keys only move the focus; Enter or Space makes the terrain. */
  function handleKeyDown(event: KeyboardEvent, from: TerrainTile) {
    const step = ARROWS[event.key]
    if (step === undefined) return
    event.preventDefault()
    const clamp = (value: number) => Math.min(TILE_REACH, Math.max(-TILE_REACH, value))
    const index =
      (clamp(from.y + step.y) + TILE_REACH) * TILES_PER_SIDE + clamp(from.x + step.x) + TILE_REACH
    buttonsRef.current?.querySelectorAll('button')[index]?.focus()
  }

  return (
    <section
      aria-labelledby="tiles-heading"
      className="rounded-2xl border border-stone-800 bg-stone-900/70 p-5 shadow-lg shadow-black/20"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="tiles-heading" className="text-sm font-semibold text-stone-100">
          Neighbouring terrains
        </h2>
        <span
          data-testid="tile-readout"
          aria-live="polite"
          className="font-mono text-xs text-emerald-300"
        >
          {describeTile(tile)}
        </span>
      </div>
      <p className="mt-0.5 text-xs leading-5 text-stone-500">
        Click a terrain to generate it. All of them fit together without seams. North is up.
      </p>

      <div className="relative mx-auto mt-4 aspect-square w-full max-w-[480px] overflow-hidden rounded-xl border border-stone-800 bg-stone-950">
        <canvas
          ref={canvasRef}
          width={PREVIEW_PIXELS}
          height={PREVIEW_PIXELS}
          aria-hidden="true"
          className={`absolute inset-0 h-full w-full transition-opacity ${updating ? 'opacity-50' : ''}`}
        />
        <div
          ref={buttonsRef}
          role="group"
          aria-label="Terrain grid"
          className="absolute inset-0 grid grid-cols-5 grid-rows-5"
        >
          {TILES.map((option) => {
            const selected = option.x === tile.x && option.y === tile.y
            const centre = isCentreTile(option)
            return (
              <button
                key={`${option.x},${option.y}`}
                type="button"
                aria-label={describeTile(option)}
                aria-pressed={selected}
                title={describeTile(option)}
                tabIndex={selected ? 0 : -1}
                onClick={() => onTileChange(option)}
                onKeyDown={(event) => handleKeyDown(event, option)}
                className={`relative cursor-pointer border transition focus-visible:z-20 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white ${
                  selected
                    ? 'z-10 border-emerald-400 bg-emerald-400/15 ring-2 ring-emerald-400 ring-inset'
                    : 'border-stone-950/40 hover:bg-emerald-300/20'
                }`}
              >
                {centre && (
                  <span className="absolute bottom-1 left-1 rounded bg-stone-950/80 px-1.5 py-0.5 text-[10px] font-medium text-stone-200">
                    Centre
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </div>

      <p className="mt-2 text-xs leading-5 text-stone-500" aria-live="polite">
        {failed
          ? 'The small previews could not be made. You can still pick a terrain.'
          : 'Small previews leave out erosion, softening and ski runs.'}
      </p>
    </section>
  )
}
