import { FOREST_RANGES } from '../engine/forests.ts'
import type { ForestSettings } from '../engine/forests.ts'
import { formatMeters } from '../format.ts'
import { SliderField } from './SliderField.tsx'

export interface ForestControlsProps {
  settings: ForestSettings
  onChange: (settings: ForestSettings) => void
  /** Elevation in metres of the tallest summit. */
  worldHeight: number
}

const percent = (value: number) => `${Math.round(value * 100)}%`

export function ForestControls({ settings, onChange, worldHeight }: ForestControlsProps) {
  const { enabled } = settings
  const update = (patch: Partial<ForestSettings>) => onChange({ ...settings, ...patch })

  return (
    <section
      aria-labelledby="forest-heading"
      className="rounded-2xl border border-stone-800 bg-stone-900/70 p-5 shadow-lg shadow-black/20"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="forest-heading" className="text-sm font-semibold text-stone-100">
            Forest Areas
          </h2>
          <p className="mt-0.5 text-xs leading-5 text-stone-500">
            Optional. Marks where forests could grow, for the 2D preview and for Unity. The terrain
            and the .raw file stay the same.
          </p>
        </div>
        <label className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:border-stone-600">
          <input
            type="checkbox"
            aria-label="Enable forest areas"
            checked={enabled}
            onChange={(event) => update({ enabled: event.target.checked })}
            className="h-3.5 w-3.5 cursor-pointer accent-emerald-400"
          />
          Enable
        </label>
      </div>

      <div className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <SliderField
          id="param-forest-cover"
          label="Forest Cover"
          value={settings.cover}
          min={FOREST_RANGES.cover[0]}
          max={FOREST_RANGES.cover[1]}
          step={0.05}
          formatValue={percent}
          disabled={!enabled}
          hint="Share of the suitable ground, in patches with clearings between them."
          onChange={(cover) => update({ cover })}
        />
        <SliderField
          id="param-forest-max-slope"
          label="Maximum Slope"
          value={settings.maxSlope}
          min={FOREST_RANGES.maxSlope[0]}
          max={FOREST_RANGES.maxSlope[1]}
          step={1}
          formatValue={(value) => `${value}°`}
          disabled={!enabled}
          hint="No forest on ground steeper than this."
          onChange={(maxSlope) => update({ maxSlope })}
        />
        <SliderField
          id="param-forest-tree-line"
          label="Tree Line"
          value={settings.treeLine}
          min={FOREST_RANGES.treeLine[0]}
          max={FOREST_RANGES.treeLine[1]}
          step={0.01}
          formatValue={(value) =>
            value >= 1 ? 'Off' : `${formatMeters(value * worldHeight)} · ${percent(value)}`
          }
          disabled={!enabled}
          hint="Forests thin out below this height and stop there. The top setting turns it off."
          onChange={(treeLine) => update({ treeLine })}
        />
        <SliderField
          id="param-forest-piste-clearance"
          label="Piste Clearance"
          value={settings.pisteClearance}
          min={FOREST_RANGES.pisteClearance[0]}
          max={FOREST_RANGES.pisteClearance[1]}
          step={1}
          formatValue={formatMeters}
          disabled={!enabled}
          hint="Open ground beside ski runs and lift hubs. Forests never cover a run."
          onChange={(pisteClearance) => update({ pisteClearance })}
        />
      </div>
    </section>
  )
}
