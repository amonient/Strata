import type { Folder } from './saveTerrainSet.ts'

declare global {
  interface Window {
    /** Only in Edge, Chrome and other Chromium browsers; TypeScript does not know it. */
    showDirectoryPicker?: (options?: {
      id?: string
      mode?: 'read' | 'readwrite'
    }) => Promise<FileSystemDirectoryHandle>
  }
}

/** Sets go into a folder of their own, so that nothing else is ever replaced. */
export const SET_FOLDER = 'Strata Terrains'

function isError(error: unknown, ...names: string[]): boolean {
  return error instanceof DOMException && names.includes(error.name)
}

export function canPickFolder(): boolean {
  return typeof window.showDirectoryPicker === 'function'
}

function wrapFolder(handle: FileSystemDirectoryHandle): Folder {
  const find = async (name: string) => {
    try {
      return await handle.getFileHandle(name)
    } catch (error) {
      if (isError(error, 'NotFoundError')) return null
      throw error
    }
  }
  return {
    has: async (name) => (await find(name)) !== null,
    read: async (name) => {
      const file = await find(name)
      return file === null ? null : (await file.getFile()).text()
    },
    write: async (name, data) => {
      const file = await handle.getFileHandle(name, { create: true })
      // Written next to the old file, which is only replaced by close().
      const stream = await file.createWritable()
      try {
        await stream.write(data)
        await stream.close()
      } catch (error) {
        await stream.abort().catch(() => {})
        throw error
      }
    },
    remove: async (name) => {
      try {
        await handle.removeEntry(name)
      } catch (error) {
        if (!isError(error, 'NotFoundError')) throw error
      }
    },
  }
}

/** Ask where to save. Null when the user closes the question or refuses. */
export async function pickSetFolder(): Promise<Folder | null> {
  if (window.showDirectoryPicker === undefined) return null
  try {
    const picked = await window.showDirectoryPicker({ id: 'strata-terrains', mode: 'readwrite' })
    return wrapFolder(
      picked.name === SET_FOLDER
        ? picked
        : await picked.getDirectoryHandle(SET_FOLDER, { create: true }),
    )
  } catch (error) {
    if (isError(error, 'AbortError', 'NotAllowedError')) return null
    throw error
  }
}
