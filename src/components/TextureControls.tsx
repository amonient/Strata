import type { ReactNode } from 'react'
import { SURFACE_RANGES } from '../engine/surfaces.ts'
import type { SurfaceSettings } from '../engine/surfaces.ts'
import { formatMeters } from '../format.ts'
import { SettingsGroup, Switch } from './settings.tsx'
import { SliderField } from './SliderField.tsx'

export interface TextureControlsProps {
  settings: SurfaceSettings
  onChange: (settings: SurfaceSettings) => void
  /** Elevation in metres of the tallest summit. */
  worldHeight: number
  action: ReactNode
}

function describeSnow(snowLine: number, worldHeight: number): string {
  if (snowLine <= 0) return 'Snow everywhere but on rock.'
  if (snowLine >= 1) return 'No snow.'
  return `Snow above ${formatMeters(snowLine * worldHeight)}.`
}

export function TextureControls({ settings, onChange, worldHeight, action }: TextureControlsProps) {
  const update = (patch: Partial<SurfaceSettings>) => onChange({ ...settings, ...patch })

  return (
    <SettingsGroup
      title="Textures"
      lead="Marks where snow, rock and grass go. The terrain stays the same."
      action={action}
    >
      <Switch
        label="Use textures"
        checked={settings.enabled}
        onChange={(enabled) => update({ enabled })}
      />
      {settings.enabled && (
        <>
          <SliderField
            id="param-snow-line"
            label="Snow line"
            value={settings.snowLine}
            min={SURFACE_RANGES.snowLine[0]}
            max={SURFACE_RANGES.snowLine[1]}
            step={0.01}
            unit="%"
            factor={100}
            hint={describeSnow(settings.snowLine, worldHeight)}
            onChange={(snowLine) => update({ snowLine })}
          />
          <SliderField
            id="param-rock-from"
            label="Rock from"
            value={settings.rockFrom}
            min={SURFACE_RANGES.rockFrom[0]}
            max={SURFACE_RANGES.rockFrom[1]}
            step={1}
            unit="°"
            onChange={(rockFrom) => update({ rockFrom })}
          />
          <SliderField
            id="param-scree-from"
            label="Scree from"
            value={settings.screeFrom}
            min={SURFACE_RANGES.screeFrom[0]}
            max={SURFACE_RANGES.screeFrom[1]}
            step={1}
            unit="°"
            hint={
              settings.screeFrom < settings.rockFrom
                ? undefined
                : 'No scree, because rock starts first.'
            }
            onChange={(screeFrom) => update({ screeFrom })}
          />
          <SliderField
            id="param-surface-softness"
            label="Edge softness"
            value={settings.softness}
            min={SURFACE_RANGES.softness[0]}
            max={SURFACE_RANGES.softness[1]}
            step={0.05}
            unit="%"
            factor={100}
            onChange={(softness) => update({ softness })}
          />
        </>
      )}
    </SettingsGroup>
  )
}
