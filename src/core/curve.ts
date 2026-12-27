// Curved walls. A curve is kept as a row of short straight walls that share `curve.id`, so the 3D view, the light,
// walking, rooms and exports need to know nothing about it. A door or window gets a straight piece of its own.
import { add, dist, dot, lerp, normalize, projectOnSegment, scale, sub, wallLength } from './geometry'
import { uid, type Curve, type Opening, type Project, type Room, type Vec2, type Wall } from './types'

type Plan = Pick<Project, 'walls' | 'openings' | 'rooms'>

/** The turn from one piece to the next. */
const STEP = (9 * Math.PI) / 180
/** A flatter wall than this is straight. */
const FLAT = 0.01
/** Wall on each side of a door or window in its straight piece. */
const JAMB = 0.05
const JOIN = 0.03
const LOOSE = 0.12

const tidy = (q: Vec2): Vec2 => [Math.round(q[0] * 1e4) / 1e4, Math.round(q[1] * 1e4) / 1e4]
const same = (a: Vec2, b: Vec2, tol = 0.002) => dist(a, b) < tol
/** To the left, walking from a to b. */
const leftOf = (a: Vec2, b: Vec2): Vec2 => { const d = normalize(sub(b, a)); return [d[1], -d[0]] }

/** The point at an angle along an arc of `turn` radians, 0 at its start. */
function onArc(a: Vec2, b: Vec2, bulge: number, turn: number, angle: number): Vec2 {
  const half = turn / 2, r = dist(a, b) / 2 / Math.sin(half), d = normalize(sub(b, a)), n = scale(leftOf(a, b), Math.sign(bulge))
  const along = r * (Math.sin(half) - Math.sin(half - angle)), out = r * (Math.cos(half - angle) - Math.cos(half))
  return add(add(a, scale(d, along)), scale(n, out))
}
const turnOf = (bulge: number) => 4 * Math.atan(Math.abs(bulge))

/** The pieces of the curve a wall belongs to, from start to end. Null for a straight wall, or when pieces are missing. */
export function curvePieces(walls: Wall[], w: Wall): Wall[] | null {
  if (!w.curve) return null
  const row = walls.filter((x) => x.curve?.id === w.curve!.id).sort((x, y) => x.curve!.at - y.curve!.at)
  if (row.length < 2 || row.some((x, i) => i && !same(row[i - 1].b, x.a))) return null
  const a = row[0].a, b = row[row.length - 1].b, { bulge } = w.curve, turn = turnOf(bulge)
  if (dist(a, b) < 0.05) return null
  const r = dist(a, b) / 2 / Math.sin(turn / 2), centre = add(scale(add(a, b), 0.5), scale(leftOf(a, b), Math.sign(bulge) * -r * Math.cos(turn / 2)))
  return row.every((x) => Math.abs(dist(x.a, centre) - r) < 0.02) ? row : null
}

/** A wall, or all pieces of it when it is curved. */
export const wholeWall = (walls: Wall[], id: string): Wall[] => { const w = walls.find((x) => x.id === id); return w ? curvePieces(walls, w) ?? [w] : [] }

/** What to pick when someone clicks a piece of a wall. */
export const pickedWall = (walls: Wall[], w: Wall): string => curvePieces(walls, w)?.[0].id ?? w.id

/** How far the middle of a wall stands out from the straight line between its ends, in metres. Positive is to the left. */
export const bowOf = (row: Wall[]): number => (row[0]?.curve && row.length > 1 ? (row[0].curve.bulge * dist(row[0].a, row[row.length - 1].b)) / 2 : 0)
export const curveLength = (row: Wall[]): number => {
  const bulge = row.length > 1 ? row[0].curve?.bulge ?? 0 : 0, chord = dist(row[0].a, row[row.length - 1].b)
  return Math.abs(bulge) < FLAT ? chord : (chord / 2 / Math.sin(turnOf(bulge) / 2)) * turnOf(bulge)
}

/** The middle of a wall, on the wall. */
export const wallMiddle = (row: Wall[]): Vec2 => { const a = row[0].a, b = row[row.length - 1].b; return add(lerp(a, b, 0.5), scale(leftOf(a, b), bowOf(row))) }

/** How far along a wall each of its openings is, from 0 to 1. */
function places(row: Wall[], openings: Opening[]): { o: Opening; f: number }[] {
  const r = curveLength(row) / (row.length > 1 ? turnOf(row[0].curve!.bulge) : 1)
  const size = row.map((w) => (row.length > 1 ? 2 * Math.asin(Math.min(1, wallLength(w) / 2 / r)) : 1)), all = size.reduce((s, v) => s + v, 0)
  return openings.flatMap((o) => {
    const i = row.findIndex((w) => w.id === o.wallId)
    return i < 0 ? [] : [{ o, f: (size.slice(0, i).reduce((s, v) => s + v, 0) + o.t * size[i]) / all }]
  })
}

/** The pieces of an arc: a straight one for every door and window, and short ones between them. */
function layOut(a: Vec2, b: Vec2, bulge: number, first: Wall, holes: { o: Opening; f: number }[]): { walls: Wall[]; openings: Opening[] } {
  const turn = turnOf(bulge), r = dist(a, b) / 2 / Math.sin(turn / 2)
  const wanted = holes.map(({ o, f }) => ({ o, middle: f * turn, size: Math.min(2 * Math.asin(Math.min(1, (o.width + JAMB * 2) / 2 / r)), turn * 0.96) })).sort((x, y) => x.middle - y.middle)
  const sum = wanted.reduce((s, h) => s + h.size, 0), k = sum > turn * 0.96 ? (turn * 0.96) / sum : 1
  const spans: { o: Opening; from: number; to: number; middle: number }[] = []
  let at = 0
  for (const h of wanted) { const size = h.size * k, from = Math.max(at, h.middle - size / 2); spans.push({ o: h.o, from, to: from + size, middle: h.middle }); at = from + size }
  // Pushed past the end: back again, all that are in the way.
  let limit = turn
  for (const s of [...spans].reverse()) { if (s.to > limit) { s.from -= s.to - limit; s.to = limit } limit = s.from }
  // No slivers of wall beside an opening.
  const least = Math.min(0.08 / r, turn * 0.02)
  let end = 0
  for (const s of spans) { if (s.from - end < least) s.from = end; end = s.to }
  if (spans.length && turn - end < least) spans[spans.length - 1].to = turn

  const cuts: { to: number; o?: Opening; t?: number }[] = []
  const fill = (from: number, to: number) => { const n = Math.max(1, Math.min(Math.ceil((to - from) / STEP - 0.01), Math.max(1, Math.floor(((to - from) * r) / 0.12)))); for (let i = 1; i <= n; i++) cuts.push({ to: from + ((to - from) * i) / n }) }
  let from = 0
  for (const s of spans) {
    if (s.from - from > 1e-6) fill(from, s.from)
    cuts.push({ to: s.to, o: s.o, t: Math.max(0, Math.min(1, (s.middle - s.from) / (s.to - s.from))) })
    from = s.to
  }
  if (turn - from > 1e-6) { if (cuts.length || turn > STEP * 2) fill(from, turn); else { cuts.push({ to: turn / 2 }, { to: turn }) } }
  const ids = cuts.map((_, i) => (i ? `${first.id}~${i}` : first.id)), points = [a, ...cuts.slice(0, -1).map((c) => tidy(onArc(a, b, bulge, turn, c.to))), b]
  const angles = [0, ...cuts.map((c) => c.to)]
  // Two pieces meet halfway between their directions. A piece points along the middle of its part of the arc.
  const heading = cuts.map((_, i) => (angles[i] + angles[i + 1]) / 2), meet = (i: number) => (i < 0 || i >= cuts.length - 1 ? 0 : Math.tan((heading[i + 1] - heading[i]) / 2) * Math.sign(bulge))
  let along = 0
  const walls = cuts.map((_, i): Wall => {
    const curve: Curve = { id: first.id, bulge, at: along, miter: [meet(i - 1), meet(i)] }
    along += dist(points[i], points[i + 1])
    return { ...first, id: ids[i], a: points[i], b: points[i + 1], curve }
  })
  return { walls, openings: cuts.flatMap((c, i) => (c.o ? [{ ...c.o, wallId: ids[i], t: c.t! }] : [])) }
}

/** Where a point on a wall goes when the wall takes another shape. It stays level with the same point between the ends. */
function moved(q: Vec2, was: Wall[], now: Wall[], tol: number): Vec2 | null {
  const a = was[0].a, b = was[was.length - 1].b
  if (!was.some((w) => projectOnSegment(q, w.a, w.b).distance < tol)) return null
  const { t } = projectOnSegment(q, a, b), a2 = now[0].a, b2 = now[now.length - 1].b
  if (t < 0.001) return add(q, sub(a2, a))
  if (t > 0.999) return add(q, sub(b2, b))
  const d = normalize(sub(b2, a2)), goal = t * dist(a2, b2), off = (v: Vec2) => dot(sub(v, a2), d)
  for (const w of now) {
    const s0 = off(w.a), s1 = off(w.b)
    if (goal <= Math.max(s0, s1) + 1e-6 && goal >= Math.min(s0, s1) - 1e-6 && Math.abs(s1 - s0) > 1e-6) return tidy(lerp(w.a, w.b, (goal - s0) / (s1 - s0)))
  }
  return null
}

/** The corners of a room along a wall that takes another shape. */
function follow(room: Room, was: Wall[], now: Wall[], stale: Vec2[]): Room {
  const old = [...was.slice(1).map((w) => w.a), ...stale], a = was[0].a, b = was[was.length - 1].b, tol = was[0].thickness / 2 + LOOSE
  // Without the corners of the old curve, the side is one line again.
  const plain = room.polygon.filter((q) => !old.some((o) => same(q, o, 0.004)))
  const bent = plain.length < room.polygon.length, corners = now.slice(1).map((w) => w.a), out: Vec2[] = []
  if (plain.length < 2) return room
  const d = normalize(sub(b, a)), chord = dist(a, b), a2 = now[0].a, d2 = normalize(sub(now[now.length - 1].b, a2)), chord2 = dist(a2, now[now.length - 1].b)
  let changed = bent
  plain.forEach((q, i) => {
    const next = plain[(i + 1) % plain.length], s = [q, next].map((v) => dot(sub(v, a), d))
    const near = (v: Vec2) => was.some((w) => projectOnSegment(v, w.a, w.b).distance < tol)
    const inside = s[0] > 0.2 && s[0] < chord - 0.2
    out.push(inside && near(q) && was.concat(now).length > 2 ? moved(q, was, now, tol) ?? q : q)
    // Does this side run along the wall? Both ends on it, and not across.
    const spans = Math.min(chord, Math.max(...s)) - Math.max(0, Math.min(...s))
    const on = (v: Vec2, at: number) => (at < 0.2 ? Math.abs(dot(sub(v, a), leftOf(a, b))) < tol : at > chord - 0.2 ? Math.abs(dot(sub(v, b), leftOf(a, b))) < tol : near(v))
    if (spans < 0.1 || !on(q, s[0]) || !on(next, s[1])) return
    const k = chord2 / chord, lo = Math.min(...s) * k + 0.02, hi = Math.max(...s) * k - 0.02
    const between = corners.filter((c) => { const at = dot(sub(c, a2), d2); return at > lo && at < hi })
    if (!between.length) return
    changed = true
    out.push(...(s[1] > s[0] ? between : [...between].reverse()))
  })
  return changed ? { ...room, polygon: out, labelledArea: undefined } : room
}

/** A wall with other ends or another bulge, with everything on it and joined to it. */
function reshape<P extends Plan>(p: P, row: Wall[], a: Vec2, b: Vec2, bulge: number, stale: Vec2[] = []): P {
  const id = row[0].curve?.id ?? row[0].id, { curve: _, ...plain } = row[0], first: Wall = { ...plain, id }
  const ids = new Set(row.map((w) => w.id)), holes = places(row, p.openings), round = Math.max(-1, Math.min(1, bulge))
  const made = Math.abs(round) < FLAT || dist(a, b) < 0.3
    ? { walls: [{ ...first, a, b }], openings: holes.map(({ o, f }) => ({ ...o, wallId: id, t: f })) }
    : layOut(a, b, round, first, holes)
  const fresh = new Map(made.openings.map((o) => [o.id, o])), place = p.walls.findIndex((w) => ids.has(w.id))
  const ends = [row[0].a, row[row.length - 1].b]
  const slide = (q: Vec2) => (ends.some((e) => same(q, e, JOIN)) ? q : moved(q, row, made.walls, JOIN) ?? q)
  // Walls that end somewhere on this one keep touching it.
  const walls = p.walls.flatMap((w, i): Wall[] => {
    if (i === place) return made.walls
    if (ids.has(w.id)) return []
    const wa = slide(w.a), wb = slide(w.b)
    return [wa === w.a && wb === w.b ? w : { ...w, a: wa, b: wb }]
  })
  return { ...p, walls, openings: p.openings.map((o) => fresh.get(o.id) ?? o), rooms: p.rooms.map((r) => follow(r, row, made.walls, stale)) }
}

/** Curves whose ends were moved get their round shape back. `was` is the floor before that. */
export function keepRound<P extends Plan>(was: Plan, now: P): P {
  if (was.walls === now.walls) return now
  let out = now
  const seen = new Set<string>()
  for (const w of was.walls) {
    if (!w.curve || seen.has(w.curve.id)) continue
    seen.add(w.curve.id)
    const row = curvePieces(was.walls, w), after = row?.map((x) => out.walls.find((y) => y.id === x.id))
    if (!row || !after || after.some((x) => !x)) continue
    const steps = row.flatMap((x, i) => [sub(after[i]!.a, x.a), sub(after[i]!.b, x.b)])
    if (steps.every((s) => same(s, steps[0], 0.0005))) continue
    const mine = new Set(row.map((x) => x.id)), kept = new Map(row.map((x) => [x.id, x]))
    const base = { ...out, walls: out.walls.map((x) => { const old = mine.has(x.id) ? kept.get(x.id)! : null; return old ? { ...x, a: old.a, b: old.b } : x }) }
    out = reshape(base, base.walls.filter((x) => mine.has(x.id)).sort((x, y) => x.curve!.at - y.curve!.at), after[0]!.a, after[after.length - 1]!.b, w.curve.bulge, after.slice(1).map((x) => x!.a))
  }
  return out
}

/** Bends a wall until its middle stands `bow` metres to the left of the line between its ends. Half a circle is the most. 0 makes it straight. */
export function bendWall<P extends Plan>(p: P, id: string, bow: number): P {
  const row = wholeWall(p.walls, id)
  if (!row.length || (row.length === 1 && row[0].curve)) return p
  const a = row[0].a, b = row[row.length - 1].b
  return reshape(p, row, a, b, (2 * bow) / dist(a, b))
}

/** Gives doors and windows in a curve a straight piece of their size again, after one was added, changed or removed. */
export function refit<P extends Plan>(p: P, wallId: string): P {
  const row = wholeWall(p.walls, wallId)
  return row.length > 1 ? reshape(p, row, row[0].a, row[row.length - 1].b, row[0].curve!.bulge) : p
}

/** Puts an opening on a wall at the point nearest to q, also round a curve. */
export function hangAt<P extends Plan>(p: P, opening: Opening, q: Vec2): P {
  const row = wholeWall(p.walls, opening.wallId)
  if (!row.length) return p
  const [best] = row.map((w) => ({ w, ...projectOnSegment(q, w.a, w.b) })).sort((x, y) => x.distance - y.distance)
  const put = { ...opening, wallId: best.w.id, t: best.t }, there = p.openings.some((o) => o.id === opening.id)
  return refit({ ...p, openings: there ? p.openings.map((o) => (o.id === opening.id ? put : o)) : [...p.openings, put] }, best.w.id)
}

/** Copied walls make curves of their own. */
export function freshCurves(walls: Wall[]): Wall[] {
  const ids = new Map<string, string>()
  for (const w of [...walls].sort((x, y) => (x.curve?.at ?? 0) - (y.curve?.at ?? 0))) if (w.curve && !ids.has(w.curve.id)) ids.set(w.curve.id, w.id || uid('wall'))
  return walls.map((w) => (w.curve ? { ...w, curve: { ...w.curve, id: ids.get(w.curve.id)! } } : w))
}

/** Curves from a file or link: a broken one is taken as straight walls. */
export function checkedCurve(w: Wall): Wall {
  if (!w || !('curve' in w)) return w
  const c = w.curve, ok = c && typeof c.id === 'string' && Number.isFinite(c.bulge) && Math.abs(c.bulge) >= FLAT && Math.abs(c.bulge) <= 1 && Number.isFinite(c.at) && Array.isArray(c.miter) && c.miter.length === 2 && c.miter.every((m) => Number.isFinite(m) && Math.abs(m) < 2)
  if (ok) return w
  const { curve: _, ...rest } = w
  return rest
}
