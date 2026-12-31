/**
 * Where water runs on a square grid of heights: the ground is flooded inwards
 * from the places water leaves it, lowest first (a "priority flood").
 */
export interface Drainage {
  /** Height that water has to reach to run off; above the ground in hollows. */
  fill: Float32Array
  /** Node each node drains to, or -1 where water leaves the grid. */
  next: Int32Array
  /** All nodes, every one after the node it drains to. */
  order: Int32Array
}

const FLOAT = new Float32Array(1)
const BITS = new Uint32Array(FLOAT.buffer)
/** More than the nodes that one queue ever takes; keys stay exact below 2^53. */
const TURNS = 2 ** 22

/**
 * Nodes waiting to be visited: lowest first, then first come, first served.
 * Heights are Float32 values of 0 to 1. Their bits sort like the heights
 * themselves, so height and turn fit in one number.
 */
export class LowestFirst {
  private keys: Float64Array
  private nodes: Int32Array
  private turn = 0
  size = 0

  constructor(capacity = 1024) {
    this.keys = new Float64Array(capacity)
    this.nodes = new Int32Array(capacity)
  }

  /** Height of the node that `pop` returns next. */
  get lowest(): number {
    if (this.size === 0) return Infinity
    BITS[0] = Math.floor(this.keys[0] / TURNS)
    return FLOAT[0]
  }

  push(node: number, height: number): void {
    if (this.size === this.nodes.length) this.grow()
    const { keys, nodes } = this
    FLOAT[0] = height
    const key = BITS[0] * TURNS + this.turn++
    let i = this.size++
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (keys[parent] <= key) break
      keys[i] = keys[parent]
      nodes[i] = nodes[parent]
      i = parent
    }
    keys[i] = key
    nodes[i] = node
  }

  pop(): number {
    const { keys, nodes } = this
    const result = nodes[0]
    const size = --this.size
    const key = keys[size]
    let i = 0
    for (;;) {
      let child = 2 * i + 1
      if (child >= size) break
      if (child + 1 < size && keys[child + 1] < keys[child]) child++
      if (keys[child] > key) break
      keys[i] = keys[child]
      nodes[i] = nodes[child]
      i = child
    }
    keys[i] = key
    nodes[i] = nodes[size]
    return result
  }

  private grow(): void {
    const keys = new Float64Array(this.keys.length * 2)
    const nodes = new Int32Array(keys.length)
    keys.set(this.keys)
    nodes.set(this.nodes)
    this.keys = keys
    this.nodes = nodes
  }
}

/** Call `visit` for the up to eight neighbours of a node. */
export function forNeighbours(node: number, count: number, visit: (other: number) => void): void {
  const column = node % count
  const row = (node - column) / count
  for (let r = row > 0 ? row - 1 : 0; r <= row + 1 && r < count; r++) {
    for (let c = column > 0 ? column - 1 : 0; c <= column + 1 && c < count; c++) {
      const other = r * count + c
      if (other !== node) visit(other)
    }
  }
}

/** Drain a grid of `count` x `count` heights into the nodes marked in `sinks`. */
export function drain(heights: Float32Array, count: number, sinks: Uint8Array): Drainage {
  const total = heights.length
  const fill = new Float32Array(total)
  const next = new Int32Array(total).fill(-1)
  const order = new Int32Array(total)
  const seen = new Uint8Array(total)
  const queue = new LowestFirst(4096)
  for (let i = 0; i < total; i++) {
    if (sinks[i] === 0) continue
    seen[i] = 1
    fill[i] = heights[i]
    queue.push(i, heights[i])
  }
  // Nodes in a hollow are all at its water level, so they need no sorting.
  const hollow = new Int32Array(total)
  let first = 0
  let last = 0
  let done = 0
  // In the order of rows and columns, as `forNeighbours` visits them.
  const around = [-count - 1, -count, -count + 1, -1, 1, count - 1, count, count + 1]
  while (first < last || queue.size > 0) {
    // Nodes that were already waiting at the same level go first.
    const node =
      first < last && queue.lowest > fill[hollow[first]] ? hollow[first++] : queue.pop()
    order[done++] = node
    const level = fill[node]
    const column = node % count
    const inside = column > 0 && column < count - 1
    for (let i = 0; i < 8; i++) {
      const other = node + around[i]
      if (other < 0 || other >= total || seen[other] === 1) continue
      // At the sides, the grid does not go on in the next row.
      if (!inside && Math.abs((other % count) - column) > 1) continue
      seen[other] = 1
      next[other] = node
      if (heights[other] > level) {
        fill[other] = heights[other]
        queue.push(other, heights[other])
      } else {
        fill[other] = level
        hollow[last++] = other
      }
    }
  }
  return { fill, next, order: order.subarray(0, done) }
}
