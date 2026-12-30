export interface SegmentedOption<T extends string | number> {
  value: T
  label: string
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
      className="grid auto-cols-auto grid-flow-col overflow-hidden rounded border border-edge bg-white"
    >
      {options.map((option) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`h-9 px-2.5 text-center font-medium not-first:border-l not-first:border-line focus-visible:-outline-offset-4 max-md:h-10 ${
              active ? 'bg-ink text-white focus-visible:outline-white' : 'hover:bg-soft'
            }`}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
