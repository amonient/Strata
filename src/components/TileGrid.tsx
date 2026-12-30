import { useLayoutEffect, useRef } from 'react'
import type { KeyboardEvent } from 'react'
import { renderPreview } from '../engine/renderPreview.ts'
import { describeTile, listTiles, TILE_REACH, TILES_PER_SIDE } from '../engine/tiles.ts'
import type { Heightmap, TerrainTile } from '../types/terrain.ts'

export interface TileGridProps {
  tile: TerrainTile
  onTileChange: (tile: TerrainTile) => void
  /** Small heightmap of the whole grid; null until the first one is ready. */
  preview: Heightmap | null
  updating: boolean
  failed: boolean
}

const PREVIEW_PIXELS = 320
const TILES = listTiles()
const ARROWS: Record<string, TerrainTile | undefined> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
}

/** Mini-map: pick the terrain, or one of its neighbours, from a 5x5 grid seen from above. */
export function TileGrid({ tile, onTileChange, preview, updating, failed }: TileGridProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const buttonsRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (canvasRef.current !== null && preview !== null) {
      renderPreview(canvasRef.current, preview, { exaggeration: 0.5, palette: 'snow' })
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
    <div className="rounded bg-white p-[7px]">
      <div className="relative aspect-square w-full bg-soft">
        <canvas
          ref={canvasRef}
          width={PREVIEW_PIXELS}
          height={PREVIEW_PIXELS}
          aria-hidden="true"
          className={`absolute inset-0 h-full w-full ${updating ? 'opacity-50' : ''}`}
        />
        <div
          ref={buttonsRef}
          role="group"
          aria-label="Neighbouring terrains"
          className="absolute inset-0 grid grid-cols-5 grid-rows-5"
        >
          {TILES.map((option) => {
            const selected = option.x === tile.x && option.y === tile.y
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
                className={`border border-white/60 focus-visible:z-20 ${
                  selected ? 'z-10 bg-white/30 ring-3 ring-ink ring-inset' : 'hover:bg-ink/25'
                }`}
              />
            )
          })}
        </div>
      </div>
      <p className="px-0.5 pt-1 text-sm" aria-live="polite">
        <span data-testid="tile-readout" className="font-medium">
          {describeTile(tile)}
        </span>
        {failed && <span className="block text-bad">No small pictures. You can still pick one.</span>}
      </p>
    </div>
  )
}
