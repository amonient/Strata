import type { ReactNode } from 'react'
import { MIN_WATER_MAP_SIZE, WATER_RANGES } from '../engine/water.ts'
import type { ShapingParams } from '../presets.ts'
import type { WaterData } from '../types/terrain.ts'
import { SettingsGroup, Switch } from './settings.tsx'
import { SliderField } from './SliderField.tsx'

export interface WaterControlsProps {
  shaping: ShapingParams
  update: (patch: Partial<ShapingParams>) => void
  action: ReactNode
  /** Edge length of the map in metres. */
  mapSize: number
  /** Water of the terrain on display, or null while it is being made. */
  water: WaterData | null
}

const count = (number: number, one: string, many: string) =>
  `${number} ${number === 1 ? one : many}`

export function WaterControls({ shaping, update, action, mapSize, water }: WaterControlsProps) {
  return (
    <SettingsGroup
      title="Rivers and lakes"
      lead="Fills hollows with lakes and cuts shallow river beds. Ski runs and forests keep clear of them."
      action={action}
    >
      <Switch
        label="Use water"
        hint={
          shaping.islandMode
            ? 'Rivers end in a lake or the sea.'
            : 'Rivers end in a lake before they reach a neighbouring terrain.'
        }
        checked={shaping.waterEnabled}
        onChange={(waterEnabled) => update({ waterEnabled })}
      />
      {shaping.waterEnabled && (
        <>
          {mapSize < MIN_WATER_MAP_SIZE ? (
            <p className="py-1 text-[15px] text-warn">This map is too small for rivers and lakes.</p>
          ) : (
            water !== null && (
              <p data-testid="water-readout" className="py-1 text-[15px] text-mute">
                {count(water.rivers.length, 'river', 'rivers')} and{' '}
                {count(water.lakes.length, 'lake', 'lakes')} on this terrain.
              </p>
            )
          )}
          <SliderField
            id="param-water-rivers"
            label="Rivers"
            value={shaping.waterRivers}
            min={WATER_RANGES.waterRivers[0]}
            max={WATER_RANGES.waterRivers[1]}
            step={0.05}
            unit="%"
            factor={100}
            hint="More adds smaller streams, higher up."
            onChange={(waterRivers) => update({ waterRivers })}
          />
          <SliderField
            id="param-water-lakes"
            label="Lakes"
            value={shaping.waterLakes}
            min={WATER_RANGES.waterLakes[0]}
            max={WATER_RANGES.waterLakes[1]}
            step={0.05}
            unit="%"
            factor={100}
            hint="More fills smaller hollows and lets lakes grow larger."
            onChange={(waterLakes) => update({ waterLakes })}
          />
          <SliderField
            id="param-water-river-width"
            label="River width"
            value={shaping.waterRiverWidth}
            min={WATER_RANGES.waterRiverWidth[0]}
            max={WATER_RANGES.waterRiverWidth[1]}
            step={0.05}
            unit="%"
            factor={100}
            onChange={(waterRiverWidth) => update({ waterRiverWidth })}
          />
        </>
      )}
    </SettingsGroup>
  )
}
