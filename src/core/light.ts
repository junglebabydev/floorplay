// Soft daylight for walk mode. For any point on a floor, wall or ceiling it works out how much light arrives
// from the windows, the ceiling lights and the surfaces around it, by looking out in many directions.
// Worked out once when walking starts, so walking itself costs nothing extra.
import { floorGaps } from './floorgaps'
import { isHinged, openingSpan, pointInPolygon, wallDir, wallLength, wallNormal, wallPieces } from './geometry'
import type { FurnitureKind, Opening, Project, Room, Vec2, Wall } from './types'
import { ceilingY, isOutdoor } from './walk'

export type P3 = [number, number, number]

/** A box standing upright: middle, half size along its own two directions, bottom and top. */
interface Slab { x: number; y: number; ux: number; uy: number; hw: number; hd: number; bottom: number; top: number }

const SKY = 3.4
const GROUND = 1.5
const INSIDE = 0.8
const LAMP = 0.85
const RAYS = 96
const CELL = 0.1

/** Flat tops on legs only shade what is under them. */
const ON_LEGS = new Set<FurnitureKind>(['dining-table', 'coffee-table', 'desk', 'side-table'])
const SEE_THROUGH = new Set<FurnitureKind>(['rug', 'shower', 'dining-chair', 'high-chair', 'office-chair', 'floor-lamp', 'plant', 'crib', 'bookcase', 'tree', 'bush', 'fence', 'pool', 'parasol', 'sun-lounger', 'garden-bench'])

/** Evenly spread directions around +z, more of them near it, as light falls on a surface. */
const DIRECTIONS: P3[] = Array.from({ length: RAYS }, (_, i) => {
  const u = (i + 0.5) / RAYS, a = i * Math.PI * (3 - Math.sqrt(5)), r = Math.sqrt(u)
  return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - u)]
})

/** Ceiling lights: a grid about every 2 metres, or one in the middle of a small room. */
export function ceilingLights(room: Room): Vec2[] {
  const xs = room.polygon.map((q) => q[0]), ys = room.polygon.map((q) => q[1])
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0
  const nx = Math.max(1, Math.round(w / 2)), ny = Math.max(1, Math.round(h / 2))
  const clear = (q: Vec2) => [[0.35, 0], [-0.35, 0], [0, 0.35], [0, -0.35]].every(([dx, dy]) => pointInPolygon([q[0] + dx, q[1] + dy], room.polygon))
  const out: Vec2[] = []
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) { const q: Vec2 = [x0 + (w * (i + 0.5)) / nx, y0 + (h * (j + 0.5)) / ny]; if (clear(q)) out.push(q) }
  return out
}

/** Whether only one side of an opening is a room. */
export function isOuterDoor(p: Pick<Project, 'rooms'>, w: Wall, o: Opening): boolean {
  const [s0, s1] = openingSpan(w, o), d = wallDir(w), n = wallNormal(w), mid = (s0 + s1) / 2, off = w.thickness / 2 + 0.2
  const indoors = [off, -off].map((k): Vec2 => [w.a[0] + d[0] * mid + n[0] * k, w.a[1] + d[1] * mid + n[1] * k]).map((q) => p.rooms.some((r) => pointInPolygon(q, r.polygon)))
  return indoors[0] !== indoors[1]
}

const SQUARE = 1
interface Squares { i0: number; i1: number; j0: number; j1: number; get: (i: number, j: number) => Slab[] | undefined }

/** Sorts boxes into the 1 metre squares of the plan they touch. */
function squares(slabs: Slab[]): Squares {
  const map = new Map<number, Slab[]>()
  const out: Squares = { i0: Infinity, i1: -Infinity, j0: Infinity, j1: -Infinity, get: (i, j) => map.get(i * 65536 + j) }
  for (const s of slabs) {
    const rx = Math.abs(s.ux) * s.hw + Math.abs(s.uy) * s.hd + 0.05, ry = Math.abs(s.uy) * s.hw + Math.abs(s.ux) * s.hd + 0.05
    for (let i = Math.floor((s.x - rx) / SQUARE); i <= Math.floor((s.x + rx) / SQUARE); i++) for (let j = Math.floor((s.y - ry) / SQUARE); j <= Math.floor((s.y + ry) / SQUARE); j++) {
      const key = i * 65536 + j, set = map.get(key)
      if (set) set.push(s); else map.set(key, [s])
      out.i0 = Math.min(out.i0, i); out.i1 = Math.max(out.i1, i); out.j0 = Math.min(out.j0, j); out.j1 = Math.max(out.j1, j)
    }
  }
  return out
}

export interface LightField {
  /**
   * Brightness at a point (plan x, height, plan y) on a surface facing `normal`. Around 1 in a well-lit room.
   * `room` is the outline a floor or ceiling belongs to, so its edges take the light of their own side of the wall.
   */
  at: (p: P3, normal: P3, room?: Vec2[]) => number
}

export function lightField(p: Pick<Project, 'walls' | 'openings' | 'rooms' | 'furniture' | 'ceilingHeight'>): LightField {
  const H = ceilingY(p)
  const slabs: Slab[] = []
  const walls: Slab[] = []
  for (const w of p.walls) {
    if (wallLength(w) < 0.01) continue
    const d = wallDir(w), h = w.thickness / 2
    // Doors to the outside are taken as shut, the ones between rooms as open.
    const own = p.openings.filter((o) => o.wallId === w.id && !(isHinged(o.kind) && isOuterDoor(p, w, o)))
    for (const pc of wallPieces(w, own)) {
      // Whole-height ends run on into the corner, so no light slips through it.
      const from = pc.from < 0.001 ? -h : pc.from, to = pc.to > wallLength(w) - 0.001 ? wallLength(w) + h : pc.to, mid = (from + to) / 2
      walls.push({ x: w.a[0] + d[0] * mid, y: w.a[1] + d[1] * mid, ux: d[0], uy: d[1], hw: (to - from) / 2, hd: h, bottom: pc.bottom, top: pc.top })
    }
  }
  slabs.push(...walls)
  for (const f of p.furniture) {
    if (SEE_THROUGH.has(f.kind)) continue
    const a = (f.rotation * Math.PI) / 180, e = f.elevation ?? 0
    slabs.push({ x: f.x, y: f.y, ux: Math.cos(a), uy: Math.sin(a), hw: f.w / 2 - 0.02, hd: f.d / 2 - 0.02, bottom: e + (ON_LEGS.has(f.kind) ? f.h - 0.06 : 0.02), top: e + f.h })
  }

  // Which cells of the plan have a ceiling (2), a floor only (1) or nothing (0).
  const gaps = floorGaps(p)
  const extensions = new Map(p.rooms.map((r) => [r.polygon, gaps.get(r.id)]))
  const surfaces = p.rooms.flatMap((room) => [room.polygon, ...(gaps.get(room.id) ?? [])].map((polygon) => ({ polygon, room })))
  const xs = surfaces.flatMap((r) => r.polygon.map((q) => q[0])), ys = surfaces.flatMap((r) => r.polygon.map((q) => q[1]))
  const gx = xs.length ? Math.min(...xs) : 0, gy = ys.length ? Math.min(...ys) : 0
  const nx = xs.length ? Math.ceil((Math.max(...xs) - gx) / CELL) : 0, ny = ys.length ? Math.ceil((Math.max(...ys) - gy) / CELL) : 0
  const grid = new Uint8Array(nx * ny)
  for (const { polygon, room } of surfaces) {
    if (polygon.length < 3) continue
    const kind = isOutdoor(room) ? 1 : 2
    const ix = polygon.map(([x]) => Math.floor((x - gx) / CELL)), iy = polygon.map(([, y]) => Math.floor((y - gy) / CELL))
    const x0 = Math.min(...ix), x1 = Math.min(nx - 1, Math.max(...ix)), y1 = Math.min(ny - 1, Math.max(...iy))
    for (let j = Math.min(...iy); j <= y1; j++) for (let i = x0; i <= x1; i++) {
      if (grid[j * nx + i] < kind && pointInPolygon([gx + (i + 0.5) * CELL, gy + (j + 0.5) * CELL], polygon)) grid[j * nx + i] = kind
    }
  }
  const cover = (x: number, y: number) => {
    const i = Math.floor((x - gx) / CELL), j = Math.floor((y - gy) / CELL)
    return i >= 0 && j >= 0 && i < nx && j < ny ? grid[j * nx + i] : 0
  }
  const lights = p.rooms.filter((r) => r.polygon.length >= 3 && !isOutdoor(r)).flatMap(ceilingLights)

  /** Distance to the first of these boxes along a ray, up to `max`. */
  const hit = (ox: number, oh: number, oy: number, dx: number, dh: number, dy: number, max: number, set: Slab[]): number => {
    let best = max
    for (const s of set) {
      const rx = ox - s.x, ry = oy - s.y
      let t0 = 1e-4, t1 = best
      const a = rx * s.ux + ry * s.uy, da = dx * s.ux + dy * s.uy
      if (Math.abs(da) < 1e-9) { if (Math.abs(a) > s.hw) continue } else {
        const p0 = (-s.hw - a) / da, p1 = (s.hw - a) / da
        t0 = Math.max(t0, Math.min(p0, p1)); t1 = Math.min(t1, Math.max(p0, p1))
        if (t0 >= t1) continue
      }
      const b = -rx * s.uy + ry * s.ux, db = -dx * s.uy + dy * s.ux
      if (Math.abs(db) < 1e-9) { if (Math.abs(b) > s.hd) continue } else {
        const p0 = (-s.hd - b) / db, p1 = (s.hd - b) / db
        t0 = Math.max(t0, Math.min(p0, p1)); t1 = Math.min(t1, Math.max(p0, p1))
        if (t0 >= t1) continue
      }
      if (Math.abs(dh) < 1e-9) { if (oh < s.bottom || oh > s.top) continue } else {
        const p0 = (s.bottom - oh) / dh, p1 = (s.top - oh) / dh
        t0 = Math.max(t0, Math.min(p0, p1)); t1 = Math.min(t1, Math.max(p0, p1))
        if (t0 >= t1) continue
      }
      best = t0
    }
    return best
  }

  const all = squares(slabs), solid = squares(walls)
  /** Distance to the first box along a ray, looking square by square so only boxes on the way are tried. */
  const trace = (ox: number, oh: number, oy: number, dx: number, dh: number, dy: number, max: number, map: Squares): number => {
    let i = Math.floor(ox / SQUARE), j = Math.floor(oy / SQUARE)
    const si = dx > 0 ? 1 : -1, sj = dy > 0 ? 1 : -1
    const ti = Math.abs(dx) < 1e-9 ? Infinity : SQUARE / Math.abs(dx), tj = Math.abs(dy) < 1e-9 ? Infinity : SQUARE / Math.abs(dy)
    let ni = ti === Infinity ? Infinity : ((si > 0 ? i + 1 : i) * SQUARE - ox) / dx, nj = tj === Infinity ? Infinity : ((sj > 0 ? j + 1 : j) * SQUARE - oy) / dy
    let best = max
    for (let from = 0; from < best;) {
      if ((si > 0 ? i > map.i1 : i < map.i0) || (sj > 0 ? j > map.j1 : j < map.j0)) break
      const set = map.get(i, j)
      if (set) best = hit(ox, oh, oy, dx, dh, dy, best, set)
      if (ni < nj) { from = ni; ni += ti; i += si } else { from = nj; nj += tj; j += sj }
    }
    return best
  }

  const inWall = (x: number, y: number, h: number) => (solid.get(Math.floor(x / SQUARE), Math.floor(y / SQUARE)) ?? []).some((s) => {
    const rx = x - s.x, ry = y - s.y
    return h > s.bottom - 0.01 && h < s.top + 0.01 && Math.abs(rx * s.ux + ry * s.uy) < s.hw + 0.02 && Math.abs(-rx * s.uy + ry * s.ux) < s.hd + 0.02
  })

  const at = (pos: P3, n: P3, room?: Vec2[]): number => {
    const flat = Math.abs(n[1]) > 0.5
    let x = pos[0] + n[0] * 0.03, y = pos[2] + n[2] * 0.03
    const h = Math.min(H - 0.03, Math.max(0.03, pos[1] + n[1] * 0.03))
    // Points buried in a wall (every edge and corner is) take the light just beside it instead of black.
    if (inWall(x, y, h)) {
      const belongs = (q: Vec2) => !room || pointInPolygon(q, room) || extensions.get(room)?.some((poly) => pointInPolygon(q, poly))
      const ways: Vec2[] = flat ? Array.from({ length: 8 }, (_, k): Vec2 => [Math.cos((k * Math.PI) / 4), Math.sin((k * Math.PI) / 4)]) : [[n[2], -n[0]], [-n[2], n[0]]]
      search: for (let r = 0.04; r <= 0.4; r += 0.04) for (const [wx, wy] of ways) if (!inWall(x + wx * r, y + wy * r, h) && belongs([x + wx * r, y + wy * r])) { x += wx * r; y += wy * r; break search }
    }
    // The outside of the home stands in plain daylight.
    if (!flat && !cover(x + n[0] * 0.15, y + n[2] * 0.15)) return 1
    // Two directions square to the surface.
    const ax: P3 = flat ? [1, 0, 0] : [0, 1, 0]
    const bx: P3 = [n[1] * ax[2] - n[2] * ax[1], n[2] * ax[0] - n[0] * ax[2], n[0] * ax[1] - n[1] * ax[0]]
    let sum = 0
    for (const [u, v, w] of DIRECTIONS) {
      const dx = ax[0] * u + bx[0] * v + n[0] * w, dh = ax[1] * u + bx[1] * v + n[1] * w, dy = ax[2] * u + bx[2] * v + n[2] * w
      const flatHit = dh > 1e-6 ? (H - h) / dh : dh < -1e-6 ? h / -dh : 60
      const t = trace(x, h, y, dx, dh, dy, Math.min(60, flatHit), all)
      const over = t >= Math.min(60, flatHit) - 1e-6 ? cover(x + dx * t, y + dy * t) : 2
      if (over === 2) sum += INSIDE * (t / (t + 0.22))
      else sum += dh >= 0 ? SKY : GROUND
    }
    let light = sum / RAYS
    for (const [lx, ly] of lights) {
      const dx = lx - x, dh = H - 0.02 - h, dy = ly - y, d2 = dx * dx + dh * dh + dy * dy
      if (d2 > 25 || d2 < 1e-4) continue
      const d = Math.sqrt(d2), facing = (dx * n[0] + dh * n[1] + dy * n[2]) / d
      if (facing <= 0) continue
      // The lamp shines down, so light sideways from it is weaker.
      if (trace(x, h, y, dx / d, dh / d, dy / d, d, solid) >= d - 1e-6) light += (LAMP * facing * (dh / d)) / (0.6 + d2)
    }
    return light
  }
  return { at }
}

/**
 * Where the sun stands, as a direction pointing at it: across the widest glass, so it falls into the rooms.
 */
export function sunDirection(p: Pick<Project, 'walls' | 'openings' | 'rooms'>): P3 {
  const inside = p.rooms.filter((r) => r.polygon.length >= 3 && !isOutdoor(r))
  let sx = 0, sy = 0, best = 0
  const faces: { n: Vec2; area: number }[] = []
  for (const o of p.openings) {
    if (o.kind !== 'window' && o.kind !== 'sliding-door') continue
    const w = p.walls.find((q) => q.id === o.wallId)
    if (!w || wallLength(w) < 0.01) continue
    const [s0, s1] = openingSpan(w, o), d = wallDir(w), n = wallNormal(w), mid = (s0 + s1) / 2, off = w.thickness / 2 + 0.3
    const point = (k: number): Vec2 => [w.a[0] + d[0] * mid + n[0] * off * k, w.a[1] + d[1] * mid + n[1] * off * k]
    const left = inside.some((r) => pointInPolygon(point(1), r.polygon)), right = inside.some((r) => pointInPolygon(point(-1), r.polygon))
    if (left !== right) faces.push({ n: left ? [-n[0], -n[1]] : n, area: (s1 - s0) * o.height })
  }
  for (let k = 0; k < 24; k++) {
    const a = ((k + 0.5) / 24) * Math.PI * 2, x = Math.cos(a), y = Math.sin(a)
    const got = faces.reduce((s, f) => s + f.area * Math.max(0, f.n[0] * x + f.n[1] * y), 0)
    if (got > best + 1e-6) { best = got; sx = x; sy = y }
  }
  if (!best) { sx = -0.7; sy = 0.7 }
  const up = 0.75, l = Math.hypot(sx, sy, up)
  return [sx / l, up / l, sy / l]
}
