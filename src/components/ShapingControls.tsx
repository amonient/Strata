import type { ShapingParams } from '../presets.ts'
import { SliderField } from './SliderField.tsx'

export interface ShapingControlsProps {
  shaping: ShapingParams
  onChange: (next: ShapingParams) => void
}

export function ShapingControls({ shaping, onChange }: ShapingControlsProps) {
  const update = (patch: Partial<ShapingParams>) => {
    onChange({ ...shaping, ...patch })
  }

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
      </div>
    </section>
  )
}
