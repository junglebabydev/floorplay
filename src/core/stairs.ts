// Stairs as a line you walk along: from this floor, through each turn, to the far end. Straight runs are cut
// into treads and each turn into wedge-shaped steps (winders), so straight, L and U stairs are all one thing.
import { add, dist, dot, lerp, normalize, scale, sub, wallFootprint } from './geometry'
import type { Stair, Vec2, Wall } from './types'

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

/** What the shape of a flight depends on. */
export type StairShape = Pick<Stair, 'path' | 'width' | 'widths'>

interface Corner { at: Vec2; d1: Vec2; d2: Vec2; angle: number }

function corners(path: Vec2[]): Corner[] {
  return path.slice(1, -1).map((at, i) => {
    const d1 = normalize(sub(at, path[i])), d2 = normalize(sub(path[i + 2], at))
    return { at, d1, d2, angle: Math.acos(Math.max(-1, Math.min(1, dot(d1, d2)))) }
  })
}

/** Where the right-hand sides of two runs meet, seen from the corner of their middle lines. The left-hand sides meet opposite. */
function mitreOf({ d1, d2, angle }: Corner, h1: number, h2: number): Vec2 {
  const n1 = right(d1), n2 = right(d2)
  if (Math.abs(h1 - h2) > 1e-9 && angle > 0.25) {
    const det = n1[0] * n2[1] - n1[1] * n2[0]
    const m: Vec2 = [(h1 * n2[1] - h2 * n1[1]) / det, (h2 * n1[0] - h1 * n2[0]) / det]
    const inner = det > 0 ? 1 : -1
    if (-dot(m, d1) * inner >= 0 && dot(m, d2) * inner >= 0) return m
  }
  // Same width, or a bend too slight for two widths to meet in.
  return scale(add(n1, n2), (h1 + h2) / 2 / (1 + dot(d1, d2)))
}

/** The width of each run as drawn: the one asked for, or less when two turns are too close together for it. */
export function runWidths(s: StairShape): number[] {
  const cs = corners(s.path)
  const w = s.path.slice(1).map((_, i) => { const own = s.widths?.[i]; return own && Number.isFinite(own) && own > 0 ? own : s.width })
  const trims = cs.map((c, i) => { const m = mitreOf(c, w[i] / 2, w[i + 1] / 2); return [Math.abs(dot(m, c.d1)), Math.abs(dot(m, c.d2))] })
  let k = 1
  for (let i = 0; i < w.length; i++) {
    const t = (trims[i - 1]?.[1] ?? 0) + (trims[i]?.[0] ?? 0)
    if (t > 1e-6) k = Math.min(k, dist(s.path[i], s.path[i + 1]) / t)
  }
  return k < 1 ? w.map((x) => x * k) : w
}

/** A line stairs can follow: long enough, and no turn too sharp to build. */
export function validStairPath(path: Vec2[]): boolean {
  if (path.length < 2 || path.some((p, i) => i > 0 && dist(p, path[i - 1]) < 0.05)) return false
  const total = path.reduce((s, p, i) => (i ? s + dist(p, path[i - 1]) : 0), 0)
  return total >= 0.5 && corners(path).every((c) => (c.angle * 180) / Math.PI <= MAX_TURN)
}

/** The narrowest run. */
export const stairWidth = (s: StairShape): number => Math.min(...runWidths(s))

/** Each step seen from above, in walking order. Every polygon is convex. */
export const stairSteps = (s: StairShape): Vec2[][] => stepsOf(s, GOING)

/** The same with steps about `going` deep. */
export function stepsOf(s: StairShape, going: number): Vec2[][] {
  if (!validStairPath(s.path)) return []
  const hs = runWidths(s).map((w) => w / 2), cs = corners(s.path), ms = cs.map((c, i) => mitreOf(c, hs[i], hs[i + 1]))
  const out: Vec2[][] = []
  for (let i = 0; i + 1 < s.path.length; i++) {
    const a = s.path[i], b = s.path[i + 1], L = dist(a, b)
    const d = normalize(sub(b, a)), side = scale(right(d), hs[i])
    const from = i ? Math.abs(dot(ms[i - 1], d)) : 0, run = L - (cs[i] ? Math.abs(dot(ms[i], d)) : 0) - from
    if (run > 0.02) {
      const n = Math.max(1, Math.round(run / going))
      const at = (k: number) => add(a, scale(d, from + (run * k) / n))
      for (let k = 0; k < n; k++) out.push([add(at(k), side), add(at(k + 1), side), sub(at(k + 1), side), sub(at(k), side)])
    }
    const c = cs[i]
    if (!c || c.angle < 0.02) continue
    const inner = c.d1[0] * c.d2[1] - c.d1[1] * c.d2[0] > 0 ? 1 : -1
    const mitre = scale(ms[i], inner)
    const I = add(c.at, mitre), O = sub(c.at, mitre)
    // Straight across each run from the inner corner.
    const A = sub(add(c.at, scale(c.d1, dot(mitre, c.d1))), scale(right(c.d1), hs[i] * inner)), B = sub(add(c.at, scale(c.d2, dot(mitre, c.d2))), scale(right(c.d2), hs[i + 1] * inner))
    if (c.angle > Math.PI / 3) out.push([I, A, O], [I, O, B])
    else out.push([I, A, O, B])
  }
  return out
}

/** From the middle line to the right-hand side, at each point of the path. */
function sideOffsets(s: StairShape): Vec2[] {
  const hs = runWidths(s).map((w) => w / 2), cs = corners(s.path), last = s.path.length - 1
  return s.path.map((_, i) => (i > 0 && i < last ? mitreOf(cs[i - 1], hs[i - 1], hs[i])
    : scale(right(normalize(i ? sub(s.path[i], s.path[i - 1]) : sub(s.path[1], s.path[0]))), hs[i ? i - 1 : 0])))
}

/** The outer edge, going up one side and back down the other. */
export function stairOutline(s: StairShape): Vec2[] {
  if (!validStairPath(s.path)) return []
  const off = sideOffsets(s)
  return [...s.path.map((p, i) => add(p, off[i])), ...s.path.map((p, i) => sub(p, off[i])).reverse()]
}

// ---------- Changing one side at a time ----------

/** One long side of one run: 1 is the right-hand side when walking along the path, -1 the left. */
export interface StairSide { run: number; side: 1 | -1 }

export const stairSides = (s: StairShape): StairSide[] => s.path.slice(1).flatMap((_, run): StairSide[] => [{ run, side: 1 }, { run, side: -1 }])

/** Both ends of a side, and which way is out from it. */
export function sideLine(s: StairShape, { run, side }: StairSide): { a: Vec2; b: Vec2; out: Vec2 } {
  const off = sideOffsets(s), d = normalize(sub(s.path[run + 1], s.path[run]))
  return { a: add(s.path[run], scale(off[run], side)), b: add(s.path[run + 1], scale(off[run + 1], side)), out: scale(right(d), side) }
}

const NARROWEST = 0.3
const near0 = (v: number) => Math.round(v * 1e4) / 1e4

/** The stairs with one side moved outwards by `by` metres, and every other side where it was. Null when that cannot be built. */
export function moveSide<T extends StairShape>(s: T, { run, side }: StairSide, by: number): T | null {
  const widths = runWidths(s), last = s.path.length - 1
  widths[run] = near0(widths[run] + by)
  if (widths[run] < NARROWEST) return null
  const dirs = s.path.slice(1).map((p, i) => normalize(sub(p, s.path[i])))
  const n = right(dirs[run]), shift = (by / 2) * side
  // The ends of the run slide along the runs they join, so those keep their own lines.
  const slide = (i: number, next: number): Vec2 => {
    const along = i > 0 && i < last ? dot(dirs[next], n) : 0
    return add(s.path[i], Math.abs(along) > 0.25 ? scale(dirs[next], shift / along) : scale(n, shift)).map(near0) as Vec2
  }
  const path = s.path.map((p, i) => (i === run ? slide(i, run - 1) : i === run + 1 ? slide(i, run + 1) : p))
  if (!validStairPath(path)) return null
  const same = widths.every((w) => Math.abs(w - widths[0]) < 0.0005)
  const out: T = { ...s, path, width: widths[0], widths: same ? undefined : widths }
  return runWidths(out).every((w, i) => Math.abs(w - widths[i]) < 0.002) ? out : null
}

/** How far it is from `o` to the first wall face in direction `out`, looking between two distances to its right, and how much of that stretch the wall covers. */
function wallAhead(walls: Wall[], o: Vec2, out: Vec2, from: number, to: number): { face: number; share: number } {
  const n = right(out)
  const faces: { face: number; long: number }[] = []
  for (const w of walls) {
    let poly = wallFootprint(w).map((p): Vec2 => [dot(sub(p, o), out), dot(sub(p, o), n)])
    for (const [edge, keep] of [[from, 1], [to, -1]]) poly = poly.flatMap((p, k) => {
      const q = poly[(k + 1) % poly.length], dp = (p[1] - edge) * keep, dq = (q[1] - edge) * keep
      return [...(dp >= 0 ? [p] : []), ...(dp * dq < 0 ? [lerp(p, q, dp / (dp - dq))] : [])]
    })
    const face = Math.min(...poly.map((p) => p[0]))
    // A wall across the middle of the stairs is not beside them.
    if (face > 0.02 && poly.length) faces.push({ face, long: Math.max(...poly.map((p) => p[1])) - Math.min(...poly.map((p) => p[1])) })
  }
  const face = Math.min(...faces.map((f) => f.face))
  return { face, share: faces.reduce((sum, f) => sum + (f.face < face + 0.05 ? f.long : 0), 0) / (to - from) }
}

/** Free space between a side and the wall next to it. Below zero when the side is inside the wall, Infinity without a wall. */
export const wallGap = (walls: Wall[], s: StairShape, at: StairSide): number => wallBeside(walls, s, at).gap

function wallBeside(walls: Wall[], s: StairShape, at: StairSide): { gap: number; share: number } {
  const { a, b, out } = sideLine(s, at), half = runWidths(s)[at.run] / 2
  const o = sub(lerp(a, b, 0.5), scale(out, half)), reach = Math.max(0.02, dist(a, b) / 2 - 0.1)
  const { face, share } = wallAhead(walls, o, out, -reach, reach)
  return { gap: face - half, share }
}

/** Free space between an end of the stairs and the wall it runs into. */
export function endGap(walls: Wall[], s: StairShape, i: number): number {
  const first = i === 0, [p, q] = first ? [s.path[0], s.path[1]] : [s.path[i], s.path[i - 1]], ws = runWidths(s)
  const out = normalize(sub(p, q)), reach = Math.max(0.02, (first ? ws[0] : ws[ws.length - 1]) / 2 - 0.1), back = dist(p, q) / 2
  return wallAhead(walls, sub(p, scale(out, back)), out, -reach, reach).face - back
}

/** Walls further away than this are not the ones the stairs belong to. */
const REACH = 0.75
/** Closer than this counts as standing against the wall. */
const AGAINST = 0.06

/** The stairs with every side brought to the wall next to it. The same stairs when nothing had to move. */
export function fitToWalls<T extends StairShape>(walls: Wall[], s: T): T {
  let out = s
  // Twice, because one run getting wider changes how long the next one is.
  for (let pass = 0; pass < 2; pass++) for (const at of stairSides(s)) {
    const { gap, share } = wallBeside(walls, out, at)
    // The end of a wall that only points at the stairs is not a wall to stand against.
    if (Math.abs(gap) > 0.002 && gap <= REACH && (gap < 0 || share >= 0.5)) out = moveSide(out, at, gap) ?? out
  }
  return out
}

/** The stairs with a typed width, for one run or for all. A side that stands against a wall stays there. */
export function widthTo<T extends StairShape>(walls: Wall[], s: T, metres: number, run?: number): T {
  let out = s
  for (let i = 0; i < s.path.length - 1; i++) {
    if (run != null && run !== i) continue
    const by = metres - runWidths(out)[i], sides: StairSide[] = [{ run: i, side: 1 }, { run: i, side: -1 }]
    if (Math.abs(by) < 0.0005) continue
    const [r, l] = sides.map((x) => Math.abs(wallGap(walls, out, x)) <= AGAINST)
    const both = () => { const half = moveSide(out, sides[0], by / 2); return half && moveSide(half, sides[1], by / 2) }
    const one = (k: 0 | 1) => () => moveSide(out, sides[k], by)
    const tries = r && !l ? [one(1), both, one(0)] : l && !r ? [one(0), both, one(1)] : [both, one(0), one(1)]
    for (const t of tries) { const next = t(); if (next) { out = next; break } }
  }
  return out
}

/** Moves the sides of `s` to the lines of the runs of `like` that go the same way: two drawings of the same stairs. */
export function alignSides<T extends StairShape>(s: T, like: StairShape): T {
  let out = s
  for (const at of stairSides(like)) {
    const mine = sideLine(like, at), mid = lerp(like.path[at.run], like.path[at.run + 1], 0.5)
    const runs = stairSides(s).flatMap((x) => {
      const l = sideLine(out, x), c = lerp(out.path[x.run], out.path[x.run + 1], 0.5)
      return dot(l.out, mine.out) > 0.98 && Math.abs(dot(sub(c, mid), mine.out)) < 0.8 ? [{ x, l, far: dist(c, mid) }] : []
    }).sort((p, q) => p.far - q.far)
    if (runs[0]) out = moveSide(out, runs[0].x, dot(sub(mine.a, runs[0].l.a), mine.out)) ?? out
  }
  return out
}

/** The same stairs walked the other way. */
export const turned = <T extends StairShape>(s: T): T => ({ ...s, path: [...s.path].reverse(), ...(s.widths ? { widths: runWidths(s).reverse(), width: s.widths[s.widths.length - 1] } : {}) })

/** Height of one step. A flight too short to reach the next floor keeps a comfortable step instead. */
export const stairRiser = (steps: number, ceiling: number): number => Math.min(MAX_RISER, (ceiling + SLAB) / (steps + 1))

/** The walking line with its arrow head, as separate lines. */
export function stairArrow(s: Stair): [Vec2, Vec2][] {
  if (!validStairPath(s.path)) return []
  const end = s.path[s.path.length - 1], d = normalize(sub(end, s.path[s.path.length - 2]))
  const size = Math.min(0.2, runWidths(s).at(-1)! / 4), back = sub(end, scale(d, size)), side = scale(right(d), size * 0.6)
  return [...s.path.slice(1).map((p, i): [Vec2, Vec2] => [s.path[i], p]), [end, add(back, side)], [end, sub(back, side)]]
}

export const stairLabel = (s: Stair): string => (s.direction === 'down' ? 'DN' : 'UP')
/** Just inside the first step, beside the walking line. */
export function stairLabelPoint(s: Stair): Vec2 {
  const d = normalize(sub(s.path[1], s.path[0]))
  return add(add(s.path[0], scale(d, 0.14)), scale(right(d), runWidths(s)[0] / 4))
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
