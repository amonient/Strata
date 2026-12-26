import type { TerrainPreset } from '../presets.ts'

export interface PresetPickerProps {
  activePresetId: string | null
  onSelect: (preset: TerrainPreset) => void
  presets: readonly TerrainPreset[]
}

export function PresetPicker({ activePresetId, onSelect, presets }: PresetPickerProps) {
  return (
    <section
      aria-labelledby="presets-heading"
      className="rounded-2xl border border-stone-800 bg-stone-900/70 p-5 shadow-lg shadow-black/20"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="presets-heading" className="text-sm font-semibold text-stone-100">
          Starter presets
        </h2>
        <p className="text-xs text-stone-500">Shapes only — keeps your seed and resolution.</p>
      </div>

      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {presets.map((preset) => {
          const active = preset.id === activePresetId

          return (
            <button
              key={preset.id}
              type="button"
              aria-pressed={active}
              onClick={() => onSelect(preset)}
              className={`group flex h-full flex-col items-start gap-1.5 rounded-xl border p-3 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
                active
                  ? 'border-emerald-400/70 bg-emerald-400/10 shadow-sm shadow-emerald-950/40'
                  : 'border-stone-800 bg-stone-950/50 hover:border-stone-600 hover:bg-stone-900'
              }`}
            >
              <span className="flex w-full items-center justify-between gap-2">
                <span
                  className={`text-sm font-semibold ${active ? 'text-emerald-200' : 'text-stone-200'}`}
                >
                  {preset.name}
                </span>
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 shrink-0 rounded-full transition ${
                    active ? 'bg-emerald-400' : 'bg-stone-700 group-hover:bg-stone-500'
                  }`}
                />
              </span>
              <span className="text-xs leading-5 text-stone-400">{preset.description}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
