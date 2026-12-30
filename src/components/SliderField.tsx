import { useState } from 'react'
import type { CSSProperties } from 'react'

export interface SliderFieldProps {
  id: string
  label: string
  value: number
  min: number
  max: number
  step: number
  onChange: (value: number) => void
  /** Shown after the number, such as `m` or `%`. */
  unit?: string
  /** The number shown is the value times this, such as 100 for percent. */
  factor?: number
  hint?: string
  /** Color the setting has elsewhere in the app, shown as a line. */
  color?: string
}

/** Drop the digits that floating-point math adds. */
const tidy = (value: number) => Number(value.toFixed(6))

export function SliderField({
  id,
  label,
  value,
  min,
  max,
  step,
  onChange,
  unit = '',
  factor = 1,
  hint,
  color,
}: SliderFieldProps) {
  // Text while someone types; it may be unfinished or out of range.
  const [draft, setDraft] = useState<string | null>(null)
  const shown = String(tidy(value * factor))
  const hintId = `${id}-hint`

  function commit() {
    if (draft === null) return
    setDraft(null)
    if (draft.trim() === '' || !Number.isFinite(Number(draft))) return
    const typed = Math.min(max, Math.max(min, Number(draft) / factor))
    const next = Math.min(max, tidy(min + Math.round((typed - min) / step) * step))
    if (next !== value) onChange(next)
  }

  return (
    <div className="pt-2.5 pb-1">
      <div className="flex items-center justify-between gap-2.5">
        <label htmlFor={id} className="font-medium">
          {color !== undefined && (
            <span
              aria-hidden="true"
              className="mr-2 inline-block h-1 w-[18px] rounded-sm align-middle"
              style={{ backgroundColor: color }}
            />
          )}
          {label}
        </label>
        <span className="flex shrink-0 items-center gap-1 text-[15px] text-mute">
          <input
            id={`${id}-number`}
            type="number"
            aria-label={unit === '' ? label : `${label}, ${unit}`}
            min={tidy(min * factor)}
            max={tidy(max * factor)}
            step="any"
            value={draft ?? shown}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commit()
              if (event.key === 'Escape') setDraft(null)
            }}
            className="number h-[30px] w-[62px] rounded-[3px] border border-transparent bg-soft px-[7px] text-right text-base text-ink hover:border-edge max-md:h-9"
          />
          <span className="w-5">{unit}</span>
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={`${shown}${unit}`}
        aria-describedby={hint === undefined ? undefined : hintId}
        onChange={(event) => onChange(Number(event.target.value))}
        className="slider"
        style={{ '--filled': `${((value - min) / (max - min)) * 100}%` } as CSSProperties}
      />
      {hint !== undefined && (
        <p id={hintId} className="text-[15px] leading-5 text-mute">
          {hint}
        </p>
      )}
    </div>
  )
}
