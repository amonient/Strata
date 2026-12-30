import type { ReactNode } from 'react'
import { FOREST_RANGES } from '../engine/forests.ts'
import type { ForestSettings } from '../engine/forests.ts'
import { formatMeters } from '../format.ts'
import { SettingsGroup, Switch } from './settings.tsx'
import { SliderField } from './SliderField.tsx'

export interface ForestControlsProps {
  settings: ForestSettings
  onChange: (settings: ForestSettings) => void
  /** Elevation in metres of the tallest summit. */
  worldHeight: number
  action: ReactNode
}

export function ForestControls({ settings, onChange, worldHeight, action }: ForestControlsProps) {
  const update = (patch: Partial<ForestSettings>) => onChange({ ...settings, ...patch })

  return (
    <SettingsGroup
      title="Forest"
      lead="Marks where trees can grow. The terrain stays the same."
      action={action}
    >
      <Switch
        label="Use forest"
        checked={settings.enabled}
        onChange={(enabled) => update({ enabled })}
      />
      {settings.enabled && (
        <>
          <SliderField
            id="param-forest-cover"
            label="Cover"
            value={settings.cover}
            min={FOREST_RANGES.cover[0]}
            max={FOREST_RANGES.cover[1]}
            step={0.05}
            unit="%"
            factor={100}
            hint="Share of the suitable ground."
            onChange={(cover) => update({ cover })}
          />
          <SliderField
            id="param-forest-max-slope"
            label="Steepest slope"
            value={settings.maxSlope}
            min={FOREST_RANGES.maxSlope[0]}
            max={FOREST_RANGES.maxSlope[1]}
            step={1}
            unit="°"
            onChange={(maxSlope) => update({ maxSlope })}
          />
          <SliderField
            id="param-forest-tree-line"
            label="Tree line"
            value={settings.treeLine}
            min={FOREST_RANGES.treeLine[0]}
            max={FOREST_RANGES.treeLine[1]}
            step={0.01}
            unit="%"
            factor={100}
            hint={
              settings.treeLine >= 1
                ? 'Trees grow up to the summits.'
                : `No trees above ${formatMeters(settings.treeLine * worldHeight)}.`
            }
            onChange={(treeLine) => update({ treeLine })}
          />
          <SliderField
            id="param-forest-piste-clearance"
            label="Space beside runs"
            value={settings.pisteClearance}
            min={FOREST_RANGES.pisteClearance[0]}
            max={FOREST_RANGES.pisteClearance[1]}
            step={1}
            unit="m"
            onChange={(pisteClearance) => update({ pisteClearance })}
          />
        </>
      )}
    </SettingsGroup>
  )
}
