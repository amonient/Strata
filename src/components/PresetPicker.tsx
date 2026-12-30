import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { generateThumbnailInWorker } from '../engine/heightmapWorkerClient.ts'
import {
  createTerrain3DField,
  createTerrain3DMesh,
  DEFAULT_TERRAIN_3D_VIEW,
  renderTerrain3D,
} from '../engine/renderPreview3d.ts'
import { buildTerrainParams, DEFAULT_SEED_INPUT, parseSeedInput } from '../presets.ts'
import type { TerrainPreset } from '../presets.ts'
import type { Heightmap } from '../types/terrain.ts'
import { PLAIN_BUTTON } from './settings.tsx'

export interface PresetPickerProps {
  activePresetId: string | null
  onSelect: (preset: TerrainPreset) => void
  presets: readonly TerrainPreset[]
  onExportPreset: () => void
  onImportPresetFile: (file: File) => void
}

const THUMBNAIL_VIEW = { ...DEFAULT_TERRAIN_3D_VIEW, zoom: 1.5 }
/** Map size of the pictures: large enough for a few real-size mountains. */
const THUMBNAIL_MAP = 2049
const THUMBNAIL_RELIEF = 0.36

/** Picture of a preset. Always the same seed, so that the presets can be compared. */
function PresetThumbnail({ preset }: { preset: TerrainPreset }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [heightmap, setHeightmap] = useState<Heightmap | null>(null)

  useEffect(() => {
    let cancelled = false
    const seed = parseSeedInput(DEFAULT_SEED_INPUT)
    generateThumbnailInWorker(buildTerrainParams(preset.shaping, THUMBNAIL_MAP, seed))
      .then((made) => {
        if (!cancelled) setHeightmap(made)
      })
      // The name alone is enough to pick a preset.
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [preset])

  useLayoutEffect(() => {
    if (canvasRef.current === null || heightmap === null) return
    const mesh = createTerrain3DMesh(createTerrain3DField(heightmap), {
      terrainHeightScale: THUMBNAIL_RELIEF,
    })
    renderTerrain3D(canvasRef.current, mesh, THUMBNAIL_VIEW)
  }, [heightmap])

  return (
    <canvas ref={canvasRef} width={360} height={270} aria-hidden="true" className="block w-full" />
  )
}

/** Button with the active preset, and a menu of presets and settings files. */
export function PresetPicker({
  activePresetId,
  onSelect,
  presets,
  onExportPreset,
  onImportPresetFile,
}: PresetPickerProps) {
  const menuRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // The pictures are made the first time the menu opens.
  const [opened, setOpened] = useState(false)
  const activePreset = presets.find(({ id }) => id === activePresetId)

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    // Clear the value so picking the same file again still fires onChange.
    event.target.value = ''
    if (file !== undefined) {
      menuRef.current?.hidePopover()
      onImportPresetFile(file)
    }
  }

  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="text-mute max-lg:sr-only">Preset</span>
      <button
        type="button"
        popoverTarget="preset-menu"
        className={`${PLAIN_BUTTON} max-md:w-full`}
      >
        <span className="truncate">{activePreset?.name ?? 'Custom'}</span>
        <span
          aria-hidden="true"
          className="mb-1 h-[7px] w-[7px] shrink-0 rotate-45 border-r-2 border-b-2 border-ink"
        />
      </button>
      <div
        ref={menuRef}
        id="preset-menu"
        popover="auto"
        aria-label="Presets"
        onToggle={(event) => {
          if (event.newState === 'open') setOpened(true)
        }}
        className="fixed top-14 left-3 m-0 max-h-[calc(100dvh-72px)] w-[min(660px,calc(100vw-24px))] overflow-auto rounded-md border border-edge bg-white p-4 text-ink shadow-xl max-md:top-[104px] max-md:max-h-[calc(100dvh-116px)] lg:left-[184px]"
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {presets.map((preset) => {
            const active = preset.id === activePresetId
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={active}
                title={preset.description}
                onClick={() => {
                  menuRef.current?.hidePopover()
                  onSelect(preset)
                }}
                className="group text-left font-medium"
              >
                <span
                  className={`mb-1.5 block aspect-4/3 overflow-hidden rounded bg-soft ${
                    active
                      ? 'outline-3 outline-ink'
                      : 'outline-1 outline-line group-hover:outline-2 group-hover:outline-edge'
                  }`}
                >
                  {opened && <PresetThumbnail preset={preset} />}
                </span>
                {preset.name}
              </button>
            )
          })}
        </div>
        <p className="mt-3 text-[15px] text-mute">Presets keep your seed and map size.</p>
        <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3.5">
          <button type="button" onClick={onExportPreset} className={PLAIN_BUTTON}>
            Save settings to file
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className={PLAIN_BUTTON}
          >
            Open settings file
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            aria-label="Choose a Strata settings file"
            tabIndex={-1}
            className="sr-only"
            onChange={handleFileChange}
          />
        </div>
      </div>
    </div>
  )
}
