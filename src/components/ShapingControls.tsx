import type { ReactNode } from 'react'
import type { ShapingParams } from '../presets.ts'
import { Divided, MoreSettings, SettingsGroup, Switch } from './settings.tsx'
import { SliderField } from './SliderField.tsx'
import type { SliderFieldProps } from './SliderField.tsx'

type NumericKey = {
  [Key in keyof ShapingParams]: ShapingParams[Key] extends number ? Key : never
}[keyof ShapingParams]

interface Setting extends Omit<SliderFieldProps, 'value' | 'onChange'> {
  key: NumericKey
}

const PERCENT = { step: 0.01, unit: '%', factor: 100 }
/** Erosion passes when rockslides are switched on. */
const FIRST_EROSION = 8

const MOUNTAINS: readonly Setting[] = [
  { key: 'scale', id: 'param-scale', label: 'Ridge density', min: 1, max: 8, step: 0.1 },
  { key: 'ridgeSharpness', id: 'param-ridge-sharpness', label: 'Sharpness', min: 0, max: 1, ...PERCENT },
  { key: 'valleyFloor', id: 'param-valley-floor', label: 'Raise valleys', min: 0, max: 0.5, ...PERCENT },
]
const MOUNTAIN_SIZE: Setting = {
  key: 'mountainSize',
  id: 'param-mountain-size',
  label: 'Distance between summits',
  min: 2000,
  max: 8000,
  step: 100,
  unit: 'm',
}
const MOUNTAINS_MORE: readonly Setting[] = [
  { key: 'octaves', id: 'param-octaves', label: 'Detail', min: 1, max: 8, step: 1, hint: 'Layers of smaller and smaller ridges.' },
  { key: 'warpStrength', id: 'param-warp-strength', label: 'Bend ridges', min: 0, max: 0.6, ...PERCENT },
  { key: 'warpScale', id: 'param-warp-scale', label: 'Bend density', min: 0.5, max: 6, step: 0.1 },
]
const CLIFFS: readonly Setting[] = [
  { key: 'cliffSteepness', id: 'param-cliff-steepness', label: 'Steepness', min: 0, max: 1, ...PERCENT },
  { key: 'breakOffStrength', id: 'param-break-off-strength', label: 'Broken rock', min: 0, max: 1, ...PERCENT, hint: 'Splits ridges into blocks with gaps between them.' },
  { key: 'breakOffScale', id: 'param-break-off-scale', label: 'Break density', min: 0.5, max: 16, step: 0.1 },
]
const TERRACES: readonly Setting[] = [
  { key: 'terraceSteps', id: 'param-terrace-steps', label: 'Steps', min: 2, max: 16, step: 1 },
  { key: 'terraceStrength', id: 'param-terrace-strength', label: 'Strength', min: 0, max: 1, ...PERCENT },
]
const COAST: readonly Setting[] = [
  { key: 'islandRadius', id: 'param-island-radius', label: 'Island size', min: 0.1, max: 1, ...PERCENT },
  { key: 'coastDetail', id: 'param-coast-detail', label: 'Coves and headlands', min: 0, max: 1, ...PERCENT },
  { key: 'coastJaggedness', id: 'param-coast-jaggedness', label: 'Jaggedness', min: 0, max: 1, ...PERCENT },
  { key: 'coastalShelfWidth', id: 'param-coastal-shelf-width', label: 'Shore width', min: 0, max: 0.5, ...PERCENT, hint: '0 makes the coast a sheer cliff.' },
]
const COAST_MORE: readonly Setting[] = [
  { key: 'islandBorderHeight', id: 'param-island-border-height', label: 'Height around island', min: 0, max: 1, ...PERCENT },
  { key: 'islandFalloff', id: 'param-island-falloff', label: 'Shore curve', min: 0.1, max: 5, step: 0.1 },
  { key: 'islandNoiseWarp', id: 'param-island-noise-warp', label: 'Bend shoreline', min: 0, max: 0.5, ...PERCENT },
]
const RAIN: readonly Setting[] = [
  { key: 'rainStrength', id: 'param-rain-strength', label: 'Strength', min: 0.05, max: 1, ...PERCENT, hint: 'Peaks wear down a little too, so the tallest summit can end up lower than set.' },
]
const RAIN_MORE: readonly Setting[] = [
  { key: 'rainUnevenness', id: 'param-rain-unevenness', label: 'Unevenness', min: 0, max: 1, ...PERCENT, step: 0.05, hint: 'Hard rock keeps some slopes smooth while others are cut deeply.' },
]
const EROSION: readonly Setting[] = [
  { key: 'erosionIterations', id: 'param-erosion-iterations', label: 'Amount', min: 1, max: 40, step: 1 },
  { key: 'erosionStrength', id: 'param-erosion-strength', label: 'Strength', min: 0, max: 1, ...PERCENT },
]
const EROSION_MORE: readonly Setting[] = [
  { key: 'erosionTalus', id: 'param-erosion-talus', label: 'Slope that holds', min: 0.0005, max: 0.02, step: 0.0005, factor: 1000, hint: 'Rock slides only where the ground is steeper than this.' },
]

export interface ShapingControlsProps {
  shaping: ShapingParams
  update: (patch: Partial<ShapingParams>) => void
  /** Button that goes back to the preset, when there is something to undo. */
  action: ReactNode
}

function Sliders({
  settings,
  shaping,
  update,
}: { settings: readonly Setting[] } & Omit<ShapingControlsProps, 'action'>) {
  return settings.map(({ key, ...setting }) => (
    <SliderField
      key={key}
      {...setting}
      value={shaping[key]}
      onChange={(value) => update({ [key]: value })}
    />
  ))
}

export function MountainControls({ shaping, update, action }: ShapingControlsProps) {
  const settings = shaping.mountainSize > 0 ? [MOUNTAIN_SIZE, ...MOUNTAINS] : MOUNTAINS
  return (
    <SettingsGroup title="Mountains" action={action}>
      <Sliders settings={settings} shaping={shaping} update={update} />
      <MoreSettings>
        <Sliders settings={MOUNTAINS_MORE} shaping={shaping} update={update} />
      </MoreSettings>
    </SettingsGroup>
  )
}

export function CliffControls({ shaping, update, action }: ShapingControlsProps) {
  return (
    <SettingsGroup title="Cliffs" action={action}>
      <Sliders settings={CLIFFS} shaping={shaping} update={update} />
      <Divided>
        <Switch
          label="Terraces"
          checked={shaping.terraceEnabled}
          onChange={(terraceEnabled) => update({ terraceEnabled })}
        />
        {shaping.terraceEnabled && (
          <Sliders settings={TERRACES} shaping={shaping} update={update} />
        )}
      </Divided>
    </SettingsGroup>
  )
}

export function CoastControls({ shaping, update, action }: ShapingControlsProps) {
  return (
    <SettingsGroup
      title="Coast"
      lead="Surrounds the mountains with flat land or water."
      action={action}
    >
      <Switch
        label="Use coast"
        checked={shaping.islandMode}
        onChange={(islandMode) => update({ islandMode })}
      />
      {shaping.islandMode && (
        <>
          <Sliders settings={COAST} shaping={shaping} update={update} />
          <MoreSettings>
            <Sliders settings={COAST_MORE} shaping={shaping} update={update} />
          </MoreSettings>
        </>
      )}
    </SettingsGroup>
  )
}

export function ErosionControls({ shaping, update, action }: ShapingControlsProps) {
  const rockslides = shaping.erosionIterations > 0
  return (
    <SettingsGroup
      title="Erosion"
      lead="Wears the mountains down with rain and sliding rock."
      action={action}
    >
      <Switch
        label="Rain"
        hint="Carves gullies and leaves sediment below them."
        checked={shaping.rainEnabled}
        onChange={(rainEnabled) => update({ rainEnabled })}
      />
      {shaping.rainEnabled && (
        <>
          <Sliders settings={RAIN} shaping={shaping} update={update} />
          <MoreSettings>
            <Sliders settings={RAIN_MORE} shaping={shaping} update={update} />
          </MoreSettings>
        </>
      )}
      <Divided>
        <Switch
          label="Rockslides"
          hint="Lets loose rock slide down steep slopes."
          checked={rockslides}
          onChange={(on) => update({ erosionIterations: on ? FIRST_EROSION : 0 })}
        />
        {rockslides && (
          <>
            <Sliders settings={EROSION} shaping={shaping} update={update} />
            <MoreSettings>
              <Sliders settings={EROSION_MORE} shaping={shaping} update={update} />
            </MoreSettings>
          </>
        )}
      </Divided>
    </SettingsGroup>
  )
}

export function EdgeControls({ shaping, update, action }: ShapingControlsProps) {
  const target = shaping.islandMode ? 'height around the island' : 'valley height'
  return (
    <SettingsGroup
      title="Edges"
      lead="Levels the outer edge so this terrain meets flat land."
      action={action}
    >
      <SliderField
        id="param-edge-flatten"
        label="Flatten edges"
        value={shaping.edgeFlatten}
        min={0}
        max={1}
        {...PERCENT}
        hint={`Blends the outer 15% toward the ${target}. Neighbouring terrains fit together without this.`}
        onChange={(edgeFlatten) => update({ edgeFlatten })}
      />
    </SettingsGroup>
  )
}
