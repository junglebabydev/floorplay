// Sizes: the inside length of a wall and changing it, the sizes drawn along every room, and the tape measure.
// Inside sizes run from wall face to wall face, which is what a tape measure in the room shows.
import { add, dist, dot, footprint, normalize, pointInPolygon, projectOnSegment, scale, signedArea, snapOrtho, sub, wallDir, wallFootprint, wallLength, wallNormal } from './geometry'
import { keepRound } from './curve'
import { runs } from './moveroom'
import type { Measure, Project, Vec2, Wall } from './types'

/** Ends of walls this close are joined. */
const JOIN = 0.03
/** Room corners belong to a wall when they are on it, give or take this much on top of half its thickness. */
const LOOSE = 0.12
/** Shorter sides are not worth a size of their own. */
const SHORT = 0.3

type End = 'a' | 'b'
const sideways = (w: Wall, dir: Vec2) => Math.abs(dot(wallDir(w), dir)) < 0.98

/** How much of a wall's own line is inside the walls it meets at one end. */
function taken(p: Pick<Project, 'walls'>, w: Wall, end: End): number {
  const dir = wallDir(w)
  return p.walls.reduce((m, x) => {
    if (x.id === w.id || !sideways(x, dir) || projectOnSegment(w[end], x.a, x.b).distance > JOIN) return m
    return Math.max(m, x.thickness / 2 / Math.abs(dot(wallNormal(x), dir)))
  }, 0)
}

/** The length of a wall between the faces of the walls at its ends. */
export const insideLength = (p: Pick<Project, 'walls'>, w: Wall): number => Math.max(0, wallLength(w) - taken(p, w, 'a') - taken(p, w, 'b'))

/** What people call the ends of a wall on the plan. */
export function endNames(w: Wall): Record<End, string> {
  const [dx, dy] = sub(w.b, w.a)
  const [first, second] = Math.abs(dx) >= Math.abs(dy) ? ['Left', 'Right'] : ['Top', 'Bottom']
  return (Math.abs(dx) >= Math.abs(dy) ? dx : dy) >= 0 ? { a: first, b: second } : { a: second, b: first }
}

/**
 * The floor with one wall made as long as asked, by moving one of its ends. The wall across that end moves along, the
 * walls joined to it get longer or shorter, and the rooms follow. Doors and windows stay where they are.
 */
export function setInsideLength(p: Project, wallId: string, metres: number, end: End): Project {
  const wall = p.walls.find((w) => w.id === wallId)
  if (!wall || !(metres > 0)) return p
  const by = metres - insideLength(p, wall)
  if (Math.abs(by) < 0.0005) return p
  const out = scale(wallDir(wall), end === 'b' ? 1 : -1), move = scale(out, by), still = wall[end === 'b' ? 'a' : 'b']

  // Walls across the end move whole, and so do the walls across those. Walls the same way as this one only stretch.
  const whole = new Set<string>(), queue: Vec2[] = [wall[end]]
  const spread = () => {
    while (queue.length) {
      const q = queue.pop()!
      for (const w of p.walls) {
        if (whole.has(w.id) || w.curve || !sideways(w, out) || projectOnSegment(q, w.a, w.b).distance > JOIN) continue
        whole.add(w.id)
        queue.push(w.a, w.b)
      }
    }
  }
  spread()
  const across = p.walls.filter((w) => whole.has(w.id))
  // Round a slanted corner everything can hang together. Then only this end moves.
  const alone = across.some((w) => projectOnSegment(still, w.a, w.b).distance < JOIN)
  const goes = (q: Vec2) => dist(q, wall[end]) < JOIN || (!alone && across.some((w) => projectOnSegment(q, w.a, w.b).distance < JOIN))
  const tidy = (q: Vec2): Vec2 => [Math.round(q[0] * 1e4) / 1e4, Math.round(q[1] * 1e4) / 1e4]
  const walls = p.walls.map((w) => {
    if (!alone && whole.has(w.id)) return { ...w, a: tidy(add(w.a, move)), b: tidy(add(w.b, move)) }
    const a = goes(w.a), b = goes(w.b)
    return a || b ? { ...w, a: a ? tidy(add(w.a, move)) : w.a, b: b ? tidy(add(w.b, move)) : w.b } : w
  })
  // A wall must not turn around or vanish because another one was made shorter.
  if (walls.some((w, i) => w !== p.walls[i] && !w.curve && (wallLength(w) < 0.05 || dot(wallDir(w), wallDir(p.walls[i])) < 0.5))) return p

  const openings = p.openings.map((o) => {
    const i = p.walls.findIndex((w) => w.id === o.wallId), was = p.walls[i], now = walls[i]
    if (!was || was === now || (!alone && whole.has(was.id))) return o
    const length = wallLength(now), spot = add(was.a, scale(wallDir(was), o.t * wallLength(was)))
    const s = dot(sub(spot, now.a), wallDir(now)), half = Math.min(o.width, length) / 2
    return { ...o, t: Math.max(half, Math.min(length - half, s)) / length }
  })
  const lines = alone ? [] : across
  const round = p.walls.filter((w) => w.curve && w.curve.at > 0).map((w) => w.a)
  const corner = (q: Vec2) => !round.some((v) => dist(v, q) < 0.004) && (dist(q, wall[end]) < wall.thickness / 2 + LOOSE || lines.some((w) => projectOnSegment(q, w.a, w.b).distance < w.thickness / 2 + LOOSE))
  // A printed area is no longer right once a room has changed.
  const rooms = p.rooms.map((r) => (r.polygon.some(corner) ? { ...r, polygon: r.polygon.map((q) => (corner(q) ? tidy(add(q, move)) : q)), labelledArea: undefined } : r))
  return keepRound(p, { ...p, walls, openings, rooms })
}

// ---------- the sizes on the plan ----------

/** A size: the line it is drawn on, and where the text goes. */
export interface Size { a: Vec2; b: Vec2; at: Vec2; metres: number; kind: 'room' | 'outside' }

/** The outline of a room along the faces of its walls. */
export function innerOutline(p: Pick<Project, 'walls'>, polygon: Vec2[]): Vec2[] {
  // Corners in the middle of a straight side are left out, so the side has one size.
  const poly = polygon.filter((q, i) => {
    const before = polygon[(i + polygon.length - 1) % polygon.length], after = polygon[(i + 1) % polygon.length]
    return dist(q, before) > 0.01 && Math.abs(dot(normalize(sub(q, before)), normalize(sub(after, q)))) < 0.999
  })
  if (poly.length < 3) return polygon
  const way = signedArea(poly) > 0 ? 1 : -1
  const sides = poly.map((a, i) => {
    const b = poly[(i + 1) % poly.length], d = normalize(sub(b, a))
    let inward: Vec2 = [-d[1] * way, d[0] * way]
    const mid = scale(add(a, b), 0.5)
    if (!pointInPolygon(add(mid, scale(inward, 0.02)), poly)) inward = scale(inward, -1)
    let best = 0, off = 0
    for (const w of p.walls) {
      const [on] = runs(w, a, b, w.thickness / 2 + LOOSE)
      if (on && on[1] - on[0] > best) { best = on[1] - on[0]; off = w.thickness / 2 - dot(sub(a, w.a), inward) }
    }
    return { q: add(a, scale(inward, off)), d }
  })
  // Each corner is where the two moved sides meet.
  return sides.map((s, i) => {
    const r = sides[(i + sides.length - 1) % sides.length], cross = r.d[0] * s.d[1] - r.d[1] * s.d[0], by = sub(s.q, r.q)
    return add(r.q, scale(r.d, (by[0] * s.d[1] - by[1] * s.d[0]) / cross))
  })
}

/** Every size worth writing on a plan: the inside of each room, and the whole home from outside to outside. */
export function planSizes(p: Pick<Project, 'walls' | 'rooms'>): Size[] {
  const out: Size[] = []
  for (const r of p.rooms) {
    if (r.polygon.length < 3) continue
    const poly = innerOutline(p, r.polygon)
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length], metres = dist(a, b)
      if (metres < SHORT) return
      // The pieces of a curve are not sides to measure.
      const middle = scale(add(a, b), 0.5)
      if (p.walls.some((w) => w.curve && projectOnSegment(middle, w.a, w.b).distance < w.thickness / 2 + 0.02 && Math.abs(dot(wallDir(w), normalize(sub(b, a)))) > 0.995)) return
      // Opposite sides of a rectangle are the same, so it gets one width and one depth.
      if (poly.length === 4 && i > 1 && Math.abs(dist(poly[i - 2], poly[i - 1]) - metres) < 0.01) return
      const d = normalize(sub(b, a)), mid = scale(add(a, b), 0.5)
      let inward: Vec2 = [-d[1], d[0]]
      if (!pointInPolygon(add(mid, scale(inward, 0.05)), poly)) inward = scale(inward, -1)
      const shift = scale(inward, 0.13)
      out.push({ a: add(a, shift), b: add(b, shift), at: add(mid, shift), metres, kind: 'room' })
    })
  }
  const faces = p.walls.flatMap((w) => wallFootprint(w))
  if (faces.length) {
    const xs = faces.map((q) => q[0]), ys = faces.map((q) => q[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
    const line = (a: Vec2, b: Vec2) => out.push({ a, b, at: scale(add(a, b), 0.5), metres: dist(a, b), kind: 'outside' })
    line([x0, y0 - 0.45], [x1, y0 - 0.45])
    line([x0 - 0.45, y0], [x0 - 0.45, y1])
  }
  return out
}

/** Text along a line reads from the left or from the bottom. In degrees, clockwise. */
export function textTurn(a: Vec2, b: Vec2): number {
  const deg = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI
  return deg > 89 ? deg - 180 : deg <= -91 ? deg + 180 : deg
}

export const sizeText = (metres: number): string => `${metres.toFixed(2)} m`

// ---------- the tape measure ----------

/**
 * Where a tape end goes: a corner of a wall, room or piece close by, else the face of one. From another end the
 * tape is held straight unless `free`.
 */
export function snapTape(p: Pick<Project, 'walls' | 'rooms' | 'furniture'>, q: Vec2, from: Vec2 | null, tol: number, free = false): Vec2 {
  const whole = (v: Vec2): Vec2 => [Math.round(v[0] * 1000) / 1000, Math.round(v[1] * 1000) / 1000]
  const shapes = [...p.rooms.filter((r) => r.polygon.length > 2).map((r) => innerOutline(p, r.polygon)), ...p.walls.map((w) => wallFootprint(w)), ...p.furniture.map(footprint)]
  const near = (points: Vec2[]) => points.map((v) => ({ v, d: dist(v, q) })).filter((x) => x.d < tol).sort((a, b) => a.d - b.d)[0]?.v
  const corner = near(shapes.flat())
  if (corner) return whole(corner)
  const to = from && !free ? snapOrtho(from, q, 8) : q
  const edges = shapes.flatMap((s) => s.map((a, i): [Vec2, Vec2] => [a, s[(i + 1) % s.length]]))
  if (from && !free) {
    // Straight on until it meets something.
    const d = normalize(sub(to, from))
    const hits = edges.flatMap(([a, b]) => {
      const e = sub(b, a), cross = d[0] * e[1] - d[1] * e[0]
      if (Math.abs(cross) < 1e-6) return []
      const g = sub(a, from), s = (g[0] * e[1] - g[1] * e[0]) / cross, t = (g[0] * d[1] - g[1] * d[0]) / cross
      return s > 0.01 && t >= 0 && t <= 1 ? [add(from, scale(d, s))] : []
    })
    return whole(near(hits) ?? to)
  }
  return whole(near(edges.map(([a, b]) => projectOnSegment(q, a, b).point)) ?? to)
}

export const measureLength = (m: Pick<Measure, 'a' | 'b'>): number => dist(m.a, m.b)
