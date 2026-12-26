import { useLayoutEffect, useRef, useState } from 'react'
import { renderPreview } from '../engine/renderPreview.ts'
import type { PreviewMode } from '../engine/renderPreview.ts'
import type { Heightmap } from '../types/terrain.ts'
import { SegmentedControl } from './SegmentedControl.tsx'
import type { SegmentedOption } from './SegmentedControl.tsx'

const PREVIEW_SIZE = 512
/** Slightly softer relief than the renderer default keeps mid-tone slopes readable. */
const PREVIEW_EXAGGERATION = 0.6

const PREVIEW_MODE_OPTIONS: readonly SegmentedOption<PreviewMode>[] = [
  { value: 'hillshade', label: 'Hillshade' },
  { value: 'grayscale', label: 'Heightmap' },
]

export interface PreviewPanelProps {
  heightmap: Heightmap | null
  mode: PreviewMode
  onModeChange: (mode: PreviewMode) => void
  generating: boolean
}

export function PreviewPanel({
  heightmap,
  mode,
  onModeChange,
  generating,
}: PreviewPanelProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [renderError, setRenderError] = useState<string | null>(null)

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (canvas === null || heightmap === null) {
      return
    }

    try {
      renderPreview(canvas, heightmap, {
        mode,
        width: PREVIEW_SIZE,
        height: PREVIEW_SIZE,
        exaggeration: PREVIEW_EXAGGERATION,
      })
      setRenderError(null)
    } catch (error) {
      setRenderError(error instanceof Error ? error.message : String(error))
    }
  }, [heightmap, mode])

  const showLoadingOverlay = heightmap === null || generating
  const loadingLabel =
    heightmap === null
      ? generating
        ? 'Generating first heightmap…'
        : 'No terrain yet'
      : 'Updating terrain…'

  return (
    <section
      aria-labelledby="preview-heading"
      className="rounded-2xl border border-stone-800 bg-stone-900/70 p-4 shadow-lg shadow-black/20 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div>
          <h2 id="preview-heading" className="text-sm font-semibold text-stone-100">
            Preview
          </h2>
          <p className="mt-0.5 text-xs text-stone-500">
            {mode === 'hillshade' ? 'North-west hillshade' : 'Normalized height grayscale'}
          </p>
        </div>
        <div className="w-full sm:w-52">
          <SegmentedControl
            ariaLabel="Preview view"
            value={mode}
            options={PREVIEW_MODE_OPTIONS}
            onChange={onModeChange}
          />
        </div>
      </div>

      <div className="relative mt-4 overflow-hidden rounded-xl border border-stone-800 bg-stone-950">
        <canvas
          ref={canvasRef}
          width={PREVIEW_SIZE}
          height={PREVIEW_SIZE}
          role="img"
          aria-label={`Terrain preview in ${mode === 'hillshade' ? 'hillshade' : 'heightmap'} view`}
          className={`block aspect-square w-full ${heightmap === null ? 'invisible' : ''}`}
        />

        {showLoadingOverlay && (
          <div
            className={`absolute inset-0 flex flex-col items-center justify-center gap-2.5 ${
              heightmap === null
                ? 'bg-stone-950'
                : 'bg-stone-950/50 backdrop-blur-[1px]'
            }`}
            aria-live="polite"
          >
            {generating && (
              <span
                aria-hidden="true"
                className="h-6 w-6 animate-spin rounded-full border-2 border-stone-600 border-t-emerald-400"
              />
            )}
            <span className="rounded-full bg-stone-950/80 px-3 py-1 text-xs font-medium text-stone-200">
              {loadingLabel}
            </span>
          </div>
        )}

        {renderError !== null && (
          <div className="absolute inset-x-3 bottom-3 rounded-lg border border-red-400/40 bg-stone-950/90 px-3 py-2 text-xs text-red-300">
            Preview failed: {renderError}
          </div>
        )}
      </div>

      <div className="mt-3 flex items-center justify-between gap-3 text-xs text-stone-500">
        <span>Top row = north · preview only</span>
        <span className="font-mono text-stone-400 tabular-nums">
          {heightmap === null ? 'Awaiting terrain' : `${heightmap.width} × ${heightmap.height}`}
        </span>
      </div>
    </section>
  )
}
