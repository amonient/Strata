import { useRef } from 'react'
import type { ChangeEvent } from 'react'
import type { TerrainPreset } from '../presets.ts'

export interface PresetFileNotice {
  tone: 'success' | 'warning' | 'error'
  message: string
}

export interface PresetPickerProps {
  activePresetId: string | null
  onSelect: (preset: TerrainPreset) => void
  presets: readonly TerrainPreset[]
  onExportPreset: () => void
  onImportPresetFile: (file: File) => void
  presetNotice: PresetFileNotice | null
}

const NOTICE_TONE_CLASS: Record<PresetFileNotice['tone'], string> = {
  success: 'text-emerald-300',
  warning: 'text-amber-300',
  error: 'text-red-300',
}

export function PresetPicker({
  activePresetId,
  onSelect,
  presets,
  onExportPreset,
  onImportPresetFile,
  presetNotice,
}: PresetPickerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  function handleImportClick() {
    fileInputRef.current?.click()
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    // Clear the value so picking the same file again still fires onChange.
    event.target.value = ''
    if (file !== undefined) {
      onImportPresetFile(file)
    }
  }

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

      <div className="mt-4 border-t border-stone-800 pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h3 className="text-xs font-semibold tracking-wide text-stone-300 uppercase">
            Preset file
          </h3>
          <p className="text-[11px] text-stone-500">
            Saves seed, resolution, shape, export flags &amp; preview settings.
          </p>
        </div>

        <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={onExportPreset}
            className="flex items-center justify-center gap-2 rounded-xl border border-stone-700 bg-stone-800/80 px-3 py-2 text-sm font-medium text-stone-100 transition hover:border-stone-600 hover:bg-stone-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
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
            Export Preset JSON
          </button>
          <button
            type="button"
            onClick={handleImportClick}
            className="flex items-center justify-center gap-2 rounded-xl border border-stone-700 bg-stone-800/80 px-3 py-2 text-sm font-medium text-stone-100 transition hover:border-stone-600 hover:bg-stone-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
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
                d="M10 13V4m0 0L6.5 7.5M10 4l3.5 3.5M4 15.5h12"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            Import Preset JSON
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            aria-label="Choose a Strata preset JSON file"
            tabIndex={-1}
            className="sr-only"
            onChange={handleFileChange}
          />
        </div>

        {presetNotice !== null && (
          <p
            role="status"
            aria-live="polite"
            className={`mt-2 text-xs leading-5 break-words ${NOTICE_TONE_CLASS[presetNotice.tone]}`}
          >
            {presetNotice.message}
          </p>
        )}
      </div>
    </section>
  )
}
