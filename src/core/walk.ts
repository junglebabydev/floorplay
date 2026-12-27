// Walk mode: where a person can stand and how they slide along things, seen from above.
import { add, convexOverlap, dist, footprint, lerp, openingSpan, pointInPolygon, polygonArea, polygonCentroid, projectOnSegment, scale, sub, wallFootprint, wallNormal, wallPieces } from './geometry'
import type { Flight, Storey } from './floors'
import { stairSteps, subtractConvex } from './stairs'
import type { Opening, Project, Room, Vec2, Wall } from './types'

/** Eye height above the floor. */
export const EYE = 1.6
/** How close the middle of the body can get to something. Doorways down to about 50 cm still work. */
export const BODY = 0.22
/** Anything that starts above this can be walked under. */
const HEADROOM = 1.75
const MAX_STEP = 0.08

type Home = Pick<Project, 'walls' | 'openings' | 'rooms' | 'stairs' | 'furniture'>

/** The panes of a sliding door, and which one moves. A single pane slides into the wall. */
export function slidingPanes(w: Wall, o: Opening): { panes: [number, number][]; moving: number; shift: number } {
  const [s0, s1] = openingSpan(w, o)
  const n = Math.max(1, Math.round((s1 - s0) / 1.1)), pw = (s1 - s0) / n
  return { panes: Array.from({ length: n }, (_, i): [number, number] => [s0 + pw * i, s0 + pw * (i + 1)]), moving: Math.floor(n / 2), shift: -pw * 0.92 }
}

/** Things that stop you when walls are solid, as convex shapes. Furniture is separate because walls must win a squeeze. */
export interface Blocks {
  walls: Vec2[][]
  furniture: Vec2[][]
  /** Furniture you can pass through, because otherwise it would shut you in or keep you from a door. */
  loose: Vec2[][]
  /** Where stairs join this floor. You can walk here, but not arrive here. */
  stairs: Vec2[][]
  /** Middles of the windows and glass doors, which make a good first view. */
  glass: Vec2[]
}

/** How far on each side of a door it is kept clear: of furniture, and of stray bits of wall. */
const DOOR_ROOM = 0.8, DOOR_WALL = 0.3

/** The strip of floor through a doorway, never narrower than a person. */
function doorway(w: Wall, o: Opening, deep: number): Vec2[] {
  const [s0, s1] = openingSpan(w, o), mid = (s0 + s1) / 2, half = Math.max((s1 - s0) / 2, BODY + 0.08)
  return wallFootprint({ ...w, thickness: w.thickness + deep * 2 }, mid - half, mid + half)
}

/** Stairs you can walk on: how they meet this floor. */
export interface Join { flight: Flight; end: 'bottom' | 'top' }

/** The way onto stairs from one of their ends, kept clear of walls. */
function landing({ path, width }: Flight, end: 'bottom' | 'top'): Vec2[] {
  const [from, p] = end === 'bottom' ? [path[1], path[0]] : [path[path.length - 2], path[path.length - 1]]
  const l = dist(from, p) || 1, d = scale(sub(p, from), 1 / l), n: Vec2 = scale([-d[1], d[0]], Math.max(width / 2, BODY + 0.08))
  const a = add(p, scale(d, -0.1)), b = add(p, scale(d, DOOR_WALL))
  return [add(a, n), add(b, n), sub(b, n), sub(a, n)]
}

/** Both sides of the stairs, and the end that is out of reach from this floor. */
function rails({ flight: { outline: o }, end }: Join): Vec2[][] {
  const n = o.length / 2, lines: [Vec2, Vec2][] = [end === 'bottom' ? [o[n - 1], o[n]] : [o[2 * n - 1], o[0]]]
  for (let i = 0; i + 1 < n; i++) lines.push([o[i], o[i + 1]], [o[n + i], o[n + i + 1]])
  return lines.filter(([a, b]) => dist(a, b) > 0.01).map(([a, b]) => wallFootprint({ id: '', a, b, thickness: 0.04, height: 1 }))
}

export function walkBlocks(p: Home, withFurniture = true, joins: Join[] = []): Blocks {
  let walls: Vec2[][] = []
  const glass: Vec2[] = [], doors: { w: Wall; o: Opening }[] = []
  for (const w of p.walls) {
    if (dist(w.a, w.b) < 0.01) continue
    const own = p.openings.filter((o) => o.wallId === w.id)
    for (const pc of wallPieces(w, own)) if (pc.bottom < HEADROOM && pc.top > 0.1) walls.push(wallFootprint(w, pc.from, pc.to))
    for (const o of own) {
      if (o.kind === 'window' || o.kind === 'sliding-door') { const [s0, s1] = openingSpan(w, o); glass.push(lerp(w.a, w.b, (s0 + s1) / 2 / dist(w.a, w.b))) }
      if (o.kind === 'window') walls.push(wallFootprint(w, ...openingSpan(w, o)))
      else doors.push({ w, o })
    }
  }
  for (const s of p.stairs ?? []) walls.push(...stairSteps(s))
  // Nothing drawn across stairs may stop you on them.
  const ways = joins.flatMap((j) => [...j.flight.steps, landing(j.flight, j.end)])
  const carve = (gap: Vec2[]) => { walls = walls.flatMap((q) => (convexOverlap(q, gap, 0) ? subtractConvex(q, gap) : [q])) }
  ways.forEach(carve)
  // Where one flight stands above another, the way onto the one is over the closed end of the other.
  for (const j of joins) {
    let own = rails(j)
    for (const k of joins) if (k !== j) { const way = landing(k.flight, k.end); own = own.flatMap((q) => (convexOverlap(q, way, 0) ? subtractConvex(q, way) : [q])) }
    walls.push(...own)
  }
  // A door always lets you through, whatever a plan has drawn across it.
  for (const { w, o } of doors) carve(doorway(w, o, DOOR_WALL))

  let furniture: Vec2[][] = withFurniture
    ? p.furniture.filter((f) => f.kind !== 'rug' && f.kind !== 'shower' && f.kind !== 'parasol' && !f.elevation && f.h > 0.1).map(footprint)
    : []
  const loose: Vec2[][] = []
  const loosen = (which: (q: Vec2[]) => boolean) => { loose.push(...furniture.filter(which)); furniture = furniture.filter((q) => !which(q)) }
  const clear = [...ways, ...doors.map(({ w, o }) => doorway(w, o, DOOR_ROOM))]
  loosen((q) => clear.some((c) => convexOverlap(q, c, 0)))
  for (const r of p.rooms) {
    if (r.polygon.length < 3) continue
    const inRoom = (q: Vec2[]) => pointInPolygon(polygonCentroid(q), r.polygon)
    if (furniture.some(inRoom) && !allConnected(r, doors, walls, furniture)) loosen(inRoom)
  }
  return { walls, furniture, loose, stairs: joins.flatMap((j) => j.flight.steps), glass }
}

/** What stops you on one floor of a house, whose stairs you can walk on. */
export function storeyBlocks(house: Storey[], i: number, withFurniture = true): Blocks {
  const { floor, loose, flights } = house[i]
  return walkBlocks({ ...floor, stairs: loose }, withFurniture, [...flights.map((flight): Join => ({ flight, end: 'bottom' })), ...(house[i - 1]?.flights ?? []).map((flight): Join => ({ flight, end: 'top' }))])
}

/** Whether you can walk between all the doors of a room, and everywhere else you could be standing in it. */
function allConnected(room: Room, doors: { w: Wall; o: Opening }[], walls: Vec2[][], furniture: Vec2[][]): boolean {
  const { x0, x1, y0, y1 } = extent(room.polygon), step = 0.1
  const near = (q: Vec2[]) => { const e = extent(q); return e.x1 > x0 - BODY && e.x0 < x1 + BODY && e.y1 > y0 - BODY && e.y0 < y1 + BODY }
  const shapes = [...walls, ...furniture].filter(near)
  const nx = Math.ceil((x1 - x0) / step), ny = Math.ceil((y1 - y0) / step)
  const at = (i: number, j: number): Vec2 => [x0 + (i + 0.5) * step, y0 + (j + 0.5) * step]
  // 0 is blocked or outside, 1 is free, 2 is reached.
  const cells = new Uint8Array(nx * ny)
  for (const [i, j] of cellsOf(nx, ny)) if (pointInPolygon(at(i, j), room.polygon)) cells[j * nx + i] = 1
  for (const q of shapes) {
    const e = extent(q), i0 = Math.max(0, Math.floor((e.x0 - BODY - x0) / step) - 1), i1 = Math.min(nx - 1, Math.ceil((e.x1 + BODY - x0) / step)), j0 = Math.max(0, Math.floor((e.y0 - BODY - y0) / step) - 1), j1 = Math.min(ny - 1, Math.ceil((e.y1 + BODY - y0) / step))
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (cells[j * nx + i] && overlap(at(i, j), q, BODY)) cells[j * nx + i] = 0
  }
  // The free floor nearest to each door, just inside the room.
  const starts = doors.flatMap(({ w, o }) => {
    const [s0, s1] = openingSpan(w, o), c = lerp(w.a, w.b, (s0 + s1) / 2 / dist(w.a, w.b)), n = wallNormal(w), off = w.thickness / 2 + BODY + 0.1
    return [off, -off].map((k): Vec2 => add(c, scale(n, k))).filter((q) => pointInPolygon(q, room.polygon))
  }).map((q) => {
    let best = -1, d = 0.5
    for (const [i, j] of cellsOf(nx, ny)) if (cells[j * nx + i]) { const e = dist(at(i, j), q); if (e < d) { d = e; best = j * nx + i } }
    return best
  })
  if (!starts.length) return true
  if (starts.includes(-1)) return false
  const free = cells.reduce((s, c) => s + c, 0)
  const todo = [starts[0]]
  cells[starts[0]] = 2
  let reached = 0
  while (todo.length) {
    const c = todo.pop()!, i = c % nx
    reached++
    for (const m of [i > 0 ? c - 1 : -1, i < nx - 1 ? c + 1 : -1, c - nx, c + nx]) if (cells[m] === 1) { cells[m] = 2; todo.push(m) }
  }
  // Crumbs of floor behind a sofa do not count, but a corner big enough to arrive in does.
  return starts.every((c) => cells[c] === 2) && (free - reached) * step * step < 0.15
}

function* cellsOf(nx: number, ny: number): Generator<[number, number]> { for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) yield [i, j] }

const extent = (poly: Vec2[]) => {
  const xs = poly.map((q) => q[0]), ys = poly.map((q) => q[1])
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
}

/** How far a body at p reaches into a shape, and the way out. */
function overlap(p: Vec2, poly: Vec2[], r: number): { depth: number; out: Vec2 } | null {
  let near = Infinity, at: Vec2 = p
  for (let i = 0; i < poly.length; i++) {
    const q = projectOnSegment(p, poly[i], poly[(i + 1) % poly.length])
    if (q.distance < near) { near = q.distance; at = q.point }
  }
  const inside = pointInPolygon(p, poly)
  if (!inside && near >= r) return null
  if (near < 1e-6) { const c = polygonCentroid(poly), l = dist(p, c) || 1; return { depth: r, out: scale(sub(p, c), 1 / l) } }
  return inside ? { depth: near + r, out: scale(sub(at, p), 1 / near) } : { depth: r - near, out: scale(sub(p, at), 1 / near) }
}

const deepest = (p: Vec2, polys: Vec2[][], r: number) => polys.reduce((m, q) => Math.max(m, overlap(p, q, r)?.depth ?? 0), 0)

/** Moves a body, sliding along whatever it touches. It never ends up deeper inside something than it began. */
export function walkStep(from: Vec2, move: Vec2, blocks: Blocks, r = BODY): Vec2 {
  const total = Math.hypot(...move)
  if (total < 1e-9) return from
  const reach = total + r + 0.5
  const close = (q: Vec2[]) => overlap(from, q, reach) !== null
  const walls = blocks.walls.filter(close), furniture = blocks.furniture.filter(close)
  const n = Math.ceil(total / MAX_STEP), part = scale(move, 1 / n)
  let p = from
  for (let i = 0; i < n; i++) {
    let next = add(p, part)
    for (let k = 0; k < 4; k++) for (const set of [furniture, walls]) for (const q of set) {
      const hit = overlap(next, q, r)
      if (hit) next = add(next, scale(hit.out, hit.depth))
    }
    // Wedged between two things: stay put.
    if ([walls, furniture].some((set) => deepest(next, set, r) > Math.max(0.005, deepest(p, set, r)))) return p
    p = next
  }
  return p
}

/** Moves freely through everything, but not so far from the home that you lose sight of it. */
export function walkFree(from: Vec2, move: Vec2, home: { centre: Vec2; span: number }): Vec2 {
  const far = home.span / 2 + 5
  const keep = (v: number, c: number) => Math.min(c + far, Math.max(c - far, v))
  return [keep(from[0] + move[0], home.centre[0]), keep(from[1] + move[1], home.centre[1])]
}

export interface Spot { at: Vec2; /** Radians on the plan: 0 looks along +x, a quarter turn along +y. */ facing: number }

/** Where to stand when arriving in a room: clear of things, with a long view and a window in it if there is one. */
export function roomSpot(room: Room, blocks: Blocks): Spot {
  const { x0, x1, y0, y1 } = extent(room.polygon)
  const step = Math.max(0.15, Math.max(x1 - x0, y1 - y0) / 40)
  const spots: Vec2[] = []
  for (let x = x0 + step / 2; x < x1; x += step) for (let y = y0 + step / 2; y < y1; y += step) if (pointInPolygon([x, y], room.polygon)) spots.push([x, y])
  const all = [...blocks.walls, ...blocks.furniture, ...blocks.loose, ...blocks.stairs]
  const free = (r: number) => spots.filter((s) => !all.some((q) => overlap(s, q, r)))
  const open = [0.5, 0.35, BODY].map(free).find((s) => s.length) ?? []
  // How far you can see from a spot, before a wall.
  const view = (s: Vec2, a: number) => {
    let d = 0
    while (d < 12) { const q: Vec2 = [s[0] + Math.cos(a) * (d + 0.2), s[1] + Math.sin(a) * (d + 0.2)]; if (!pointInPolygon(q, room.polygon)) break; d += 0.2 }
    return d
  }
  const inView = (s: Vec2, a: number) => blocks.glass.some((g) => {
    const dx = g[0] - s[0], dy = g[1] - s[1], l = Math.hypot(dx, dy)
    return l > 1.2 && l < 9 && (dx * Math.cos(a) + dy * Math.sin(a)) / l > 0.88 && pointInPolygon([g[0] - (dx / l) * 0.4, g[1] - (dy / l) * 0.4], room.polygon)
  })
  let best: Spot = { at: polygonCentroid(room.polygon), facing: 0 }, score = -1
  // A small room is best seen square on, with what is in it ahead. Its longest side says which way it lies.
  const small = roomSize(room) < SMALL, sides = room.polygon.map((p, i): Vec2 => sub(room.polygon[(i + 1) % room.polygon.length], p))
  const along = sides.reduce((m, s) => (Math.hypot(...s) > Math.hypot(...m) ? s : m)), turned = small ? Math.atan2(along[1], along[0]) : 0
  const things = small ? [...blocks.furniture, ...blocks.loose].map(polygonCentroid).filter((c) => pointInPolygon(c, room.polygon)) : []
  const ahead = (s: Vec2, a: number) => things.filter((c) => { const d = sub(c, s), l = Math.hypot(...d); return l > 0.5 && (d[0] * Math.cos(a) + d[1] * Math.sin(a)) / l > 0.75 }).length
  const every = Math.max(1, Math.floor(open.length / 150))
  for (let i = 0; i < open.length; i += every) for (let k = 0; k < 16; k += small ? 4 : 1) {
    const a = turned + (k / 16) * Math.PI * 2
    // A long view, with a good width to both sides.
    const v = view(open[i], a) + 0.5 * (Math.min(4, view(open[i], a - 0.5)) + Math.min(4, view(open[i], a + 0.5))) + (inView(open[i], a) ? 3 : 0) + ahead(open[i], a)
    if (v > score) { score = v; best = { at: open[i], facing: a } }
  }
  return best
}

/** Rooms smaller than this across are shown square on, with the view a step back (smallroom.ts). */
export const SMALL = 3.6

/** How wide a room feels: the side of a square one, and between both sides of a long one. */
export function roomSize({ polygon }: Pick<Room, 'polygon'>): number {
  const around = polygon.reduce((s, p, i) => s + dist(p, polygon[(i + 1) % polygon.length]), 0)
  return around ? (4 * polygonArea(polygon)) / around : 0
}

/** Rooms you can go to, the best one to begin in first. */
export function walkRooms(p: Pick<Project, 'rooms'>): Room[] {
  const main = (r: Room) => (/living|lounge|family|great/i.test(r.name) ? 100 : 0) + polygonArea(r.polygon)
  return p.rooms.filter((r) => r.polygon.length >= 3 && polygonArea(r.polygon) >= 1).sort((a, b) => main(b) - main(a))
}

/** Open to the sky or the air, so it gets no ceiling. */
export const isOutdoor = (r: Pick<Room, 'name' | 'floor'>): boolean => r.floor === 'deck' || r.floor === 'grass' || /balcony|terrace|patio|porch|garden|yard|courtyard|deck/i.test(r.name)

/** Height of the ceiling: where the walls end, so no strip of sky shows above them. */
export function ceilingY(p: Pick<Project, 'walls' | 'ceilingHeight'>): number {
  const tallest = p.walls.reduce((m, w) => Math.max(m, w.height), 0)
  return tallest ? Math.min(p.ceilingHeight, tallest) : p.ceilingHeight
}

/** Whether nothing stands between two points on the plan. */
export function clearLine(a: Vec2, b: Vec2, shapes: Vec2[][]): boolean {
  const n = Math.ceil(dist(a, b) / 0.05)
  for (let i = 1; i < n; i++) { const q = lerp(a, b, i / n); if (shapes.some((s) => pointInPolygon(q, s))) return false }
  return true
}
