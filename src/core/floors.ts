// Homes with more than one floor: adding, opening and removing floors, lining them up, and the stairs that join them.
// The open floor lives at the top level of the project and the others in `otherFloors` (see types.ts).
import { add, dist, dot, lerp, normalize, pointInPolygon, polygonCentroid, projectOnSegment, round, scale, sub, wallDir, wallLength } from './geometry'
import { checkedMarks } from './marks'
import { alignSides, SLAB, stairOutline, stairSteps, stairWidth, stepsOf, turned, validStairPath } from './stairs'
import { checkedCurve, freshCurves } from './curve'
import { checkedCeiling } from './ceiling'
import { checkedRoof } from './roof'
import { PLACES } from './sun'
import { DEFAULT_CEILING, uid, type Floor, type Project, type Stair, type SurfacePicture, type Vec2, type Wall } from './types'

export const MAX_FLOORS = 6
const FIRST_ID = 'floor_1'

export const openFloorId = (p: Project): string => p.floor?.id ?? FIRST_ID

export function floorName(f: { name?: string; level: number }): string {
  if (f.name?.trim()) return f.name
  if (f.level < 0) return f.level === -1 ? 'Basement' : `Basement ${-f.level}`
  return f.level === 0 ? 'Ground floor' : `Floor ${f.level}`
}

/** The open floor on its own, as it is kept while another one is open. */
function openFloorOf(p: Project): Floor {
  const { ceilingHeight, image, walls, openings, stairs, rooms, furniture, measures, marks } = p
  return { id: openFloorId(p), name: p.floor?.name, level: p.floor?.level ?? 0, ceilingHeight, image, walls, openings, stairs, rooms, furniture, ...(measures ? { measures } : {}), ...(marks ? { marks } : {}) }
}

/** Every floor, from the lowest up. */
export const floorsOf = (p: Project): Floor[] => [openFloorOf(p), ...(p.otherFloors ?? [])].sort((a, b) => a.level - b.level)

function withFloors(p: Project, floors: Floor[], openId: string): Project {
  const { id, name, level, ...plan } = floors.find((f) => f.id === openId)!
  const rest = floors.filter((f) => f.id !== openId)
  // A home that is back to one floor is saved just as it was before there were floors.
  return { ...p, image: undefined, stairs: undefined, measures: undefined, marks: undefined, ...plan, floor: rest.length || name ? { id, name, level } : undefined, otherFloors: rest.length ? rest : undefined }
}

/** The same home with another floor open. */
export function openFloor(p: Project, id: string): Project {
  if (id === openFloorId(p) || !p.otherFloors?.some((f) => f.id === id)) return p
  return withFloors(p, floorsOf(p), id)
}

/** Edits one floor, whichever is open. Does nothing when that floor has been deleted meanwhile. */
export function onFloor(p: Project, id: string, edit: (p: Project) => Project): Project {
  const was = openFloorId(p)
  if (id === was) return edit(p)
  const there = openFloor(p, id)
  return there === p ? p : openFloor(edit(there), was)
}

/** `downstairs` is a new ground floor under a home that began with its upper floor. */
export type NewFloor = 'upstairs' | 'downstairs' | 'basement'

/** Adds an empty floor and opens it. */
export function addFloor(p: Project, where: NewFloor): Project {
  const floors = floorsOf(p)
  if (floors.length >= MAX_FLOORS) return p
  const id = uid('floor')
  const level = where === 'upstairs' ? floors[floors.length - 1].level + 1 : where === 'downstairs' ? 0 : floors[0].level - 1
  const moved = where === 'downstairs' ? floors.map((f) => (f.level >= 0 ? { ...f, level: f.level + 1 } : f)) : floors
  return withFloors(p, [...moved, { id, level, ceilingHeight: p.ceilingHeight, walls: [], openings: [], rooms: [], furniture: [] }], id)
}

/** Removes a floor and opens the one next to it. The last floor stays. */
export function removeFloor(p: Project, id: string): Project {
  const all = floorsOf(p), at = all.findIndex((f) => f.id === id)
  if (at < 0 || all.length < 2) return p
  const rest = all.filter((f) => f.id !== id)
  const next = id === openFloorId(p) ? rest[Math.max(0, at - 1)].id : openFloorId(p)
  return withFloors(p, renumber(rest), next)
}

/** Closes gaps in the levels, and keeps a ground floor. Expects floors from the lowest up. */
function renumber(floors: Floor[]): Floor[] {
  const below = floors.filter((f) => f.level < 0).length
  const basements = below === floors.length ? below - 1 : below
  return floors.map((f, i) => ({ ...f, level: i - basements }))
}

export const renameFloor = (p: Project, name: string): Project => ({ ...p, floor: { id: openFloorId(p), level: p.floor?.level ?? 0, name } })

/** The floors right below and above the open one. */
export function neighbours(p: Project): { below?: Floor; above?: Floor } {
  const level = p.floor?.level ?? 0
  return { below: p.otherFloors?.find((f) => f.level === level - 1), above: p.otherFloors?.find((f) => f.level === level + 1) }
}

/** Walls and rooms of another floor as a start for the open one. Doors, windows and furniture differ from floor to floor. */
export function copyLayout(p: Project, from: Floor): Project {
  return {
    ...p,
    walls: freshCurves(from.walls.map((w) => ({ ...w, id: uid('wall'), leftColor: undefined, rightColor: undefined, leftPicture: undefined, rightPicture: undefined }))),
    openings: [],
    rooms: from.rooms.map((r, i) => ({ id: uid('room'), name: `Room ${i + 1}`, polygon: r.polygon, floor: r.floor, floorColor: r.floorColor, ...(r.floorPicture && { floorPicture: r.floorPicture }) })),
  }
}

/** Moves everything on the open floor. */
export function shiftFloor(p: Project, [dx, dy]: Vec2): Project {
  const f = ([x, y]: Vec2): Vec2 => [round(x + dx), round(y + dy)]
  return {
    ...p,
    walls: p.walls.map((w) => ({ ...w, a: f(w.a), b: f(w.b) })),
    rooms: p.rooms.map((r) => ({ ...r, polygon: r.polygon.map(f) })),
    stairs: p.stairs?.map((s) => ({ ...s, path: s.path.map(f) })),
    ...(p.measures ? { measures: p.measures.map((m) => ({ ...m, a: f(m.a), b: f(m.b) })) } : {}),
    ...(p.marks ? { marks: p.marks.map((m) => ({ ...m, at: f(m.at) })) } : {}),
    furniture: p.furniture.map((it) => ({ ...it, x: round(it.x + dx), y: round(it.y + dy) })),
    image: p.image && { ...p.image, x: p.image.x + dx, y: p.image.y + dy },
  }
}

// ---------- Stairs from one floor to the next ----------

/** Height from this floor to the one above it. */
export function storeyHeight(f: Pick<Floor, 'ceilingHeight' | 'walls'>): number {
  return f.walls.reduce((m, w) => Math.max(m, w.height), f.ceilingHeight) + SLAB
}

/** Stairs between two floors, as one flight that is walked upwards. */
export interface Flight {
  /** Drawn on the floor below, on the floor above, or on both. */
  lower?: Stair
  upper?: Stair
  path: Vec2[]
  width: number
  color?: string
  steps: Vec2[][]
  outline: Vec2[]
  /** From floor to floor. */
  rise: number
  riser: number
}

const upwards = (s: Stair): Vec2[] => (s.direction === 'up' ? s.path : [...s.path].reverse())
const length = (path: Vec2[]) => path.reduce((sum, q, i) => (i ? sum + dist(q, path[i - 1]) : 0), 0)

function flight(lower: Stair | undefined, upper: Stair | undefined, rise: number): Flight {
  // Plans often cut the stairs off half way on one of the two floors, so the longer drawing is the real one.
  const s = lower && upper ? (length(upper.path) > length(lower.path) ? upper : lower) : (lower ?? upper)!
  const shape = s.direction === 'up' ? s : turned(s), path = shape.path, width = stairWidth(s)
  // Drawn with too few steps to climb a whole floor, it gets narrower ones.
  let going = 0.25, steps = stairSteps(shape)
  while (rise / (steps.length + 1) > 0.2 && going > 0.13) steps = stepsOf(shape, (going -= 0.02))
  return { lower, upper, path, width, color: lower?.color ?? upper?.color, steps, outline: stairOutline(shape), rise, riser: rise / (steps.length + 1) }
}

/** Whether two drawings are of the same stairs: most of the shorter one runs along the other. */
function sameStairs(a: Vec2[], b: Vec2[]): boolean {
  const [short, long] = length(a) < length(b) ? [a, b] : [b, a]
  let all = 0, on = 0
  for (let i = 0; i + 1 < short.length; i++) {
    const n = Math.max(1, Math.round(dist(short[i], short[i + 1]) / 0.1))
    for (let k = 0; k < n; k++) {
      const q = lerp(short[i], short[i + 1], (k + 0.5) / n)
      all++
      if (long.some((v, j) => j > 0 && projectOnSegment(q, long[j - 1], v).distance < 0.4)) on++
    }
  }
  return on >= all * 0.7
}

/** The stairs between two floors. Ones drawn on both, in the same place, are a single flight. */
export function flightsBetween(below: Floor, above: Floor): Flight[] {
  const ok = (d: Stair['direction']) => (s: Stair) => s.direction === d && validStairPath(s.path)
  const ups = (below.stairs ?? []).filter(ok('up')), downs = (above.stairs ?? []).filter(ok('down')), rise = storeyHeight(below)
  const out = ups.map((u) => {
    const i = downs.findIndex((d) => sameStairs(u.path, d.path))
    return flight(u, i < 0 ? undefined : downs.splice(i, 1)[0], rise)
  })
  return [...out, ...downs.map((d) => flight(undefined, d, rise))]
}

/** Whether both floors have stairs to each other that are drawn in different places. */
const missing = (fs: Flight[]) => fs.some((f) => !f.upper) && fs.some((f) => !f.lower)

/**
 * Changes stairs on the open floor. When the floor next to it has its own drawing of the same stairs, that one
 * changes with it: only one of the two is built, and people cannot know which.
 */
export function editStair(p: Project, id: string, edit: (s: Stair) => Stair): Project {
  const was = p.stairs?.find((s) => s.id === id)
  if (!was) return p
  const now = edit(was), own = openFloorOf(p), { below, above } = neighbours(p)
  const next = { ...p, stairs: p.stairs!.map((s) => (s.id === id ? now : s)) }
  const other = was.direction === 'up' ? above : below
  if (!other || now.direction !== was.direction) return next
  const twin = (was.direction === 'up' ? flightsBetween(own, other).find((f) => f.lower?.id === id)?.upper : flightsBetween(other, own).find((f) => f.upper?.id === id)?.lower)
  if (!twin) return next
  const by = was.path.map((q, i): Vec2 => sub(now.path[i] ?? q, q)), whole = by.every((d) => dist(d, by[0]) < 0.001)
  const last = was.path.length - 1, run = (path: Vec2[], i: number) => normalize(sub(path[i + 1], path[i]))
  // While every run keeps its direction, `alignSides` puts them in line, and only the ends are left to do.
  const straight = now.path.length === was.path.length && was.path.slice(1).every((_, i) => dot(run(was.path, i), run(now.path, i)) > 0.9999)
  const path = twin.path.map((q): Vec2 => {
    const i = whole ? 0 : was.path.findIndex((o) => dist(o, q) < 0.4)
    if (i < 0) return q
    if (whole || !straight) return add(q, by[i])
    if (i > 0 && i < last) return q
    const d = run(was.path, i ? i - 1 : 0)
    return add(q, scale(d, dot(by[i], d)))
  })
  const moved = alignSides({ ...twin, path: validStairPath(path) ? path : twin.path }, now)
  const color = now.color !== was.color ? now.color : twin.color
  return onFloor(next, other.id, (f) => ({ ...f, stairs: f.stairs?.map((s) => (s.id === twin.id ? { ...moved, color } : s)) }))
}

/**
 * Stairs cannot go down from the lowest floor, or up from the highest, when the next floor shows the very same ones
 * as leading there. They would cut a hole in the floor, so they are turned the right way.
 */
export function settleStairs(p: Project): Project {
  if (!p.otherFloors?.length) return p
  const floors = floorsOf(p), top = floors.length - 1
  for (const [i, j, wrong] of [[0, 1, 'down'], [top, top - 1, 'up']] as const) {
    const own = floors[i].stairs ?? []
    if (!own.some((s) => s.direction === wrong)) continue
    const taken = new Set((i < j ? flightsBetween(floors[i], floors[j]).map((f) => f.lower && f.upper?.id) : flightsBetween(floors[j], floors[i]).map((f) => f.upper && f.lower?.id)))
    const theirs = (floors[j].stairs ?? []).filter((s) => s.direction === wrong && validStairPath(s.path) && !taken.has(s.id))
    const stairs = own.map((s): Stair => {
      const k = s.direction === wrong && validStairPath(s.path) ? theirs.findIndex((t) => sameStairs(s.path, t.path)) : -1
      if (k < 0) return s
      const [t] = theirs.splice(k, 1), a = s.path, b = t.path, ends = (q: Vec2[]) => [q[0], q[q.length - 1]]
      const [a0, a1] = ends(a), [b0, b1] = ends(b)
      // One path is walked from this floor and the other towards it, so they run opposite ways.
      const alike = dot(sub(a1, a0), sub(b1, b0)) > 0
      return { ...(alike ? turned(s) : s), direction: wrong === 'down' ? 'up' : 'down' }
    })
    if (stairs.some((s, k) => s !== own[k])) return settleStairs(onFloor(p, floors[i].id, (f) => ({ ...f, stairs })))
  }
  return p
}

/** Whether most of these stairs lie on a flight. */
const onFlight = (s: Stair, fs: Flight[]) => {
  const steps = stairSteps(s)
  return steps.length > 0 && fs.some((f) => steps.filter((q) => pointInPolygon(polygonCentroid(q), f.outline)).length >= steps.length / 2)
}

/** Stairs on the open floor that are drawn only on the floor next to it. None while the two floors are not lined up. */
export function borrowedStairs(p: Project): Stair[] {
  if (!p.otherFloors?.length) return []
  const own = openFloorOf(p), { below, above } = neighbours(p), out: Stair[] = []
  const borrow = (s: Stair, direction: Stair['direction']) => out.push({ ...turned(s), id: `${s.id}-from-${direction}`, direction })
  const under = below ? flightsBetween(below, own) : [], over = above ? flightsBetween(own, above) : []
  if (!missing(under)) for (const f of under) if (!f.upper) borrow(f.lower!, 'down')
  if (!missing(over)) for (const f of over) if (!f.lower) borrow(f.upper!, 'up')
  return out
}

/** The open floor with every staircase that touches it, wherever it is drawn. */
export function withAllStairs(p: Project): Project {
  const more = borrowedStairs(p)
  return more.length ? { ...p, stairs: [...(p.stairs ?? []), ...more] } : p
}

/** The floor next to the open one whose stairs should join it but are drawn somewhere else, if any. */
export function stairsMiss(p: Project): Floor | undefined {
  const own = openFloorOf(p), { below, above } = neighbours(p)
  return below && missing(flightsBetween(below, own)) ? below : above && missing(flightsBetween(own, above)) ? above : undefined
}

// ---------- Lining floors up ----------

const box = (walls: Wall[]) => {
  const xs = walls.flatMap((w) => [w.a[0], w.b[0]]), ys = walls.flatMap((w) => [w.a[1], w.b[1]])
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
}

/** How much of the walls, moved by `by`, stands on walls of the other floor: 0 to 1. */
function wallFit(walls: Wall[], by: Vec2, others: Wall[]): number {
  let all = 0, on = 0
  for (const w of walls) {
    const n = Math.max(1, Math.round(wallLength(w) / 0.4)), d = wallDir(w)
    const along = others.filter((o) => Math.abs(dot(wallDir(o), d)) > 0.98)
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, q: Vec2 = [w.a[0] + (w.b[0] - w.a[0]) * t + by[0], w.a[1] + (w.b[1] - w.a[1]) * t + by[1]]
      all++
      if (along.some((o) => projectOnSegment(q, o.a, o.b).distance < 0.12)) on++
    }
  }
  return all ? on / all : 0
}

export interface LinedUp { project: Project; /** What the floors were matched by. */ by: 'stairs' | 'walls' }

/** Moves the open floor onto the one below it (or above), by the stairs they share or else by their walls. */
export function lineUp(p: Project): LinedUp | null {
  const { below, above } = neighbours(p)
  let best: { by: LinedUp['by']; move: Vec2; score: number } | null = null
  for (const other of [below, above]) {
    if (!other) continue
    const walls = p.walls.filter((w) => wallLength(w) > 0.3), theirs = other.walls.filter((w) => wallLength(w) > 0.3)
    const attempt = (by: LinedUp['by'], move: Vec2, bonus: number) => {
      const score = bonus + wallFit(walls, move, theirs)
      if (!best || score > best.score + 1e-6) best = { by, move, score }
    }
    const mine = (p.stairs ?? []).filter((s) => s.direction === (other === below ? 'down' : 'up') && validStairPath(s.path))
    for (const a of mine) for (const b of other.stairs ?? []) {
      if (b.direction === a.direction || !validStairPath(b.path)) continue
      const from = upwards(a), to = upwards(b), ends: [Vec2, Vec2][] = [[from[0], to[0]], [from[from.length - 1], to[to.length - 1]]]
      const agree = dist(sub(ends[0][1], ends[0][0]), sub(ends[1][1], ends[1][0])) < 0.5
      const way = (path: Vec2[], last: boolean) => normalize(last ? sub(path[path.length - 1], path[path.length - 2]) : sub(path[1], path[0]))
      ends.forEach(([f, t], i) => { if (dot(way(from, i === 1), way(to, i === 1)) > 0.9) attempt('stairs', sub(t, f), agree ? 1.5 : 1) })
    }
    if (walls.length && theirs.length) {
      const a = box(walls), b = box(theirs)
      for (const dx of [b.x0 - a.x0, b.x1 - a.x1, (b.x0 + b.x1 - a.x0 - a.x1) / 2]) for (const dy of [b.y0 - a.y0, b.y1 - a.y1, (b.y0 + b.y1 - a.y0 - a.y1) / 2]) attempt('walls', [dx, dy], 0)
    }
    if (best) break // the floor below decides; the one above only when there is nothing to go by below
  }
  const found = best as { by: LinedUp['by']; move: Vec2 } | null
  return found && { by: found.by, project: shiftFloor(p, found.move) }
}

// ---------- The whole house ----------

/** A floor in its place in the house. */
export interface Storey {
  floor: Floor
  /** Height of its floor above the ground floor's. */
  elevation: number
  /** Stairs that lead to no other floor, drawn as in a home with one floor. */
  loose: Stair[]
  /** Flights that start here and go up. */
  flights: Flight[]
  /** Openings for stairs in this floor, and in the ceiling over it. */
  floorHoles: Vec2[][]
  ceilingHoles: Vec2[][]
  /** Whether there is a floor above, so its walls run on up to it. */
  covered: boolean
}

export function storeysOf(p: Project): Storey[] {
  const floors = floorsOf(p)
  const between = floors.slice(1).map((f, i) => flightsBetween(floors[i], f))
  const holes = (fs: Flight[] = []) => fs.flatMap((f) => f.steps)
  let y = 0
  const out = floors.map((floor, i): Storey => {
    const elevation = y, flights = between[i] ?? []
    y += storeyHeight(floor)
    const joined = new Set([...flights.map((f) => f.lower?.id), ...(between[i - 1] ?? []).map((f) => f.upper?.id)])
    // Under the stairs to the next floor, the lowest floor has ground and not a second flight.
    const loose = (floor.stairs ?? []).filter((s) => !joined.has(s.id) && !(i === 0 && s.direction === 'down' && onFlight(s, flights)))
    return { floor, elevation, flights, loose, floorHoles: holes(between[i - 1]), ceilingHoles: holes(flights), covered: i < floors.length - 1 }
  })
  const ground = out.find((s) => s.floor.level === 0)?.elevation ?? 0
  return out.map((s) => ({ ...s, elevation: s.elevation - ground }))
}

/** Walls that run on through the thickness of the floor above. */
export function houseWalls({ floor, covered }: Storey): Wall[] {
  const top = storeyHeight(floor), full = top - SLAB - 0.05
  return covered ? floor.walls.map((w) => (w.height >= full || w.height >= floor.ceilingHeight - 0.05 ? { ...w, height: top } : w)) : floor.walls
}

/** Everything the floors take up on the plan, for cameras and limits. */
export const wholePlan = (p: Project): Pick<Project, 'walls' | 'rooms'> => { const all = floorsOf(p); return { walls: all.flatMap((f) => f.walls), rooms: all.flatMap((f) => f.rooms) } }

/** How far up a flight a point is, in metres above the floor it starts from. Null beside the flight. */
export function heightOn(f: Flight, at: Vec2): number | null {
  if (!pointInPolygon(at, f.outline)) return null
  let i = f.steps.findIndex((q) => pointInPolygon(at, q))
  if (i < 0) i = f.steps.reduce((m, q, k) => (dist(polygonCentroid(q), at) < dist(polygonCentroid(f.steps[m]), at) ? k : m), 0)
  return (i + 1) * f.riser
}

/** Where someone's feet are in the house. */
export interface Footing { storey: number; y: number; /** On stairs, between two floors. */ climbing: boolean }

const REACH = 0.55

/** What is underfoot after moving to `at`. Stairs are joined from their ends, not by stepping into the middle of them. */
export function footing(house: Storey[], was: Footing, at: Vec2): Footing {
  let near = null as { i: number; f: Flight; y: number } | null
  for (const i of [was.storey - 1, was.storey]) for (const f of house[i]?.flights ?? []) {
    const h = heightOn(f, at)
    if (h === null) continue
    const y = house[i].elevation + h
    // Someone already on stairs stays on them, also when they cross from one run to the next.
    if ((was.climbing || Math.abs(y - was.y) < REACH) && (!near || Math.abs(y - was.y) < Math.abs(near.y - was.y))) near = { i, f, y }
  }
  if (near) return { storey: near.y - house[near.i].elevation > near.f.rise / 2 ? near.i + 1 : near.i, y: near.y, climbing: true }
  if (!was.climbing) return { ...was, y: house[was.storey].elevation }
  // Off the end of the stairs is the floor there. Off the side, through a wall, is the floor below.
  const above = house.findIndex((s) => Math.abs(s.elevation - was.y) < REACH)
  const storey = above >= 0 ? above : Math.max(0, house.reduce((m, s, i) => (s.elevation <= was.y ? i : m), 0))
  return { storey, y: house[storey].elevation, climbing: false }
}

// ---------- Files ----------

const list = (v: unknown): boolean => Array.isArray(v)

/** A home from a file or link. Throws `wrong` when it is something else, and drops floors that are not usable. */
export function checkedProject(data: unknown, wrong: string): Project {
  const p = checkedFloors(data, wrong)
  const clean = <T extends Floor | Project>(f: T): T => { const { marks, ...rest } = checkedPictures(f), ok = checkedMarks(marks); return { ...rest, ...(ok ? { marks: ok } : {}) } as T }
  const { sun, roof, ...home } = clean(p), top = checkedRoof(roof)
  return { ...home, ...(top && { roof: top }), ...(sun && typeof sun === 'object' && { sun: { ...(PLACES.some((x) => x.name === sun.city) && { city: sun.city }), north: Number.isFinite(sun.north) ? ((sun.north! % 360) + 360) % 360 : 0 } }), ...(p.otherFloors && { otherFloors: p.otherFloors.map(clean) }) }
}

/** A picture from a file or link is used only when it is inside the home itself, so opening one never calls another site. */
function checkedPictures<T extends Pick<Floor, 'walls' | 'rooms'>>(f: T): T {
  const ok = (p?: SurfacePicture) => (typeof p?.dataUrl === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(p.dataUrl) && p.width > 0.01 && p.width < 50 && p.ratio > 0.02 && p.ratio < 50 ? p : undefined)
  const clean = <K extends string, O extends { [k in K]?: SurfacePicture }>(o: O, keys: K[]): O => {
    if (!o || !keys.some((k) => k in o)) return o
    const out = { ...o }
    for (const k of keys) if (!ok(out[k])) delete out[k]
    return out
  }
  return { ...f, walls: f.walls.map((w) => clean(checkedCurve(w), ['leftPicture', 'rightPicture'])), rooms: f.rooms.map((r) => { const { ceiling, ...room } = clean(r, ['floorPicture', 'wallPicture']) ?? r, ok = checkedCeiling(ceiling); return { ...room, ...(ok && { ceiling: ok }) } }) }
}

function checkedFloors(data: unknown, wrong: string): Project {
  const d = data as Partial<Project> | null
  if (d?.version !== 1 || !list(d.walls) || !list(d.rooms)) throw new Error(wrong)
  const p = { furniture: [], openings: [], ...d } as Project
  if (!p.floor && !p.otherFloors) return p
  const seen = new Set<string>([openFloorId(p)])
  const others = (list(p.otherFloors) ? p.otherFloors! : []).flatMap((f): Floor[] => {
    if (!f || typeof f.id !== 'string' || seen.has(f.id) || !list(f.walls) || !list(f.rooms)) return []
    seen.add(f.id)
    return [{ ...f, level: Number.isFinite(f.level) ? f.level : 99, ceilingHeight: f.ceilingHeight > 0 ? f.ceilingHeight : DEFAULT_CEILING, openings: list(f.openings) ? f.openings : [], furniture: list(f.furniture) ? f.furniture : [] }]
  }).slice(0, MAX_FLOORS - 1)
  const open = openFloorOf(p)
  return withFloors(p, renumber([Number.isFinite(open.level) ? open : { ...open, level: 0 }, ...others].sort((a, b) => a.level - b.level)), open.id)
}
