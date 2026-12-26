// Walk mode: where a person can stand and how they slide along things, seen from above.
import { add, dist, footprint, lerp, openingSpan, pointInPolygon, polygonArea, polygonCentroid, projectOnSegment, scale, sub, wallFootprint, wallPieces } from './geometry'
import { stairSteps } from './stairs'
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

/** Things you cannot walk through, as convex shapes. Furniture is separate because walls must win a squeeze. */
export interface Blocks { walls: Vec2[][]; furniture: Vec2[][]; /** Middles of the windows and glass doors, which make a good first view. */ glass: Vec2[] }

export function walkBlocks(p: Home, withFurniture = true): Blocks {
  const walls: Vec2[][] = [], glass: Vec2[] = []
  for (const w of p.walls) {
    if (dist(w.a, w.b) < 0.01) continue
    const own = p.openings.filter((o) => o.wallId === w.id)
    for (const pc of wallPieces(w, own)) if (pc.bottom < HEADROOM && pc.top > 0.1) walls.push(wallFootprint(w, pc.from, pc.to))
    for (const o of own) {
      if (o.kind === 'window' || o.kind === 'sliding-door') { const [s0, s1] = openingSpan(w, o); glass.push(lerp(w.a, w.b, (s0 + s1) / 2 / dist(w.a, w.b))) }
      if (o.kind === 'window') walls.push(wallFootprint(w, ...openingSpan(w, o)))
      if (o.kind !== 'sliding-door') continue
      const { panes, moving } = slidingPanes(w, o)
      panes.forEach((q, i) => { if (i !== moving) walls.push(wallFootprint(w, ...q)) })
    }
  }
  for (const s of p.stairs ?? []) walls.push(...stairSteps(s))
  const furniture = withFurniture
    ? p.furniture.filter((f) => f.kind !== 'rug' && f.kind !== 'shower' && !f.elevation && f.h > 0.1).map(footprint)
    : []
  return { walls, furniture, glass }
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

export interface Spot { at: Vec2; /** Radians on the plan: 0 looks along +x, a quarter turn along +y. */ facing: number }

/** Where to stand when arriving in a room: clear of things, with a long view and a window in it if there is one. */
export function roomSpot(room: Room, blocks: Blocks): Spot {
  const xs = room.polygon.map((q) => q[0]), ys = room.polygon.map((q) => q[1])
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
  const step = Math.max(0.15, Math.max(x1 - x0, y1 - y0) / 40)
  const spots: Vec2[] = []
  for (let x = x0 + step / 2; x < x1; x += step) for (let y = y0 + step / 2; y < y1; y += step) if (pointInPolygon([x, y], room.polygon)) spots.push([x, y])
  const all = [...blocks.walls, ...blocks.furniture]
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
  const every = Math.max(1, Math.floor(open.length / 150))
  for (let i = 0; i < open.length; i += every) for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2
    // A long view, with a good width to both sides.
    const v = view(open[i], a) + 0.5 * (Math.min(4, view(open[i], a - 0.5)) + Math.min(4, view(open[i], a + 0.5))) + (inView(open[i], a) ? 3 : 0)
    if (v > score) { score = v; best = { at: open[i], facing: a } }
  }
  return best
}

/** Rooms you can go to, the best one to begin in first. */
export function walkRooms(p: Pick<Project, 'rooms'>): Room[] {
  const main = (r: Room) => (/living|lounge|family|great/i.test(r.name) ? 100 : 0) + polygonArea(r.polygon)
  return p.rooms.filter((r) => r.polygon.length >= 3 && polygonArea(r.polygon) >= 1).sort((a, b) => main(b) - main(a))
}

/** Open to the sky or the air, so it gets no ceiling. */
export const isOutdoor = (r: Pick<Room, 'name' | 'floor'>): boolean => r.floor === 'deck' || /balcony|terrace|patio|porch|garden|yard|courtyard|deck/i.test(r.name)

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
