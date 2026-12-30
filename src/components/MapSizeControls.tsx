import { MAX_LOWEST_SUMMIT, MIN_LOWEST_SUMMIT } from '../engine/mountainLayout.ts'
import { getMapSizeMeters, MAX_WORLD_HEIGHT } from '../engine/worldScale.ts'
import { formatMapSize, formatMeters } from '../format.ts'
import type { ShapingParams } from '../presets.ts'
import type { StandardResolution } from '../types/terrain.ts'
import { MoreSettings, SettingsGroup } from './settings.tsx'
import { SliderField } from './SliderField.tsx'

const RESOLUTIONS: readonly StandardResolution[] = [513, 1025, 2049, 4097]
const SMALL_RESOLUTIONS: readonly StandardResolution[] = [33, 65, 129, 257]
const SPEEDS: Partial<Record<StandardResolution, string>> = {
  513: 'Fastest',
  1025: 'Fast',
  2049: 'Slower',
  4097: 'Slowest',
}

export interface MapSizeControlsProps {
  resolution: StandardResolution
  onResolutionChange: (resolution: StandardResolution) => void
  shaping: ShapingParams
  update: (patch: Partial<ShapingParams>) => void
}

export function MapSizeControls({
  resolution,
  onResolutionChange,
  shaping,
  update,
}: MapSizeControlsProps) {
  const choices = (label: string, resolutions: readonly StandardResolution[]) => (
    <div
      role="group"
      aria-label={label}
      className="mt-1.5 mb-2.5 overflow-hidden rounded border border-edge"
    >
      {resolutions.map((option) => {
        const active = option === resolution
        const detail = active ? 'text-line' : 'text-mute'
        return (
          <button
            key={option}
            type="button"
            aria-pressed={active}
            onClick={() => onResolutionChange(option)}
            className={`grid min-h-[42px] w-full grid-cols-[64px_1fr_auto] items-center px-3 text-left font-medium not-first:border-t not-first:border-line focus-visible:-outline-offset-4 ${
              active ? 'bg-ink text-white focus-visible:outline-white' : 'hover:bg-soft'
            }`}
          >
            {formatMapSize(getMapSizeMeters(option))}
            <span className={`text-[15px] font-normal ${detail}`}>
              {option} × {option}
            </span>
            <span className={`text-[15px] font-normal ${detail}`}>{SPEEDS[option]}</span>
          </button>
        )
      })}
    </div>
  )

  return (
    <SettingsGroup title="Map size" lead="Larger maps have more samples and take longer to make.">
      {choices('Map size', RESOLUTIONS)}
      <SliderField
        id="param-world-height"
        label="Tallest summit"
        value={shaping.worldHeight}
        min={100}
        max={MAX_WORLD_HEIGHT}
        step={50}
        unit="m"
        onChange={(worldHeight) => update({ worldHeight })}
      />
      {shaping.mountainSize > 0 && (
        <SliderField
          id="param-lowest-summit"
          label="Lowest summit"
          value={shaping.lowestSummit}
          min={MIN_LOWEST_SUMMIT}
          max={MAX_LOWEST_SUMMIT}
          step={0.01}
          unit="%"
          factor={100}
          hint={`${formatMeters(shaping.worldHeight * shaping.lowestSummit)}. The other summits lie between this and the tallest.`}
          onChange={(lowestSummit) => update({ lowestSummit })}
        />
      )}
      <MoreSettings title="Small test maps">
        {choices('Small test maps', SMALL_RESOLUTIONS)}
      </MoreSettings>
    </SettingsGroup>
  )
}
