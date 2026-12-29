/**
 * Builds the terrain change (`final - original`, in metres) around ski runs.
 *
 * Pistes prescribe the change on their own pixels; the change fades smoothly
 * to nothing around them. Whatever comes out of that is then passed through
 * `limitChange`, whose result cannot exceed the cut/fill limit or differ by
 * more than the allowed step between touching pixels, for any input. The step
 * may be set per pair of pixels: it is larger where the ground is steep.
 */

/** Distance over which the change fades by a factor of e outside a piste. */
const FADE_LENGTH = 42
/** Fade distance considered around pistes; the rest of the map is not touched. */
export const BLEND_REACH = 260
const FADE_SWEEPS = 60
const FADE_RELAXATION = 1.6
/** Changes smaller than this are dropped so the fade ends in untouched pixels. */
const NEGLIGIBLE_CHANGE = 0.03

/** Pixel roles during blending. */
export const OPEN = 0
/** Keeps its prescribed change exactly. */
export const FIXED = 1
/** Outer rim of a piste: starts from the prescribed change, then is rounded off. */
export const SHOULDER = 2
const ROUNDING_PASSES = 4

/** A rectangle of pixels: `column`/`row` is its north-west corner in the map. */
export interface PixelWindow {
  column: number
  row: number
  width: number
  height: number
}

/**
 * Fill every open pixel with a smooth fade between the others: the steady
 * state of diffusion with decay. Then round off the edge where the fade meets
 * the pistes. The outer ring must be `FIXED`.
 */
export function fadeChange(
  change: Float32Array,
  roles: Uint8Array,
  width: number,
  height: number,
  cell: number,
): void {
  const decay = (cell / FADE_LENGTH) ** 2
  const scale = 1 / (4 + decay)
  // Red-black order keeps the result independent of the sweep direction. Most
  // pixels of a window are not open, so list the open ones once.
  const open = [0, 1].map((colour) => {
    const list = new Int32Array(change.length >> 1)
    let count = 0
    for (let row = 1; row < height - 1; row++) {
      for (let i = row * width + 1 + ((row + colour) & 1), end = (row + 1) * width - 1; i < end; i += 2) {
        if (roles[i] === OPEN) list[count++] = i
      }
    }
    return list.subarray(0, count)
  })
  for (let sweep = 0; sweep < FADE_SWEEPS; sweep++) {
    for (const list of open) {
      for (let k = 0; k < list.length; k++) {
        const i = list[k]
        const average =
          (change[i - 1] + change[i + 1] + change[i - width] + change[i + width]) * scale
        change[i] += FADE_RELAXATION * (average - change[i])
      }
    }
  }
  for (let i = 0; i < change.length; i++) {
    if (roles[i] !== OPEN) continue
    const value = change[i]
    change[i] =
      value > NEGLIGIBLE_CHANGE
        ? value - NEGLIGIBLE_CHANGE
        : value < -NEGLIGIBLE_CHANGE
          ? value + NEGLIGIBLE_CHANGE
          : 0
  }

  let source = change.slice()
  for (let pass = 0; pass < ROUNDING_PASSES; pass++) {
    for (let row = 1; row < height - 1; row++) {
      for (let i = row * width + 1, end = (row + 1) * width - 1; i < end; i++) {
        if (roles[i] === FIXED) continue
        change[i] =
          (4 * source[i] +
            2 * (source[i - 1] + source[i + 1] + source[i - width] + source[i + width]) +
            source[i - width - 1] + source[i - width + 1] +
            source[i + width - 1] + source[i + width + 1]) / 16
      }
    }
    source = change.slice()
  }
}

/** Largest allowed difference between each pixel and the one before it. */
export interface StepLimits {
  /** To the pixel on its left; unused in the first column. */
  left: Float32Array
  /** To the pixel above it; unused in the first row. */
  above: Float32Array
}

/**
 * Lower every value until no touching pixels differ by more than their step:
 * the largest such field that is nowhere above the input. With one step for
 * all pairs a single round is exact. Otherwise the shortest way between two
 * pixels may wind, so rounds repeat until nothing changes any more; that is
 * certain to happen because values only ever go down to one of finitely many.
 */
export function lowerToSteps(
  field: Float32Array,
  width: number,
  height: number,
  { left, above }: StepLimits,
): void {
  /** Lower pixels to their left and upper neighbours; whether any changed. */
  const forwards = () => {
    let changed = false
    for (let row = 0, i = 0; row < height; row++) {
      for (let column = 0; column < width; column++, i++) {
        let value = field[i]
        if (column > 0) value = Math.min(value, field[i - 1] + left[i])
        if (row > 0) value = Math.min(value, field[i - width] + above[i])
        // Compare as stored, or rounding could keep the rounds going for ever.
        value = Math.fround(value)
        if (value < field[i]) {
          field[i] = value
          changed = true
        }
      }
    }
    return changed
  }
  /** The same to their right and lower neighbours. */
  const backwards = () => {
    let changed = false
    for (let row = height - 1, i = field.length - 1; row >= 0; row--) {
      for (let column = width - 1; column >= 0; column--, i--) {
        let value = field[i]
        if (column < width - 1) value = Math.min(value, field[i + 1] + left[i + 1])
        if (row < height - 1) value = Math.min(value, field[i + width] + above[i + width])
        value = Math.fround(value)
        if (value < field[i]) {
          field[i] = value
          changed = true
        }
      }
    }
    return changed
  }
  // A direction is settled by its own pass, so the first pass that finds
  // nothing to do after the other one proves that both are.
  forwards()
  while (backwards() && forwards());
}

function negate(field: Float32Array): void {
  for (let i = 0; i < field.length; i++) field[i] = -field[i]
}

/**
 * Force `change` within `[lowest, highest]` and `steps` between touching pixels.
 * Both bounds must include 0. Fields that already comply are returned as they
 * were; otherwise the correction is shared evenly between cut and fill.
 *
 * The outer ring keeps its values, so a window can be replaced in a larger
 * field without a seam. It must already comply, as part of that field does.
 *
 * Why this always holds: `lowerToSteps` returns a field that respects the steps;
 * averages, minimums and maximums of such fields respect them too; applying the
 * bounds as step-respecting fields can only move values towards 0; and the
 * limits spreading from a compliant ring never lie outside the bounds.
 */
export function limitChange(
  change: Float32Array,
  lowest: Float32Array,
  highest: Float32Array,
  width: number,
  height: number,
  steps: StepLimits,
): void {
  const fromRing = (sign: number) => {
    const field = new Float32Array(change.length).fill(Infinity)
    for (let row = 0, i = 0; row < height; row++) {
      for (let column = 0; column < width; column++, i++) {
        if (row === 0 || column === 0 || row === height - 1 || column === width - 1) {
          field[i] = sign * change[i]
        }
      }
    }
    lowerToSteps(field, width, height, steps)
    return field
  }
  const ringAbove = fromRing(1)
  const ringBelow = fromRing(-1)
  const above = change.slice()
  negate(above)
  lowerToSteps(above, width, height, steps)
  lowerToSteps(change, width, height, steps)
  const upperBound = highest.slice()
  lowerToSteps(upperBound, width, height, steps)
  const lowerBound = lowest.slice()
  negate(lowerBound)
  lowerToSteps(lowerBound, width, height, steps)
  for (let i = 0; i < change.length; i++) {
    const shared = (change[i] - above[i]) / 2
    const bounded = Math.max(-lowerBound[i], Math.min(upperBound[i], shared))
    change[i] = Math.max(-ringBelow[i], Math.min(ringAbove[i], bounded))
  }
}
