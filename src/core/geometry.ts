import { OVERHEAD_KINDS } from './catalog'
import { stairSteps } from './stairs'
import type { FurnitureItem, Opening, OpeningKind, Project, Room, Vec2, Wall } from './types'

export const add = (a: Vec2, b: Vec2): Vec2 => [a[0] + b[0], a[1] + b[1]]
export const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]]
export const scale = (a: Vec2, k: number): Vec2 => [a[0] * k, a[1] * k]
export const dot = (a: Vec2, b: Vec2): number => a[0] * b[0] + a[1] * b[1]
export const len = (a: Vec2): number => Math.hypot(a[0], a[1])
export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a[0] - b[0], a[1] - b[1])
export const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
export const round = (v: number, step = 0.001): number => Math.round(v / step) * step

export function normalize(a: Vec2): Vec2 {
  const l = len(a)
  return l > 1e-9 ? [a[0] / l, a[1] / l] : [1, 0]
}

/** Signed shoelace area; positive when the polygon runs clockwise on screen (y down). */
export function signedArea(poly: Vec2[]): number {
  let s = 0
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i]
    const [x2, y2] = poly[(i + 1) % poly.length]
    s += x1 * y2 - x2 * y1
  }
  return s / 2
}
export const polygonArea = (poly: Vec2[]): number => Math.abs(signedArea(poly))

/**
 * A room's area as shown to people: the one printed on the plan when there is one, otherwise measured from the
 * outline. Outlines follow wall centrelines, so measured areas run larger than a brochure's.
 */
export const roomArea = (r: Pick<Room, 'polygon' | 'labelledArea'>): number => r.labelledArea ?? polygonArea(r.polygon)
/** The same figure as text, so every view, export and chat summary agrees. */
export const roomAreaText = (r: Pick<Room, 'polygon' | 'labelledArea'>): string => roomArea(r).toFixed(1)

export function polygonCentroid(poly: Vec2[]): Vec2 {
  const a = signedArea(poly)
  if (Math.abs(a) < 1e-9) {
    const n = poly.length || 1
    return [poly.reduce((s, p) => s + p[0], 0) / n, poly.reduce((s, p) => s + p[1], 0) / n]
  }
  let cx = 0, cy = 0
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i]
    const [x2, y2] = poly[(i + 1) % poly.length]
    const f = x1 * y2 - x2 * y1
    cx += (x1 + x2) * f
    cy += (y1 + y2) * f
  }
  return [cx / (6 * a), cy / (6 * a)]
}

export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** Label position that sits inside the polygon even for L-shaped rooms. */
export function labelPoint(poly: Vec2[]): Vec2 {
  const c = polygonCentroid(poly)
  if (pointInPolygon(c, poly)) return c
  // Scan horizontal lines through the bounding box and take the middle of the widest inside run.
  const ys = poly.map((p) => p[1])
  const minY = Math.min(...ys), maxY = Math.max(...ys)
  let best: Vec2 = c, bestW = -1
  for (let k = 1; k < 20; k++) {
    const y = minY + ((maxY - minY) * k) / 20
    const xs: number[] = []
    for (let i = 0; i < poly.length; i++) {
      const [x1, y1] = poly[i]
      const [x2, y2] = poly[(i + 1) % poly.length]
      if (y1 > y !== y2 > y) xs.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1))
    }
    xs.sort((a, b) => a - b)
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const w = xs[i + 1] - xs[i]
      if (w > bestW) { bestW = w; best = [(xs[i] + xs[i + 1]) / 2, y] }
    }
  }
  return best
}

export interface Projection { t: number; point: Vec2; distance: number }

/** Closest point on segment a-b to p; t is clamped to [0, 1]. */
export function projectOnSegment(p: Vec2, a: Vec2, b: Vec2): Projection {
  const ab = sub(b, a)
  const l2 = dot(ab, ab)
  const t = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2))
  const point = lerp(a, b, t)
  return { t, point, distance: dist(p, point) }
}

export const wallLength = (w: Wall): number => dist(w.a, w.b)
export const wallDir = (w: Wall): Vec2 => normalize(sub(w.b, w.a))
/** Unit normal pointing to the left of a -> b when drawn on screen (y down). */
export const wallNormal = (w: Wall): Vec2 => { const d = wallDir(w); return [d[1], -d[0]] }

/** Start and end of an opening along its wall, in metres from wall.a, clamped to the wall. */
export function openingSpan(w: Wall, o: Opening): [number, number] {
  const L = wallLength(w)
  const half = Math.min(o.width, L) / 2
  const c = Math.max(half, Math.min(L - half, o.t * L))
  return [c - half, c + half]
}

export interface WallPiece { from: number; to: number; bottom: number; top: number }

/**
 * Splits a wall into solid boxes around its openings: full-height pieces between openings,
 * plus the parts under each window sill and above each opening head.
 */
export function wallPieces(w: Wall, openings: Opening[]): WallPiece[] {
  const L = wallLength(w)
  const spans = openings
    .filter((o) => o.wallId === w.id)
    .map((o) => ({ o, s: openingSpan(w, o) }))
    .sort((p, q) => p.s[0] - q.s[0])
  const pieces: WallPiece[] = []
  let cursor = 0
  for (const { o, s } of spans) {
    const [s0, s1] = [Math.max(s[0], cursor), s[1]]
    if (s1 <= cursor) continue
    if (s0 - cursor > 0.005) pieces.push({ from: cursor, to: s0, bottom: 0, top: w.height })
    if (o.sill > 0.005) pieces.push({ from: s0, to: s1, bottom: 0, top: Math.min(o.sill, w.height) })
    const head = o.sill + o.height
    if (w.height - head > 0.005) pieces.push({ from: s0, to: s1, bottom: head, top: w.height })
    cursor = s1
  }
  if (L - cursor > 0.005) pieces.push({ from: cursor, to: L, bottom: 0, top: w.height })
  return pieces
}

// ---------- Furniture footprints and clashes ----------

/** Rotate a plan vector clockwise on screen (y down) by deg. */
export function rotate(v: Vec2, deg: number): Vec2 {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r)
  return [v[0] * c - v[1] * s, v[0] * s + v[1] * c]
}

export function footprint(item: Pick<FurnitureItem, 'x' | 'y' | 'w' | 'd' | 'rotation'>): Vec2[] {
  const hw = item.w / 2, hd = item.d / 2
  return ([[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]] as Vec2[]).map((p) => add(rotate(p, item.rotation), [item.x, item.y]))
}

function axesOf(poly: Vec2[]): Vec2[] {
  const axes: Vec2[] = []
  for (let i = 0; i < poly.length; i++) {
    const e = sub(poly[(i + 1) % poly.length], poly[i])
    axes.push(normalize([-e[1], e[0]]))
  }
  return axes
}

/** True when the boxes around two polygons do not touch, so the polygons cannot either. Cheap, and true for most pairs in a home. */
export function boxesApart(p: Vec2[], q: Vec2[]): boolean {
  for (const k of [0, 1] as const) {
    let p0 = Infinity, p1 = -Infinity, q0 = Infinity, q1 = -Infinity
    for (const v of p) { if (v[k] < p0) p0 = v[k]; if (v[k] > p1) p1 = v[k] }
    for (const v of q) { if (v[k] < q0) q0 = v[k]; if (v[k] > q1) q1 = v[k] }
    if (p1 < q0 || q1 < p0) return true
  }
  return false
}

/** Separating-axis test for two convex polygons; true when they overlap by more than eps. */
export function convexOverlap(p: Vec2[], q: Vec2[], eps = 0.01): boolean {
  if (boxesApart(p, q)) return false
  for (const axis of [...axesOf(p), ...axesOf(q)]) {
    const pp = p.map((v) => dot(v, axis)), qq = q.map((v) => dot(v, axis))
    if (Math.max(...pp) - eps <= Math.min(...qq) || Math.max(...qq) - eps <= Math.min(...pp)) return false
  }
  return true
}

export function wallFootprint(w: Wall, from = 0, to = wallLength(w)): Vec2[] {
  const d = wallDir(w), n = wallNormal(w), h = w.thickness / 2
  // The pieces of a curve meet edge to edge.
  const [ma, mb] = w.curve ? [from === 0 ? w.curve.miter[0] * h : 0, Math.abs(to - wallLength(w)) < 1e-9 ? w.curve.miter[1] * h : 0] : [0, 0]
  const at = (s: number, side: number) => add(add(w.a, scale(d, s)), scale(n, side * h))
  return [at(from - ma, 1), at(to + mb, 1), at(to - mb, -1), at(from + ma, -1)]
}

/** Kinds of door that swing or fold to one side of the wall. */
export const isHinged = (k: OpeningKind): boolean => k === 'door' || k === 'double-door' || k === 'folding-door'

/** How far a folding door stands open when drawn: the angle between each panel and the wall. */
const FOLD = (50 * Math.PI) / 180

/** A wide doorway gets a pair of folding panels from each side, a normal one a single pair. */
const foldingPairs = (width: number) => (width > 1.3 ? 2 : 1)

/**
 * The panels of a folding door standing half open, seen from above, each from its hinge to its far edge.
 * `off` is the distance from the middle of the wall towards the side it folds to, `inset` the frame on each side.
 */
export function foldingPanels(w: Wall, o: Opening, off = 0, inset = 0, angle = FOLD): [Vec2, Vec2][] {
  const [s0, s1] = openingSpan(w, o)
  const pairs = foldingPairs(s1 - s0), panel = (s1 - s0 - inset * 2) / pairs / 2
  const d = wallDir(w), n = scale(wallNormal(w), o.flip ? -1 : 1)
  const at = (s: number, out: number): Vec2 => add(add(w.a, scale(d, s)), scale(n, off + out))
  return Array.from({ length: pairs }, (_, i) => {
    const hinge = i ? s1 - inset : s0 + inset, step = (i ? -1 : 1) * panel * Math.cos(angle)
    const fold = at(hinge + step, panel * Math.sin(angle))
    return [[at(hinge, 0), fold], [fold, at(hinge + step * 2, 0)]] as [Vec2, Vec2][]
  }).flat()
}

/** Clear zone a hinged door needs to swing, as a square on the side it opens towards. A folding door needs half as much. */
export function doorSwingZone(w: Wall, o: Opening): Vec2[] | null {
  if (!isHinged(o.kind)) return null
  const [s0, s1] = openingSpan(w, o)
  const d = wallDir(w), n = scale(wallNormal(w), o.flip ? -1 : 1)
  const depth = o.kind === 'folding-door' ? (s1 - s0) / 2 / foldingPairs(s1 - s0) : o.kind === 'double-door' ? (s1 - s0) / 2 : s1 - s0
  const a = add(w.a, scale(d, s0)), b = add(w.a, scale(d, s1))
  const off = w.thickness / 2
  return [add(a, scale(n, off)), add(b, scale(n, off)), add(b, scale(n, off + depth)), add(a, scale(n, off + depth))]
}

export type Clash =
  | { kind: 'furniture'; a: string; b: string }
  | { kind: 'wall'; item: string; wall: string }
  | { kind: 'stairs'; item: string; stair: string }
  | { kind: 'door'; item: string; opening: string }

/** Furniture that overlaps other furniture, pokes through a wall, stands on stairs, or blocks a door swing. Rugs sit under things and are ignored. */
export function findClashes(p: Pick<Project, 'walls' | 'openings' | 'stairs' | 'furniture'>): Clash[] {
  // The plan and the panel ask for the same home, on every step of a drag.
  const same = lastClashes && lastClashes.walls === p.walls && lastClashes.openings === p.openings && lastClashes.furniture === p.furniture && (lastClashes.stairs ?? []).length === (p.stairs ?? []).length && (p.stairs ?? []).every((s, i) => s === lastClashes!.stairs![i])
  if (!same) lastClashes = { walls: p.walls, openings: p.openings, stairs: p.stairs, furniture: p.furniture, out: clashesIn(p) }
  return lastClashes!.out
}
let lastClashes: (Pick<Project, 'walls' | 'openings' | 'stairs' | 'furniture'> & { out: Clash[] }) | undefined

/** The solid parts of the walls and the spaces that doors need. Kept while only furniture changes. */
const solidCache = new WeakMap<Wall[], { openings: Opening[]; walls: { id: string; shapes: Shape[] }[]; swings: { id: string; zone: Shape }[] }>()
type Shape = { poly: Vec2[]; box: Bounds }
type Bounds = [x0: number, y0: number, x1: number, y1: number]
const shaped = (poly: Vec2[]): Shape => {
  const box: Bounds = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of poly) { if (x < box[0]) box[0] = x; if (y < box[1]) box[1] = y; if (x > box[2]) box[2] = x; if (y > box[3]) box[3] = y }
  return { poly, box }
}
const meet = (a: Shape, b: Shape, eps?: number) => a.box[0] <= b.box[2] && b.box[0] <= a.box[2] && a.box[1] <= b.box[3] && b.box[1] <= a.box[3] && convexOverlap(a.poly, b.poly, eps)

function solidsOf(p: Pick<Project, 'walls' | 'openings'>) {
  const kept = solidCache.get(p.walls)
  if (kept?.openings === p.openings) return kept
  const wallsById = new Map(p.walls.map((w) => [w.id, w]))
  const made = {
    openings: p.openings,
    // Only the solid parts of a wall count: a sofa may stand in front of a window.
    walls: p.walls.map((w) => ({ id: w.id, shapes: wallPieces(w, p.openings).filter((pc) => pc.bottom < 0.05).map((pc) => shaped(wallFootprint(w, pc.from, pc.to))) })),
    swings: p.openings.flatMap((o) => { const w = wallsById.get(o.wallId), zone = w && doorSwingZone(w, o); return zone ? [{ id: o.id, zone: shaped(zone) }] : [] }),
  }
  solidCache.set(p.walls, made)
  return made
}

function clashesIn(p: Pick<Project, 'walls' | 'openings' | 'stairs' | 'furniture'>): Clash[] {
  const solid = p.furniture.filter((f) => f.kind !== 'rug' && !OVERHEAD_KINDS.includes(f.kind) && !f.elevation)
  const fps = new Map(solid.map((f) => [f.id, shaped(footprint(f))]))
  const out: Clash[] = []
  for (let i = 0; i < solid.length; i++)
    for (let j = i + 1; j < solid.length; j++)
      if (meet(fps.get(solid[i].id)!, fps.get(solid[j].id)!)) out.push({ kind: 'furniture', a: solid[i].id, b: solid[j].id })
  const { walls, swings } = solidsOf(p)
  const stairs = (p.stairs ?? []).map((s) => ({ id: s.id, steps: stairSteps(s).map(shaped) }))
  for (const f of solid) {
    const fp = fps.get(f.id)!
    for (const s of stairs) if (s.steps.some((q) => meet(fp, q, 0.03))) out.push({ kind: 'stairs', item: f.id, stair: s.id })
    const wall = walls.find((w) => w.shapes.some((s) => meet(fp, s, 0.02)))
    if (wall) out.push({ kind: 'wall', item: f.id, wall: wall.id })
    for (const { id, zone } of swings) if (meet(fp, zone, 0.03)) out.push({ kind: 'door', item: f.id, opening: id })
  }
  return out
}

// ---------- Snapping ----------

/** Nearest wall endpoint within tol, if any. */
export function snapToEndpoints(p: Vec2, walls: Wall[], tol: number, skip?: { wallId: string; end: 'a' | 'b' }): Vec2 | null {
  let best: Vec2 | null = null, bestD = tol
  for (const w of walls)
    for (const end of ['a', 'b'] as const) {
      if (skip && skip.wallId === w.id && skip.end === end) continue
      const d = dist(p, w[end])
      if (d < bestD) { bestD = d; best = w[end] }
    }
  return best
}

/** Keeps a wall square to the page when it is within tolDeg of horizontal or vertical. */
export function snapOrtho(anchor: Vec2, p: Vec2, tolDeg = 6): Vec2 {
  const v = sub(p, anchor)
  const ang = Math.abs((Math.atan2(v[1], v[0]) * 180) / Math.PI)
  if (ang < tolDeg || ang > 180 - tolDeg) return [p[0], anchor[1]]
  if (Math.abs(ang - 90) < tolDeg) return [anchor[0], p[1]]
  return p
}
