// Sloping ceilings: one flat slope, or two that meet in a peak. Rooms without one have the flat ceiling of their floor.
import { pointInPolygon, projectOnSegment, wallFootprint, wallLength } from './geometry'
import type { CeilingShape, Project, Room, Vec2 } from './types'
import { ceilingY, isOutdoor } from './walk'

export const CEILING_LOW = 0.8, CEILING_TOP = 8
type Side = CeilingShape['side']
export const CEILING_SIDES: Side[] = ['top', 'right', 'bottom', 'left']

/** A sloping ceiling in a file or link, or nothing when it makes no sense. */
export function checkedCeiling(c: unknown): CeilingShape | undefined {
  const x = c as CeilingShape | undefined
  if (!x || typeof x !== 'object' || (x.shape !== 'slope' && x.shape !== 'peak') || !CEILING_SIDES.includes(x.side) || !Number.isFinite(x.low) || !Number.isFinite(x.high)) return undefined
  const fit = (v: number) => Math.max(CEILING_LOW, Math.min(CEILING_TOP, v)), low = fit(Math.min(x.low, x.high))
  return { shape: x.shape, side: x.side, low, high: Math.max(low, fit(Math.max(x.low, x.high))) }
}

export interface Slope {
  /** Height over the floor, anywhere: past the edge of the room it stays as at the edge. */
  at: (q: Vec2) => number
  low: number
  high: number
  /** Where the two slopes meet: `at` along x (0) or y (1). */
  ridge?: { axis: 0 | 1; at: number }
}

/** The slope of a room's ceiling, or null when it is flat. Under another floor (`limit`) it can only come down. */
export function slopeOf(r: Pick<Room, 'polygon' | 'ceiling' | 'name' | 'floor'>, limit = Infinity): Slope | null {
  const c = r.ceiling
  if (!c || r.polygon.length < 3 || isOutdoor(r)) return null
  const axis = c.side === 'left' || c.side === 'right' ? 0 : 1, vs = r.polygon.map((q) => q[axis])
  const from = Math.min(...vs), long = Math.max(...vs) - from || 1, high = Math.min(c.high, limit), low = Math.min(c.low, high)
  const back = c.side === 'right' || c.side === 'bottom'
  return {
    low, high, ...(c.shape === 'peak' && { ridge: { axis, at: from + long / 2 } }),
    at: (q) => {
      const t = Math.max(0, Math.min(1, (q[axis] - from) / long))
      return low + (high - low) * (c.shape === 'peak' ? 1 - Math.abs(2 * t - 1) : back ? 1 - t : t)
    },
  }
}

type Plan = Pick<Project, 'walls' | 'rooms' | 'ceilingHeight'>

/** Height of the ceiling anywhere on one floor. */
export function ceilingOver(p: Plan, covered: boolean): (q: Vec2) => number {
  const H = ceilingY(p), rooms = p.rooms.flatMap((r) => { const s = slopeOf(r, covered ? H : Infinity); return s ? [{ r, s }] : [] })
  return (q) => rooms.find(({ r }) => pointInPolygon(q, r.polygon))?.s.at(q) ?? H
}

/**
 * How high walls have to be so that no gap shows under any ceiling beside them, or null when every ceiling is flat.
 * `reach` is how far apart the points are that a wall is shaped by.
 */
export function wallTops(p: Plan, covered: boolean, reach: number): { highest: number; at: (q: Vec2) => number } | null {
  const H = ceilingY(p), rooms = p.rooms.flatMap((r) => { const s = slopeOf(r, covered ? H : Infinity); return s && s.high > H ? [{ r, s }] : [] })
  if (!rooms.length) return null
  const beside = (q: Vec2, poly: Vec2[]) => pointInPolygon(q, poly) || poly.some((a, i) => projectOnSegment(q, a, poly[(i + 1) % poly.length]).distance < 0.35)
  const one = (q: Vec2) => rooms.reduce((m, { r, s }) => (beside(q, r.polygon) ? Math.max(m, s.at(q)) : m), H)
  return { highest: Math.max(...rooms.map(({ s }) => s.high)), at: ([x, y]) => Math.max(one([x, y]), one([x - reach, y]), one([x + reach, y]), one([x, y - reach]), one([x, y + reach])) }
}

/** Parts of a room's edge with no wall on them, where the side of a sloping ceiling would show a gap. */
export function openEdges(p: Plan, r: Room): [Vec2, Vec2][] {
  const walls = p.walls.filter((w) => wallLength(w) > 0.01).map((w) => wallFootprint({ ...w, thickness: w.thickness + 0.1 }, -0.05, wallLength(w) + 0.05)), out: [Vec2, Vec2][] = []
  r.polygon.forEach((a, i) => {
    const b = r.polygon[(i + 1) % r.polygon.length], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1))
    const on = (k: number): Vec2 => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]
    for (let k = 0; k < n; k++) if (!walls.some((w) => pointInPolygon(on(k + 0.5), w))) out.push([on(k), on(k + 1)])
  })
  return out
}
