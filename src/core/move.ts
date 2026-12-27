// Moving, turning, copying and grouping pieces on the plan. A piece that comes close to a wall or another piece meets
// it, and lines up with the edges and middles of the pieces around it.
import { withAllStairs } from './floors'
import { add, findClashes, footprint, pointInPolygon, rotate, sub, wallFootprint } from './geometry'
import { uid, type FurnitureItem, type Project, type Room, type Vec2 } from './types'

type Home = Pick<Project, 'walls' | 'furniture'>
/** A box along the two directions of a frame: [low, high] for each. */
type Box = [x: [number, number], y: [number, number]]

/** Pieces that share less than this along an edge are not next to each other. */
const EDGE = 0.02
/** Pieces further away than this are not lined up with. */
const NEAR = 3

/** The box around some points, in a frame turned by `deg`. */
function boxOf(points: Vec2[], deg = 0): Box {
  const q = points.map((v) => rotate(v, -deg))
  return [0, 1].map((k) => [Math.min(...q.map((v) => v[k])), Math.max(...q.map((v) => v[k]))]) as Box
}

/** The middle of the box around some pieces. */
export function middle(items: FurnitureItem[]): Vec2 {
  const [x, y] = boxOf(items.flatMap(footprint))
  return [(x[0] + x[1]) / 2, (y[0] + y[1]) / 2]
}

/** Whether a turn lines up with a frame: a whole number of quarter turns apart. */
const square = (deg: number, frame: number) => { const r = ((((deg - frame) % 90) + 90) % 90); return Math.min(r, 90 - r) < 0.5 }

/** How far two spans overlap. Negative is the gap between them. */
const overlap = (a: [number, number], b: [number, number]) => Math.min(a[1], b[1]) - Math.max(a[0], b[0])

/** Where a move ends, and the lines that show what the pieces met or lined up with. */
export interface Snap { by: Vec2; guides: [Vec2, Vec2][] }

/**
 * The move `by` for some pieces (as they were before it), changed a little so they meet a wall or a piece within
 * `tol` metres. Where there is nothing to meet they line up with a piece nearby.
 */
export function snapMove(p: Home, moving: FurnitureItem[], by: Vec2, tol: number): Snap {
  if (!moving.length) return { by, guides: [] }
  const lead = moving[0], deg = lead.rotation, ids = new Set(moving.map((f) => f.id))
  const box = boxOf(moving.flatMap(footprint), deg), step = rotate(by, -deg)
  const rugs = moving.every((f) => f.kind === 'rug')
  // What stands on a moving piece goes along with it, so it is not something to line up with.
  const rides = (f: FurnitureItem) => Boolean(f.elevation) && moving.some((m) => pointInPolygon([f.x, f.y], footprint(m)))
  const level = (low: number, high: number) => moving.some((m) => low + EDGE < (m.elevation ?? 0) + m.h && (m.elevation ?? 0) + EDGE < high)

  const things: { box: Box; meets: boolean; lines: boolean }[] = []
  for (const w of p.walls) {
    const [dx, dy] = sub(w.b, w.a)
    if ((dx || dy) && square((Math.atan2(dy, dx) * 180) / Math.PI, deg)) things.push({ box: boxOf(wallFootprint(w), deg), meets: level(0, w.height), lines: false })
  }
  for (const f of p.furniture) {
    if (ids.has(f.id) || rides(f) || !square(f.rotation, deg)) continue
    const low = f.elevation ?? 0
    things.push({ box: boxOf(footprint(f), deg), meets: !rugs && f.kind !== 'rug' && level(low, low + f.h), lines: true })
  }

  const moved = box.map(([lo, hi], k) => [lo + step[k], hi + step[k]]) as Box
  type Hit = { k: 0 | 1; off: number; at: number; thing: Box }
  const nearest = (hits: Hit[], within: number) => hits.filter((h) => Math.abs(h.off) <= within).sort((a, b) => Math.abs(a.off) - Math.abs(b.off))[0]
  const hits = ([0, 1] as const).map((k) => {
    const [lo, hi] = moved[k], j = k ? 0 : 1
    const meet: Hit[] = [], line: Hit[] = []
    for (const { box: b, meets, lines } of things) {
      const shared = overlap(b[j], moved[j])
      if (meets && shared > EDGE) meet.push({ k, off: b[k][1] - lo, at: b[k][1], thing: b }, { k, off: b[k][0] - hi, at: b[k][0], thing: b })
      if (lines && shared > -NEAR && overlap(b[k], moved[k]) > -tol) {
        const mid = (b[k][0] + b[k][1]) / 2
        line.push({ k, off: mid - (lo + hi) / 2, at: mid, thing: b }, { k, off: b[k][0] - lo, at: b[k][0], thing: b }, { k, off: b[k][1] - hi, at: b[k][1], thing: b })
      }
    }
    // Lining up is a help, not a need, so it pulls less than a wall does.
    return nearest(meet, tol) ?? nearest(line, tol * 0.6)
  })
  const off: Vec2 = [hits[0]?.off ?? 0, hits[1]?.off ?? 0]
  const end = moved.map(([lo, hi], k) => [lo + off[k], hi + off[k]]) as Box
  const guides = hits.flatMap((h): [Vec2, Vec2][] => {
    if (!h) return []
    const j = h.k ? 0 : 1, lo = Math.min(end[j][0], h.thing[j][0]), hi = Math.max(end[j][1], h.thing[j][1])
    // Along a wall, only the part next to the piece.
    const span: [number, number] = overlap(h.thing[j], end[j]) > EDGE ? [Math.max(lo, end[j][0] - 0.3), Math.min(hi, end[j][1] + 0.3)] : [lo, hi]
    return [span.map((s) => rotate(h.k ? [s, h.at] : [h.at, s], deg)) as [Vec2, Vec2]]
  })
  // Unchanged when nothing is near, so it stays on whole centimetres.
  return { by: off[0] || off[1] ? add(by, rotate(off, deg)) : by, guides }
}

const tidy = (v: number) => Math.round(v * 1e4) / 1e4

/** Some pieces of a floor moved from where they were in `from`. */
export function moveItems<P extends Home>(p: P, from: FurnitureItem[], by: Vec2): P {
  const start = new Map(from.map((f) => [f.id, f]))
  return { ...p, furniture: p.furniture.map((f) => { const s = start.get(f.id); return s ? { ...f, x: tidy(s.x + by[0]), y: tidy(s.y + by[1]) } : f }) }
}

/** Some pieces turned together around their shared middle. One piece turns on the spot. */
export function turnItems<P extends Home>(p: P, ids: string[], deg: number): P {
  const set = new Set(ids), items = p.furniture.filter((f) => set.has(f.id))
  if (!items.length) return p
  const mid: Vec2 = items.length === 1 ? [items[0].x, items[0].y] : middle(items)
  return {
    ...p,
    furniture: p.furniture.map((f) => {
      if (!set.has(f.id)) return f
      const [x, y] = add(mid, rotate(sub([f.x, f.y], mid), deg))
      return { ...f, x: tidy(x), y: tidy(y), rotation: (((f.rotation + deg) % 360) + 360) % 360 }
    }),
  }
}

/** The pieces picked with one click: the piece, or everything in its group. */
export function groupOf(furniture: FurnitureItem[], id: string): string[] {
  const group = furniture.find((f) => f.id === id)?.group
  return group ? furniture.filter((f) => f.group === group).map((f) => f.id) : [id]
}

/** Whether some pieces are exactly one group. */
export function isGroup(furniture: FurnitureItem[], ids: string[]): boolean {
  const first = furniture.find((f) => f.id === ids[0])
  return ids.length > 1 && Boolean(first?.group) && ids.every((id) => furniture.find((f) => f.id === id)?.group === first!.group)
}

export function setGroup<P extends Home>(p: P, ids: string[], group: string | undefined): P {
  return { ...p, furniture: p.furniture.map((f) => (ids.includes(f.id) ? { ...f, group } : f)) }
}

/** New pieces like the given ones. Pieces of one group become a new group, and one taken out of a group stands alone. */
export function copyItems(items: FurnitureItem[], by: Vec2 = [0, 0]): FurnitureItem[] {
  const groups = new Map<string, string>()
  for (const f of items) if (f.group && items.filter((x) => x.group === f.group).length > 1 && !groups.has(f.group)) groups.set(f.group, uid('group'))
  return items.map((f) => ({ ...f, id: uid('item'), x: tidy(f.x + by[0]), y: tidy(f.y + by[1]), group: f.group && groups.get(f.group) }))
}

/** How far to move a copy: right next to the pieces, in the same room, where it fits. Otherwise a little aside. */
export function copySpot(p: Project, items: FurnitureItem[]): Vec2 {
  if (!items.length) return [0, 0]
  const deg = items[0].rotation, [bx, by] = boxOf(items.flatMap(footprint), deg), w = bx[1] - bx[0], d = by[1] - by[0]
  const here = withAllStairs(p)
  const roomAt = (v: Vec2) => p.rooms.find((r) => pointInPolygon(v, r.polygon))?.id
  for (const way of [[w, 0], [-w, 0], [0, d], [0, -d]] as Vec2[]) {
    const move = rotate(way, deg).map(tidy) as Vec2
    if (items.some((f) => roomAt([f.x, f.y]) !== roomAt([f.x + move[0], f.y + move[1]]))) continue
    const copies = copyItems(items, move), ids = new Set(copies.map((f) => f.id))
    if (!findClashes({ ...here, furniture: [...p.furniture, ...copies] }).some((c) => (c.kind === 'furniture' ? ids.has(c.a) || ids.has(c.b) : ids.has(c.item)))) return move
  }
  return [0.3, 0.3]
}

/** The furniture standing in a room. */
export const inRoom = (p: Pick<Project, 'furniture'>, room: Pick<Room, 'polygon'>): FurnitureItem[] => p.furniture.filter((f) => pointInPolygon([f.x, f.y], room.polygon))

/** The pieces with their middle inside a box drawn from one corner to the other, with the rest of their groups. */
export function inBox(furniture: FurnitureItem[], a: Vec2, b: Vec2): string[] {
  const inside = furniture.filter((f) => (f.x - a[0]) * (f.x - b[0]) <= 0 && (f.y - a[1]) * (f.y - b[1]) <= 0)
  return [...new Set(inside.flatMap((f) => groupOf(furniture, f.id)))]
}
