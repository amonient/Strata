import { createRawFileName } from '../engine/exportRaw.ts'
import { createSkiDataFileName } from '../engine/exportSkiData.ts'
import { formatDuration, formatFileSize } from '../format.ts'
import type { ByteOrder, Seed, TerrainTile } from '../types/terrain.ts'
import { SegmentedControl } from './SegmentedControl.tsx'
import type { SegmentedOption } from './SegmentedControl.tsx'

export type GenerationStatus = 'idle' | 'generating' | 'ready' | 'error'

const BYTE_ORDER_OPTIONS: readonly SegmentedOption<ByteOrder>[] = [
  { value: 'little', label: 'Windows', hint: 'Little-endian' },
  { value: 'big', label: 'Mac', hint: 'Big-endian' },
]

export interface ExportPanelProps {
  status: GenerationStatus
  generationMs: number | null
  errorMessage: string | null
  byteOrder: ByteOrder
  flipY: boolean
  onByteOrderChange: (order: ByteOrder) => void
  onFlipYChange: (flipY: boolean) => void
  onExport: () => void
  /** Whether the finished terrain has ski runs, lift hubs or forests. */
  hasSkiData: boolean
  onExportSkiData: () => void
  width: number
  height: number
  seed: Seed
  tile: TerrainTile
  exportNotice: string | null
}

export function ExportPanel({
  status,
  generationMs,
  errorMessage,
  byteOrder,
  flipY,
  onByteOrderChange,
  onFlipYChange,
  onExport,
  hasSkiData,
  onExportSkiData,
  width,
  height,
  seed,
  tile,
  exportNotice,
}: ExportPanelProps) {
  const canExport = status === 'ready'
  const canExportSkiData = canExport && hasSkiData
  const fileName = createRawFileName({ width, height, seed, tile })
  const fileSize = formatFileSize(width * height * 2)

  return (
    <section
      aria-labelledby="export-heading"
      className="rounded-2xl border border-stone-800 bg-stone-900/70 p-5 shadow-lg shadow-black/20"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="export-heading" className="text-sm font-semibold text-stone-100">
            Unity .RAW export
          </h2>
          <p className="mt-0.5 text-xs text-stone-500">
            Headerless 16-bit unsigned · {width} × {height} · {fileSize}
          </p>
        </div>
        <span className="shrink-0 rounded-md border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
          16-bit RAW
        </span>
      </div>

      <div className="mt-4 space-y-3">
        <div>
          <span className="text-xs font-medium tracking-wide text-stone-400 uppercase">
            Byte order
          </span>
          <div className="mt-1.5">
            <SegmentedControl
              ariaLabel="Byte order"
              value={byteOrder}
              options={BYTE_ORDER_OPTIONS}
              onChange={onByteOrderChange}
            />
          </div>
        </div>

        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-stone-800 bg-stone-950/50 p-3 transition hover:border-stone-700">
          <input
            type="checkbox"
            checked={flipY}
            onChange={(event) => onFlipYChange(event.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-emerald-400"
          />
          <span>
            <span className="block text-sm font-medium text-stone-200">
              Flip Y (Unity-ready row order)
            </span>
            <span className="mt-0.5 block text-xs leading-5 text-stone-500">
              {flipY
                ? 'Rows are written bottom-up — leave Unity’s “Flip Vertically” off.'
                : 'Rows are written top-down — turn Unity’s “Flip Vertically” on.'}
            </span>
          </span>
        </label>
      </div>

      <button
        type="button"
        disabled={!canExport}
        onClick={onExport}
        className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-400 px-4 py-3 text-sm font-semibold text-stone-950 shadow-lg shadow-emerald-950/40 transition hover:bg-emerald-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300 disabled:cursor-not-allowed disabled:bg-stone-700 disabled:text-stone-400 disabled:shadow-none"
      >
        <svg
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          className="h-4 w-4"
          aria-hidden="true"
        >
          <path
            d="M10 3v9m0 0 3.5-3.5M10 12 6.5 8.5M4 15.5h12"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        Export .RAW
      </button>

      <button
        type="button"
        disabled={!canExportSkiData}
        onClick={onExportSkiData}
        className="mt-2 flex w-full items-center justify-center rounded-xl border border-stone-700 bg-stone-950/50 px-4 py-2.5 text-sm font-medium text-stone-200 transition hover:border-emerald-400/50 hover:text-emerald-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300 disabled:cursor-not-allowed disabled:border-stone-800 disabled:text-stone-500"
      >
        Export Ski &amp; Forest Data
      </button>
      <p className="mt-1.5 text-xs leading-5 text-stone-500">
        {canExport && !hasSkiData
          ? 'This terrain has no ski runs, lift hubs or forest areas to export.'
          : 'Ski runs, lift hubs and forest areas as JSON for the SkiRunGizmos script in Unity.'}
      </p>

      <div className="mt-3 space-y-1 text-xs" aria-live="polite">
        {status === 'ready' && (
          <p className="flex items-center gap-2 text-emerald-300">
            <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
            <span>
              Ready · generated in {formatDuration(generationMs ?? 0)}
            </span>
          </p>
        )}
        {status === 'generating' && (
          <p className="flex items-center gap-2 text-amber-300">
            <span
              aria-hidden="true"
              className="h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-amber-300/30 border-t-amber-300"
            />
            <span>Generating terrain…</span>
          </p>
        )}
        {status === 'idle' && <p className="text-stone-500">Preparing generator…</p>}
        {status === 'error' && (
          <p className="text-red-300">Generation failed: {errorMessage ?? 'Unknown error.'}</p>
        )}

        {status === 'ready' && (
          <p className="font-mono text-[11px] break-all text-stone-500">
            Will save {fileName}
            {canExportSkiData && ` or ${createSkiDataFileName({ width, height, seed, tile })}`}
          </p>
        )}
        {exportNotice !== null && (
          <p className="text-[11px] break-all text-emerald-300">{exportNotice}</p>
        )}
      </div>
    </section>
  )
}
