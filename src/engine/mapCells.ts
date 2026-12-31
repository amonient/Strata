/** Cells are at least this wide, in metres, and at most this many along an edge. */
const MIN_CELL_SIZE = 7
const MAX_COLUMNS = 1024

/**
 * Terrain samples per edge of the square cells that forests and lakes are made
 * of; always divides the map evenly.
 */
export function getSamplesPerCell(resolution: number, spacing: number): number {
  const last = resolution - 1
  let samples = 1
  while (
    samples < last &&
    (last % samples !== 0 || samples * spacing < MIN_CELL_SIZE || last / samples > MAX_COLUMNS)
  ) {
    samples++
  }
  return samples
}
