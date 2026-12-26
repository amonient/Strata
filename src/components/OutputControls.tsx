import { SUPPORTED_RESOLUTIONS } from '../types/terrain.ts'
import type { StandardResolution } from '../types/terrain.ts'
import { SegmentedControl } from './SegmentedControl.tsx'
import type { SegmentedOption } from './SegmentedControl.tsx'

const QUICK_RESOLUTIONS: readonly StandardResolution[] = [513, 1025, 2049, 4097]
const SMALL_RESOLUTIONS: readonly StandardResolution[] = [33, 65, 129, 257]

const RESOLUTION_HINTS: Record<StandardResolution, string> = {
  33: 'Tiny',
  65: 'Tiny',
  129: 'Small',
  257: 'Small',
  513: 'Fast',
  1025: 'Quick',
  2049: 'Balanced',
  4097: 'Detailed',
}

function toResolutionOptions(
  resolutions: readonly StandardResolution[],
): readonly SegmentedOption<StandardResolution>[] {
  return resolutions.map((resolution) => ({
    value: resolution,
    label: `${resolution} × ${resolution}`,
    hint: RESOLUTION_HINTS[resolution],
  }))
}

const QUICK_RESOLUTION_OPTIONS = toResolutionOptions(QUICK_RESOLUTIONS)
const SMALL_RESOLUTION_OPTIONS = toResolutionOptions(SMALL_RESOLUTIONS)


export interface OutputControlsProps {
  resolution: StandardResolution
  onResolutionChange: (resolution: StandardResolution) => void
  seedInput: string
  onSeedInputChange: (value: string) => void
  onRandomizeSeed: () => void
}

export function OutputControls({
  resolution,
  onResolutionChange,
  seedInput,
  onSeedInputChange,
  onRandomizeSeed,
}: OutputControlsProps) {
  return (
    <section
      aria-labelledby="output-heading"
      className="rounded-2xl border border-stone-800 bg-stone-900/70 p-5 shadow-lg shadow-black/20"
    >
      <h2 id="output-heading" className="text-sm font-semibold text-stone-100">
        Output
      </h2>

      <div className="mt-4">
        <span className="text-xs font-medium tracking-wide text-stone-400 uppercase">
          Resolution
        </span>
        <div className="mt-1.5">
          <SegmentedControl
            ariaLabel="Unity heightmap resolution"
            value={resolution}
            options={QUICK_RESOLUTION_OPTIONS}
            onChange={onResolutionChange}
          />
        </div>
        <div className="mt-2">
          <span className="text-[11px] font-medium tracking-wide text-stone-500 uppercase">
            Small test grids
          </span>
          <div className="mt-1.5">
            <SegmentedControl
              ariaLabel="Small heightmap resolution"
              value={resolution}
              options={SMALL_RESOLUTION_OPTIONS}
              onChange={onResolutionChange}
            />
          </div>
        </div>
        <p className="mt-1.5 text-xs leading-5 text-stone-500">
          Unity Terrain standard sizes: {SUPPORTED_RESOLUTIONS.join(', ')}. Each is a square
          power-of-two + 1 grid; larger grids take longer to generate.
        </p>
      </div>

      <div className="mt-5">
        <div className="flex items-baseline justify-between gap-3">
          <label htmlFor="seed-input" className="text-sm font-medium text-stone-200">
            Seed
          </label>
          <span className="text-[11px] text-stone-500">Numbers or text</span>
        </div>
        <div className="mt-1.5 flex gap-2">
          <input
            id="seed-input"
            type="text"
            value={seedInput}
            onChange={(event) => onSeedInputChange(event.target.value)}
            placeholder="e.g. 1234 or alpine"
            spellCheck={false}
            autoComplete="off"
            className="min-w-0 flex-1 rounded-lg border border-stone-700 bg-stone-950/70 px-3 py-2 font-mono text-sm text-stone-100 placeholder:text-stone-600 focus:border-emerald-400 focus:ring-2 focus:ring-emerald-400/30 focus:outline-none"
          />
          <button
            type="button"
            onClick={onRandomizeSeed}
            className="shrink-0 rounded-lg border border-stone-700 bg-stone-800/80 px-3 py-2 text-sm font-medium text-stone-100 transition hover:border-stone-600 hover:bg-stone-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
          >
            Randomize Seed
          </button>
        </div>
        <p className="mt-1.5 text-xs leading-5 text-stone-500">
          Deterministic: identical settings and seed reproduce the same terrain.
        </p>
      </div>
    </section>
  )
}
