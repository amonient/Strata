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
import type { SkiHubKind, SkiHubMode } from '../types/terrain.ts'
import { SegmentedControl } from './SegmentedControl.tsx'
import type { SegmentedOption } from './SegmentedControl.tsx'
import { SliderField } from './SliderField.tsx'

export interface SkiSlopesControlsProps {
  shaping: ShapingParams
  update: (patch: Partial<ShapingParams>) => void
  /** Whether the centre terrain is selected; manual hubs belong to it. */
  isCentre: boolean
  hubPlacementMode: SkiHubKind | null
  onHubPlacementModeChange: (mode: SkiHubKind | null) => void
  onUndoManualHub: () => void
  onClearManualHubs: () => void
}

const HUB_MODE_OPTIONS: readonly SegmentedOption<SkiHubMode>[] = [
  { value: 'auto', label: 'Auto', hint: 'Terrain picks' },
  { value: 'hybrid', label: 'Hybrid', hint: 'Manual + auto' },
  { value: 'manual', label: 'Manual', hint: 'Your hubs only' },
]

const RUN_COUNTS = [
  { difficulty: 'easy', key: 'skiEasyRuns', id: 'param-ski-easy-runs', label: 'Easy Runs' },
  {
    difficulty: 'intermediate',
    key: 'skiIntermediateRuns',
    id: 'param-ski-intermediate-runs',
    label: 'Intermediate Runs',
  },
  { difficulty: 'hard', key: 'skiHardRuns', id: 'param-ski-hard-runs', label: 'Hard Runs' },
] as const

interface LimitSetting {
  key: Exclude<keyof typeof SKI_RANGES, (typeof RUN_COUNTS)[number]['key']>
  id: string
  label: string
  step: number
  format: (value: number) => string
  hint: string
}

const PISTE_WIDTH: LimitSetting = {
  key: 'skiRunWidth',
  id: 'param-ski-run-width',
  label: 'Piste Width',
  step: 1,
  format: formatMeters,
  hint: 'Edge to edge.',
}

const ADVANCED_LIMITS: readonly LimitSetting[] = [
  {
    key: 'skiMinTurnRadius',
    id: 'param-ski-min-turn-radius',
    label: 'Minimum Turn Radius',
    step: 5,
    format: formatMeters,
    hint: 'Never less than half the piste width plus 5 m.',
  },
  {
    key: 'skiMinGap',
    id: 'param-ski-min-gap',
    label: 'Gap Between Pistes',
    step: 5,
    format: formatMeters,
    hint: 'Edge to edge, except where runs meet at a shared hub.',
  },
  {
    key: 'skiMaxSideTilt',
    id: 'param-ski-max-side-tilt',
    label: 'Maximum Side Tilt',
    step: 0.5,
    format: (value) => `${value}°`,
    hint: 'Slope from one piste edge to the other.',
  },
  {
    key: 'skiMaxCutFill',
    id: 'param-ski-max-cut-fill',
    label: 'Maximum Cut or Fill',
    step: 1,
    format: formatMeters,
    hint: 'Most the ground may be lowered or raised.',
  },
  {
    key: 'skiMaxStep',
    id: 'param-ski-max-step',
    label: 'Maximum Added Step',
    step: 0.1,
    format: (value) => `${value.toFixed(1)} m`,
    hint: 'Between touching pixels. Lower blends more softly; higher fits more runs but shows harder edges.',
  },
  {
    key: 'skiSteepStep',
    id: 'param-ski-steep-step',
    label: 'Added Step on Steep Ground',
    step: 0.1,
    format: (value) => `${value.toFixed(1)} m`,
    hint: `Only where the ground already steps more than ${STEEP_GROUND_STEP} m between pixels. Never less than Maximum Added Step.`,
  },
]

function hubModeHint(mode: SkiHubMode): string {
  if (mode === 'auto') {
    return 'Picks top hubs on high ground and bottom hubs in the valleys.'
  }
  if (mode === 'hybrid') {
    return 'Uses your manual hubs first, then adds automatic ones.'
  }
  return 'Uses only your hubs. Place at least one top and one bottom hub.'
}

function SkiGroup({
  title,
  note,
  children,
}: {
  title: string
  note?: ReactNode
  children: ReactNode
}) {
  return (
    <div role="group" aria-label={title} className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h4 className="text-xs font-semibold tracking-wider text-stone-300 uppercase">{title}</h4>
        {note !== undefined && (
          <span className="font-mono text-xs text-emerald-300 tabular-nums">{note}</span>
        )}
      </div>
      {children}
    </div>
  )
}

function SkiCheckbox({
  label,
  hint,
  checked,
  disabled = false,
  onChange,
  ariaLabel = label,
}: {
  label: string
  hint: string
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
  ariaLabel?: string
}) {
  return (
    <div>
      <label
        className={`inline-flex items-center gap-2 text-xs font-medium text-stone-200 ${
          disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
        }`}
      >
        <input
          type="checkbox"
          aria-label={ariaLabel}
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
          className="h-3.5 w-3.5 cursor-pointer accent-emerald-400 disabled:cursor-not-allowed"
        />
        {label}
      </label>
      <p className="mt-1 text-[11px] leading-4 text-stone-500">{hint}</p>
    </div>
  )
}

export function SkiSlopesControls({
  shaping,
  update,
  isCentre,
  hubPlacementMode,
  onHubPlacementModeChange,
  onUndoManualHub,
  onClearManualHubs,
}: SkiSlopesControlsProps) {
  const enabled = shaping.skiSlopesEnabled
  const runCount = countRequestedRuns(shaping)
  const manualTopCount = shaping.skiManualHubs.filter((hub) => hub.kind === 'top').length
  const manualBottomCount = shaping.skiManualHubs.length - manualTopCount
  const manualHubCount = shaping.skiManualHubs.length
  const canEditHubs = enabled && isCentre && shaping.skiHubMode !== 'auto'
  let placementHint =
    'Use Place Top Hub or Place Bottom Hub, then click the 2D preview.'
  if (!enabled) {
    placementHint = 'Enable Ski Slopes to edit hub placement.'
  } else if (!isCentre) {
    placementHint =
      'Manual hubs belong to the centre terrain. Neighbours always pick their own.'
  } else if (shaping.skiHubMode === 'auto') {
    placementHint = 'Switch Hub Mode to Hybrid or Manual to place custom hubs.'
  } else if (hubPlacementMode !== null) {
    placementHint = `Click the 2D preview to place a ${
      hubPlacementMode === 'top' ? 'Top' : 'Bottom'
    } Lift Hub. Click the button again to stop.`
  } else if (shaping.skiHubMode === 'manual' &&
    (manualTopCount === 0 || manualBottomCount === 0)
  ) {
    placementHint = 'Place at least one top and one bottom hub to generate runs.'
  }
  const skiModeOptions = HUB_MODE_OPTIONS.map((option) => ({
    ...option,
    disabled: !enabled,
  }))
  const placementButtonClass = (active: boolean) =>
    `rounded-lg border px-2.5 py-1.5 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-40 ${
      active
        ? 'border-emerald-400 bg-emerald-400/15 text-emerald-200'
        : 'border-stone-700 bg-stone-900 text-stone-200 hover:border-stone-600 hover:bg-stone-800'
    }`
  const limitSlider = ({ key, id, label, step, format, hint }: LimitSetting) => (
    <SliderField
      key={key}
      id={id}
      label={label}
      value={shaping[key]}
      min={SKI_RANGES[key][0]}
      max={SKI_RANGES[key][1]}
      step={step}
      formatValue={format}
      disabled={!enabled}
      hint={hint}
      onChange={(value) => update({ [key]: value })}
    />
  )

  return (
    <div className="rounded-xl border border-stone-800 bg-stone-950/50 p-4 sm:col-span-2">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-sm font-medium text-stone-200">Ski Slopes</h3>
          <p className="mt-0.5 text-xs leading-5 text-stone-500">
            Optional. Grades ski runs from high ground down to the valleys.
          </p>
        </div>
        <label className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:border-stone-600">
          <input
            type="checkbox"
            aria-label="Enable ski slopes"
            checked={shaping.skiSlopesEnabled}
            onChange={(event) => update({ skiSlopesEnabled: event.target.checked })}
            className="h-3.5 w-3.5 cursor-pointer accent-emerald-400"
          />
          Enable
        </label>
      </div>

      <div className="mt-4 space-y-5">
        <SkiGroup
          title="Runs"
          note={
            <span data-testid="ski-layout-readout" aria-live="polite">
              {runCount} of up to {MAX_TOTAL_RUNS} runs
            </span>
          }
        >
          <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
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
                disabled={!enabled}
                hint={`About ${SKI_GRADIENTS[difficulty].target}°, never above ${SKI_GRADIENTS[difficulty].max}°.`}
                onChange={(value) => {
                  const others = runCount - shaping[key]
                  const most = MAX_TOTAL_RUNS - others
                  update({ [key]: Math.min(most, Math.max(others === 0 ? 1 : 0, value)) })
                }}
              />
            ))}
            {limitSlider(PISTE_WIDTH)}
          </div>
        </SkiGroup>

        <SkiGroup title="Steep ground">
          <div className="space-y-3 rounded-lg border border-stone-800 bg-stone-900/40 p-3">
            <SkiCheckbox
              label="Soften mountains for skiing"
              hint="Lowers and widens mountains that are too steep to ski, and keeps their summits and ridges in place. Changes the terrain, also while ski slopes are off."
              checked={shaping.softenMountains}
              onChange={(softenMountains) => update({ softenMountains })}
            />
            <SkiCheckbox
              label="Narrow pistes where needed"
              hint={`Where the full width does not fit, a piste narrows smoothly to no less than ${formatMeters(MIN_NARROW_WIDTH)}, then widens again.`}
              checked={shaping.skiNarrowRuns}
              disabled={!enabled}
              onChange={(skiNarrowRuns) => update({ skiNarrowRuns })}
            />
          </div>
        </SkiGroup>

        <SkiGroup title="Lift hubs">
          <div>
            <div className="mb-1.5 flex items-baseline justify-between gap-3">
              <span className="text-sm font-medium text-stone-200">Hub Mode</span>
              <span className="text-[11px] text-stone-500">
                {shaping.skiHubMode === 'auto'
                  ? 'Automatic hubs'
                  : shaping.skiHubMode === 'hybrid'
                    ? 'Manual + automatic fill'
                    : 'Manual hubs only'}
              </span>
            </div>
            <div className={enabled ? '' : 'opacity-50'}>
              <SegmentedControl
                ariaLabel="Ski hub mode"
                value={shaping.skiHubMode}
                options={skiModeOptions}
                onChange={(value) => update({ skiHubMode: value })}
              />
            </div>
            <p className="mt-1.5 text-[11px] leading-4 text-stone-500">
              {hubModeHint(shaping.skiHubMode)}
            </p>
          </div>

          <div className="rounded-lg border border-stone-800 bg-stone-900/40 p-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h4 className="text-xs font-semibold tracking-wider text-stone-300 uppercase">
                  Manual Lift Hubs
                </h4>
                <p className="mt-0.5 text-[11px] text-stone-500">
                  {manualTopCount} top · {manualBottomCount} bottom placed
                  {manualHubCount > 0 ? ` (${manualHubCount} total)` : ''}
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  aria-pressed={hubPlacementMode === 'top'}
                  disabled={!canEditHubs}
                  onClick={() =>
                    onHubPlacementModeChange(hubPlacementMode === 'top' ? null : 'top')
                  }
                  className={placementButtonClass(hubPlacementMode === 'top')}
                >
                  ▲ Place Top Hub
                </button>
                <button
                  type="button"
                  aria-pressed={hubPlacementMode === 'bottom'}
                  disabled={!canEditHubs}
                  onClick={() =>
                    onHubPlacementModeChange(hubPlacementMode === 'bottom' ? null : 'bottom')
                  }
                  className={placementButtonClass(hubPlacementMode === 'bottom')}
                >
                  ● Place Bottom Hub
                </button>
                <button
                  type="button"
                  disabled={!canEditHubs || manualHubCount === 0}
                  onClick={onUndoManualHub}
                  className={placementButtonClass(false)}
                >
                  Undo Hub
                </button>
                <button
                  type="button"
                  disabled={!canEditHubs || manualHubCount === 0}
                  onClick={onClearManualHubs}
                  className={placementButtonClass(false)}
                >
                  Clear Manual Hubs
                </button>
              </div>
            </div>
            <p className="mt-2 text-[11px] leading-4 text-stone-500">{placementHint}</p>
          </div>
        </SkiGroup>

        <SkiGroup title="Preview">
          <div className="rounded-lg border border-stone-800 bg-stone-900/40 p-3">
            <SkiCheckbox
              label="Show 2D Overlay"
              ariaLabel="Show ski overlay"
              hint="Preview-only. Colors the runs by difficulty and marks the lift hubs. The RAW file holds heights only."
              checked={shaping.skiShowOverlay}
              disabled={!enabled}
              onChange={(skiShowOverlay) => update({ skiShowOverlay })}
            />
          </div>
        </SkiGroup>

        <details className="group rounded-lg border border-stone-800 bg-stone-900/40 p-3">
          <summary className="cursor-pointer text-xs font-semibold tracking-wider text-stone-300 uppercase focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-400">
            Advanced
          </summary>
          <p className="mt-2 text-[11px] leading-4 text-stone-500">
            Limits every run must keep. Stricter values give fewer runs.
          </p>
          <div className="mt-3 grid gap-x-6 gap-y-4 sm:grid-cols-2">
            {ADVANCED_LIMITS.map(limitSlider)}
          </div>
        </details>
      </div>
    </div>
  )
}
