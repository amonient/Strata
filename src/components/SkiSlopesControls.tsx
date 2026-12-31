import type { ReactNode } from 'react'
import { countRequestedRuns } from '../engine/generateSkiSlopes.ts'
import { SKI_OVERLAY_COLORS } from '../engine/skiOverlay.ts'
import {
  MAX_TOTAL_RUNS,
  MIN_NARROW_WIDTH,
  SKI_GRADIENTS,
  SKI_RANGES,
  STEEP_GROUND_STEP,
} from '../engine/skiRules.ts'
import { formatMeters } from '../format.ts'
import type { ShapingParams } from '../presets.ts'
import type { SkiSummary } from '../skiSummary.ts'
import type { SkiHubKind, SkiHubMode } from '../types/terrain.ts'
import { SegmentedControl } from './SegmentedControl.tsx'
import type { SegmentedOption } from './SegmentedControl.tsx'
import {
  Divided,
  LINK_BUTTON,
  MAIN_BUTTON,
  MoreSettings,
  PLAIN_BUTTON,
  SettingsGroup,
  Switch,
} from './settings.tsx'
import { SliderField } from './SliderField.tsx'

export interface SkiSlopesControlsProps {
  shaping: ShapingParams
  update: (patch: Partial<ShapingParams>) => void
  /** Whether the centre terrain is selected; manual hubs belong to it. */
  isCentre: boolean
  /** Which runs the terrain on display has, or null while it has none. */
  summary: SkiSummary | null
  hubPlacementMode: SkiHubKind | null
  onHubPlacementModeChange: (mode: SkiHubKind | null) => void
  onUndoManualHub: () => void
  onClearManualHubs: () => void
  action: ReactNode
}

const HUB_MODE_OPTIONS: readonly SegmentedOption<SkiHubMode>[] = [
  { value: 'auto', label: 'Automatic' },
  { value: 'hybrid', label: 'Both' },
  { value: 'manual', label: 'Only mine' },
]
const HUB_MODE_HINTS: Record<SkiHubMode, string> = {
  auto: 'Strata picks high ground and valleys.',
  hybrid: 'Uses your hubs first, then adds automatic ones.',
  manual: 'Needs at least one top and one bottom hub.',
}

const RUN_COUNTS = [
  { difficulty: 'easy', key: 'skiEasyRuns', id: 'param-ski-easy-runs', label: 'Easy' },
  {
    difficulty: 'intermediate',
    key: 'skiIntermediateRuns',
    id: 'param-ski-intermediate-runs',
    label: 'Intermediate',
  },
  { difficulty: 'hard', key: 'skiHardRuns', id: 'param-ski-hard-runs', label: 'Hard' },
] as const

interface LimitSetting {
  key: Exclude<keyof typeof SKI_RANGES, (typeof RUN_COUNTS)[number]['key']>
  id: string
  label: string
  step: number
  unit: string
  hint?: string
}

const RUN_WIDTH: LimitSetting = {
  key: 'skiRunWidth',
  id: 'param-ski-run-width',
  label: 'Run width',
  step: 1,
  unit: 'm',
}

const ADVANCED_LIMITS: readonly LimitSetting[] = [
  {
    key: 'skiMinTurnRadius',
    id: 'param-ski-min-turn-radius',
    label: 'Tightest turn',
    step: 5,
    unit: 'm',
    hint: 'Radius. Never less than half the run width plus 5 m.',
  },
  {
    key: 'skiMinGap',
    id: 'param-ski-min-gap',
    label: 'Gap between runs',
    step: 5,
    unit: 'm',
    hint: 'Edge to edge, except at a shared hub.',
  },
  {
    key: 'skiMaxSideTilt',
    id: 'param-ski-max-side-tilt',
    label: 'Side tilt',
    step: 0.5,
    unit: '°',
    hint: 'Slope from one edge of a run to the other.',
  },
  {
    key: 'skiMaxCutFill',
    id: 'param-ski-max-cut-fill',
    label: 'Dig or fill',
    step: 1,
    unit: 'm',
    hint: 'Most the ground may be lowered or raised.',
  },
  {
    key: 'skiMaxStep',
    id: 'param-ski-max-step',
    label: 'Largest step',
    step: 0.1,
    unit: 'm',
    hint: 'Added between touching samples. Higher fits more runs but shows harder edges.',
  },
  {
    key: 'skiSteepStep',
    id: 'param-ski-steep-step',
    label: 'Step on steep ground',
    step: 0.1,
    unit: 'm',
    hint: `Where the ground already steps more than ${STEEP_GROUND_STEP} m. Never less than Largest step.`,
  },
]

export function SkiSlopesControls({
  shaping,
  update,
  isCentre,
  summary,
  hubPlacementMode,
  onHubPlacementModeChange,
  onUndoManualHub,
  onClearManualHubs,
  action,
}: SkiSlopesControlsProps) {
  const enabled = shaping.skiSlopesEnabled
  const runCount = countRequestedRuns(shaping)
  const topHubs = shaping.skiManualHubs.filter((hub) => hub.kind === 'top').length
  const bottomHubs = shaping.skiManualHubs.length - topHubs

  const limitSlider = ({ key, ...setting }: LimitSetting) => (
    <SliderField
      key={key}
      {...setting}
      value={shaping[key]}
      min={SKI_RANGES[key][0]}
      max={SKI_RANGES[key][1]}
      onChange={(value) => update({ [key]: value })}
    />
  )
  const placeButton = (kind: SkiHubKind, label: string) => {
    const active = hubPlacementMode === kind
    return (
      <button
        type="button"
        aria-pressed={active}
        onClick={() => onHubPlacementModeChange(active ? null : kind)}
        className={`flex-1 px-2! ${active ? MAIN_BUTTON : PLAIN_BUTTON}`}
      >
        {label}
      </button>
    )
  }

  return (
    <SettingsGroup title="Ski runs" lead="Adds graded runs between lift hubs." action={action}>
      <Switch
        label="Use ski runs"
        checked={enabled}
        onChange={(skiSlopesEnabled) => update({ skiSlopesEnabled })}
      />

      {enabled && summary !== null && summary.headline !== null && (
        <div data-testid="ski-missing-runs" className="mb-2 rounded bg-soft px-3 py-2.5 text-[15px]">
          <p className="font-medium text-warn">{summary.headline}</p>
          <ul className="list-disc pl-4">
            {summary.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
          {summary.tip !== null && <p className="mt-1">{summary.tip}</p>}
        </div>
      )}

      {enabled && (
        <>
          {RUN_COUNTS.map(({ difficulty, key, id, label }) => (
            <SliderField
              key={key}
              id={id}
              label={label}
              color={SKI_OVERLAY_COLORS[difficulty]}
              value={shaping[key]}
              min={SKI_RANGES[key][0]}
              max={SKI_RANGES[key][1]}
              step={1}
              hint={`About ${SKI_GRADIENTS[difficulty].target}°, never above ${SKI_GRADIENTS[difficulty].max}°.`}
              onChange={(value) => {
                const others = runCount - shaping[key]
                const most = MAX_TOTAL_RUNS - others
                update({ [key]: Math.min(most, Math.max(others === 0 ? 1 : 0, value)) })
              }}
            />
          ))}
          <p data-testid="ski-layout-readout" aria-live="polite" className="text-[15px] text-mute">
            {runCount} of at most {MAX_TOTAL_RUNS} runs
          </p>
          {limitSlider(RUN_WIDTH)}
        </>
      )}

      <Divided>
        <Switch
          label="Soften mountains for skiing"
          hint="Lowers and widens mountains that are too steep. Also works without ski runs."
          checked={shaping.softenMountains}
          onChange={(softenMountains) => update({ softenMountains })}
        />
        {enabled && (
          <>
            <Switch
              label="Narrow runs where needed"
              hint={`Down to ${formatMeters(MIN_NARROW_WIDTH)} where the full width does not fit.`}
              checked={shaping.skiNarrowRuns}
              onChange={(skiNarrowRuns) => update({ skiNarrowRuns })}
            />
            <Switch
              label="Show runs on the terrain"
              checked={shaping.skiShowOverlay}
              onChange={(skiShowOverlay) => update({ skiShowOverlay })}
            />
          </>
        )}
      </Divided>

      {enabled && (
        <>
          <Divided>
            <h3 className="py-1.5 font-semibold">Lift hubs</h3>
            <SegmentedControl
              ariaLabel="Lift hubs"
              value={shaping.skiHubMode}
              options={HUB_MODE_OPTIONS}
              onChange={(skiHubMode) => update({ skiHubMode })}
            />
            <p className="mt-1.5 text-[15px] text-mute">{HUB_MODE_HINTS[shaping.skiHubMode]}</p>
            {shaping.skiHubMode !== 'auto' &&
              (isCentre ? (
                <>
                  <div className="mt-2 flex gap-2">
                    {placeButton('top', 'Add top hub')}
                    {placeButton('bottom', 'Add bottom hub')}
                  </div>
                  <p className="mt-1.5 text-[15px] text-mute" aria-live="polite">
                    {hubPlacementMode !== null
                      ? 'Click the map to place it.'
                      : `You placed ${topHubs} top and ${bottomHubs} bottom.`}
                  </p>
                  {shaping.skiManualHubs.length > 0 && (
                    <div className="flex gap-4">
                      <button type="button" onClick={onUndoManualHub} className={LINK_BUTTON}>
                        Remove last
                      </button>
                      <button type="button" onClick={onClearManualHubs} className={LINK_BUTTON}>
                        Remove all
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <p className="mt-1.5 text-[15px] text-mute">
                  Your hubs belong to the centre terrain. Neighbours pick their own.
                </p>
              ))}
          </Divided>
          <MoreSettings>
            <p className="text-[15px] text-mute">
              Limits every run must keep. Stricter values give fewer runs.
            </p>
            {ADVANCED_LIMITS.map(limitSlider)}
          </MoreSettings>
        </>
      )}
    </SettingsGroup>
  )
}
