export function formatDuration(milliseconds: number): string {
  if (!Number.isFinite(milliseconds)) {
    return '—'
  }
  if (milliseconds < 1000) {
    return `${Math.round(milliseconds)} ms`
  }
  return `${(milliseconds / 1000).toFixed(2)} s`
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }
  if (bytes >= 1024 ** 3) {
    return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Whole metres with thousands separators, e.g. `4,000 m`. */
export function formatMeters(meters: number): string {
  return `${groupThousands(meters)} m`
}

/** Short map size for buttons: `400 m`, `1.2 km`, `16 km`. */
export function formatMapSize(meters: number): string {
  return meters < 1000 ? `${meters} m` : `${meters / 1000} km`
}

export function groupThousands(value: number): string {
  return Math.round(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}
