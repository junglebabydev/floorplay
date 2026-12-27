// Which kitchen pieces stand together, so they can be drawn as one kitchen: a single worktop along the wall and
// around corners, no doors where another run stands in front, and tiles between the worktop and the cabinets.
// Worked out from where the pieces are. Nothing is saved, so moving a piece away gives it its own ends back.
import { footprint, rotate, sub } from './geometry'
import type { FurnitureItem, FurnitureKind, Vec2 } from './types'

const BASE: FurnitureKind[] = ['kitchen-counter', 'kitchen-sink', 'hob', 'dishwasher']
const HUNG: FurnitureKind[] = ['wall-cabinet', 'cooker-hood']
const TOUCH = 0.025

export interface Joins {
  /** The worktop, or the row of cabinets, carries on past this end. Left is the -x end, seen from behind. */
  left: boolean
  right: boolean
  /** The part of the front that another run stands against, from the middle of the piece. */
  covered?: [number, number]
  /** Height above the floor of what hangs over the worktop. */
  hangs?: number
}

/** How a kitchen piece meets the ones around it. Undefined for other furniture. */
export function joinsOf(it: FurnitureItem, all: FurnitureItem[]): Joins | undefined {
  const hung = HUNG.includes(it.kind)
  if (!hung && !BASE.includes(it.kind)) return undefined
  const out: Joins = { left: false, right: false }, w = it.w / 2, d = it.d / 2
  for (const o of all) {
    if (o === it || o.id === it.id) continue
    const hangs = HUNG.includes(o.kind)
    if (!hangs && !BASE.includes(o.kind)) continue
    const local = footprint(o).map((q): Vec2 => rotate(sub(q, [it.x, it.y]), -it.rotation)), xs = local.map((q) => q[0]), ys = local.map((q) => q[1])
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
    const turn = (((o.rotation - it.rotation) % 360) + 360) % 360
    const near = (a: number, b: number) => Math.abs(a - b) < TOUCH, same = turn < 1 || turn > 359, square = Math.abs(turn - 90) < 1 || Math.abs(turn - 270) < 1
    if (!hung && hangs) {
      const shared = Math.min(x1, w) - Math.max(x0, -w)
      if (same && shared > 0.1 && Math.abs(y0 + d) < 0.08 && (o.elevation ?? 0) > it.h) out.hangs = Math.min(out.hangs ?? Infinity, o.elevation ?? 0)
      continue
    }
    if (hung !== hangs || Math.abs((o.elevation ?? 0) + (hung ? 0 : o.h) - (it.elevation ?? 0) - (hung ? 0 : it.h)) > 0.03) continue
    if (same && near(y0, -d)) {
      if (near(x1, -w)) out.left = true
      if (near(x0, w)) out.right = true
    }
    if (!square) continue
    // This piece runs into the front of one that turns the corner.
    if (y1 > -d + 0.1 && y0 < d - 0.1) {
      if (near(x0, w)) out.right ||= facing(o, it, 1)
      if (near(x1, -w)) out.left ||= facing(o, it, -1)
    }
    // Another run stands against the front of this one.
    if (near(y0, d) && Math.min(x1, w) - Math.max(x0, -w) > 0.05) {
      const from = Math.max(x0, -w), to = Math.min(x1, w)
      out.covered = out.covered ? [Math.min(out.covered[0], from), Math.max(out.covered[1], to)] : [from, to]
    }
  }
  return out
}

/** Whether `o`, beside the given end of `it`, has its front towards it. */
function facing(o: FurnitureItem, it: FurnitureItem, side: 1 | -1): boolean {
  const front = rotate(rotate([0, 1], o.rotation), -it.rotation)
  return front[0] * side < -0.9
}
