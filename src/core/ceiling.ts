// Sloping ceilings: one flat slope, or two that meet in a peak. Rooms without one have the flat ceiling of their floor.
import { floorGaps } from './floorgaps'
import { dist, lerp, pointInPolygon, projectOnSegment, wallFootprint, wallLength } from './geometry'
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
export function slopeOf(r: Pick<Room, 'polygon' | 'ceiling' | 'name' | 'floor'>, limit = Infinity, parts = [r.polygon]): Slope | null {
  const c = r.ceiling
  if (!c || r.polygon.length < 3 || isOutdoor(r)) return null
  const axis = c.side === 'left' || c.side === 'right' ? 0 : 1, vs = parts.flatMap((poly) => poly.map((q) => q[axis]))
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

/** Fit one slope across the whole span, keeping the specified low and high ends. */
export function ceilingParts(p: Plan, r: Room) {
  return [r.polygon, ...(floorGaps(p).get(r.id) ?? [])]
}

function slopes(p: Plan, covered: boolean) {
  const limit = covered ? ceilingY(p) : Infinity
  return p.rooms.flatMap((r) => {
    if (!r.ceiling) return []
    const parts = ceilingParts(p, r), s = slopeOf(r, limit, parts)
    return s ? [{ parts, s }] : []
  })
}

/** Height of the ceiling anywhere on one floor. */
export function ceilingOver(p: Plan, covered: boolean): (q: Vec2) => number {
  const H = ceilingY(p), rooms = slopes(p, covered)
  return (q) => rooms.find(({ parts }) => parts.some((poly) => pointInPolygon(q, poly)))?.s.at(q) ?? H
}

/**
 * How high walls have to be so that no gap shows under any ceiling beside them, or null when every ceiling is flat.
 * `reach` is how far apart the points are that a wall is shaped by.
 */
export function wallTops(p: Plan, covered: boolean, reach: number): { highest: number; at: (q: Vec2) => number } | null {
  const H = ceilingY(p), rooms = slopes(p, covered).filter(({ s }) => s.high > H)
  if (!rooms.length) return null
  const beside = (q: Vec2, poly: Vec2[]) => pointInPolygon(q, poly) || poly.some((a, i) => projectOnSegment(q, a, poly[(i + 1) % poly.length]).distance < 0.35)
  const one = (q: Vec2) => rooms.reduce((m, { parts, s }) => (parts.some((poly) => beside(q, poly)) ? Math.max(m, s.at(q)) : m), H)
  return { highest: Math.max(...rooms.map(({ s }) => s.high)), at: ([x, y]) => Math.max(one([x, y]), one([x - reach, y]), one([x + reach, y]), one([x, y - reach]), one([x, y + reach])) }
}

/** Parts of a room's edge with no wall on them, where the side of a sloping ceiling would show a gap. */
export function openEdges(p: Plan, r: Room, ridge?: Slope['ridge']): [Vec2, Vec2][] {
  const walls = p.walls.filter((w) => wallLength(w) > 0.01).map((w) => wallFootprint({ ...w, thickness: w.thickness + 0.1 }, -0.05, wallLength(w) + 0.05)), out: [Vec2, Vec2][] = []
  const parts = ceilingParts(p, r)
  for (const poly of parts) poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length], n = Math.ceil(dist(a, b) / 0.1)
    if (!n) return
    // Split at junctions and the peak so no gable crosses a seam or cuts off the ridge.
    const cuts = Array.from({ length: n + 1 }, (_, k) => k / n)
    if (ridge) {
      const t = (ridge.at - a[ridge.axis]) / (b[ridge.axis] - a[ridge.axis])
      if (t > 0 && t < 1) cuts.push(t)
    }
    const others = parts.filter((part) => part !== poly)
    for (const part of others) for (const q of part) {
      const { t, distance } = projectOnSegment(q, a, b)
      if (distance < 1e-7 && t > 0 && t < 1) cuts.push(t)
    }
    cuts.sort((x, y) => x - y)
    for (let k = 1; k < cuts.length; k++) {
      const lo = cuts[k - 1], hi = cuts[k], mid = lerp(a, b, (lo + hi) / 2)
      if (hi === lo || walls.some((w) => pointInPolygon(mid, w))) continue
      if (others.some((part) => part.some((v, j) => projectOnSegment(mid, v, part[(j + 1) % part.length]).distance < 1e-7))) continue
      out.push([lerp(a, b, lo), lerp(a, b, hi)])
    }
  })
  return out
}
