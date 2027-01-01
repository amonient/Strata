import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { TerrainParams } from '../types/terrain.ts'
import { generateHeightmap } from './generateHeightmap.ts'
import {
  cellularNoise2D,
  createPermutation,
  gradientNoise2D,
  mulberry32,
  seedToUint32,
} from './noise.ts'

const baseParams: TerrainParams = {
  resolution: 129,
  seed: 'strata-test',
  worldHeight: 1500,
  mountainSize: 0,
  lowestSummit: 0.85,
  scale: 3.5,
  octaves: 5,
  lacunarity: 2,
  gain: 0.5,
  ridgeSharpness: 0.65,
  warpStrength: 0.3,
  warpScale: 2.2,
  valleyFloor: 0,
  terraceSteps: 0,
  terraceStrength: 0,
  invert: false,
  breakOffStrength: 0.35,
  breakOffScale: 3.5,
  cliffSteepness: 0.4,
  erosionIterations: 0,
  erosionTalus: 0.004,
  erosionStrength: 0.45,
  islandMode: false,
  islandBorderHeight: 0,
  islandRadius: 0.75,
  islandFalloff: 2,
  islandNoiseWarp: 0.15,
  coastDetail: 0.55,
  coastJaggedness: 0.45,
  coastalShelfWidth: 0.12,
  edgeFlatten: 0,
  waterEnabled: false,
  waterRivers: 0.5,
  waterLakes: 0.5,
  waterRiverWidth: 1,
  rainEnabled: false,
  rainStrength: 0.25,
  rainUnevenness: 0.9,
  skiSlopesEnabled: false,
  skiHubMode: 'hybrid',
  skiEasyRuns: 3,
  skiIntermediateRuns: 4,
  skiHardRuns: 3,
  skiRunWidth: 45,
  skiMinTurnRadius: 40,
  skiMinGap: 40,
  skiMaxSideTilt: 8,
  skiMaxCutFill: 15,
  skiMaxStep: 1,
  skiSteepStep: 2,
  skiNarrowRuns: true,
  softenMountains: false,
  skiShowOverlay: true,
  skiManualHubs: [],
  byteOrder: 'little',
  flipY: false,
}

function params(overrides: Partial<TerrainParams> = {}): TerrainParams {
  return { ...baseParams, ...overrides }
}

function range(data: Float32Array): { min: number; max: number } {
  let min = Infinity
  let max = -Infinity

  for (let i = 0; i < data.length; i++) {
    const value = data[i]
    assert.ok(Number.isFinite(value), `sample ${i} is finite`)
    if (value < min) min = value
    if (value > max) max = value
  }

  return { min, max }
}

describe('seeded noise helpers', () => {
  it('maps integer seeds directly into uint32', () => {
    assert.equal(seedToUint32(0), 0)
    assert.equal(seedToUint32(12345), 12345)
    assert.equal(seedToUint32(-1), 0xffffffff)
    assert.equal(seedToUint32(0x1_0000_0001), 1)
  })

  it('hashes strings and non-integer numbers deterministically', () => {
    const a = seedToUint32('mountain-range')
    const b = seedToUint32('mountain-range')

    assert.equal(a, b)
    assert.ok(Number.isInteger(a) && a >= 0 && a <= 0xffffffff)
    assert.notEqual(a, seedToUint32('mountain-ranges'))
    assert.notEqual(seedToUint32(''), seedToUint32(' '))
    assert.notEqual(seedToUint32('Ünïcödé'), seedToUint32('Unicode'))

    const fractional = seedToUint32(1.5)
    assert.equal(fractional, seedToUint32(1.5))
    assert.ok(Number.isInteger(fractional) && fractional >= 0 && fractional <= 0xffffffff)
  })

  it('produces repeatable PRNG values in [0, 1)', () => {
    const first = mulberry32(42)
    const second = mulberry32(42)

    for (let i = 0; i < 100; i++) {
      const value = first()
      assert.equal(value, second())
      assert.ok(value >= 0 && value < 1)
    }

    assert.notEqual(mulberry32(42)(), mulberry32(43)())
  })

  it('produces deterministic gradient noise within a safe unit range', () => {
    const permA = createPermutation(seedToUint32('noise-test'))
    const permB = createPermutation(seedToUint32('noise-test'))
    let min = Infinity
    let max = -Infinity

    assert.deepEqual(permA, permB)

    for (let y = -12; y <= 12; y += 0.75) {
      for (let x = -12; x <= 12; x += 0.75) {
        const value = gradientNoise2D(x, y, permA)
        assert.equal(value, gradientNoise2D(x, y, permB))
        assert.ok(value >= -1.000001 && value <= 1.000001, `noise ${value} out of range`)
        if (value < min) min = value
        if (value > max) max = value
      }
    }

    assert.ok(max - min > 1, 'noise should exercise most of its range')
  })

  it('produces deterministic cellular noise with borders and block values', () => {
    const permA = createPermutation(seedToUint32('cellular-test'))
    const permB = createPermutation(seedToUint32('cellular-test'))
    const outA = new Float64Array(3)
    const outB = new Float64Array(3)
    let minEdge = Infinity
    let maxEdge = -Infinity

    for (let y = -2; y <= 2; y += 0.13) {
      for (let x = -2; x <= 2; x += 0.13) {
        cellularNoise2D(x, y, permA, outA)
        cellularNoise2D(x, y, permB, outB)

        assert.deepEqual(outA, outB)
        assert.ok(Number.isFinite(outA[0]) && outA[0] >= 0, `F1 ${outA[0]}`)
        assert.ok(outA[1] >= -1e-9, `cell border distance ${outA[1]}`)
        assert.ok(outA[2] >= 0 && outA[2] < 1, `block value ${outA[2]}`)
        if (outA[1] < minEdge) minEdge = outA[1]
        if (outA[1] > maxEdge) maxEdge = outA[1]
      }
    }

    assert.ok(minEdge < 0.02, `sampling should come close to a cell border (${minEdge})`)
    assert.ok(maxEdge > 0.1, `cell interiors should be away from borders (${maxEdge})`)
  })
})

describe('generateHeightmap', () => {
  it('returns a square Float32Array of resolution^2 samples within [0, 1]', () => {
    const map = generateHeightmap(params())

    assert.equal(map.width, 129)
    assert.equal(map.height, 129)
    assert.ok(map.data instanceof Float32Array)
    assert.equal(map.data.length, 129 * 129)

    const { min, max } = range(map.data)
    assert.equal(min, 0)
    assert.equal(max, 1)
  })

  it('supports custom square resolutions', () => {
    const map = generateHeightmap(params({ resolution: 513, seed: 2026, octaves: 3 }))

    assert.equal(map.width, 513)
    assert.equal(map.height, 513)
    assert.equal(map.data.length, 513 * 513)

    const { min, max } = range(map.data)
    assert.ok(min >= 0 && max <= 1)
  })

  it('is deterministic for identical parameters and string or numeric seeds', () => {
    const config = params({ resolution: 65, seed: 'ridge-42' })
    const first = generateHeightmap(config)
    const second = generateHeightmap(config)

    assert.deepEqual(first.data, second.data)

    const numericA = generateHeightmap(params({ resolution: 65, seed: 987654321 }))
    const numericB = generateHeightmap(params({ resolution: 65, seed: 987654321 }))
    assert.deepEqual(numericA.data, numericB.data)

    const negativeA = generateHeightmap(params({ resolution: 65, seed: -7 }))
    const negativeB = generateHeightmap(params({ resolution: 65, seed: -7 }))
    assert.deepEqual(negativeA.data, negativeB.data)

    const different = generateHeightmap(params({ resolution: 65, seed: 'ridge-43' }))
    assert.notDeepEqual(first.data, different.data)
  })

  it('treats byteOrder and flipY as serialization-only options', () => {
    const little = generateHeightmap(
      params({ resolution: 65, byteOrder: 'little', flipY: false }),
    )
    const bigFlipped = generateHeightmap(
      params({ resolution: 65, byteOrder: 'big', flipY: true }),
    )

    assert.deepEqual(little.data, bigFlipped.data)
  })

  it('applies domain warping when warpStrength is non-zero', () => {
    const unwarped = generateHeightmap(params({ resolution: 65, warpStrength: 0 }))
    const warped = generateHeightmap(params({ resolution: 65, warpStrength: 0.4 }))

    assert.notDeepEqual(unwarped.data, warped.data)
    range(warped.data)
  })

  it('terraces into the requested number of levels and blends toward them', () => {
    const config = params({
      resolution: 129,
      terraceSteps: 5,
      valleyFloor: 0,
      invert: false,
    })
    const smooth = generateHeightmap(config)
    const full = generateHeightmap({ ...config, terraceStrength: 1 })
    const blended = generateHeightmap({ ...config, terraceStrength: 0.5 })

    const levels = new Set(full.data)
    assert.equal(levels.size, 5)
    assert.deepEqual(
      [...levels].sort((a, b) => a - b),
      [0, 0.25, 0.5, 0.75, 1],
    )

    assert.notDeepEqual(smooth.data, full.data)
    assert.notDeepEqual(smooth.data, blended.data)
    assert.notDeepEqual(full.data, blended.data)
    assert.ok(new Set(blended.data).size > 5)
  })

  it('keeps valleyFloor as the lower bound and mirrors heights when inverted', () => {
    const floored = generateHeightmap(params({ valleyFloor: 0.25 }))
    const flooredRange = range(floored.data)

    assert.ok(flooredRange.min >= 0.25 - 1e-6)
    assert.ok(flooredRange.min <= 0.25 + 1e-6)
    assert.ok(flooredRange.max <= 1)
    assert.ok(flooredRange.max >= 1 - 1e-6)

    const inverted = generateHeightmap(params({ valleyFloor: 0.25, invert: true }))
    const invertedRange = range(inverted.data)

    assert.ok(invertedRange.min >= 0)
    assert.ok(invertedRange.min <= 1e-6)
    assert.ok(invertedRange.max <= 0.75 + 1e-6)
    assert.ok(invertedRange.max >= 0.75 - 1e-6)

    for (let i = 0; i < inverted.data.length; i++) {
      assert.ok(Math.abs(inverted.data[i] - (1 - floored.data[i])) <= 1e-6)
    }
  })

  it('stays within [0, 1] with every shaping option enabled', () => {
    for (const invert of [false, true]) {
      const map = generateHeightmap(
        params({
          resolution: 65,
          warpStrength: 0.6,
          valleyFloor: 0.15,
          terraceSteps: 7,
          terraceStrength: 0.8,
          edgeFlatten: 1,
          invert,
        }),
      )

      const { min, max } = range(map.data)
      assert.ok(min >= 0 && min <= 1)
      assert.ok(max >= 0 && max <= 1)
    }
  })

  it('masks the terrain into an island with flat borders when islandMode is enabled', () => {
    const border = 0.2
    const map = generateHeightmap(
      params({
        resolution: 129,
        islandMode: true,
        islandBorderHeight: border,
        islandRadius: 0.75,
        islandFalloff: 2,
        islandNoiseWarp: 0.15,
      }),
    )
    const { width, height, data } = map
    const storedBorder = Math.fround(border)

    // Every boundary sample sits exactly on the border height.
    for (let column = 0; column < width; column++) {
      assert.equal(data[column], storedBorder)
      assert.equal(data[(height - 1) * width + column], storedBorder)
    }
    for (let row = 0; row < height; row++) {
      assert.equal(data[row * width], storedBorder)
      assert.equal(data[row * width + width - 1], storedBorder)
    }

    const center = data[Math.floor(height / 2) * width + Math.floor(width / 2)]
    assert.ok(center > border, 'center rises above the flat border')
    const { min, max } = range(data)
    assert.ok(min >= border - 1e-6)
    assert.ok(max <= 1)
    assert.ok(max > border + 0.1)
  })

  it('keeps island edges flat even at full radius and with shoreline warp', () => {
    const border = 0.35
    const map = generateHeightmap(
      params({
        resolution: 65,
        islandMode: true,
        islandBorderHeight: border,
        islandRadius: 1,
        islandFalloff: 0.5,
        islandNoiseWarp: 0.5,
      }),
    )
    const { width, height, data } = map
    const storedBorder = Math.fround(border)

    for (let column = 0; column < width; column++) {
      assert.equal(data[column], storedBorder)
      assert.equal(data[(height - 1) * width + column], storedBorder)
    }
    for (let row = 0; row < height; row++) {
      assert.equal(data[row * width], storedBorder)
      assert.equal(data[row * width + width - 1], storedBorder)
    }
  })

  it('is deterministic in island mode and ignores island params when disabled', () => {
    const config = params({
      resolution: 65,
      islandMode: true,
      islandBorderHeight: 0.1,
      islandRadius: 0.8,
      islandFalloff: 2.4,
      islandNoiseWarp: 0.2,
    })
    const first = generateHeightmap(config)
    const second = generateHeightmap(config)
    assert.deepEqual(first.data, second.data)

    const differentSeed = generateHeightmap({ ...config, seed: 'strata-test-2' })
    assert.notDeepEqual(first.data, differentSeed.data)

    const offA = generateHeightmap(
      params({ resolution: 65, islandMode: false, islandBorderHeight: 0, islandRadius: 0.5 }),
    )
    const offB = generateHeightmap(
      params({ resolution: 65, islandMode: false, islandBorderHeight: 0.9, islandRadius: 1 }),
    )
    assert.deepEqual(offA.data, offB.data)
  })

  it('widens the mountain with islandRadius and flattens it with islandFalloff', () => {
    const mean = (data: Float32Array) => {
      let sum = 0
      for (let i = 0; i < data.length; i++) sum += data[i]
      return sum / data.length
    }
    const base = {
      resolution: 97,
      islandMode: true,
      islandBorderHeight: 0,
      islandNoiseWarp: 0,
    }

    const narrow = generateHeightmap(params({ ...base, islandRadius: 0.45, islandFalloff: 2 }))
    const wide = generateHeightmap(params({ ...base, islandRadius: 0.9, islandFalloff: 2 }))
    assert.ok(mean(wide.data) > mean(narrow.data))

    const gentle = generateHeightmap(params({ ...base, islandRadius: 0.8, islandFalloff: 0.5 }))
    const steep = generateHeightmap(params({ ...base, islandRadius: 0.8, islandFalloff: 4 }))
    assert.ok(mean(gentle.data) > mean(steep.data))

    const smooth = generateHeightmap(params({ ...base, islandRadius: 0.8, islandNoiseWarp: 0 }))
    const warped = generateHeightmap(params({ ...base, islandRadius: 0.8, islandNoiseWarp: 0.3 }))
    assert.notDeepEqual(smooth.data, warped.data)
  })

  it('adds irregular coastline detail and jaggedness while keeping edges flat', () => {
    const border = 0.1
    const base = {
      resolution: 129,
      islandMode: true,
      islandBorderHeight: border,
      islandRadius: 0.78,
      islandFalloff: 2,
      islandNoiseWarp: 0,
      coastalShelfWidth: 0.14,
    }
    const smooth = generateHeightmap(
      params({ ...base, coastDetail: 0, coastJaggedness: 0 }),
    )
    const detailed = generateHeightmap(
      params({ ...base, coastDetail: 0.9, coastJaggedness: 0 }),
    )
    const jagged = generateHeightmap(
      params({ ...base, coastDetail: 0.9, coastJaggedness: 0.95 }),
    )

    assert.notDeepEqual(smooth.data, detailed.data)
    assert.notDeepEqual(detailed.data, jagged.data)

    // Shoreline shape is measured by marching 180 rays outward and recording
    // the last radius that rises above the flat border. Variance captures
    // coves/headlands; total angular variation captures jagged creases.
    const shorelineShape = (data: Float32Array) => {
      const size = 129
      const center = (size - 1) / 2
      const radii: number[] = []
      for (let step = 0; step < 180; step++) {
        const angle = (step / 180) * Math.PI * 2
        const cos = Math.cos(angle)
        const sin = Math.sin(angle)
        let last = 0
        for (let r = 0.05; r <= 1; r += 0.005) {
          const column = Math.round(center + cos * r * center)
          const row = Math.round(center + sin * r * center)
          if (data[row * size + column] > border + 1e-6) {
            last = r
          }
        }
        radii.push(last)
      }
      const mean = radii.reduce((sum, value) => sum + value, 0) / radii.length
      let roughness = 0
      for (let i = 0; i < radii.length; i++) {
        roughness += Math.abs(radii[(i + 1) % radii.length] - radii[i])
      }
      const variance =
        radii.reduce((sum, value) => sum + (value - mean) * (value - mean), 0) /
        radii.length
      return { variance, roughness }
    }

    const smoothShape = shorelineShape(smooth.data)
    const detailedShape = shorelineShape(detailed.data)
    const jaggedShape = shorelineShape(jagged.data)

    // A smooth zero-warp coast is circular apart from pixel quantization.
    assert.ok(smoothShape.variance < 1e-4)
    assert.ok(
      detailedShape.variance > 1e-3,
      'coast detail should carve coves and headlands',
    )
    assert.ok(
      jaggedShape.roughness > detailedShape.roughness * 1.05,
      'jaggedness should add sharper angular shoreline variation',
    )

    // Extreme coastline settings still land exactly on the border height.
    const full = generateHeightmap(
      params({
        resolution: 65,
        islandMode: true,
        islandBorderHeight: border,
        islandRadius: 1,
        islandFalloff: 1,
        islandNoiseWarp: 0.5,
        coastDetail: 1,
        coastJaggedness: 1,
        coastalShelfWidth: 0,
      }),
    )
    const storedBorder = Math.fround(border)
    for (let column = 0; column < full.width; column++) {
      assert.equal(full.data[column], storedBorder)
      assert.equal(full.data[(full.height - 1) * full.width + column], storedBorder)
    }
    for (let row = 0; row < full.height; row++) {
      assert.equal(full.data[row * full.width], storedBorder)
      assert.equal(full.data[row * full.width + full.width - 1], storedBorder)
    }
  })

  it('shapes island falloff across coastalShelfWidth', () => {
    const mean = (data: Float32Array) => {
      let sum = 0
      for (let i = 0; i < data.length; i++) sum += data[i]
      return sum / data.length
    }
    const base = {
      resolution: 97,
      islandMode: true,
      islandBorderHeight: 0,
      islandRadius: 0.8,
      islandFalloff: 2,
      islandNoiseWarp: 0,
      coastDetail: 0,
      coastJaggedness: 0,
    }
    const sheer = generateHeightmap(params({ ...base, coastalShelfWidth: 0 }))
    const narrow = generateHeightmap(params({ ...base, coastalShelfWidth: 0.05 }))
    const wide = generateHeightmap(params({ ...base, coastalShelfWidth: 0.35 }))

    assert.ok(mean(sheer.data) > mean(narrow.data))
    assert.ok(mean(narrow.data) > mean(wide.data))

    // Compare against the unmasked mountain to recover the applied mask. A
    // zero-width shelf is a crisp step (masks are only 0 or 1); a wide shelf
    // contains many partial mask samples.
    const unmasked = generateHeightmap(params({ ...base, islandMode: false }))
    const partialMaskCount = (masked: Float32Array) => {
      let count = 0
      for (let i = 0; i < masked.length; i++) {
        const full = unmasked.data[i]
        if (full > 1e-4) {
          const mask = masked[i] / full
          if (mask > 1e-4 && mask < 1 - 1e-4) {
            count++
          }
        }
      }
      return count
    }

    assert.equal(partialMaskCount(sheer.data), 0)
    assert.ok(partialMaskCount(wide.data) > 200)
  })

  it('breaks ridges into fault blocks with breakOffStrength and breakOffScale', () => {
    const base = {
      resolution: 129,
      valleyFloor: 0,
      invert: false,
      islandMode: false,
      cliffSteepness: 0,
    }
    const intact = generateHeightmap(params({ ...base, breakOffStrength: 0 }))
    const fractured = generateHeightmap(params({ ...base, breakOffStrength: 0.85 }))
    const fine = generateHeightmap(
      params({ ...base, breakOffStrength: 0.85, breakOffScale: 12 }),
    )

    assert.notDeepEqual(intact.data, fractured.data)
    assert.notDeepEqual(fractured.data, fine.data)
    assert.deepEqual(range(intact.data), { min: 0, max: 1 })
    assert.deepEqual(range(fractured.data), { min: 0, max: 1 })
    assert.deepEqual(range(fine.data), { min: 0, max: 1 })

    // With break-off disabled, breakOffScale has no effect.
    const offA = generateHeightmap(params({ ...base, breakOffStrength: 0, breakOffScale: 1 }))
    const offB = generateHeightmap(params({ ...base, breakOffStrength: 0, breakOffScale: 15 }))
    assert.deepEqual(offA.data, offB.data)

    // The fracture pattern is deterministic and seed-dependent.
    const config = params({
      ...base,
      breakOffStrength: 0.8,
      breakOffScale: 5.5,
      cliffSteepness: 0.7,
      islandMode: true,
      islandBorderHeight: 0.04,
      coastDetail: 0.85,
      coastJaggedness: 0.8,
    })
    assert.deepEqual(generateHeightmap(config).data, generateHeightmap(config).data)
    assert.notDeepEqual(
      generateHeightmap(config).data,
      generateHeightmap({ ...config, seed: 'strata-test-2' }).data,
    )
  })

  it('steepens mid slopes with cliffSteepness while keeping extremes', () => {
    const base = {
      resolution: 129,
      valleyFloor: 0,
      invert: false,
      islandMode: false,
      breakOffStrength: 0,
    }
    const gentle = generateHeightmap(params({ ...base, cliffSteepness: 0 }))
    const steep = generateHeightmap(params({ ...base, cliffSteepness: 1 }))

    assert.deepEqual(range(gentle.data), { min: 0, max: 1 })
    assert.deepEqual(range(steep.data), { min: 0, max: 1 })
    assert.notDeepEqual(gentle.data, steep.data)

    const middleShare = (data: Float32Array) => {
      let count = 0
      for (let i = 0; i < data.length; i++) {
        if (data[i] > 0.2 && data[i] < 0.8) count++
      }
      return count / data.length
    }
    const spread = (data: Float32Array) => {
      let sum = 0
      for (let i = 0; i < data.length; i++) sum += Math.abs(data[i] - 0.5)
      return sum / data.length
    }

    assert.ok(middleShare(steep.data) < middleShare(gentle.data))
    assert.ok(spread(steep.data) > spread(gentle.data))
  })

  it('relaxes steep slopes with thermal erosion while staying bounded', () => {
    const size = 129
    const base = {
      resolution: size,
      valleyFloor: 0,
      invert: false,
      islandMode: false,
      cliffSteepness: 0,
      breakOffStrength: 0,
      erosionIterations: 0,
    }
    const off = generateHeightmap(params(base))
    const erodedConfig = {
      ...base,
      erosionIterations: 10,
      erosionTalus: 0.004,
      erosionStrength: 0.45,
    }
    const eroded = generateHeightmap(params(erodedConfig))
    const again = generateHeightmap(params(erodedConfig))
    const zeroStrength = generateHeightmap(
      params({ ...base, erosionIterations: 10, erosionStrength: 0 }),
    )
    const zeroIterations = generateHeightmap(
      params({ ...base, erosionIterations: 0, erosionTalus: 0.02, erosionStrength: 1 }),
    )

    assert.deepEqual(zeroStrength.data, off.data)
    assert.deepEqual(zeroIterations.data, off.data)
    assert.deepEqual(eroded.data, again.data)
    assert.notDeepEqual(eroded.data, off.data)

    const erodedRange = range(eroded.data)
    assert.ok(erodedRange.min >= 0 && erodedRange.max <= 1)

    const totalVariation = (data: Float32Array) => {
      let sum = 0
      for (let row = 0; row < size; row++) {
        const rowStart = row * size
        for (let column = 0; column < size - 1; column++) {
          sum += Math.abs(data[rowStart + column] - data[rowStart + column + 1])
        }
      }
      for (let row = 0; row < size - 1; row++) {
        for (let column = 0; column < size; column++) {
          sum += Math.abs(data[row * size + column] - data[(row + 1) * size + column])
        }
      }
      return sum
    }
    const mean = (data: Float32Array) => {
      let sum = 0
      for (let i = 0; i < data.length; i++) sum += data[i]
      return sum / data.length
    }
    const correlation = (a: Float32Array, b: Float32Array) => {
      const meanA = mean(a)
      const meanB = mean(b)
      let covariance = 0
      let varianceA = 0
      let varianceB = 0
      for (let i = 0; i < a.length; i++) {
        const da = a[i] - meanA
        const db = b[i] - meanB
        covariance += da * db
        varianceA += da * da
        varianceB += db * db
      }
      return covariance / Math.sqrt(varianceA * varianceB)
    }

    const offVariation = totalVariation(off.data)
    assert.ok(totalVariation(eroded.data) < offVariation)
    // Material is conserved away from clamped extremes, so the mean holds.
    assert.ok(Math.abs(mean(eroded.data) - mean(off.data)) < 1e-4)
    // Broad ridge shapes survive; erosion only softens steep local slopes.
    assert.ok(correlation(off.data, eroded.data) > 0.95)

    const lowTalus = generateHeightmap(
      params({ ...base, erosionIterations: 8, erosionTalus: 0.0005, erosionStrength: 0.45 }),
    )
    const highTalus = generateHeightmap(
      params({ ...base, erosionIterations: 8, erosionTalus: 0.02, erosionStrength: 0.45 }),
    )
    const gentle = generateHeightmap(
      params({ ...base, erosionIterations: 8, erosionTalus: 0.004, erosionStrength: 0.1 }),
    )
    const strong = generateHeightmap(
      params({ ...base, erosionIterations: 8, erosionTalus: 0.004, erosionStrength: 1 }),
    )

    assert.ok(totalVariation(lowTalus.data) < totalVariation(highTalus.data))
    assert.ok(totalVariation(highTalus.data) < offVariation)
    assert.ok(totalVariation(strong.data) < totalVariation(gentle.data))
    assert.ok(totalVariation(gentle.data) < offVariation)
  })

  it('keeps island borders pinned while eroding inland terrain', () => {
    const border = 0.08
    const config = params({
      resolution: 97,
      islandMode: true,
      islandBorderHeight: border,
      islandRadius: 0.82,
      islandFalloff: 2.3,
      islandNoiseWarp: 0.2,
      coastDetail: 0.8,
      coastJaggedness: 0.75,
      coastalShelfWidth: 0.1,
      erosionIterations: 24,
      erosionTalus: 0.0005,
      erosionStrength: 1,
    })
    const plain = generateHeightmap({ ...config, erosionIterations: 0 })
    const eroded = generateHeightmap(config)
    const storedBorder = Math.fround(border)

    for (let column = 0; column < eroded.width; column++) {
      assert.equal(eroded.data[column], storedBorder)
      assert.equal(eroded.data[(eroded.height - 1) * eroded.width + column], storedBorder)
    }
    for (let row = 0; row < eroded.height; row++) {
      assert.equal(eroded.data[row * eroded.width], storedBorder)
      assert.equal(eroded.data[row * eroded.width + eroded.width - 1], storedBorder)
    }

    assert.notDeepEqual(eroded.data, plain.data)
    const erodedRange = range(eroded.data)
    assert.ok(erodedRange.min >= border - 1e-6)
    assert.ok(erodedRange.max <= 1)
    const center = eroded.data[48 * eroded.width + 48]
    assert.ok(center > border + 0.05)
  })

  it('flattens edges toward valleyFloor outside island mode when edgeFlatten is enabled', () => {
    const size = 129
    const base = {
      resolution: size,
      valleyFloor: 0.15,
      invert: false,
      islandMode: false,
    }
    const off = generateHeightmap(params({ ...base, edgeFlatten: 0 }))
    const again = generateHeightmap(params({ ...base, edgeFlatten: 0 }))
    const half = generateHeightmap(params({ ...base, edgeFlatten: 0.5 }))
    const full = generateHeightmap(params({ ...base, edgeFlatten: 1 }))
    const target = Math.fround(base.valleyFloor)

    assert.deepEqual(off.data, again.data)
    assert.notDeepEqual(half.data, off.data)
    assert.notDeepEqual(full.data, half.data)

    // At full strength the entire outer ring equals valleyFloor exactly.
    for (let column = 0; column < size; column++) {
      assert.equal(full.data[column], target)
      assert.equal(full.data[(size - 1) * size + column], target)
    }
    for (let row = 0; row < size; row++) {
      assert.equal(full.data[row * size], target)
      assert.equal(full.data[row * size + size - 1], target)
    }

    // Half strength blends the border halfway toward the target.
    for (let column = 0; column < size; column++) {
      const expected = off.data[column] + (base.valleyFloor - off.data[column]) * 0.5
      assert.ok(Math.abs(half.data[column] - expected) < 1e-6)
    }

    // The interior beyond the 15% border band is untouched, and heights stay bounded.
    const center = (size - 1) / 2
    assert.equal(full.data[center * size + center], off.data[center * size + center])
    const fullRange = range(full.data)
    assert.ok(fullRange.min >= 0 && fullRange.max <= 1)

    // Without a raised valley floor, the default target is zero.
    const zeroTarget = generateHeightmap(
      params({ resolution: 65, valleyFloor: 0, islandMode: false, edgeFlatten: 1 }),
    )
    for (let column = 0; column < 65; column++) {
      assert.equal(zeroTarget.data[column], 0)
      assert.equal(zeroTarget.data[64 * 65 + column], 0)
    }
  })

  it('targets islandBorderHeight when edgeFlatten is enabled in island mode', () => {
    const size = 129
    const base = {
      resolution: size,
      islandMode: true,
      islandBorderHeight: 0.3,
      islandRadius: 0.95,
      islandFalloff: 1,
      islandNoiseWarp: 0,
      coastDetail: 0,
      coastJaggedness: 0,
      coastalShelfWidth: 0.4,
    }
    const off = generateHeightmap(params({ ...base, edgeFlatten: 0 }))
    const flattened = generateHeightmap(params({ ...base, edgeFlatten: 1 }))
    const storedTarget = Math.fround(base.islandBorderHeight)

    // Border ring stays pinned to the island border height.
    for (let column = 0; column < size; column++) {
      assert.equal(flattened.data[column], storedTarget)
      assert.equal(flattened.data[(size - 1) * size + column], storedTarget)
    }
    for (let row = 0; row < size; row++) {
      assert.equal(flattened.data[row * size], storedTarget)
      assert.equal(flattened.data[row * size + size - 1], storedTarget)
    }

    // Island edges were already pinned; flattening pulls interior shelf areas
    // toward the border target while leaving the center untouched.
    assert.notDeepEqual(flattened.data, off.data)
    const center = (size - 1) / 2
    assert.equal(flattened.data[center * size + center], off.data[center * size + center])
    const flattenedRange = range(flattened.data)
    assert.ok(flattenedRange.min >= base.islandBorderHeight - 1e-6)
    assert.ok(flattenedRange.max <= 1)
  })

  it('rejects invalid parameters', () => {
    assert.throws(() => generateHeightmap(params({ resolution: 0 })), RangeError)
    assert.throws(() => generateHeightmap(params({ resolution: 64.5 })), RangeError)
    assert.throws(() => generateHeightmap(params({ scale: 0 })), RangeError)
    assert.throws(() => generateHeightmap(params({ octaves: 0 })), RangeError)
    assert.throws(() => generateHeightmap(params({ gain: 1.5 })), RangeError)
    assert.throws(() => generateHeightmap(params({ ridgeSharpness: -1 })), RangeError)
    assert.throws(
      () => generateHeightmap(params({ warpStrength: 0.2, warpScale: 0 })),
      RangeError,
    )
    assert.throws(() => generateHeightmap(params({ valleyFloor: 1.1 })), RangeError)
    assert.throws(() => generateHeightmap(params({ terraceSteps: -1 })), RangeError)
    assert.throws(() => generateHeightmap(params({ terraceStrength: 2 })), RangeError)
    assert.throws(() => generateHeightmap(params({ breakOffStrength: -0.1 })), RangeError)
    assert.throws(() => generateHeightmap(params({ breakOffStrength: 1.1 })), RangeError)
    assert.throws(() => generateHeightmap(params({ breakOffScale: 0.4 })), RangeError)
    assert.throws(() => generateHeightmap(params({ breakOffScale: 16.5 })), RangeError)
    assert.throws(() => generateHeightmap(params({ cliffSteepness: -0.1 })), RangeError)
    assert.throws(() => generateHeightmap(params({ cliffSteepness: 1.1 })), RangeError)
    assert.throws(() => generateHeightmap(params({ erosionIterations: -1 })), RangeError)
    for (const edit of [{ rainStrength: 0 }, { rainStrength: 1.1 }, { rainUnevenness: -0.1 }, { rainEnabled: 1 }]) {
      assert.throws(() => generateHeightmap(params(edit as Partial<TerrainParams>)), RangeError)
    }
    assert.throws(() => generateHeightmap(params({ erosionIterations: 41 })), RangeError)
    assert.throws(() => generateHeightmap(params({ erosionIterations: 1.5 })), RangeError)
    assert.throws(() => generateHeightmap(params({ erosionTalus: 0.0004 })), RangeError)
    assert.throws(() => generateHeightmap(params({ erosionTalus: 0.0201 })), RangeError)
    assert.throws(() => generateHeightmap(params({ erosionStrength: -0.1 })), RangeError)
    assert.throws(() => generateHeightmap(params({ erosionStrength: 1.1 })), RangeError)
    assert.throws(() => generateHeightmap(params({ islandBorderHeight: -0.1 })), RangeError)
    assert.throws(() => generateHeightmap(params({ islandBorderHeight: 1.1 })), RangeError)
    assert.throws(() => generateHeightmap(params({ islandRadius: 0.05 })), RangeError)
    assert.throws(() => generateHeightmap(params({ islandRadius: 1.1 })), RangeError)
    assert.throws(() => generateHeightmap(params({ islandFalloff: 0 })), RangeError)
    assert.throws(() => generateHeightmap(params({ islandFalloff: 5.5 })), RangeError)
    assert.throws(() => generateHeightmap(params({ islandNoiseWarp: -0.1 })), RangeError)
    assert.throws(() => generateHeightmap(params({ islandNoiseWarp: 0.6 })), RangeError)
    assert.throws(() => generateHeightmap(params({ coastDetail: -0.1 })), RangeError)
    assert.throws(() => generateHeightmap(params({ coastDetail: 1.1 })), RangeError)
    assert.throws(() => generateHeightmap(params({ coastJaggedness: -0.1 })), RangeError)
    assert.throws(() => generateHeightmap(params({ coastJaggedness: 1.1 })), RangeError)
    assert.throws(() => generateHeightmap(params({ coastalShelfWidth: -0.1 })), RangeError)
    assert.throws(() => generateHeightmap(params({ coastalShelfWidth: 0.6 })), RangeError)
    assert.throws(() => generateHeightmap(params({ edgeFlatten: -0.1 })), RangeError)
    assert.throws(() => generateHeightmap(params({ edgeFlatten: 1.1 })), RangeError)
    assert.throws(() => generateHeightmap(params({ edgeFlatten: Number.NaN })), RangeError)
    assert.throws(
      () => generateHeightmap(params({ islandMode: 'yes' as unknown as boolean })),
      RangeError,
    )
  })
})
