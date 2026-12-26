export interface SegmentedOption<T extends string | number> {
  value: T
  label: string
  hint?: string
  disabled?: boolean
}

export interface SegmentedControlProps<T extends string | number> {
  ariaLabel: string
  value: T
  options: readonly SegmentedOption<T>[]
  onChange: (value: T) => void
}

export function SegmentedControl<T extends string | number>({
  ariaLabel,
  value,
  options,
  onChange,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="grid auto-cols-fr grid-flow-col gap-1 rounded-xl border border-stone-800 bg-stone-950/60 p-1"
    >
      {options.map((option) => {
        const active = option.value === value

        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            disabled={option.disabled}
            onClick={() => onChange(option.value)}
            className={`rounded-lg px-3 py-2 text-center transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-40 ${
              active
                ? 'bg-emerald-400 text-stone-950 shadow-sm'
                : 'text-stone-300 hover:bg-stone-800/80 hover:text-stone-100'
            }`}
          >
            <span className="block text-sm font-medium">{option.label}</span>
            {option.hint !== undefined && (
              <span
                className={`mt-0.5 block text-[11px] leading-4 ${
                  active ? 'text-stone-900/70' : 'text-stone-500'
                }`}
              >
                {option.hint}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
