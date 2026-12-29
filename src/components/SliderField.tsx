export interface SliderFieldProps {
  id: string
  label: string
  value: number
  min: number
  max: number
  step: number
  onChange: (value: number) => void
  formatValue?: (value: number) => string
  hint?: string
  disabled?: boolean
  /** Color the setting has elsewhere in the app, shown as a dot. */
  color?: string
}

export function SliderField({
  id,
  label,
  value,
  min,
  max,
  step,
  onChange,
  formatValue = (current) => String(current),
  hint,
  disabled = false,
  color,
}: SliderFieldProps) {
  const formatted = formatValue(value)

  return (
    <div className={disabled ? 'opacity-50 transition-opacity' : 'transition-opacity'}>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium text-stone-200">
          {color !== undefined && (
            <span
              aria-hidden="true"
              className="mr-1.5 inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: color }}
            />
          )}
          {label}
        </label>
        <output
          htmlFor={id}
          className="rounded-md bg-stone-950/70 px-1.5 py-0.5 shrink-0 whitespace-nowrap font-mono text-xs text-emerald-300 tabular-nums"
        >
          {formatted}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-valuetext={formatted}
        onChange={(event) => onChange(Number(event.target.value))}
        className="mt-2 w-full cursor-pointer accent-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-400 disabled:cursor-not-allowed"
      />
      {hint !== undefined && <p className="mt-1 text-xs leading-5 text-stone-500">{hint}</p>}
    </div>
  )
}
