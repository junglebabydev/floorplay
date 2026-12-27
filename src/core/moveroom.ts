// Copying or moving a whole room: its floor, its walls with their doors and windows, and the furniture in it.
// Rooms share walls, so a wall another room needs stays and the room takes a piece of its own along. Where the room
// lands on walls that are already there, they become one wall again.
import { add, dist, dot, labelPoint, lerp, pointInPolygon, sub, wallDir, wallLength, wallNormal } from './geometry'
import { freshCurves } from './curve'
import { copyItems, inRoom, type Snap } from './move'
import { markInRoom } from './marks'
import { stairLabelPoint } from './stairs'
import { uid, type FurnitureItem, type Opening, type PlanMark, type Project, type Room, type Stair, type Vec2, type Wall } from './types'

export interface RoomPart { room: Room; walls: Wall[]; openings: Opening[]; furniture: FurnitureItem[]; stairs: Stair[]; marks?: PlanMark[] }
type Span = [from: number, to: number]

/** Room outlines follow the middle or the face of a wall, give or take this much. */
const LOOSE = 0.12
/** Shorter pieces of wall than this are not worth keeping. */
const SCRAP = 0.1

/** Spans that touch become one. */
function merge(spans: Span[]): Span[] {
  const out: Span[] = []
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1]
    if (last && a <= last[1] + 0.01) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}

/** How far along a wall a point is, and how far beside it. */
const along = (w: Wall, q: Vec2): number => dot(sub(q, w.a), wallDir(w))
const beside = (w: Wall, q: Vec2): number => Math.abs(dot(sub(q, w.a), wallNormal(w)))

/** The part of a wall that a line runs along, if any. */
export function runs(w: Wall, a: Vec2, b: Vec2, loose: number): Span[] {
  if (beside(w, a) > loose || beside(w, b) > loose || Math.abs(dot(wallDir(w), sub(b, a))) < dist(a, b) * 0.99) return []
  const s = [along(w, a), along(w, b)].sort((x, y) => x - y)
  const from = Math.max(0, s[0]), to = Math.min(wallLength(w), s[1])
  return to - from > SCRAP ? [[from, to]] : []
}

/** The parts of a wall that go around a room, or the whole wall when it stands inside the room. */
function around(w: Wall, room: Room): Span[] {
  const length = wallLength(w), end = Math.max(w.thickness, 0.2)
  const spans = merge(room.polygon.flatMap((a, i) => runs(w, a, room.polygon[(i + 1) % room.polygon.length], w.thickness / 2 + LOOSE)))
    // A wall usually runs on into the corner.
    .map(([a, b]): Span => [a < end ? 0 : a, length - b < end ? length : b])
  if (!spans.length && [0.02, 0.5, 0.98].every((t) => pointInPolygon(lerp(w.a, w.b, t), room.polygon))) return [[0, length]]
  return spans
}

/** Part of a wall as a wall of its own, with the openings in that part. */
function cut(w: Wall, [from, to]: Span, openings: Opening[], id: string): { wall: Wall; openings: Opening[] } {
  const length = wallLength(w)
  return {
    wall: { ...w, id, a: lerp(w.a, w.b, from / length), b: lerp(w.a, w.b, to / length) },
    openings: openings.flatMap((o) => {
      const s = o.t * length
      return s > from && s < to ? [{ ...o, wallId: id, t: (s - from) / (to - from), width: Math.min(o.width, to - from) }] : []
    }),
  }
}

/** A copy of a room, still in the same place. Stairs stay, because they belong between two floors. */
export function copyRoom(p: Project, room: Room): RoomPart {
  const parts = p.walls.flatMap((w) => around(w, room).map((s) => cut(w, s, p.openings.filter((o) => o.wallId === w.id), uid('wall'))))
  return {
    room: { ...room, id: uid('room'), polygon: room.polygon.map((q) => [...q] as Vec2) },
    walls: freshCurves(parts.map((c) => c.wall)),
    openings: parts.flatMap((c) => c.openings.map((o) => ({ ...o, id: uid('open') }))),
    furniture: copyItems(inRoom(p, room)),
    stairs: [],
    marks: p.marks?.filter((m) => markInRoom(m, room.polygon)).map((m) => ({ ...m, id: uid('mark') })),
  }
}

/** Takes a room out of a floor to put it somewhere else, and gives what is left. */
export function liftRoom(p: Project, room: Room): { rest: Project; part: RoomPart } {
  const others = p.rooms.filter((r) => r.id !== room.id), copy = copyRoom(p, room)
  const goes = p.walls.filter((w) => {
    const spans = around(w, room)
    return spans.length === 1 && spans[0][1] - spans[0][0] > wallLength(w) - 0.01 && !others.some((r) => around(w, r).length)
  })
  const gone = new Set(goes.map((w) => w.id)), furniture = inRoom(p, room), stairs = (p.stairs ?? []).filter((s) => pointInPolygon(stairLabelPoint(s), room.polygon))
  // The walls that go whole are themselves. The copies are only for the walls that stay.
  const shared = copy.walls.filter((w) => !goes.some((g) => (dist(g.a, w.a) < 0.001 && dist(g.b, w.b) < 0.001)))
  return {
    rest: {
      ...p, rooms: others, walls: p.walls.filter((w) => !gone.has(w.id)), openings: p.openings.filter((o) => !gone.has(o.wallId)),
      furniture: p.furniture.filter((f) => !furniture.includes(f)), stairs: p.stairs?.filter((s) => !stairs.includes(s)),
      ...(p.marks ? { marks: p.marks.filter((m) => !markInRoom(m, room.polygon)) } : {}),
    },
    part: {
      room, furniture, stairs, marks: p.marks?.filter((m) => markInRoom(m, room.polygon)), walls: [...goes, ...shared],
      openings: [...p.openings.filter((o) => gone.has(o.wallId)), ...copy.openings.filter((o) => shared.some((w) => w.id === o.wallId))],
    },
  }
}

/** Puts an opening into another wall at the same spot, unless there is one there already. */
function rehang(o: Opening, from: Wall, to: Wall, there: Opening[]): Opening | null {
  const length = wallLength(to), s = along(to, lerp(from.a, from.b, o.t))
  if (there.some((x) => x.wallId === to.id && Math.abs(x.t * length - s) < (x.width + o.width) / 2)) return null
  return { ...o, wallId: to.id, t: s / length, flip: dot(wallDir(from), wallDir(to)) < 0 ? !o.flip : o.flip }
}

/** Puts a room on a floor, moved by `by`. A wall that lands on another one becomes part of it. */
export function placeRoom(rest: Project, part: RoomPart, by: Vec2): Project {
  const go = (q: Vec2) => add(q, by).map((v) => Math.round(v * 1e4) / 1e4) as Vec2
  const walls = [...rest.walls], openings = [...rest.openings]
  for (const w0 of part.walls) {
    const w = { ...w0, a: go(w0.a), b: go(w0.b) }, length = wallLength(w), mine = part.openings.filter((o) => o.wallId === w.id)
    const under = rest.walls.map((x) => ({ x, on: runs(w, x.a, x.b, 0.05) })).filter((u) => u.on.length)
    if (!under.length) { walls.push(w); openings.push(...mine); continue }
    const taken = merge(under.flatMap((u) => u.on))
    let at = 0
    const free: Span[] = []
    for (const [a, b] of [...taken, [length, length] as Span]) { if (a - at > SCRAP) free.push([at, a]); at = b }
    free.forEach((s, i) => { const c = cut(w, s, mine, i ? uid('wall') : w.id); walls.push(c.wall); openings.push(...c.openings) })
    for (const o of mine) {
      const s = o.t * length, u = under.find((x) => s > x.on[0][0] && s < x.on[0][1])
      const moved = u && rehang(o, w, u.x, openings)
      if (moved) openings.push(moved)
    }
  }
  const stairs = part.stairs.map((s) => ({ ...s, path: s.path.map(go) }))
  return {
    ...rest, walls, openings,
    rooms: [...rest.rooms, { ...part.room, polygon: part.room.polygon.map(go) }],
    furniture: [...rest.furniture, ...part.furniture.map((f) => { const [x, y] = go([f.x, f.y]); return { ...f, x, y } })],
    ...(part.marks?.length ? { marks: [...(rest.marks ?? []), ...part.marks.map((m) => ({ ...m, at: go(m.at) }))] } : {}),
    ...(rest.stairs || stairs.length ? { stairs: [...(rest.stairs ?? []), ...stairs] } : {}),
  }
}

/** The move for a room, changed a little so its walls line up with the ends of the walls that stay. */
export function snapRoom(rest: Project, part: RoomPart, by: Vec2, tol: number): Snap {
  const mine = part.walls.length ? part.walls.flatMap((w) => [w.a, w.b]) : part.room.polygon
  const theirs = rest.walls.flatMap((w) => [w.a, w.b])
  const guides: [Vec2, Vec2][] = [], out: Vec2 = [...by]
  for (const k of [0, 1] as const) {
    let best = tol, hit: [Vec2, Vec2] | null = null
    for (const a of mine) for (const b of theirs) {
      const off = b[k] - a[k] - by[k]
      if (Math.abs(off) < best) { best = Math.abs(off); out[k] = by[k] + off; hit = [a, b] }
    }
    if (hit) guides.push(hit)
  }
  // Drawn at the end, when both directions are known.
  return { by: out, guides: guides.map(([a, b]) => [add(a, out), b]) }
}

/** How far to move a copy so it stands clear, to the right of the home. */
export function besideHome(p: Project, part: RoomPart): Vec2 {
  const all = [...p.walls.flatMap((w) => [w.a, w.b]), ...p.rooms.flatMap((r) => r.polygon)], mine = part.room.polygon
  if (!all.length) return [0, 0]
  return [Math.round((Math.max(...all.map((q) => q[0])) + 1 - Math.min(...mine.map((q) => q[0]))) * 100) / 100, 0]
}

/** Whether a room is already standing where this one would go. */
export const roomThere = (p: Project, room: Room): boolean => p.rooms.some((r) => pointInPolygon(labelPoint(room.polygon), r.polygon))
