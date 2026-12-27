import { estimateSkiCounts } from '../engine/generateSkiSlopes.ts'
import type { ShapingParams } from '../presets.ts'
import type { SkiHubKind, SkiHubMode } from '../types/terrain.ts'
import { SegmentedControl } from './SegmentedControl.tsx'
import type { SegmentedOption } from './SegmentedControl.tsx'
import { SliderField } from './SliderField.tsx'

export interface ShapingControlsProps {
  shaping: ShapingParams
  onChange: (next: ShapingParams) => void
  hubPlacementMode: SkiHubKind | null
  onHubPlacementModeChange: (mode: SkiHubKind | null) => void
  onUndoManualHub: () => void
  onClearManualHubs: () => void
}

const SKI_HUB_MODE_OPTIONS: readonly SegmentedOption<SkiHubMode>[] = [
  { value: 'auto', label: 'Auto', hint: 'Terrain picks' },
  { value: 'hybrid', label: 'Hybrid', hint: 'Manual + auto' },
  { value: 'manual', label: 'Manual', hint: 'Your hubs only' },
]

function formatTalus(value: number): string {
  return value.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')
}

function skiHubModeHint(mode: SkiHubMode): string {
  if (mode === 'auto') {
    return 'Automatically places top hubs on high ridges and bottom hubs in low valleys/foothills, scaled by mountain size.'
  }
  if (mode === 'hybrid') {
    return 'Uses your manual hubs first, fills any remaining hubs automatically, and links runs between all of them.'
  }
  return 'Uses only your placed hubs. Add at least one top and one bottom hub; runs link top/bottom pairs.'
}

export function ShapingControls({
  shaping,
  onChange,
  hubPlacementMode,
  onHubPlacementModeChange,
  onUndoManualHub,
  onClearManualHubs,
}: ShapingControlsProps) {
  const update = (patch: Partial<ShapingParams>) => {
    onChange({ ...shaping, ...patch })
  }
  const edgeTarget = shaping.islandMode
    ? `Island Border Height (${shaping.islandBorderHeight.toFixed(2)})`
    : `Valley Floor (${shaping.valleyFloor.toFixed(2)})`
  const skiCounts = estimateSkiCounts(shaping)
  const skiLayoutSummary =
    skiCounts.runs > 0
      ? `${skiCounts.runs} runs · ${skiCounts.topHubs} top hubs · ${skiCounts.bottomHubs} bottom hubs`
      : '0 runs · add at least one top and one bottom hub'
  const manualHubCount = shaping.skiManualHubs.length
  const canEditHubs = shaping.skiSlopesEnabled && shaping.skiHubMode !== 'auto'
  let placementHint =
    'Use Place Top Hub or Place Bottom Hub, then click the 2D preview.'
  if (!shaping.skiSlopesEnabled) {
    placementHint = 'Enable Ski Slopes to edit hub placement.'
  } else if (shaping.skiHubMode === 'auto') {
    placementHint = 'Switch Hub Mode to Hybrid or Manual to place custom hubs.'
  } else if (hubPlacementMode !== null) {
    placementHint = `Click the 2D preview to place a ${
      hubPlacementMode === 'top' ? 'Top' : 'Bottom'
    } Lift Hub. Click the button again to stop.`
  } else if (shaping.skiHubMode === 'manual' && skiCounts.runs === 0) {
    placementHint = 'Place at least one top and one bottom hub to generate runs.'
  }
  const skiModeOptions = SKI_HUB_MODE_OPTIONS.map((option) => ({
    ...option,
    disabled: !shaping.skiSlopesEnabled,
  }))
  const placementButtonClass = (active: boolean) =>
    `rounded-lg border px-2.5 py-1.5 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-40 ${
      active
        ? 'border-emerald-400 bg-emerald-400/15 text-emerald-200'
        : 'border-stone-700 bg-stone-900 text-stone-200 hover:border-stone-600 hover:bg-stone-800'
    }`

  return (
    <section
      aria-labelledby="shape-heading"
      className="rounded-2xl border border-stone-800 bg-stone-900/70 p-5 shadow-lg shadow-black/20"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="shape-heading" className="text-sm font-semibold text-stone-100">
          Shape
        </h2>
        <p className="text-xs text-stone-500">Ridged multifractal · normalized 0–1 heights</p>
      </div>

      <div className="mt-5 grid gap-x-6 gap-y-5 sm:grid-cols-2">
        <SliderField
          id="param-scale"
          label="Mountain Scale"
          value={shaping.scale}
          min={1}
          max={8}
          step={0.1}
          formatValue={(value) => value.toFixed(1)}
          onChange={(value) => update({ scale: value })}
        />
        <SliderField
          id="param-ridge-sharpness"
          label="Ridge Sharpness"
          value={shaping.ridgeSharpness}
          min={0}
          max={1}
          step={0.01}
          formatValue={(value) => value.toFixed(2)}
          onChange={(value) => update({ ridgeSharpness: value })}
        />
        <SliderField
          id="param-octaves"
          label="Octaves"
          value={shaping.octaves}
          min={1}
          max={8}
          step={1}
          onChange={(value) => update({ octaves: value })}
        />
        <SliderField
          id="param-valley-floor"
          label="Valley Floor"
          value={shaping.valleyFloor}
          min={0}
          max={0.5}
          step={0.01}
          formatValue={(value) => value.toFixed(2)}
          onChange={(value) => update({ valleyFloor: value })}
        />
        <SliderField
          id="param-warp-strength"
          label="Domain Warp Strength"
          value={shaping.warpStrength}
          min={0}
          max={0.6}
          step={0.01}
          formatValue={(value) => value.toFixed(2)}
          onChange={(value) => update({ warpStrength: value })}
        />
        <SliderField
          id="param-warp-scale"
          label="Warp Scale"
          value={shaping.warpScale}
          min={0.5}
          max={6}
          step={0.1}
          formatValue={(value) => value.toFixed(1)}
          onChange={(value) => update({ warpScale: value })}
        />

        <div className="rounded-xl border border-stone-800 bg-stone-950/50 p-4 sm:col-span-2">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-sm font-medium text-stone-200">Terracing</h3>
              <p className="mt-0.5 text-xs leading-5 text-stone-500">
                Optional. Cuts the terrain into stepped plateaus and ledges.
              </p>
            </div>
            <label className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:border-stone-600">
              <input
                type="checkbox"
                aria-label="Enable terracing"
                checked={shaping.terraceEnabled}
                onChange={(event) => update({ terraceEnabled: event.target.checked })}
                className="h-3.5 w-3.5 cursor-pointer accent-emerald-400"
              />
              Enable
            </label>
          </div>

          <div className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <SliderField
              id="param-terrace-steps"
              label="Terrace Steps"
              value={shaping.terraceSteps}
              min={2}
              max={16}
              step={1}
              disabled={!shaping.terraceEnabled}
              onChange={(value) => update({ terraceSteps: value })}
            />
            <SliderField
              id="param-terrace-strength"
              label="Terrace Strength"
              value={shaping.terraceStrength}
              min={0}
              max={1}
              step={0.01}
              formatValue={(value) => value.toFixed(2)}
              disabled={!shaping.terraceEnabled}
              onChange={(value) => update({ terraceStrength: value })}
            />
          </div>
        </div>

        <div className="rounded-xl border border-stone-800 bg-stone-950/50 p-4 sm:col-span-2">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-sm font-medium text-stone-200">Island Mode</h3>
              <p className="mt-0.5 text-xs leading-5 text-stone-500">
                Optional. Rings the mountain with flat border land and ramps height up toward
                the center.
              </p>
            </div>
            <label className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:border-stone-600">
              <input
                type="checkbox"
                aria-label="Enable island mode"
                checked={shaping.islandMode}
                onChange={(event) => update({ islandMode: event.target.checked })}
                className="h-3.5 w-3.5 cursor-pointer accent-emerald-400"
              />
              Enable
            </label>
          </div>

          <div className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <SliderField
              id="param-island-border-height"
              label="Border Height"
              value={shaping.islandBorderHeight}
              min={0}
              max={1}
              step={0.01}
              formatValue={(value) => value.toFixed(2)}
              disabled={!shaping.islandMode}
              hint="Flat surrounding land height (n)."
              onChange={(value) => update({ islandBorderHeight: value })}
            />
            <SliderField
              id="param-island-radius"
              label="Island Radius"
              value={shaping.islandRadius}
              min={0.1}
              max={1}
              step={0.01}
              formatValue={(value) => value.toFixed(2)}
              disabled={!shaping.islandMode}
              hint="How far from the center the mountain extends."
              onChange={(value) => update({ islandRadius: value })}
            />
            <SliderField
              id="param-island-falloff"
              label="Falloff Curve"
              value={shaping.islandFalloff}
              min={0.1}
              max={5}
              step={0.1}
              formatValue={(value) => value.toFixed(1)}
              disabled={!shaping.islandMode}
              hint="Steepness of the drop-off along the coastal shelf."
              onChange={(value) => update({ islandFalloff: value })}
            />
            <SliderField
              id="param-island-noise-warp"
              label="Shoreline Warp"
              value={shaping.islandNoiseWarp}
              min={0}
              max={0.5}
              step={0.01}
              formatValue={(value) => value.toFixed(2)}
              disabled={!shaping.islandMode}
              hint="Low-frequency irregularity of the shoreline and foothills."
              onChange={(value) => update({ islandNoiseWarp: value })}
            />
            <SliderField
              id="param-coast-detail"
              label="Coast Detail"
              value={shaping.coastDetail}
              min={0}
              max={1}
              step={0.01}
              formatValue={(value) => value.toFixed(2)}
              disabled={!shaping.islandMode}
              hint="Coves, peninsulas, and rocky headland detail."
              onChange={(value) => update({ coastDetail: value })}
            />
            <SliderField
              id="param-coast-jaggedness"
              label="Coast Jaggedness"
              value={shaping.coastJaggedness}
              min={0}
              max={1}
              step={0.01}
              formatValue={(value) => value.toFixed(2)}
              disabled={!shaping.islandMode}
              hint="Sharpens and angles shoreline indentations and inlets."
              onChange={(value) => update({ coastJaggedness: value })}
            />
            <SliderField
              id="param-coastal-shelf-width"
              label="Coastal Shelf Width"
              value={shaping.coastalShelfWidth}
              min={0}
              max={0.5}
              step={0.01}
              formatValue={(value) => value.toFixed(2)}
              disabled={!shaping.islandMode}
              hint="Transition band from flat border to full inland terrain (0 = sheer cliff)."
              onChange={(value) => update({ coastalShelfWidth: value })}
            />
          </div>
        </div>

        <div className="rounded-xl border border-stone-800 bg-stone-950/50 p-4 sm:col-span-2">
          <div>
            <h3 className="text-sm font-medium text-stone-200">Fracturing &amp; Cliffs</h3>
            <p className="mt-0.5 text-xs leading-5 text-stone-500">
              Breaks ridges into separated massifs with rifts, fault blocks, and steeper cliff
              faces.
            </p>
          </div>

          <div className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <SliderField
              id="param-break-off-strength"
              label="Break-Off Strength"
              value={shaping.breakOffStrength}
              min={0}
              max={1}
              step={0.01}
              formatValue={(value) => value.toFixed(2)}
              hint="How strongly mountains sever into drop-offs and broken blocks."
              onChange={(value) => update({ breakOffStrength: value })}
            />
            <SliderField
              id="param-break-off-scale"
              label="Break-Off Scale"
              value={shaping.breakOffScale}
              min={0.5}
              max={16}
              step={0.1}
              formatValue={(value) => value.toFixed(1)}
              hint="Frequency of the fracture pattern; higher is finer and more numerous."
              onChange={(value) => update({ breakOffScale: value })}
            />
            <SliderField
              id="param-cliff-steepness"
              label="Cliff Steepness"
              value={shaping.cliffSteepness}
              min={0}
              max={1}
              step={0.01}
              formatValue={(value) => value.toFixed(2)}
              hint="Pushes mid slopes toward sharper cliff transitions."
              onChange={(value) => update({ cliffSteepness: value })}
            />
          </div>
        </div>

        <div className="rounded-xl border border-stone-800 bg-stone-950/50 p-4 sm:col-span-2">
          <div>
            <h3 className="text-sm font-medium text-stone-200">Edges &amp; Seams</h3>
            <p className="mt-0.5 text-xs leading-5 text-stone-500">
              Smoothly flattens the outer border band so neighbouring terrains stitch together
              cleanly.
            </p>
          </div>

          <div className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <SliderField
              id="param-edge-flatten"
              label="Edge Flatten"
              value={shaping.edgeFlatten}
              min={0}
              max={1}
              step={0.01}
              formatValue={(value) => value.toFixed(2)}
              hint={`0 = off. Blends the outer 15% toward ${edgeTarget}; 1.00 pins the border.`}
              onChange={(value) => update({ edgeFlatten: value })}
            />
          </div>
        </div>

        <div className="rounded-xl border border-stone-800 bg-stone-950/50 p-4 sm:col-span-2">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-sm font-medium text-stone-200">Ski Slopes</h3>
              <p className="mt-0.5 text-xs leading-5 text-stone-500">
                Optional. Links winding, graded ski runs between ridge-top and valley lift hubs
                and carves subtle pistes into the terrain.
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

          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stone-800 bg-stone-900/60 px-3 py-2">
              <span className="text-xs font-medium tracking-wide text-stone-400 uppercase">
                Scaled layout
              </span>
              <span
                data-testid="ski-layout-readout"
                aria-live="polite"
                className="font-mono text-xs text-emerald-300 tabular-nums"
              >
                {skiLayoutSummary}
              </span>
            </div>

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
              <div className={shaping.skiSlopesEnabled ? '' : 'opacity-50'}>
                <SegmentedControl
                  ariaLabel="Ski hub mode"
                  value={shaping.skiHubMode}
                  options={skiModeOptions}
                  onChange={(value) => update({ skiHubMode: value })}
                />
              </div>
              <p className="mt-1.5 text-[11px] leading-4 text-stone-500">
                {skiHubModeHint(shaping.skiHubMode)}
              </p>
            </div>

            <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
              <SliderField
                id="param-ski-mountain-scale"
                label="Mountain Scale"
                value={shaping.skiMountainScale}
                min={0}
                max={1}
                step={0.01}
                formatValue={(value) =>
                  `${value.toFixed(2)} · ${
                    estimateSkiCounts({ ...shaping, skiMountainScale: value }).runs
                  } runs`
                }
                disabled={!shaping.skiSlopesEnabled}
                hint="Scales hub counts from 2+2 up to 6+6 and runs from ~6 to ~26."
                onChange={(value) => update({ skiMountainScale: value })}
              />
              <SliderField
                id="param-ski-run-width"
                label="Run Width"
                value={shaping.skiRunWidth}
                min={0.005}
                max={0.06}
                step={0.001}
                formatValue={(value) => value.toFixed(3)}
                disabled={!shaping.skiSlopesEnabled}
                hint="Full piste corridor width as a fraction of terrain width."
                onChange={(value) => update({ skiRunWidth: value })}
              />
              <SliderField
                id="param-ski-base-steepness"
                label="Base Steepness"
                value={shaping.skiBaseSteepness}
                min={0.1}
                max={2.5}
                step={0.05}
                formatValue={(value) => value.toFixed(2)}
                disabled={!shaping.skiSlopesEnabled}
                hint="Target pitch; higher values steepen runs and deepen grading."
                onChange={(value) => update({ skiBaseSteepness: value })}
              />
              <SliderField
                id="param-ski-steepness-variation"
                label="Steepness Variation"
                value={shaping.skiSteepnessVariation}
                min={0}
                max={1}
                step={0.01}
                formatValue={(value) => value.toFixed(2)}
                disabled={!shaping.skiSlopesEnabled}
                hint="0 = uniform pitch; 1 = wide gentle-to-steep variety."
                onChange={(value) => update({ skiSteepnessVariation: value })}
              />
              <SliderField
                id="param-ski-winding"
                label="Winding"
                value={shaping.skiWinding}
                min={0}
                max={1}
                step={0.01}
                formatValue={(value) => value.toFixed(2)}
                disabled={!shaping.skiSlopesEnabled}
                hint="0 = straight fall lines; 1 = flowing switchbacks and curves."
                onChange={(value) => update({ skiWinding: value })}
              />
              <SliderField
                id="param-ski-carve-depth"
                label="Carve Depth"
                value={shaping.skiCarveDepth}
                min={0}
                max={1}
                step={0.01}
                formatValue={(value) => value.toFixed(2)}
                disabled={!shaping.skiSlopesEnabled}
                hint="0 = overlay only. Curves and contour crossings carve deeper with side banks."
                onChange={(value) => update({ skiCarveDepth: value })}
              />
            </div>

            <div className="rounded-lg border border-stone-800 bg-stone-900/40 p-3">
              <label
                className={`inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-stone-200 ${
                  shaping.skiSlopesEnabled ? '' : 'cursor-not-allowed opacity-50'
                }`}
              >
                <input
                  type="checkbox"
                  aria-label="Show ski overlay"
                  checked={shaping.skiShowOverlay}
                  disabled={!shaping.skiSlopesEnabled}
                  onChange={(event) => update({ skiShowOverlay: event.target.checked })}
                  className="h-3.5 w-3.5 cursor-pointer accent-emerald-400 disabled:cursor-not-allowed"
                />
                Show 2D Overlay
              </label>
              <p className="mt-1 text-[11px] leading-4 text-stone-500">
                Preview-only. Draws color-coded runs and lift hub markers over the 2D preview;
                generated run data is attached to the heightmap, but RAW export stays elevation
                only.
              </p>
            </div>

            <div className="rounded-lg border border-stone-800 bg-stone-900/40 p-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h4 className="text-xs font-semibold tracking-wider text-stone-300 uppercase">
                    Manual Lift Hubs
                  </h4>
                  <p className="mt-0.5 text-[11px] text-stone-500">
                    {skiCounts.manualTop} top · {skiCounts.manualBottom} bottom placed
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
          </div>
        </div>

        <div className="rounded-xl border border-stone-800 bg-stone-950/50 p-4 sm:col-span-2">
          <div>
            <h3 className="text-sm font-medium text-stone-200">Erosion</h3>
            <p className="mt-0.5 text-xs leading-5 text-stone-500">
              Optional thermal erosion. Sheds steep-slope material into talus skirts and smooths
              rough spikes while keeping ridges recognizable.
            </p>
          </div>

          <div className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <SliderField
              id="param-erosion-iterations"
              label="Erosion Iterations"
              value={shaping.erosionIterations}
              min={0}
              max={40}
              step={1}
              hint="Relaxation passes; 0 disables erosion."
              onChange={(value) => update({ erosionIterations: value })}
            />
            <SliderField
              id="param-erosion-talus"
              label="Talus Threshold"
              value={shaping.erosionTalus}
              min={0.0005}
              max={0.02}
              step={0.0005}
              formatValue={formatTalus}
              hint="Slope gap before material slides to a lower neighbour."
              onChange={(value) => update({ erosionTalus: value })}
            />
            <SliderField
              id="param-erosion-strength"
              label="Erosion Strength"
              value={shaping.erosionStrength}
              min={0}
              max={1}
              step={0.01}
              formatValue={(value) => value.toFixed(2)}
              hint="Share of excess height transferred per pass."
              onChange={(value) => update({ erosionStrength: value })}
            />
          </div>
        </div>
      </div>
    </section>
  )
}
