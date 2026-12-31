import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Plugin } from 'vite'

/**
 * Service worker that keeps a copy of the whole app, so that it opens offline.
 * A new version is stored next to the old one and takes over once every window
 * of the app is closed. An open window therefore never mixes files of two
 * versions.
 */
function createServiceWorker(version: string, files: readonly string[]): string {
  return `const PREFIX = 'strata-'
const CACHE = PREFIX + '${version}'
const FILES = ${JSON.stringify(files)}

self.addEventListener('install', (event) => {
  // 'reload' goes past the browser's own cache, which may hold older files.
  const requests = FILES.map((file) => new Request(file, { cache: 'reload' }))
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(requests)))
})

self.addEventListener('activate', (event) => {
  // Other sites on the same address may have caches of their own.
  const isOld = (name) => name.startsWith(PREFIX) && name !== CACHE
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter(isOld).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return
  const wanted = request.mode === 'navigate' ? 'index.html' : request
  event.respondWith(
    caches
      .open(CACHE)
      .then((cache) => cache.match(wanted, { ignoreVary: true }))
      .then((stored) => stored ?? fetch(request)),
  )
})
`
}

/** Writes `sw.js` with a list of all built files, once the build is complete. */
export function offlinePlugin(): Plugin {
  return {
    name: 'strata-offline',
    apply: 'build',
    writeBundle: {
      order: 'post',
      sequential: true,
      handler({ dir }) {
        if (dir === undefined) return
        const files = readdirSync(dir, { recursive: true, withFileTypes: true })
          .filter((entry) => entry.isFile())
          .map((entry) => join(entry.parentPath, entry.name).slice(join(dir).length + 1))
          .map((file) => file.replaceAll('\\', '/'))
          .filter((file) => file !== 'sw.js')
          .sort()
        const hash = createHash('sha256')
        for (const file of files) hash.update(file).update(readFileSync(join(dir, file)))
        const version = hash.digest('hex').slice(0, 12)
        writeFileSync(join(dir, 'sw.js'), createServiceWorker(version, files))
      },
    },
  }
}
