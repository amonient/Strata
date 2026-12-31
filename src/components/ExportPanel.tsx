import { createRawFileName } from '../engine/exportRaw.ts'
import { createSkiDataFileName } from '../engine/exportSkiData.ts'
import { createSurfaceFileName, getSurfaceFileSize } from '../engine/exportSurfaces.ts'
import { getTilePosition } from '../engine/tiles.ts'
import { formatFileSize, groupThousands } from '../format.ts'
import type { ByteOrder, Seed, TerrainTile } from '../types/terrain.ts'
import type { SaveSeveral as SaveSeveralState } from '../useSaveSeveral.ts'
import { SaveSeveral } from './SaveSeveral.tsx'
import { SegmentedControl } from './SegmentedControl.tsx'
import type { SegmentedOption } from './SegmentedControl.tsx'
import { LINK_BUTTON, MAIN_BUTTON, MoreSettings, PLAIN_BUTTON, SettingsGroup, Switch } from './settings.tsx'

export type GenerationStatus = 'idle' | 'generating' | 'ready' | 'error'

const BYTE_ORDER_OPTIONS: readonly SegmentedOption<ByteOrder>[] = [
  { value: 'little', label: 'Windows' },
  { value: 'big', label: 'Mac' },
]

export interface ExportPanelProps {
  status: GenerationStatus
  byteOrder: ByteOrder
  flipY: boolean
  onByteOrderChange: (order: ByteOrder) => void
  onFlipYChange: (flipY: boolean) => void
  onExport: () => void
  /** Whether the finished terrain has ski runs, lift hubs, forests or water. */
  hasSkiData: boolean
  onExportSkiData: () => void
  /** Whether textures are on. */
  hasTextures: boolean
  onExportTextures: () => void
  resolution: number
  /** Edge length of the terrain in metres. */
  mapSize: number
  worldHeight: number
  seed: Seed
  tile: TerrainTile
  exportNotice: string | null
  saveSeveral: SaveSeveralState
  onClose: () => void
}

function formatPosition(meters: number): string {
  return `${meters < 0 ? '−' : ''}${groupThousands(Math.abs(meters))}`
}

/** Saves the files, next to the values to enter in Unity's Import Raw dialog. */
export function ExportPanel({
  status,
  byteOrder,
  flipY,
  onByteOrderChange,
  onFlipYChange,
  onExport,
  hasSkiData,
  onExportSkiData,
  hasTextures,
  onExportTextures,
  resolution,
  mapSize,
  worldHeight,
  seed,
  tile,
  exportNotice,
  saveSeveral,
  onClose,
}: ExportPanelProps) {
  const ready = status === 'ready'
  const rawBytes = resolution * resolution * 2
  const textureBytes = getSurfaceFileSize(resolution)
  const file = { width: resolution, height: resolution, seed, tile }
  const position = getTilePosition(tile, mapSize)
  const unityValues: readonly [label: string, value: string, testId?: string][] = [
    ['Depth', '16 bit'],
    ['Resolution', String(resolution)],
    ['Byte order', byteOrder === 'little' ? 'Windows' : 'Mac'],
    ['Flip vertically', flipY ? 'Off' : 'On'],
    ['Terrain width', groupThousands(mapSize)],
    ['Terrain length', groupThousands(mapSize)],
    ['Terrain height', groupThousands(worldHeight), 'unity-terrain-height'],
    [
      'Position X, Y, Z',
      `${formatPosition(position.x)}, 0, ${formatPosition(position.z)}`,
      'unity-terrain-position',
    ],
  ]

  return (
    <SettingsGroup
      title="Export to Unity"
      action={
        <button type="button" onClick={onClose} className={LINK_BUTTON}>
          Close
        </button>
      }
    >
      <button
        type="button"
        disabled={!ready}
        onClick={onExport}
        className={`mt-1.5 w-full ${MAIN_BUTTON}`}
      >
        Save terrain ({formatFileSize(rawBytes)})
      </button>
      <p className="mt-1.5 text-[15px] break-all text-mute">{createRawFileName(file)}</p>
      <button
        type="button"
        disabled={!ready || !hasSkiData}
        onClick={onExportSkiData}
        className={`mt-3 w-full ${PLAIN_BUTTON}`}
      >
        Save ski, forest and water data
      </button>
      <p className="mt-1.5 text-[15px] break-all text-mute">
        {ready && !hasSkiData
          ? 'This terrain has no ski runs, lift hubs, forest or water.'
          : createSkiDataFileName(file)}
      </p>
      <button
        type="button"
        disabled={!ready || !hasTextures}
        onClick={onExportTextures}
        className={`mt-3 w-full ${PLAIN_BUTTON}`}
      >
        Save textures ({formatFileSize(textureBytes)})
      </button>
      <p className="mt-1.5 text-[15px] break-all text-mute">
        {hasTextures ? createSurfaceFileName(file) : 'Turn on Textures to save them.'}
      </p>
      <p aria-live="polite" className="mt-2 font-medium break-all empty:hidden">
        {exportNotice}
      </p>

      <SaveSeveral
        save={saveSeveral}
        tile={tile}
        resolution={resolution}
        hasTextures={hasTextures}
      />

      <h3 className="mt-3 py-1.5 font-semibold">Enter these in Unity</h3>
      <dl className="border-t border-line">
        {unityValues.map(([label, value, testId]) => (
          <div key={label} className="flex justify-between gap-3 border-b border-line py-2">
            <dt className="text-mute">{label}</dt>
            <dd data-testid={testId} className="text-right font-medium">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-[15px] text-mute">
        Use the same width, length and height for every neighbour, or their edges will not meet. The
        .raw file is exactly {groupThousands(rawBytes)} bytes.
      </p>

      <MoreSettings title="File options">
        <p className="mb-1.5 font-medium">Byte order</p>
        <SegmentedControl
          ariaLabel="Byte order"
          value={byteOrder}
          options={BYTE_ORDER_OPTIONS}
          onChange={onByteOrderChange}
        />
        <Switch
          label="Flip rows for Unity"
          hint={
            flipY
              ? 'Leave Flip Vertically off in Unity.'
              : 'Turn Flip Vertically on in Unity.'
          }
          checked={flipY}
          onChange={onFlipYChange}
        />
      </MoreSettings>
    </SettingsGroup>
  )
}
