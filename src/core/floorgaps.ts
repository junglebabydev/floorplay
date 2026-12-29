// Extra floor for 3D only. Cut horizontal bands at every corner and crossing so
// even a very thin, sloping wall is a continuous barrier, independent of grid size.
import { dist, lerp, openingSpan, pointInPolygon, projectOnSegment, wallFootprint, wallLength } from './geometry'
import { outsideTest } from './outside'
import type { Project, Room, Vec2 } from './types'
import { isOutdoor } from './walk'

type Plan = Pick<Project, 'walls' | 'rooms'> & Partial<Pick<Project, 'openings'>>
type Gaps = Map<string, Vec2[][]>
const EPS = 1e-8

interface Edge {
  index: number
  low: number
  high: number
  x: (y: number) => number
}

interface Cell {
  left: Edge
  right: Edge
  poly: Vec2[]
  room?: Room
  links: Cell[]
  open: boolean
}

function join(a: Cell, b: Cell) {
  if (!a.room) a.links.push(b)
  if (!b.room) b.links.push(a)
}

const middle = (a: Vec2, b: Vec2) => lerp(a, b, 0.5)
const center = (q: Vec2[]) => middle(middle(q[0], q[1]), middle(q[2], q[3]))

// Only shared gaps need subdivision. Keep long straight strips in one piece.
function share(out: Gaps, rooms: Room[], q: Vec2[]) {
  const [a, b, c, d] = q, mid = center(q)
  let owner = rooms[0]
  if (rooms.length > 1) {
    const distance = (r: Room, p: Vec2) => Math.min(...r.polygon.map((v, i, poly) =>
      projectOnSegment(p, v, poly[(i + 1) % poly.length]).distance))
    // A room farther behind than twice the radius cannot win anywhere in this cell.
    const distances = rooms.map((r) => distance(r, mid)), best = Math.min(...distances)
    owner = rooms[distances.indexOf(best)]
    const limit = best + 2 * Math.max(...q.map((v) => dist(mid, v)))
    rooms = rooms.filter((_, i) => distances[i] <= limit)
    const nearest = (p: Vec2) => {
      const ds = rooms.map((r) => distance(r, p))
      return rooms[ds.indexOf(Math.min(...ds))]
    }
    const [A, B, C, D] = q.map((p) => nearest(lerp(p, mid, 1e-6)))
    const centerOnly = A === B && B === C && C === D && A !== owner
    const x = centerOnly || A !== B || C !== D ? Math.max(dist(a, b), dist(c, d)) : 0
    const y = centerOnly || A !== D || B !== C ? Math.max(dist(a, d), dist(b, c)) : 0
    if (Math.max(x, y) > 0.01) {
      const m = x > y ? middle(a, b) : middle(a, d), n = x > y ? middle(d, c) : middle(b, c)
      share(out, rooms, x > y ? [a, m, n, d] : [a, b, n, m])
      share(out, rooms, x > y ? [m, b, c, n] : [m, n, c, d])
      return
    }
  }
  if (!out.has(owner.id)) out.set(owner.id, [])
  out.get(owner.id)!.push(q)
}

function compute(p: Plan): Gaps {
  const out: Gaps = new Map(), rooms = p.rooms.filter((r) => r.polygon.length >= 3)
  if (!p.walls.length || !rooms.some((r) => !isOutdoor(r))) return out
  const walls = p.walls.filter((w) => wallLength(w) > 0.01)
  const faces = walls.map((w) => wallFootprint(w))
  // Tuck the edge one millimeter under the wall, including mitered curve joints.
  const barriers = walls.map((w) => wallFootprint({ ...w, thickness: Math.max(w.thickness - 0.002, w.thickness / 2) }))
  const gaps = cellsBetween(barriers, rooms)
  let outside: ReturnType<typeof outsideTest> | undefined
  for (const start of gaps) {
    const group = new Set([start]), owners = new Set<Room>()
    for (const cell of group) {
      gaps.delete(cell)
      for (const next of cell.links) {
        if (next.room) owners.add(next.room)
        else group.add(next)
      }
    }
    if (!owners.size || [...group].some((cell) => cell.open)) continue
    // A sliver can be visible at one end even if its center is under the wall.
    const visible = [...group].some(({ poly }) => {
      const mid = center(poly)
      return [mid, ...poly.map((v, i) => middle(v, poly[(i + 1) % 4])), ...poly].some((v) => {
        const q = lerp(v, mid, 1e-6)
        return !faces.some((face) => pointInPolygon(q, face))
      })
    })
    if (!visible) continue
    outside ??= outsideTest(p)
    if ([...group].map(({ poly }) => center(poly)).some(outside)) continue
    const candidates = [...owners]
    for (const cell of group) share(out, candidates, cell.poly)
  }
  addThresholds(p, rooms, out)
  return out
}

// Keep the walls closed during the flood fill. Only cover the opening itself,
// clipping away any floor already drawn up to or through the wall.
function addThresholds(p: Plan, rooms: Room[], out: Gaps) {
  const halves: Room[] = []
  const adjacent = (face: Vec2, opposite: Vec2) => {
    const q = lerp(face, opposite, -1e-6)
    return rooms.find((r) => !isOutdoor(r) && (pointInPolygon(q, r.polygon) || out.get(r.id)?.some((poly) => pointInPolygon(q, poly))))
  }
  for (const o of p.openings ?? []) {
    if (o.kind === 'window') continue
    const w = p.walls.find((w) => w.id === o.wallId)
    if (!w || wallLength(w) <= 0.01) continue
    const [a, b, c, d] = wallFootprint(w, ...openingSpan(w, o))
    const left = middle(a, b), right = middle(c, d)
    const l = adjacent(left, right), r = adjacent(right, left)
    const owner = l ?? r
    if (!owner) continue
    // Keep a one-sided floor that already reaches the wall center as drawn.
    if ((!l || !r) && pointInPolygon(lerp(left, right, l ? 0.499999 : 0.500001), owner.polygon)) continue
    const m = middle(a, d), n = middle(b, c)
    halves.push({ ...(l ?? owner), polygon: [a, b, n, m] }, { ...(r ?? owner), polygon: [m, n, c, d] })
  }
  if (!halves.length) return
  const covered = [...rooms.map((r) => r.polygon), ...[...out.values()].flat()]
  for (const cell of cellsBetween(covered, halves, true)) share(out, [cell.room!], cell.poly)
}

// The sorted edges bound a row of trapezoids. Join neighbors only along
// a shared edge. Touching at one corner does not connect two spaces.
function cellsBetween(barriers: Vec2[][], rooms: Room[], keepRooms = false) {
  const polys = [...barriers, ...rooms.map((r) => r.polygon)]
  // Include the open ground on all sides. Even a slit smaller than an
  // outsideTest grid cell must stay open if it leads out of the house.
  const points = polys.flat(), xs = points.map((v) => v[0]), levels = new Set(points.map((v) => v[1]))
  const west = Math.min(...xs) - 1, east = Math.max(...xs) + 1
  const north = Math.min(...levels) - 1, south = Math.max(...levels) + 1
  polys.push([[west, north], [east, north], [east, south], [west, south]])
  levels.add(north).add(south)
  const edges: Edge[] = polys.flatMap((poly, index) => poly.flatMap((v, i) => {
    const u = poly[(i + 1) % poly.length], [a, b] = v[1] < u[1] ? [v, u] : [u, v]
    if (b[1] - a[1] < EPS) return []
    const slope = (b[0] - a[0]) / (b[1] - a[1])
    return [{ index, low: a[1], high: b[1], x: (y: number) => a[0] + slope * (y - a[1]) }]
  }))
  edges.sort((a, b) => a.low - b.low)
  for (let i = 0; i < edges.length; i++) for (let j = i + 1; j < edges.length && edges[j].low < edges[i].high; j++) {
    const a = edges[i], b = edges[j], lo = b.low, hi = Math.min(a.high, b.high)
    const l = a.x(lo) - b.x(lo), h = a.x(hi) - b.x(hi)
    if (l * h < 0) levels.add(lo + (hi - lo) * l / (l - h))
  }
  const ys = [...levels].sort((a, b) => a - b).filter((y, i, all) => !i || y - all[i - 1] > EPS)
  const gaps = new Set<Cell>()
  let prev: Cell[] = [], cuts: typeof edges = [], cursor = 0
  for (let k = 1; k < ys.length; k++) {
    const top = ys[k - 1], bottom = ys[k], y = (top + bottom) / 2
    const row: Cell[] = [], inside = new Set<number>()
    cuts = cuts.filter((e) => y < e.high)
    while (cursor < edges.length && edges[cursor].low < y) cuts.push(edges[cursor++])
    cuts.sort((a, b) => a.x(y) - b.x(y))
    let first = 0, lastX = -Infinity
    for (let i = 1; i < cuts.length; i++) {
      const left = cuts[i - 1], right = cuts[i]
      if (left.index !== polys.length - 1 && !inside.delete(left.index)) inside.add(left.index)
      const x0 = left.x(y)
      if (right.x(y) - x0 < EPS) continue
      let room: Room | undefined, blocked = false
      for (const j of inside) {
        if (j < barriers.length) { blocked = true; break }
        room ??= rooms[j - barriers.length]
      }
      if (blocked || (keepRooms && !room) || (room && isOutdoor(room))) continue
      const open = i === 1 || i === cuts.length - 1 || top === north || bottom === south
      const x1 = left.x(top), x2 = right.x(top)
      while (prev[first] && prev[first].poly[2][0] <= x1 + EPS) first++
      // Continue a strip while both bounding edges stay the same.
      let cell = prev[first]
      if (cell && cell.left === left && cell.right === right && cell.room === room) {
        cell.poly[2] = [right.x(bottom), bottom]
        cell.poly[3] = [left.x(bottom), bottom]
        cell.open ||= open
        first++
      } else {
        cell = { left, right, open, room, links: [], poly: [[x1, top], [x2, top], [right.x(bottom), bottom], [left.x(bottom), bottom]] }
        for (let j = first; j < prev.length && prev[j].poly[3][0] < x2 - EPS; j++) {
          if (Math.min(prev[j].poly[2][0], x2) - Math.max(prev[j].poly[3][0], x1) > EPS) join(prev[j], cell)
        }
      }
      const last = row.at(-1)
      if (last && Math.abs(lastX - x0) < EPS) join(last, cell)
      lastX = right.x(y)
      row.push(cell)
      if (keepRooms || !room) gaps.add(cell)
    }
    prev = row
  }

  return gaps
}

// Furniture edits keep all three arrays.
const cache = new WeakMap<Plan['walls'], { rooms: Room[]; openings: Plan['openings']; gaps: Gaps }>()
export function floorGaps(p: Plan): Gaps {
  const old = cache.get(p.walls)
  if (old?.rooms === p.rooms && old.openings === p.openings) return old.gaps
  const gaps = compute(p)
  cache.set(p.walls, { rooms: p.rooms, openings: p.openings, gaps })
  return gaps
}
