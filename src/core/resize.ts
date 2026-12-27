// Resizing a piece: by dragging one of its edges or corners on the plan (the side across from it stays where it is),
// or to a typed size (a side that stands against a wall or another piece stays where it is).
import { clearances, type Gap } from './clearance'
import { add, rotate, sub } from './geometry'
import type { FurnitureItem, Project, Vec2 } from './types'

/** Which side a handle moves: x is -1 or 1 for the ends of the width, y is -1 (back) or 1 (front) for the depth, 0 for neither. */
export type Handle = readonly [x: -1 | 0 | 1, y: -1 | 0 | 1]
export const CORNERS: Handle[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
export const EDGES: Handle[] = [[0, -1], [1, 0], [0, 1], [-1, 0]]

type Box = Pick<FurnitureItem, 'x' | 'y' | 'w' | 'd' | 'rotation'>

/** The smallest a drag makes a side, in metres. Smaller sizes can be typed. */
const SMALLEST = 0.05

/** Where a handle is on the plan, moved `out` metres away from the piece. */
export const handleAt = (it: Box, [hx, hy]: Handle, out = 0): Vec2 =>
  add(rotate([hx * (it.w / 2 + out), hy * (it.d / 2 + out)], it.rotation), [it.x, it.y])

/** How close a dragged edge has to come to a wall or another piece to meet it, in metres. */
const SNAP = 0.05
/** Sides this close to a wall or another piece count as standing against it. New pieces are placed about 5 cm off the wall. */
const AGAINST = 0.06

type Sized = Pick<FurnitureItem, 'x' | 'y' | 'w' | 'd'>

/** The piece at a new width and depth, with the middle, an edge or a corner kept still. */
function grow(it: Box, w: number, d: number, [hx, hy]: Handle): Sized {
  const [x, y] = add(rotate([(hx * (w - it.w)) / 2, (hy * (d - it.d)) / 2], it.rotation), [it.x, it.y])
  return { x, y, w, d }
}

/** The piece at a typed size. Against a wall or in a row, the side that touches stays and the free side moves. */
export function sizeTo(p: Pick<Project, 'walls' | 'openings' | 'stairs' | 'furniture'>, it: FurnitureItem, side: 'w' | 'd', metres: number): Sized {
  const touching = new Set(clearances(p, it).filter((g) => g.distance <= AGAINST).map((g) => g.side))
  const [first, second] = side === 'w' ? (['left', 'right'] as const) : (['back', 'front'] as const)
  const way = touching.has(first) ? 1 : touching.has(second) ? -1 : 0
  return side === 'w' ? grow(it, metres, it.d, [way, 0]) : grow(it, it.w, metres, [0, way])
}

/**
 * The piece after its handle is dragged from one plan point to another. A side that changes ends on a whole
 * centimetre, or exactly at the wall or piece it comes close to when the space around the piece (`gaps`) is given.
 */
export function resizeItem(start: Box, [hx, hy]: Handle, from: Vec2, to: Vec2, gaps: Gap[] = []): Sized {
  const [dx, dy] = rotate(sub(to, from), -start.rotation)
  const side = (size: number, by: number, facing: Gap['side']) => {
    if (Math.abs(by) < 0.005) return size
    const free = gaps.find((g) => g.side === facing)?.distance ?? 0
    // Rounded down, so it meets the wall and never sits in it.
    if (Math.abs(by - free) <= Math.min(SNAP, free / 2)) return Math.floor((size + free) * 1000 + 1e-6) / 1000
    return Math.max(Math.min(size, SMALLEST), Math.round((size + by) * 100) / 100)
  }
  return grow(start, side(start.w, hx * dx, hx < 0 ? 'left' : 'right'), side(start.d, hy * dy, hy < 0 ? 'back' : 'front'), [hx, hy])
}

/** The mouse pointer for a handle: the direction it moves in on the screen. */
export function handleCursor([hx, hy]: Handle, rotation: number): string {
  const angle = (Math.atan2(hy, hx) * 180) / Math.PI + rotation
  return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][((Math.round(angle / 45) % 4) + 4) % 4]
}

/** A length in centimetres as shown in a size box. Keeps millimetres, so 59.5 stays 59.5. */
export const toCm = (metres: number): number => Math.round(metres * 1000) / 10

/** Metres for what was typed in a size box, or null while it is not a size yet (empty, zero, a lone minus). */
export function fromCm(text: string): number | null {
  const v = Number(text)
  return text.trim() && Number.isFinite(v) && v >= 0.1 ? Math.round(v * 10) / 1000 : null
}
