import { getTilePosition } from '../engine/tiles.ts'
import { formatFileSize, groupThousands } from '../format.ts'
import type { ByteOrder, TerrainTile } from '../types/terrain.ts'

export interface UnityImportReferenceProps {
  width: number
  height: number
  /** Terrain dimensions in metres. */
  mapWidth: number
  mapDepth: number
  worldHeight: number
  tile: TerrainTile
  byteOrder: ByteOrder
  flipY: boolean
}

function formatPosition(meters: number): string {
  return `${meters < 0 ? '−' : ''}${groupThousands(Math.abs(meters))}`
}

/**
 * Compact checklist mirroring Unity's "Import Raw..." dialog for the active
 * resolution and export flags.
 */
export function UnityImportReference({
  width,
  height,
  mapWidth,
  mapDepth,
  worldHeight,
  tile,
  byteOrder,
  flipY,
}: UnityImportReferenceProps) {
  const position = getTilePosition(tile, mapWidth)
  const rawBytes = width * height * 2
  const byteOrderLabel = byteOrder === 'little' ? 'Windows (little-endian)' : 'Mac (big-endian)'
  const flipLabel = flipY ? 'Off' : 'On'
  const flipHint = flipY
    ? 'Rows are already bottom-up — leave Flip Vertically off.'
    : 'Rows are top-down — turn Flip Vertically on to compensate.'

  return (
    <section
      id="unity-import-reference"
      aria-labelledby="unity-import-reference-heading"
      className="rounded-2xl border border-emerald-400/20 bg-stone-900/70 p-5 shadow-lg shadow-black/20"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="unity-import-reference-heading"
            className="text-sm font-semibold text-stone-100"
          >
            Unity import reference
          </h2>
          <p className="mt-0.5 text-xs leading-5 text-stone-500">
            Quick checklist for Unity&apos;s Terrain Inspector &rarr; Import Raw…
          </p>
        </div>
        <span className="shrink-0 rounded-md border border-stone-700 bg-stone-950/70 px-2 py-0.5 text-[11px] font-medium text-stone-300">
          Import Raw
        </span>
      </div>

      <dl className="mt-4 grid gap-2 sm:grid-cols-2">
        <div className="rounded-xl border border-stone-800 bg-stone-950/50 p-3">
          <dt className="text-[11px] font-medium tracking-wide text-stone-500 uppercase">
            Resolution
          </dt>
          <dd className="mt-1 font-mono text-sm font-semibold text-stone-100">
            {width} × {height}
          </dd>
          <dd className="mt-0.5 text-xs leading-5 text-stone-500">
            Match Unity&apos;s Heightmap Resolution.
          </dd>
        </div>

        <div className="rounded-xl border border-stone-800 bg-stone-950/50 p-3">
          <dt className="text-[11px] font-medium tracking-wide text-stone-500 uppercase">
            Expected .raw size
          </dt>
          <dd className="mt-1 font-mono text-sm font-semibold text-stone-100">
            {groupThousands(rawBytes)} bytes
          </dd>
          <dd className="mt-0.5 text-xs leading-5 text-stone-500">
            {width} × {height} × 2 = {formatFileSize(rawBytes)}
          </dd>
        </div>

        <div className="rounded-xl border border-stone-800 bg-stone-950/50 p-3">
          <dt className="text-[11px] font-medium tracking-wide text-stone-500 uppercase">
            Format
          </dt>
          <dd className="mt-1 font-mono text-sm font-semibold text-stone-100">
            16-bit unsigned RAW
          </dd>
          <dd className="mt-0.5 text-xs leading-5 text-stone-500">
            Headerless · set Unity Depth to 16 Bit.
          </dd>
        </div>

        <div className="rounded-xl border border-stone-800 bg-stone-950/50 p-3">
          <dt className="text-[11px] font-medium tracking-wide text-stone-500 uppercase">
            Byte order
          </dt>
          <dd className="mt-1 font-mono text-sm font-semibold text-emerald-200">
            {byteOrderLabel}
          </dd>
          <dd className="mt-0.5 text-xs leading-5 text-stone-500">
            Windows = little-endian, Mac = big-endian.
          </dd>
        </div>

        <div className="rounded-xl border border-stone-800 bg-stone-950/50 p-3">
          <dt className="text-[11px] font-medium tracking-wide text-stone-500 uppercase">
            Flip vertically
          </dt>
          <dd className="mt-1 font-mono text-sm font-semibold text-emerald-200">
            {flipLabel}
          </dd>
          <dd className="mt-0.5 text-xs leading-5 text-stone-500">{flipHint}</dd>
        </div>

        <div className="rounded-xl border border-stone-800 bg-stone-950/50 p-3">
          <dt className="text-[11px] font-medium tracking-wide text-stone-500 uppercase">
            Terrain size (width × height × length)
          </dt>
          <dd
            data-testid="unity-terrain-size"
            className="mt-1 font-mono text-sm font-semibold text-stone-100"
          >
            {groupThousands(mapWidth)} × {groupThousands(worldHeight)} ×{' '}
            {groupThousands(mapDepth)} m
          </dd>
          <dd className="mt-0.5 text-xs leading-5 text-stone-500">
            Enter these as Terrain Width, Height and Length in Unity&apos;s Terrain Inspector.
          </dd>
        </div>

        <div className="rounded-xl border border-stone-800 bg-stone-950/50 p-3 sm:col-span-2">
          <dt className="text-[11px] font-medium tracking-wide text-stone-500 uppercase">
            Terrain position
          </dt>
          <dd
            data-testid="unity-terrain-position"
            className="mt-1 font-mono text-sm font-semibold text-emerald-200"
          >
            X {formatPosition(position.x)} · Y 0 · Z {formatPosition(position.z)}
          </dd>
          <dd className="mt-0.5 text-xs leading-5 text-stone-500">
            Transform position relative to the centre terrain. Use the same Terrain Size for every
            neighbour, or their edges will not meet.
          </dd>
        </div>
      </dl>
    </section>
  )
}
