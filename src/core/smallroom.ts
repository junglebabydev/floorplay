// Walk mode in small rooms: the view steps back behind the person, through the wall behind them if need be, so a
// bathroom shows as a room instead of one wall. The wall it passes is cut away by the renderer.
import { add, dist, dot, footprint, pointInPolygon, polygonCentroid, projectOnSegment, scale, sub, wallFootprint, wallLength } from './geometry'
import type { Storey } from './floors'
import { stairSteps } from './stairs'
import type { FurnitureItem, Room, Vec2 } from './types'
import { ceilingY, EYE, isOutdoor, roomSize, SMALL } from './walk'

/** How far the view steps back in the smallest rooms. */
export const MAX_BACK = 1.6
/** Anything lower than this can stay in the picture: you look over it. */
const LOW = EYE - 0.25
/** What the camera keeps away from. */
const CLEAR = 0.1
/** Door frames and skirting boards stand out from a wall, and are cut away with it. */
export const TRIM = 0.025

/** Something the view cannot look through: its outline and its sides, facing out. */
interface Solid { poly: Vec2[]; faces: Face[] }
interface Face { a: Vec2; b: Vec2; n: Vec2; l: number }
export interface Solids { all: Solid[]; ceiling: number }

/** What the camera sees around the middle of the picture: half the width and height as slopes, and the tilt up. */
export interface Lens { wide: number; high: number; tilt: number }
/** Everything behind this line is left out of the picture. */
export interface Cut { at: Vec2; n: Vec2 }

function solid(poly: Vec2[]): Solid {
  const mid = polygonCentroid(poly)
  return { poly, faces: poly.flatMap((a, i): Face[] => {
    const b = poly[(i + 1) % poly.length], l = dist(a, b)
    if (l < 0.01) return []
    const n: Vec2 = [(b[1] - a[1]) / l, (a[0] - b[0]) / l]
    return [{ a, b, l, n: dot(n, sub(a, mid)) > 0 ? n : scale(n, -1) }]
  }) }
}

const tall = (f: FurnitureItem) => f.kind !== 'rug' && f.kind !== 'shower' && (f.elevation ?? 0) + f.h > LOW

/** What stands in the way of the view on one floor. Doors and windows count as wall. */
export function viewSolids({ floor, loose, flights }: Storey, withFurniture = true): Solids {
  return {
    ceiling: ceilingY(floor),
    all: [
      ...floor.walls.filter((w) => wallLength(w) > 0.01 && w.height > LOW).map((w) => wallFootprint(w)),
      ...loose.filter((s) => s.direction !== 'down').flatMap(stairSteps),
      ...flights.flatMap((f) => f.steps),
      ...(withFurniture ? floor.furniture.filter(tall).map(footprint) : []),
    ].map(solid),
  }
}

/** How far the view would like to step back in a room: not at all in a large one. */
export function backWish(room?: Room): number {
  if (!room || room.polygon.length < 3 || isOutdoor(room)) return 0
  const k = Math.min(1, Math.max(0, (SMALL - roomSize(room)) / 1.2))
  return MAX_BACK * k * k * (3 - 2 * k)
}

/** Where a line from p to q first enters the front of a face, from 0 to 1. */
function meets(p: Vec2, q: Vec2, f: Face): number | null {
  // Written out, as this runs thousands of times for each picture.
  const { a, b, n, l } = f, da = (p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1], db = (q[0] - a[0]) * n[0] + (q[1] - a[1]) * n[1]
  if (da < 0 || db >= 0) return null
  const t = da / (da - db), x = p[0] + (q[0] - p[0]) * t - a[0], y = p[1] + (q[1] - p[1]) * t - a[1], s = (x * (b[0] - a[0]) + y * (b[1] - a[1])) / l
  return s >= -0.001 && s <= l + 0.001 ? t : null
}

/** The first thing between a person and the view behind them. */
export function cutBehind(at: Vec2, facing: number, back: number, { all }: Solids): Cut | null {
  const eye: Vec2 = [at[0] - Math.cos(facing) * back, at[1] - Math.sin(facing) * back]
  let near = Infinity, cut: Cut | null = null
  for (const s of all) if (!pointInPolygon(at, s.poly)) for (const f of s.faces) {
    const t = meets(at, eye, f)
    if (t !== null && t < near) { near = t; cut = { at: f.a, n: f.n } }
  }
  return cut
}

const RAYS = [-1, -0.7, -0.35, 0, 0.35, 0.7, 1]

/** How far the view can step back from `at` and still show only the room the person is in. */
export function roomBehind(at: Vec2, facing: number, wish: number, lens: Lens, solids: Solids): number {
  if (wish < 0.01) return 0
  const f: Vec2 = [Math.cos(facing), Math.sin(facing)], side: Vec2 = [-f[1], f[0]]
  const near = solids.all.filter((s) => !pointInPolygon(at, s.poly))
  // Only sides that face the person can come between them and the view.
  const faces = near.flatMap((s) => s.faces).filter((q) => dot(sub(at, q.a), q.n) >= 0)
  // Looking up or down makes the picture wider at the floor or the ceiling.
  const pitch = Math.abs(lens.tilt), wide = lens.wide / Math.max(0.05, Math.cos(pitch) - lens.high * Math.sin(pitch))
  const half = Math.atan(lens.high), slope = (a: number) => (a > 1.5 ? Infinity : Math.tan(a))
  const up = slope(lens.tilt + half), down = slope(half - lens.tilt)
  const rays = RAYS.map((k) => add(f, scale(side, k * wide)))
  /** Whether the whole picture looks away from a face, so it can be cut away. */
  const leaves = (q: Face) => dot(rays[0], q.n) > 0.02 && dot(rays[rays.length - 1], q.n) > 0.02
  const fits = (back: number) => {
    const eye = sub(at, scale(f, back)), cut = cutBehind(at, facing, back, { ...solids, all: near })
    if (!cut) return faces.every((q) => dot(sub(eye, q.a), q.n) < 0 || leaves(q) || projectOnSegment(eye, q.a, q.b).distance >= CLEAR)
    const depth = dot(sub(cut.at, eye), cut.n) + TRIM
    return rays.every((r) => {
      const fall = dot(r, cut.n)
      if (fall < 0.02) return false
      // Where this edge of the picture comes into the room must be a spot the person can see too.
      const z = depth / fall, into = add(eye, scale(r, z))
      return z * up <= solids.ceiling - EYE - 0.02 && z * down <= EYE && !faces.some((q) => meets(at, into, q) !== null)
    })
  }
  const step = 0.2
  let ok = 0
  while (ok < wish) {
    const next = Math.min(wish, ok + step)
    if (!fits(next)) {
      let lo = ok, hi = next
      for (let i = 0; i < 4; i++) { const mid = (lo + hi) / 2; if (fits(mid)) lo = mid; else hi = mid }
      return lo
    }
    ok = next
  }
  return ok
}

/** `roomBehind`, but changing gently as the person turns, so the view does not jump. */
export function gentleBack(at: Vec2, facing: number, wish: number, lens: Lens, solids: Solids): number {
  if (wish < 0.01) return 0
  // Things on the far side of the home make no difference.
  const near = { ...solids, all: solids.all.filter((s) => s.faces.some((q) => projectOnSegment(at, q.a, q.b).distance < wish + 2.5)) }
  let out = roomBehind(at, facing, wish, lens, near)
  for (const turn of [0.12, 0.25, 0.4, 0.6]) for (const k of [-1, 1]) {
    // A metre for each radian or so.
    if (turn * 1.5 < out) out = Math.min(out, roomBehind(at, facing + turn * k, out, lens, near) + turn * 1.5)
  }
  return out
}
