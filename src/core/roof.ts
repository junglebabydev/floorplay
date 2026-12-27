// The roof: worked out from the outline of the home, so it follows L and T shapes. Every part of the home that has no
// floor over it gets its own. Heights are above the ground floor. Pure geometry.
import { outsideTest } from './outside'
import { storeyHeight, storeysOf, type Storey } from './floors'
import { pointInPolygon, wallDir, wallFootprint, wallLength } from './geometry'
import { subtractConvex } from './stairs'
import type { Project, Roof, Vec2, Wall } from './types'
import { isOutdoor } from './walk'

export const ROOF_KINDS: Record<Roof['kind'], { label: string; pitch: number }> = {
  gable: { label: 'Pitched, with gables', pitch: 30 },
  hip: { label: 'Sloping on every side', pitch: 25 },
  shed: { label: 'One slope', pitch: 10 },
  flat: { label: 'Flat', pitch: 0 },
}
export const ROOF_COLOR = '#8d5b48', MAX_PITCH = 60, MAX_OVERHANG = 1.5
export const newRoof = (kind: Roof['kind'] = 'gable'): Roof => ({ kind, pitch: ROOF_KINDS[kind].pitch, overhang: kind === 'flat' ? 0.2 : 0.4 })

/** A roof in a file or link, or nothing when it makes no sense. */
export function checkedRoof(r: unknown): Roof | undefined {
  const x = r as Roof | undefined
  if (!x || typeof x !== 'object' || !Object.hasOwn(ROOF_KINDS, x.kind) || !Number.isFinite(x.pitch) || !Number.isFinite(x.overhang)) return undefined
  return {
    kind: x.kind, pitch: Math.max(0, Math.min(MAX_PITCH, x.pitch)), overhang: Math.max(0, Math.min(MAX_OVERHANG, x.overhang)),
    ...((x.turn === 1 || x.turn === 2 || x.turn === 3) && { turn: x.turn }), ...(typeof x.color === 'string' && /^#[0-9a-f]{6}$/i.test(x.color) && { color: x.color }),
  }
}

export interface Rect { x0: number; x1: number; y0: number; y1: number }
const corners = (r: Rect): Vec2[] => [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]]

/** An area made of the cells of an uneven grid. */
interface Cells { xs: number[]; ys: number[]; on: boolean[][] }

/** The area where `inside` holds, cut along the lines of the walls. Strips thinner than `least` go with what is beside them. */
function cellsOf(lines: [xs: number[], ys: number[]], inside: (q: Vec2) => boolean, least: number): Cells {
  const tidy = (v: number[]) => [...v].sort((a, b) => a - b).filter((x, i, all) => !i || x - all[i - 1] > 0.02)
  let xs = tidy(lines[0]), ys = tidy(lines[1])
  let on = xs.slice(1).map((_, i) => ys.slice(1).map((_, j) => {
    let hits = 0
    for (const u of [0.2, 0.5, 0.8]) for (const v of [0.2, 0.5, 0.8]) if (inside([xs[i] + (xs[i + 1] - xs[i]) * u, ys[j] + (ys[j + 1] - ys[j]) * v])) hits++
    return hits >= 5
  }))
  const turned = (m: boolean[][], n: number) => Array.from({ length: n }, (_, j) => m.map((c) => c[j]))
  /** Drops the lines that change nothing, then the thinnest strip, until none is left. */
  const simpler = (at: number[], cols: boolean[][]): [number[], boolean[][]] => {
    const v = [...at], c = [...cols], same = (a: boolean[], b: boolean[]) => a.every((x, i) => x === b[i])
    for (;;) {
      while (c.length && !c[0].some(Boolean)) { c.shift(); v.shift() }
      while (c.length && !c[c.length - 1].some(Boolean)) { c.pop(); v.pop() }
      const i = c.findIndex((x, k) => k > 0 && same(x, c[k - 1]))
      if (i > 0) { c.splice(i, 1); v.splice(i, 1); continue }
      const thin = c.reduce((m, _, k) => (m < 0 || v[k + 1] - v[k] < v[m + 1] - v[m] ? k : m), -1)
      if (thin < 0 || c.length < 2 || v[thin + 1] - v[thin] >= least) return [v, c]
      // It goes with the side it is most like, or else the wider one.
      const unlike = (k: number) => (c[k] ? c[k].filter((x, i) => x !== c[thin][i]).length : Infinity), [l, r] = [unlike(thin - 1), unlike(thin + 1)]
      const left = l === r ? v[thin] - v[thin - 1] > v[thin + 2] - v[thin + 1] : l < r
      c[thin] = c[left ? thin - 1 : thin + 1]
    }
  }
  for (let round = 0; round < 4; round++) {
    ;[xs, on] = simpler(xs, on)
    const [y2, rows] = simpler(ys, turned(on, ys.length - 1))
    const done = y2.length === ys.length
    ys = y2
    on = turned(rows, xs.length - 1)
    if (done) break
  }
  return { xs, ys, on }
}

const full = (c: Cells, i0: number, i1: number, j0: number, j1: number) => { for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) if (!c.on[i]?.[j]) return false; return true }
const rect = (c: Cells, i0: number, i1: number, j0: number, j1: number): Rect => ({ x0: c.xs[i0], x1: c.xs[i1 + 1], y0: c.ys[j0], y1: c.ys[j1 + 1] })

/** Every rectangle in the area that cannot grow any more. They overlap. */
function largest(c: Cells): [number, number, number, number][] {
  const out: [number, number, number, number][] = [], nx = c.xs.length - 1, ny = c.ys.length - 1
  for (let i0 = 0; i0 < nx; i0++) for (let j0 = 0; j0 < ny; j0++) {
    if (!c.on[i0][j0]) continue
    let most = ny
    for (let i1 = i0; i1 < nx; i1++) {
      let j = j0
      while (j < most && c.on[i1][j]) j++
      most = j
      if (most === j0) break
      if (!full(c, i0 - 1, i0 - 1, j0, most - 1) && !full(c, i1 + 1, i1 + 1, j0, most - 1) && !full(c, i0, i1, j0 - 1, j0 - 1)) out.push([i0, i1, j0, most - 1])
    }
  }
  return out
}

/** The same area as rectangles that do not overlap, the biggest first. */
function split(c: Cells): Rect[] {
  const left: Cells = { ...c, on: c.on.map((x) => [...x]) }, out: Rect[] = [], area = (r: Rect) => (r.x1 - r.x0) * (r.y1 - r.y0)
  for (;;) {
    const best = largest(left).map((k) => ({ k, r: rect(c, ...k) })).sort((a, b) => area(b.r) - area(a.r))[0]
    if (!best) return out
    out.push(best.r)
    for (let i = best.k[0]; i <= best.k[1]; i++) for (let j = best.k[2]; j <= best.k[3]; j++) left.on[i][j] = false
  }
}

/** A plane over a part of the plan: height = a x + b y + c above the top of the walls. */
interface Plane { poly: Vec2[]; a: number; b: number; c: number }
const heightOf = (p: Plane, [x, y]: Vec2) => p.a * x + p.b * y + p.c

/** Two slopes that meet over the middle, with the ridge along x or along y. Runs `past` its ends by the overhang. */
function gable(r: Rect, along: 0 | 1, k: number, o: number, past: [boolean, boolean]): Plane[] {
  const [u0, u1, v0, v1] = along === 0 ? [r.x0, r.x1, r.y0, r.y1] : [r.y0, r.y1, r.x0, r.x1], m = (v0 + v1) / 2, s = u0 - (past[0] ? o : 0), e = u1 + (past[1] ? o : 0)
  const box = (a: number, b: number): Vec2[] => corners(along === 0 ? { x0: s, x1: e, y0: a, y1: b } : { x0: a, x1: b, y0: s, y1: e })
  const plane = (poly: Vec2[], t: number, c: number): Plane => (along === 0 ? { poly, a: 0, b: t, c } : { poly, a: t, b: 0, c })
  return [plane(box(v0 - o, m), k, -k * v0), plane(box(m, v1 + o), -k, k * v1)]
}

function hip(r: Rect, k: number, o: number): Plane[] {
  const q = { x0: r.x0 - o, x1: r.x1 + o, y0: r.y0 - o, y1: r.y1 + o }, w = q.x1 - q.x0, d = q.y1 - q.y0, h = Math.min(w, d) / 2
  const [A, B, C, D] = corners(q), P: Vec2 = [q.x0 + h, q.y0 + h], Q: Vec2 = [q.x1 - h, q.y1 - h]
  // The ridge runs from P to Q along the longer side. In a square both are the middle.
  return [
    { poly: w >= d ? [A, B, Q, P] : [A, B, P], a: 0, b: k, c: -k * r.y0 },
    { poly: w >= d ? [B, C, Q] : [B, C, Q, P], a: -k, b: 0, c: k * r.x1 },
    { poly: w >= d ? [C, D, P, Q] : [C, D, Q], a: 0, b: -k, c: k * r.y1 },
    { poly: w >= d ? [D, A, P] : [D, A, P, Q], a: k, b: 0, c: -k * r.x0 },
  ]
}

/** The part of a polygon where a value that changes evenly across it is above zero (or below, with `sign` -1). */
function clip(poly: Vec2[], value: (q: Vec2) => number, sign: 1 | -1): Vec2[] {
  const out = poly.flatMap((p, i) => {
    const q = poly[(i + 1) % poly.length], a = value(p) * sign, b = value(q) * sign, t = a / (a - b)
    return [...(a >= 0 ? [p] : []), ...((a > 0 && b < 0) || (a < 0 && b > 0) ? [[p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t] as Vec2] : [])]
  })
  // Two corners in one place have no edge between them, which would upset the next cut.
  return out.filter((p, i) => { const q = out[(i + 1) % out.length]; return Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) > 1e-7 })
}
const areaOf = (p: Vec2[]) => Math.abs(p.reduce((s, [x, y], i) => { const [u, v] = p[(i + 1) % p.length]; return s + x * v - u * y }, 0)) / 2

export interface RoofPart {
  /** Top of the walls it stands on. */
  base: number
  /** Sloping faces, as corners [x, height, y]. The ones past the walls are seen from below too. */
  faces: { at: [number, number, number][]; past: boolean }[]
  /** The bits of wall between the walls and the roof, such as gables. `out` points away from the home. */
  gables: { a: Vec2; b: Vec2; tops: [number, number]; /** Where it starts, when it stands on a lower part of the roof. */ from?: [number, number]; out: Vec2 }[]
  /** Height of the roof above `base` anywhere under it. */
  at: (q: Vec2) => number
  /** What it covers, without the overhang. */
  over: Rect[]
}
export interface RoofShape { /** The whole roof is turned by this many radians on the plan, for homes that are drawn at an angle. */ angle: number; parts: RoofPart[] }

const turn = ([x, y]: Vec2, a: number): Vec2 => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]

/** The way most of the walls run, from -45 to 45 degrees off straight. */
function mainAngle(walls: Wall[]): number {
  let c = 0, s = 0
  for (const w of walls) { if (w.curve || wallLength(w) < 0.01) continue; const d = wallDir(w), a = Math.atan2(d[1], d[0]) * 4, l = wallLength(w); c += Math.cos(a) * l; s += Math.sin(a) * l }
  const a = Math.atan2(s, c) / 4
  return Math.abs(a) < 0.01 ? 0 : a
}

/** What one floor takes up, with its balconies when `all`: something stands there. */
function body({ floor }: Storey, all: boolean): (q: Vec2) => boolean {
  const out = outsideTest(floor), open = all ? floor.rooms.filter((r) => r.polygon.length > 2 && isOutdoor(r)) : []
  // A garden that is drawn up to the middle of a wall does not take half of it away.
  const walls = floor.walls.filter((w) => wallLength(w) > 0.01).map((w) => wallFootprint(w, -w.thickness / 2, wallLength(w) + w.thickness / 2))
  return (q) => !out(q) || walls.some((w) => pointInPolygon(q, w)) || open.some((r) => pointInPolygon(q, r.polygon))
}

function partOver(area: Cells, whole: Rect[], base: number, roof: Roof): RoofPart | null {
  const parts = split(area)
  if (!parts.length) return null
  const o = roof.overhang, k = roof.kind === 'flat' ? 0 : Math.tan((roof.pitch * Math.PI) / 180), side = roof.turn ?? 0
  const inside = (q: Vec2, rs = parts) => rs.some((r) => q[0] > r.x0 && q[0] < r.x1 && q[1] > r.y0 && q[1] < r.y1)
  let planes: Plane[], ridges: number[][] = [[], []]
  /** Where a pair of slopes stops: the line u = `u` along the ridge, from v0 to v1. */
  const ends: { along: 0 | 1; u: number; v0: number; v1: number; out: 1 | -1; own: Plane[] }[] = []
  if (roof.kind === 'hip') {
    const rs = largest(area).map((i) => rect(area, ...i))
    planes = rs.flatMap((r) => hip(r, k, o))
    ridges = [rs.flatMap((r) => [(r.x0 + r.x1) / 2]), rs.flatMap((r) => [(r.y0 + r.y1) / 2])]
  } else if (roof.kind === 'gable') {
    planes = parts.flatMap((r, i) => {
      const w = r.x1 - r.x0, d = r.y1 - r.y0, e = 0.05, xs = [0.25, 0.5, 0.75].map((t) => r.x0 + w * t), ys = [0.25, 0.5, 0.75].map((t) => r.y0 + d * t)
      // Which sides lean on a bigger part.
      const before = parts.slice(0, i), meets = (qs: Vec2[]) => qs.filter((q) => inside(q, before)).length > 1
      const l = meets(ys.map((y) => [r.x0 - e, y])), t = meets(xs.map((x) => [x, r.y0 - e])), R = meets(ys.map((y) => [r.x1 + e, y])), b = meets(xs.map((x) => [x, r.y1 + e]))
      const straight: 0 | 1 = w >= d === (side % 2 === 0) ? 0 : 1, along: 0 | 1 = i === 0 || (l || R) === (t || b) ? (i === 0 ? straight : w >= d ? 0 : 1) : l || R ? 0 : 1
      const [from, to] = along === 0 ? [l, R] : [t, b], run = (along === 0 ? d : w) / 2
      // A wing runs on into the part it leans on, until it is under that part's slope.
      const long = along === 0 ? { ...r, x0: r.x0 - (from ? run : 0), x1: r.x1 + (to ? run : 0) } : { ...r, y0: r.y0 - (from ? run : 0), y1: r.y1 + (to ? run : 0) }
      ridges[1 - along].push(along === 0 ? (r.y0 + r.y1) / 2 : (r.x0 + r.x1) / 2)
      const own = gable(long, along, k, o, [!from, !to]), [u0, u1, v0, v1] = along === 0 ? [long.x0, long.x1, r.y0, r.y1] : [long.y0, long.y1, r.x0, r.x1]
      ends.push({ along, u: u0, v0, v1, out: -1, own }, { along, u: u1, v0, v1, out: 1, own })
      return own
    })
  } else {
    // One plane over everything, lowest at the side that `turn` picks: bottom, left, top or right of the plan.
    const x0 = Math.min(...parts.map((r) => r.x0)), x1 = Math.max(...parts.map((r) => r.x1)), y0 = Math.min(...parts.map((r) => r.y0)), y1 = Math.max(...parts.map((r) => r.y1))
    const [a, b, c] = [[0, -k, k * y1], [k, 0, -k * x0], [0, k, -k * y0], [-k, 0, k * x1]][side]
    planes = parts.map((r) => ({ poly: corners({ x0: r.x0 - o, x1: r.x1 + o, y0: r.y0 - o, y1: r.y1 + o }), a, b, c }))
  }
  // Out past the walls it comes down below their tops. That part must not hang into rooms.
  const cut = (poly: Vec2[]) => whole.reduce<Vec2[][]>((ps, r) => ps.flatMap((p) => {
    const xs = p.map((q) => q[0]), ys = p.map((q) => q[1])
    return Math.max(...xs) <= r.x0 + 1e-6 || Math.min(...xs) >= r.x1 - 1e-6 || Math.max(...ys) <= r.y0 + 1e-6 || Math.min(...ys) >= r.y1 - 1e-6 ? [p] : subtractConvex(p, corners(r)).filter((q) => areaOf(q) > 1e-6 && !inMiddle(q, r))
  }), [poly])
  // Only what can be seen from above is kept, so no part of a wing hangs in a room with a high ceiling.
  const seen = (p: Plane, i: number, poly: Vec2[]) => planes.reduce<Vec2[][]>((ps, q, j) => {
    if (i === j || !ps.length) return ps
    const same = Math.abs(p.a - q.a) + Math.abs(p.b - q.b) < 1e-9 && Math.abs(p.c - q.c) < 1e-6, over = same ? (j < i ? q.poly : []) : clip(q.poly, (x) => heightOf(q, x) - heightOf(p, x), 1)
    return over.length > 2 && areaOf(over) > 1e-6 ? ps.flatMap((x) => subtractConvex(x, over).filter((y) => areaOf(y) > 1e-6 && !(y === x && within(x, over)))) : ps
  }, [poly])
  const faces = planes.flatMap((p, i) => {
    const v = (q: Vec2) => heightOf(p, q), up = roof.kind === 'shed' || roof.kind === 'flat'
    const high = up ? p.poly : clip(p.poly, v, 1), over = [high, ...(up ? [] : [clip(p.poly, v, -1)])].filter((q) => q.length > 2)
    const inner = whole.map((r) => [(q: Vec2) => q[0] - r.x0, (q: Vec2) => r.x1 - q[0], (q: Vec2) => q[1] - r.y0, (q: Vec2) => r.y1 - q[1]].reduce((q, f) => clip(q, f, 1), high))
    const faces = (list: Vec2[][], past: boolean) => list.filter((q) => q.length > 2).flatMap((q) => seen(p, i, q)).filter((q) => q.length > 2 && areaOf(q) > 1e-4)
      .map((q) => ({ past, at: q.map(([x, y]): [number, number, number] => [x, base + heightOf(p, [x, y]), y]) }))
    return [...faces(inner, false), ...faces(over.flatMap(cut), true)]
  })
  const at = (q: Vec2) => planes.reduce((m, p) => (pointInPolygon(q, p.poly) ? Math.max(m, heightOf(p, q)) : m), 0)

  const gables: RoofPart['gables'] = []
  const edge = (a: Vec2, b: Vec2, out: Vec2) => {
    // Under a higher floor the wall goes on up by itself.
    if (inside([(a[0] + b[0]) / 2 + out[0] * 0.05, (a[1] + b[1]) / 2 + out[1] * 0.05], whole)) return
    const v = out[0] ? 1 : 0, long = b[v] - a[v], n = Math.ceil(long / 0.1)
    const stops = [...Array.from({ length: n + 1 }, (_, i) => a[v] + (long * i) / n), ...ridges[v].filter((x) => x > a[v] && x < b[v])].sort((x, y) => x - y)
    const on = (s: number, e = 0): Vec2 => (v ? [a[0] - out[0] * e, s] : [s, a[1] - out[1] * e]), h = (s: number) => at(on(Math.max(a[v] + 1e-4, Math.min(b[v] - 1e-4, s)), 1e-3))
    let last = -1
    stops.forEach((s, i) => {
      if (!i) return
      const t0 = h(stops[i - 1]), t1 = h(s)
      if (Math.max(t0, t1) < 0.01) { last = -1; return }
      const was = last >= 0 ? gables[last] : null, grade = (t1 - t0) / (s - stops[i - 1] || 1)
      if (was && Math.abs((was.tops[1] - was.tops[0]) / (was.b[v] - was.a[v]) - grade) < 1e-3) { was.b = on(s); was.tops[1] = t1; return }
      last = gables.push({ a: on(stops[i - 1]), b: on(s), tops: [t0, t1], out }) - 1
    })
  }
  // Where slopes stop over a lower part of the roof, a bit of wall fills the step.
  for (const { along, u, v0, v1, out, own } of ends) {
    const under = (list: Plane[], v: number) => { const q: Vec2 = along === 0 ? [u + out * 1e-3, v] : [v, u + out * 1e-3]; return inside(q, whole) ? list.reduce((m, p) => (pointInPolygon(q, p.poly) ? Math.max(m, heightOf(p, q)) : m), 0) : Infinity }
    const mine = (v: number) => Math.max(0, k * Math.min(v - v0, v1 - v)), others = planes.filter((p) => !own.includes(p)), n = Math.ceil((v1 - v0) / 0.1), mid = (v0 + v1) / 2
    const stops = [...Array.from({ length: n + 1 }, (_, i) => v0 + ((v1 - v0) * i) / n), mid].sort((a, b) => a - b)
    for (let i = 1; i < stops.length; i++) {
      const [s, e] = [stops[i - 1], stops[i]], low: [number, number] = [under(others, s + 1e-4), under(others, e - 1e-4)], tops: [number, number] = [mine(s), mine(e)]
      if (Math.max(tops[0] - low[0], tops[1] - low[1]) < 0.01) continue
      gables.push({ a: along === 0 ? [u, s] : [s, u], b: along === 0 ? [u, e] : [e, u], tops, from: [Math.min(low[0], tops[0]), Math.min(low[1], tops[1])], out: along === 0 ? [out, 0] : [0, out] })
    }
  }
  const { xs, ys, on } = area
  on.forEach((col, i) => col.forEach((yes, j) => {
    if (!yes) return
    if (!on[i - 1]?.[j]) edge([xs[i], ys[j]], [xs[i], ys[j + 1]], [-1, 0])
    if (!on[i + 1]?.[j]) edge([xs[i + 1], ys[j]], [xs[i + 1], ys[j + 1]], [1, 0])
    if (!col[j - 1]) edge([xs[i], ys[j]], [xs[i + 1], ys[j]], [0, -1])
    if (!col[j + 1]) edge([xs[i], ys[j + 1]], [xs[i + 1], ys[j + 1]], [0, 1])
  }))
  return { base, faces, gables, at, over: parts }
}
/** Whether all of a polygon lies in another one. Both are convex. */
const within = (q: Vec2[], poly: Vec2[]) => { const [x, y] = q.reduce((s, v) => [s[0] + v[0] / q.length, s[1] + v[1] / q.length], [0, 0]); return pointInPolygon([x, y], poly) }
/** Whether all of a polygon lies in a rectangle. */
const inMiddle = (q: Vec2[], r: Rect) => q.every(([x, y]) => x > r.x0 - 1e-6 && x < r.x1 + 1e-6 && y > r.y0 - 1e-6 && y < r.y1 + 1e-6)

/** The roof of a home, or null when it has none or nothing to cover. */
export function roofShape(p: Project): RoofShape | null {
  if (!p.roof) return null
  const storeys = storeysOf(p).filter((s) => s.floor.walls.length || s.floor.rooms.length), top = storeys[storeys.length - 1]
  if (!top) return null
  const angle = mainAngle(top.floor.walls)
  const lines = (list: Storey[]): [number[], number[]] => {
    const out: [number[], number[]] = [[], []]
    for (const { floor } of list) {
      for (const w of floor.walls) {
        if (wallLength(w) < 0.01) continue
        const a = turn(w.a, -angle), b = turn(w.b, -angle), h = w.thickness / 2
        for (const v of [0, 1] as const) if (Math.abs(a[v] - b[v]) < 0.02 * wallLength(w) + 0.01) out[v].push((a[v] + b[v]) / 2 - h, (a[v] + b[v]) / 2 + h)
      }
      const pts = [...floor.walls.flatMap((w) => [w.a, w.b]), ...floor.rooms.flatMap((r) => r.polygon)].map((q) => turn(q, -angle))
      for (const v of [0, 1] as const) out[v].push(Math.min(...pts.map((q) => q[v])), Math.max(...pts.map((q) => q[v])), ...floor.rooms.filter(isOutdoor).flatMap((r) => r.polygon.map((q) => turn(q, -angle)[v])))
    }
    return out
  }
  const parts = storeys.flatMap((s, i): RoofPart[] => {
    const over = storeys[i + 1]
    // Cellars stay under the ground.
    if (over && s.floor.level < 0) return []
    const mine = body(s, false), above = over && body(over, true), at = lines(over ? [s, over] : [s])
    const whole = split(cellsOf(at, (q) => mine(turn(q, angle)), 0.35))
    const area = above ? cellsOf(at, (q) => { const x = turn(q, angle); return mine(x) && !above(x) }, 0.6) : cellsOf(at, (q) => mine(turn(q, angle)), 0.35)
    const walls = s.floor.walls.reduce((m, w) => Math.max(m, w.height), 0) || s.floor.ceilingHeight
    const part = partOver(area, whole, s.elevation + (over ? storeyHeight(s.floor) : walls), p.roof!)
    return part ? [part] : []
  })
  return parts.length ? { angle, parts } : null
}

/** Height of the underside of the roof over the ground floor, or null where there is no roof. */
export function roofAt(shape: RoofShape, q: Vec2): number | null {
  const x = turn(q, -shape.angle)
  const over = shape.parts.filter((p) => p.over.some((r) => x[0] >= r.x0 && x[0] <= r.x1 && x[1] >= r.y0 && x[1] <= r.y1))
  return over.length ? Math.max(...over.map((p) => p.base + p.at(x))) : null
}
