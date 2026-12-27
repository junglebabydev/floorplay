// Stairs as a line you walk along: from this floor, through each turn, to the far end. Straight runs are cut
// into treads and each turn into wedge-shaped steps (winders), so straight, L and U stairs are all one thing.
import { add, dist, dot, lerp, normalize, scale, sub } from './geometry'
import type { Stair, Vec2 } from './types'

/** Colour of the steps until someone picks another. */
export const STAIR_COLOR = '#c39a6b'

const GOING = 0.25
const MAX_RISER = 0.2
/** Floor to floor is the ceiling height plus the slab. */
export const SLAB = 0.3
/** Turning back on itself more than this has no buildable corner. Draw a U as two corners instead. */
const MAX_TURN = 135

/** Right-hand side when walking along d (y down). */
const right = (d: Vec2): Vec2 => [-d[1], d[0]]

interface Corner { at: Vec2; d1: Vec2; d2: Vec2; angle: number; tan: number }

function corners(path: Vec2[]): Corner[] {
  return path.slice(1, -1).map((at, i) => {
    const d1 = normalize(sub(at, path[i])), d2 = normalize(sub(path[i + 2], at))
    const angle = Math.acos(Math.max(-1, Math.min(1, dot(d1, d2))))
    return { at, d1, d2, angle, tan: Math.tan(angle / 2) }
  })
}

/** A line stairs can follow: long enough, and no turn too sharp to build. */
export function validStairPath(path: Vec2[]): boolean {
  if (path.length < 2 || path.some((p, i) => i > 0 && dist(p, path[i - 1]) < 0.05)) return false
  const total = path.reduce((s, p, i) => (i ? s + dist(p, path[i - 1]) : 0), 0)
  return total >= 0.5 && corners(path).every((c) => (c.angle * 180) / Math.PI <= MAX_TURN)
}

/** The width that is drawn: the one asked for, or less when two turns are too close together for it. */
export function stairWidth(s: Pick<Stair, 'path' | 'width'>): number {
  const cs = corners(s.path)
  let w = s.width
  for (let i = 0; i + 1 < s.path.length; i++) {
    const t = (cs[i - 1]?.tan ?? 0) + (cs[i]?.tan ?? 0)
    if (t > 1e-6) w = Math.min(w, (2 * dist(s.path[i], s.path[i + 1])) / t)
  }
  return w
}

/** Each step seen from above, in walking order. Every polygon is convex. */
export const stairSteps = (s: Pick<Stair, 'path' | 'width'>): Vec2[][] => stepsOf(s, GOING)

/** The same with steps about `going` deep. */
export function stepsOf(s: Pick<Stair, 'path' | 'width'>, going: number): Vec2[][] {
  if (!validStairPath(s.path)) return []
  const h = stairWidth(s) / 2, cs = corners(s.path)
  const out: Vec2[][] = []
  for (let i = 0; i + 1 < s.path.length; i++) {
    const a = s.path[i], b = s.path[i + 1], L = dist(a, b)
    const d = normalize(sub(b, a)), side = scale(right(d), h)
    const from = (cs[i - 1]?.tan ?? 0) * h, run = L - (cs[i]?.tan ?? 0) * h - from
    if (run > 0.02) {
      const n = Math.max(1, Math.round(run / going))
      const at = (k: number) => add(a, scale(d, from + (run * k) / n))
      for (let k = 0; k < n; k++) out.push([add(at(k), side), add(at(k + 1), side), sub(at(k + 1), side), sub(at(k), side)])
    }
    const c = cs[i]
    if (!c || c.angle < 0.02) continue
    const inner = c.d1[0] * c.d2[1] - c.d1[1] * c.d2[0] > 0 ? 1 : -1
    const n1 = scale(right(c.d1), h * inner), n2 = scale(right(c.d2), h * inner)
    const mitre = scale(add(n1, n2), 1 / (1 + dot(c.d1, c.d2)))
    const I = add(c.at, mitre), O = sub(c.at, mitre)
    const A = sub(sub(c.at, scale(c.d1, c.tan * h)), n1), B = sub(add(c.at, scale(c.d2, c.tan * h)), n2)
    if (c.angle > Math.PI / 3) out.push([I, A, O], [I, O, B])
    else out.push([I, A, O, B])
  }
  return out
}

/** The outer edge, going up one side and back down the other. */
export function stairOutline(s: Pick<Stair, 'path' | 'width'>): Vec2[] {
  if (!validStairPath(s.path)) return []
  const h = stairWidth(s) / 2, cs = corners(s.path), last = s.path.length - 1
  const off = s.path.map((_, i): Vec2 => {
    if (i > 0 && i < last) { const c = cs[i - 1]; return scale(add(right(c.d1), right(c.d2)), h / (1 + dot(c.d1, c.d2))) }
    return scale(right(normalize(i ? sub(s.path[i], s.path[i - 1]) : sub(s.path[1], s.path[0]))), h)
  })
  return [...s.path.map((p, i) => add(p, off[i])), ...s.path.map((p, i) => sub(p, off[i])).reverse()]
}

/** Height of one step. A flight too short to reach the next floor keeps a comfortable step instead. */
export const stairRiser = (steps: number, ceiling: number): number => Math.min(MAX_RISER, (ceiling + SLAB) / (steps + 1))

/** The walking line with its arrow head, as separate lines. */
export function stairArrow(s: Stair): [Vec2, Vec2][] {
  if (!validStairPath(s.path)) return []
  const end = s.path[s.path.length - 1], d = normalize(sub(end, s.path[s.path.length - 2]))
  const size = Math.min(0.2, stairWidth(s) / 4), back = sub(end, scale(d, size)), side = scale(right(d), size * 0.6)
  return [...s.path.slice(1).map((p, i): [Vec2, Vec2] => [s.path[i], p]), [end, add(back, side)], [end, sub(back, side)]]
}

export const stairLabel = (s: Stair): string => (s.direction === 'down' ? 'DN' : 'UP')
/** Just inside the first step, beside the walking line. */
export function stairLabelPoint(s: Stair): Vec2 {
  const d = normalize(sub(s.path[1], s.path[0]))
  return add(add(s.path[0], scale(d, 0.14)), scale(right(d), stairWidth(s) / 4))
}

/** What is left of a convex polygon outside another convex polygon, as convex pieces. */
export function subtractConvex(poly: Vec2[], hole: Vec2[]): Vec2[][] {
  const out: Vec2[][] = []
  const centre = scale(hole.reduce((a, p) => add(a, p), [0, 0] as Vec2), 1 / hole.length)
  let rest = poly
  for (let i = 0; i < hole.length && rest.length >= 3; i++) {
    const a = hole[i], n = right(sub(hole[(i + 1) % hole.length], a))
    const sign = dot(sub(centre, a), n) >= 0 ? 1 : -1
    const depth = (p: Vec2) => sign * dot(sub(p, a), n)
    const clip = (keep: 1 | -1): Vec2[] => rest.flatMap((p, k) => {
      const q = rest[(k + 1) % rest.length], dp = depth(p) * keep, dq = depth(q) * keep
      return [...(dp >= 0 ? [p] : []), ...((dp > 0 && dq < 0) || (dp < 0 && dq > 0) ? [lerp(p, q, dp / (dp - dq))] : [])]
    })
    const outside = clip(-1)
    if (outside.length >= 3) out.push(outside)
    rest = clip(1)
  }
  return rest.length >= 3 ? out : [poly]
}
