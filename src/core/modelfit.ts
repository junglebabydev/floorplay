// Fits a real 3D model of a piece of furniture to the size the person gave. The size always wins: a model
// is stretched to fill width x depth x height exactly, so "does it fit" stays right whatever the model looks like.
import type { FurnitureItem, FurnitureKind, ModelRef } from './types'

/** Pieces whose back is taller than their front, which tells which way a model faces. */
const TALL_BACK: FurnitureKind[] = ['sofa', 'armchair', 'dining-chair', 'office-chair', 'high-chair', 'bed', 'toilet']

export type Turn = ModelRef['turn']
export const nextTurn = (t: Turn): Turn => ((t + 90) % 360) as Turn

/** Width, depth and height of the model once turned. */
export function turnedSize(m: Pick<ModelRef, 'turn' | 'size'>): [w: number, d: number, h: number] {
  const [w, d, h] = m.size
  return m.turn % 180 ? [d, w, h] : [w, d, h]
}

/** How much to stretch the turned model along its width, depth and height. */
export function fitScale(item: Pick<FurnitureItem, 'w' | 'd' | 'h'>, m: Pick<ModelRef, 'turn' | 'size'>): [w: number, d: number, h: number] {
  const [w, d, h] = turnedSize(m)
  return [item.w / w, item.d / d, item.h / h]
}

/**
 * When a model has to be stretched a lot, its own depth and height at the width the person gave, in metres.
 * That usually means the size is wrong, or the model faces the wrong way. Null when the shape matches.
 */
export function stretched(item: Pick<FurnitureItem, 'w' | 'd' | 'h'>, m: Pick<ModelRef, 'turn' | 'size'>, tolerance = 1.3): { d: number; h: number } | null {
  const s = fitScale(item, m)
  if (Math.max(...s) / Math.min(...s) <= tolerance) return null
  const [, d, h] = turnedSize(m)
  return { d: d * s[0], h: h * s[0] }
}

/** Calls `fn` with x, y, z of at most `most` points spread over the list. */
function sample(pos: ArrayLike<number>, most: number, fn: (x: number, y: number, z: number) => void) {
  const n = Math.floor(pos.length / 3), step = Math.max(1, Math.ceil(n / most))
  for (let i = 0; i < n; i += step) fn(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2])
}

/**
 * Degrees to turn a model (clockwise from above) so its sides line up with the axes: models made from a photo
 * can come out at an angle. 0 when it is straight already or has no clear sides, such as a round table.
 */
export function squareYaw(pos: ArrayLike<number>): number {
  const pts: [number, number][] = []
  sample(pos, 4000, (x, _y, z) => pts.push([x, z]))
  const area = (deg: number) => {
    const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180)
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
    for (const [x, z] of pts) {
      const X = x * c - z * s, Z = x * s + z * c
      if (X < x0) x0 = X
      if (X > x1) x1 = X
      if (Z < z0) z0 = Z
      if (Z > z1) z1 = Z
    }
    return (x1 - x0) * (z1 - z0)
  }
  if (!pts.length) return 0
  let best = 0, least = area(0) * 0.95
  for (let a = -44; a <= 45; a++) { const v = area(a); if (v < least) { least = v; best = a } }
  return best
}

/** The way a model most likely faces, from the shape of its sides and, for seats and beds, its tall back. */
export function guessTurn(item: Pick<FurnitureItem, 'kind' | 'w' | 'd'>, size: ModelRef['size'], pos: ArrayLike<number>): Turn {
  const [w, d, h] = size
  const off = (a: number, b: number) => Math.abs(Math.log(a / b))
  const straight = off(w / d, item.w / item.d), sideways = off(d / w, item.w / item.d)
  const either = Math.abs(straight - sideways) < 0.15
  const turns: Turn[] = either ? [0, 90, 180, 270] : straight < sideways ? [0, 180] : [90, 270]
  if (!TALL_BACK.includes(item.kind)) return turns[0]
  let bottom = Infinity
  sample(pos, 20000, (_x, y) => { bottom = Math.min(bottom, y) })
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
  sample(pos, 20000, (x, y, z) => {
    if (y - bottom < h * 0.8) return
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z)
  })
  // Where the tall part sits, from -0.5 to 0.5 of the model's size. The back belongs at -z.
  const x = (x0 + x1) / 2 / w, z = (z0 + z1) / 2 / d
  const depth: Record<Turn, number> = { 0: z, 90: x, 180: -z, 270: -x }
  return turns.reduce((best, t) => (depth[t] < depth[best] - 0.05 ? t : best), turns[0])
}
