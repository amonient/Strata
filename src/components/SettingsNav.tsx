export const SETTINGS_GROUPS = [
  { id: 'size', label: 'Map size' },
  { id: 'mountains', label: 'Mountains' },
  { id: 'cliffs', label: 'Cliffs' },
  { id: 'coast', label: 'Coast' },
  { id: 'erosion', label: 'Erosion' },
  { id: 'edges', label: 'Edges' },
  { id: 'water', label: 'Rivers and lakes' },
  { id: 'ski', label: 'Ski runs' },
  { id: 'forest', label: 'Forest' },
  { id: 'textures', label: 'Textures' },
] as const

export type SettingsGroupId = (typeof SETTINGS_GROUPS)[number]['id']

export interface SettingsNavProps {
  /** The group on display, or null while the export panel is open. */
  current: SettingsGroupId | null
  onSelect: (group: SettingsGroupId) => void
  /** Whether each optional group is in use. */
  inUse: Partial<Record<SettingsGroupId, boolean>>
}

export function SettingsNav({ current, onSelect, inUse }: SettingsNavProps) {
  return (
    <nav
      aria-label="Terrain settings"
      className="flex overflow-x-auto border-line [grid-area:nav] max-md:border-y md:flex-col md:overflow-y-auto md:border-r md:py-2.5"
    >
      {SETTINGS_GROUPS.map(({ id, label }) => {
        const active = id === current
        const on = inUse[id]
        return (
          <button
            key={id}
            type="button"
            aria-current={active}
            onClick={(event) => {
              // On a phone the groups are a row of tabs that can be scrolled.
              event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'center' })
              onSelect(id)
            }}
            className={`flex min-h-[46px] shrink-0 items-center justify-between gap-2 px-4 text-left font-medium focus-visible:-outline-offset-4 md:min-h-[42px] ${
              active ? 'bg-ink text-white focus-visible:outline-white' : 'hover:bg-soft'
            }`}
          >
            {label}
            {on !== undefined && (
              <span className={`text-sm font-normal ${active ? 'text-line' : 'text-mute'}`}>
                {on ? 'On' : 'Off'}
              </span>
            )}
          </button>
        )
      })}
    </nav>
  )
}
