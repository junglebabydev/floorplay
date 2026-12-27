// One room as space to furnish: the wall faces a piece can stand against, what has to stay clear, and whether
// people can still walk from every door to every piece. Used to suggest layouts (suggest.ts).
import { add, convexOverlap, doorSwingZone, dot, footprint, openingSpan, pointInPolygon, polygonArea, rotate, scale, sub, wallDir, wallFootprint, wallLength, wallNormal, wallPieces } from './geometry'
import { stairSteps } from './stairs'
import type { FurnitureItem, Project, Room, Vec2 } from './types'

export type Home = Pick<Project, 'walls' | 'openings' | 'stairs' | 'rooms' | 'furniture'>

/** The narrowest path that counts as room to walk, in metres. */
export const WALKWAY = 0.6
/** Wider than this is simply plenty of room. */
export const WIDE_WALKWAY = 1
/** Floor kept free of furniture in front of doors and doorways. */
export const DOOR_CLEAR = 0.7
/** A piece in front of a window may rise this far above its sill. */
const OVER_SILL = 0.45
const CELL = 0.05

/** A stretch of wall face to stand things against. `along` points right as you look at the wall from behind a piece facing `inward`. */
export interface WallFace { from: Vec2; along: Vec2; inward: Vec2; length: number }

/** A piece in a layout, with the floor it needs. */
export interface Piece {
  item: FurnitureItem
  /** Floor that other pieces must leave empty, such as in front of wardrobe doors. */
  clear: Vec2[][]
  /** Places a person can use the piece from, and how many of them they must be able to walk to. */
  use: { from: Vec2[][]; min: number }
}

/** A rectangle given in a piece's own terms (x to its left when facing out, y to its front), in plan metres. */
export function zone(it: Pick<FurnitureItem, 'x' | 'y' | 'rotation'>, x0: number, y0: number, x1: number, y1: number): Vec2[] {
  return ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as Vec2[]).map((q) => add(rotate(q, it.rotation), [it.x, it.y]))
}

type Box = [number, number, number, number]
const boxOf = (poly: Vec2[], pad = 0): Box => {
  const xs = poly.map((q) => q[0]), ys = poly.map((q) => q[1])
  return [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad]
}
const boxesMeet = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]

function distanceTo(x: number, y: number, poly: Vec2[]): number {
  let best = Infinity, inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j], [bx, by] = poly[i]
    if (by > y !== ay > y && x < ((ax - bx) * (y - by)) / (ay - by) + bx) inside = !inside
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy
    const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy))
  }
  return inside ? 0 : best
}

const solid = (it: FurnitureItem) => it.kind !== 'rug' && !it.elevation

export class RoomSpace {
  readonly room: Room
  readonly faces: WallFace[]
  /** Middle of each window and glass door of the room. */
  readonly windows: Vec2[] = []
  /** Ways in and out, as strips of floor just inside the room. */
  readonly entries: Vec2[][] = []
  private box: Box
  private walls: { poly: Vec2[]; box: Box }[]
  private keep: { poly: Vec2[]; box: Box }[] = []
  private glass: { poly: Vec2[]; sill: number; head: number }[] = []
  private others: Vec2[][]
  private nx: number
  private ny: number
  /** Distance from each square of the floor to the nearest wall, or -1 outside the room. */
  private base: Float32Array

  constructor(home: Home, room: Room) {
    this.room = room
    const poly = room.polygon
    this.box = boxOf(poly)
    const near = <T extends { box: Box }>(xs: T[]) => xs.filter((x) => boxesMeet(x.box, boxOf(poly, 0.3)))
    const shape = (q: Vec2[]) => ({ poly: q, box: boxOf(q) })
    this.walls = near([
      ...home.walls.filter((w) => wallLength(w) > 0.01).flatMap((w) => [
        ...wallPieces(w, home.openings).filter((pc) => pc.bottom < 0.05).map((pc) => wallFootprint(w, pc.from, pc.to)),
        // Glass down to the floor is still in the way.
        ...home.openings.filter((o) => o.wallId === w.id && o.kind === 'window').map((o) => wallFootprint(w, ...openingSpan(w, o))),
      ]),
      ...(home.stairs ?? []).flatMap(stairSteps),
    ].map(shape))
    this.others = home.furniture.filter(solid).map((f) => footprint(f)).filter((q) => boxesMeet(boxOf(q), this.box))

    for (const o of home.openings) {
      const w = home.walls.find((x) => x.id === o.wallId)
      if (!w || wallLength(w) < 0.01) continue
      const swing = doorSwingZone(w, o)
      if (swing) this.keep.push(shape(swing))
      const [s0, s1] = openingSpan(w, o), mid = add(w.a, scale(wallDir(w), (s0 + s1) / 2))
      for (const side of [1, -1]) {
        const n = scale(wallNormal(w), side)
        if (!pointInPolygon(add(mid, scale(n, w.thickness / 2 + 0.12)), poly)) continue
        const strip = (deep: number): Vec2[] => {
          const a = add(add(w.a, scale(wallDir(w), s0)), scale(n, w.thickness / 2)), b = add(a, scale(wallDir(w), s1 - s0))
          return [a, b, add(b, scale(n, deep)), add(a, scale(n, deep))]
        }
        if (o.kind === 'window') { this.windows.push(mid); this.glass.push({ poly: strip(0.3), sill: o.sill, head: o.sill + o.height }) }
        else { if (o.kind === 'sliding-door') this.windows.push(mid); this.keep.push(shape(strip(DOOR_CLEAR))); this.entries.push(strip(DOOR_CLEAR)) }
      }
    }
    for (const s of home.stairs ?? []) {
      if (s.path.length < 2 || !pointInPolygon(s.path[0], poly)) continue
      const d = sub(s.path[0], s.path[1]), k = DOOR_CLEAR / Math.hypot(...d), end = add(s.path[0], scale(d, k))
      const side = scale([-d[1], d[0]], (k / DOOR_CLEAR) * (s.width / 2))
      const foot = [add(s.path[0], side), add(end, side), sub(end, side), sub(s.path[0], side)]
      this.keep.push(shape(foot)); this.entries.push(foot)
    }
    this.entries.push(...this.openSides(home))
    this.keep = near(this.keep)
    this.faces = this.wallFaces(home)

    this.nx = Math.max(1, Math.ceil((this.box[2] - this.box[0]) / CELL)); this.ny = Math.max(1, Math.ceil((this.box[3] - this.box[1]) / CELL))
    this.base = new Float32Array(this.nx * this.ny).fill(-1)
    for (let j = 0; j < this.ny; j++) for (let i = 0; i < this.nx; i++) {
      const [x, y] = this.at(i, j)
      if (!pointInPolygon([x, y], poly)) continue
      let d = Infinity
      for (const w of this.walls) d = Math.min(d, distanceTo(x, y, w.poly))
      for (const f of this.others) d = Math.min(d, distanceTo(x, y, f))
      this.base[j * this.nx + i] = d
    }
  }

  get area() { return polygonArea(this.room.polygon) }

  private at(i: number, j: number): Vec2 { return [this.box[0] + (i + 0.5) * CELL, this.box[1] + (j + 0.5) * CELL] }

  /** Edges of the room with no wall on them, where it runs on into the next one. */
  private openSides(home: Home): Vec2[][] {
    const poly = this.room.polygon, walls = home.walls.filter((w) => wallLength(w) > 0.01).map((w) => wallFootprint(w)), out: Vec2[][] = []
    poly.forEach((a, k) => {
      const b = poly[(k + 1) % poly.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.floor(L / 0.1)
      if (!n) return
      const d = scale(sub(b, a), 1 / L)
      let inward: Vec2 = [-d[1], d[0]]
      if (!pointInPolygon(add(add(a, scale(d, L / 2)), scale(inward, 0.05)), poly)) inward = scale(inward, -1)
      let from = -1
      for (let i = 0; i <= n + 1; i++) {
        const q = add(a, scale(d, i * 0.1)), open = i <= n && !walls.some((w) => distanceTo(q[0], q[1], w) < 0.12)
        if (open && from < 0) from = i * 0.1
        if (!open && from >= 0) {
          const to = (i - 1) * 0.1, p = add(a, scale(d, from)), q2 = add(a, scale(d, to))
          if (to - from >= 0.7) out.push([p, q2, add(q2, scale(inward, DOOR_CLEAR)), add(p, scale(inward, DOOR_CLEAR))])
          from = -1
        }
      }
    })
    return out
  }

  private wallFaces(home: Home): WallFace[] {
    const poly = this.room.polygon, runs: { inward: Vec2; along: Vec2; off: number; s0: number; s1: number }[] = []
    for (const w of home.walls) {
      const L = wallLength(w)
      if (L < 0.1 || w.height < 1.2) continue
      const others = home.walls.filter((x) => x !== w && wallLength(x) > 0.01).map((x) => wallFootprint(x)).filter((q) => boxesMeet(boxOf(q), boxOf(wallFootprint(w), 0.1)))
      for (const side of [1, -1]) {
        const inward = scale(wallNormal(w), side), along: Vec2 = [inward[1], -inward[0]]
        const start = add(dot(along, wallDir(w)) > 0 ? w.a : w.b, scale(inward, w.thickness / 2)), n = Math.round(L / CELL)
        const clear = (s: number) => {
          const q = add(add(start, scale(along, s)), scale(inward, 0.04))
          return s >= 0 && s <= L + 1e-6 && pointInPolygon(q, poly) && !others.some((o) => pointInPolygon(q, o))
        }
        // Closes in on where the face really ends, so runs of kitchen counter meet in the corner.
        const end = (free: number, taken: number) => { for (let k = 0; k < 7; k++) { const m = (free + taken) / 2; if (clear(m)) free = m; else taken = m } return free }
        let from = -1
        for (let i = 0; i <= n + 1; i++) {
          const free = i <= n && clear(i * CELL)
          if (free && from < 0) from = end(i * CELL, (i - 1) * CELL)
          if (!free && from >= 0) { const s = dot(start, along); runs.push({ inward, along, off: dot(start, inward), s0: s + from, s1: s + end((i - 1) * CELL, i * CELL) }); from = -1 }
        }
      }
    }
    // Walls traced in several parts make one face.
    runs.sort((a, b) => a.s0 - b.s0)
    const joined: typeof runs = []
    for (const r of runs) {
      const same = joined.find((j) => dot(j.inward, r.inward) > 0.9999 && Math.abs(j.off - r.off) < 0.03 && r.s0 - j.s1 < 0.12)
      if (same) { same.s1 = Math.max(same.s1, r.s1); same.off = Math.max(same.off, r.off) } else joined.push({ ...r })
    }
    return joined.filter((r) => r.s1 - r.s0 >= 0.35).map((r) => ({ from: add(scale(r.along, r.s0), scale(r.inward, r.off)), along: r.along, inward: r.inward, length: r.s1 - r.s0 }))
  }

  /** How far it is from a point to the next wall in a direction. */
  reach(from: Vec2, dir: Vec2): number {
    let d = 0.05
    for (; d < 15; d += CELL) { const q = add(from, scale(dir, d)); if (!pointInPolygon(q, this.room.polygon) || this.walls.some((w) => pointInPolygon(q, w.poly))) break }
    return d - CELL
  }

  /** Distance from a point to the nearest wall; negative outside the room. */
  openness(p: Vec2): number {
    const i = Math.floor((p[0] - this.box[0]) / CELL), j = Math.floor((p[1] - this.box[1]) / CELL)
    return i < 0 || j < 0 || i >= this.nx || j >= this.ny ? -1 : this.base[j * this.nx + i]
  }

  private inside(poly: Vec2[]): boolean {
    // A corner of the room poking into the piece means it hangs over an inner corner.
    return poly.every((c) => pointInPolygon(c, this.room.polygon)) && !this.room.polygon.some((c) => { const m = poly.map((q, i) => { const r = poly[(i + 1) % poly.length]; return (r[0] - q[0]) * (c[1] - q[1]) - (r[1] - q[1]) * (c[0] - q[0]) }); return m.every((v) => v > 1e-3) || m.every((v) => v < -1e-3) })
  }

  /** True when a group of pieces stands clear of walls, doors, windows, the pieces already there, and everyone's own space. */
  fits(group: Piece[], placed: Piece[]): boolean {
    for (const { item, clear } of group) {
      const fp = footprint(item), box = boxOf(fp), top = (item.elevation ?? 0) + item.h
      if (!this.inside(fp)) return false
      if (this.walls.some((w) => boxesMeet(box, w.box) && convexOverlap(fp, w.poly, 0.002))) return false
      if (this.keep.some((k) => boxesMeet(box, k.box) && convexOverlap(fp, k.poly, 0.005))) return false
      if (this.glass.some((g) => top > g.sill + OVER_SILL && (item.elevation ?? 0) < g.head && convexOverlap(fp, g.poly, 0.005))) return false
      if (item.kind === 'rug') continue
      if (this.others.some((o) => convexOverlap(fp, o, 0.002) || clear.some((c) => convexOverlap(c, o, 0.01)))) return false
      if (clear.some((c) => !this.inside(c) || this.walls.some((w) => boxesMeet(boxOf(c), w.box) && convexOverlap(c, w.poly, 0.01)))) return false
      for (const o of placed) {
        if (o.item.kind === 'rug') continue
        const ofp = footprint(o.item)
        if (convexOverlap(fp, ofp, 0.002)) return false
        if (o.clear.some((c) => convexOverlap(fp, c, 0.01)) || clear.some((c) => convexOverlap(ofp, c, 0.01))) return false
      }
    }
    return true
  }

  /** Every square of floor whose middle is inside a shape. */
  private cells(poly: Vec2[]): number[] {
    const b = boxOf(poly), out: number[] = []
    const i0 = Math.max(0, Math.floor((b[0] - this.box[0]) / CELL)), i1 = Math.min(this.nx - 1, Math.ceil((b[2] - this.box[0]) / CELL))
    const j0 = Math.max(0, Math.floor((b[1] - this.box[1]) / CELL)), j1 = Math.min(this.ny - 1, Math.ceil((b[3] - this.box[1]) / CELL))
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (pointInPolygon(this.at(i, j), poly)) out.push(j * this.nx + i)
    return out
  }

  /** The floor someone who needs `half` metres on each side can walk to from the first way in. */
  private walkable(field: Float32Array, half: number, entries: number[][]): Uint8Array {
    const seen = new Uint8Array(field.length), stack: number[] = []
    const visit = (c: number) => { if (!seen[c] && field[c] >= half) { seen[c] = 1; stack.push(c) } }
    if (entries.length) entries[0].forEach(visit)
    else { let best = 0; for (let c = 1; c < field.length; c++) if (field[c] > field[best]) best = c; visit(best) }
    while (stack.length) {
      const c = stack.pop()!, i = c % this.nx
      if (i > 0) visit(c - 1)
      if (i < this.nx - 1) visit(c + 1)
      if (c >= this.nx) visit(c - this.nx)
      if (c + this.nx < field.length) visit(c + this.nx)
    }
    return seen
  }

  private ways?: number[][]
  /** The ways in that join up while the room is empty. One that is cut off already cannot be blocked by furniture. */
  private get usableWays(): number[][] {
    if (this.ways) return this.ways
    const all = this.entries.map((e) => this.cells(e)).filter((cs) => cs.some((c) => this.base[c] >= WALKWAY / 2))
    let best: number[][] = []
    for (const first of all) {
      const seen = this.walkable(this.base, WALKWAY / 2, [first]), joined = [first, ...all.filter((e) => e !== first && e.some((c) => seen[c]))]
      if (joined.length > best.length) best = joined
    }
    return (this.ways = best)
  }

  /**
   * The width of the narrowest path a person needs, walking from door to door and to every piece, measured between
   * walls and furniture. 0 when it is under WALKWAY somewhere, and never more than WIDE_WALKWAY.
   */
  walkway(pieces: Piece[], most = WIDE_WALKWAY): number {
    const field = this.base.slice()
    for (const { item } of pieces) {
      if (!solid(item)) continue
      const pad = most / 2 + CELL, r = (item.rotation * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r), b = boxOf(footprint(item), pad)
      const i0 = Math.max(0, Math.floor((b[0] - this.box[0]) / CELL)), i1 = Math.min(this.nx - 1, Math.ceil((b[2] - this.box[0]) / CELL))
      const j0 = Math.max(0, Math.floor((b[1] - this.box[1]) / CELL)), j1 = Math.min(this.ny - 1, Math.ceil((b[3] - this.box[1]) / CELL))
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const c = j * this.nx + i
        if (field[c] < 0) continue
        const dx = this.box[0] + (i + 0.5) * CELL - item.x, dy = this.box[1] + (j + 0.5) * CELL - item.y
        const ex = Math.max(0, Math.abs(dx * cos + dy * sin) - item.w / 2), ey = Math.max(0, Math.abs(dy * cos - dx * sin) - item.d / 2)
        field[c] = Math.min(field[c], Math.hypot(ex, ey))
      }
    }
    const uses = pieces.filter((p) => p.use.min > 0).map((p) => ({ min: p.use.min, from: p.use.from.map((z) => this.cells(z)) }))
    let widest = 0
    for (let width = WALKWAY; width <= most + 1e-6; width += 0.1) {
      const seen = this.walkable(field, width / 2, this.usableWays)
      if (!this.usableWays.every((e) => e.some((c) => seen[c]))) break
      if (!uses.every((u) => u.from.filter((z) => z.some((c) => seen[c])).length >= u.min)) break
      widest = width
    }
    return Math.round(widest * 10) / 10
  }
}
