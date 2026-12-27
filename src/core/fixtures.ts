// Bathroom, kitchen and laundry pieces: their symbols on a floor plan, and which room and wall a new one belongs at.
import { arrangeFurniture } from './arrange'
import { ROUND_KINDS } from './catalog'
import { add, convexOverlap, footprint, openingSpan, pointInPolygon, rotate, wallFootprint } from './geometry'
import type { FurnitureItem, FurnitureKind, Project, Room, Vec2 } from './types'

export const BATHROOM_KINDS = ['toilet', 'basin', 'shower', 'bathtub'] as const satisfies readonly FurnitureKind[]

export const KITCHEN_KINDS = ['kitchen-counter', 'kitchen-sink', 'hob', 'fridge', 'dishwasher', 'wall-cabinet', 'cooker-hood', 'kitchen-island'] as const satisfies readonly FurnitureKind[]
export const LAUNDRY_KINDS = ['washing-machine', 'dryer'] as const satisfies readonly FurnitureKind[]

const BATHROOM = /bath|\bw\.?c\b|toilet|powder|shower|en-?suite|washroom|restroom/i
const KITCHEN = /kitchen|pantry|scullery/i
/** What belongs together: the rooms it goes in, best first, and the floor a person needs in front of a piece to use it. */
const GROUPS: { kinds: readonly FurnitureKind[]; rooms: RegExp[]; standing: number }[] = [
  { kinds: BATHROOM_KINDS, rooms: [BATHROOM], standing: 0.5 },
  { kinds: KITCHEN_KINDS, rooms: [KITCHEN], standing: 0.8 },
  { kinds: LAUNDRY_KINDS, rooms: [/laundry|utility/i, /\byard\b|service/i, KITCHEN, BATHROOM], standing: 0.6 },
]
const groupOf = (kind: FurnitureKind) => GROUPS.find((g) => g.kinds.includes(kind))
export const isFixture = (kind: FurnitureKind): boolean => groupOf(kind) !== undefined
/** Pieces that stand side by side against a wall, as one run. */
const RUN: FurnitureKind[] = ['kitchen-counter', 'kitchen-sink', 'hob', 'fridge', 'dishwasher', ...LAUNDRY_KINDS]
/** Pieces a kitchen has several of. */
const REPEATED: FurnitureKind[] = ['kitchen-counter', 'wall-cabinet']

/** Pieces that hang above others: drawn dashed on a plan. */
export const isHung = (kind: FurnitureKind): boolean => kind === 'wall-cabinet' || kind === 'cooker-hood'

/** Pieces that are known by their symbol, so the plan does not print their name on them. */
export const drawnAsSymbol = (kind: FurnitureKind): boolean => ([...BATHROOM_KINDS, 'kitchen-counter', 'kitchen-sink', 'hob', 'wall-cabinet', 'cooker-hood'] as FurnitureKind[]).includes(kind)

export interface SymbolLine { pts: Vec2[]; closed: boolean }

const ellipse = (cx: number, cy: number, rx: number, ry: number, seg = 28): SymbolLine =>
  ({ pts: Array.from({ length: seg }, (_, i): Vec2 => { const t = (i / seg) * Math.PI * 2; return [cx + Math.cos(t) * rx, cy + Math.sin(t) * ry] }), closed: true })

/** What a piece looks like from above: its box, or a circle for trees and parasols. */
export const planOutline = (f: Pick<FurnitureItem, 'kind' | 'x' | 'y' | 'w' | 'd' | 'rotation'>): Vec2[] =>
  ROUND_KINDS.includes(f.kind) ? ellipse(0, 0, f.w / 2, f.d / 2, 36).pts.map((q) => add(rotate(q, f.rotation), [f.x, f.y])) : footprint(f)

function roundedRect(x0: number, y0: number, x1: number, y1: number, r: number): SymbolLine {
  const pts: Vec2[] = []
  const corners: [number, number, number][] = [[x1 - r, y1 - r, 0], [x0 + r, y1 - r, 1], [x0 + r, y0 + r, 2], [x1 - r, y0 + r, 3]]
  for (const [cx, cy, q] of corners) for (let i = 0; i <= 5; i++) { const t = (q + i / 5) * (Math.PI / 2); pts.push([cx + Math.cos(t) * r, cy + Math.sin(t) * r]) }
  return { pts, closed: true }
}

/** The usual plan symbol for a fixture, in plan metres and inside its footprint. Empty for other furniture. */
export function fixtureSymbol(f: Pick<FurnitureItem, 'kind' | 'x' | 'y' | 'w' | 'd' | 'rotation'>): SymbolLine[] {
  const { w, d } = f
  const small = Math.min(w, d)
  let lines: SymbolLine[]
  // Drawn with the back (the wall side) at -d/2 and the front at +d/2.
  if (f.kind === 'toilet') {
    const tank = d * 0.27, len = d - tank
    lines = [
      roundedRect(-w / 2, -d / 2, w / 2, -d / 2 + tank, small * 0.08),
      ellipse(0, -d / 2 + tank + len / 2, w * 0.47, len / 2),
      ellipse(0, -d / 2 + tank + len * 0.53, w * 0.32, len * 0.35),
    ]
  } else if (f.kind === 'basin') lines = [ellipse(0, d * 0.06, Math.min(w * 0.38, d * 0.55), d * 0.32), ellipse(0, -d * 0.36, small * 0.05, small * 0.05, 12)]
  else if (f.kind === 'shower') lines = [
    { pts: [[-w / 2, -d / 2], [w / 2, d / 2]], closed: false },
    { pts: [[w / 2, -d / 2], [-w / 2, d / 2]], closed: false },
    ellipse(0, 0, small * 0.07, small * 0.07, 16),
  ]
  else if (f.kind === 'bathtub') {
    const m = small * 0.1, alongX = w >= d
    lines = [
      roundedRect(-w / 2 + m, -d / 2 + m, w / 2 - m, d / 2 - m, small * 0.25),
      alongX ? ellipse(-w / 2 + small * 0.32, 0, small * 0.05, small * 0.05, 12) : ellipse(0, -d / 2 + small * 0.32, small * 0.05, small * 0.05, 12),
    ]
  } else if (f.kind === 'cooker-hood') lines = [roundedRect(-w * 0.21, -d / 2, w * 0.21, d * 0.05, small * 0.02)]
  else if (f.kind === 'kitchen-counter') lines = [{ pts: [[-w / 2, -d * 0.42], [w / 2, -d * 0.42]], closed: false }]
  else if (f.kind === 'kitchen-sink') {
    const bw = Math.min(w * 0.7, 0.6) / 2
    lines = [roundedRect(-bw, -d * 0.24, bw, d * 0.36, small * 0.08), ellipse(0, d * 0.06, small * 0.05, small * 0.05, 12), { pts: [[0, -d * 0.4], [0, -d * 0.12]], closed: false }]
  } else if (f.kind === 'hob') lines = [-1, 1].flatMap((sx) => [-1, 1].map((sy) => ellipse(sx * w * 0.22, sy * d * 0.21, small * (sx === sy ? 0.16 : 0.12), small * (sx === sy ? 0.16 : 0.12), 20)))
  else if (f.kind === 'tree' || f.kind === 'bush') lines = [ellipse(0, 0, w * 0.32, d * 0.32), ellipse(0, 0, small * 0.04, small * 0.04, 10)]
  else if (f.kind === 'parasol') lines = [0, 1, 2, 3].map((i) => { const t = (i * Math.PI) / 4, c = Math.cos(t) / 2, s = Math.sin(t) / 2; return { pts: [[-c * w, -s * d], [c * w, s * d]], closed: false } })
  else if (f.kind === 'pool') { const m = Math.min(0.3, w * 0.1, d * 0.1); lines = [roundedRect(-w / 2 + m, -d / 2 + m, w / 2 - m, d / 2 - m, 0.05)] }
  else if (f.kind === 'car') lines = [roundedRect(-w * 0.42, -d * 0.3, w * 0.42, d * 0.05, small * 0.12), { pts: [[-w * 0.46, d * 0.22], [w * 0.46, d * 0.22]], closed: false }]
  else return []
  return lines.map((l) => ({ ...l, pts: l.pts.map((q) => add(rotate(q, f.rotation), [f.x, f.y])) }))
}

/** Rooms to try for a new fixture, best first: only the picked room, else the room being fitted out, then rooms without one. */
export function fixtureRooms(p: Pick<Project, 'rooms' | 'furniture'>, kind: FurnitureKind, picked?: { roomId?: string; itemId?: string }): Room[] {
  const rooms = p.rooms.filter((r) => r.polygon.length >= 3), group = groupOf(kind)
  const chosen = rooms.find((r) => r.id === picked?.roomId)
  if (chosen) return [chosen]
  const has = (r: Room) => !REPEATED.includes(kind) && p.furniture.some((f) => f.kind === kind && pointInPolygon([f.x, f.y], r.polygon))
  const last = p.furniture.find((f) => f.id === picked?.itemId && group?.kinds.includes(f.kind))
  const current = last && rooms.find((r) => pointInPolygon([last.x, last.y], r.polygon))
  const all = [...new Set([...(current ? [current] : []), ...(group?.rooms ?? []).flatMap((re) => rooms.filter((r) => re.test(r.name)))])]
  return [...all.filter((r) => !has(r)), ...all.filter(has)]
}

/** The floor a person stands on to use a piece. An island is used from both long sides, a wall cabinet from the counter below it. */
function standing(f: FurnitureItem): Vec2[][] {
  if (f.elevation) return []
  const depth = groupOf(f.kind)?.standing ?? 0.5
  return (f.kind === 'kitchen-island' ? [1, -1] : [1]).map((side) => {
    const [x, y] = add([f.x, f.y], rotate([0, (side * (f.d + depth)) / 2], f.rotation))
    return footprint({ x, y, w: f.w, d: depth, rotation: f.rotation })
  })
}

/** True when a new fixture can be reached and does not stand in front of another one. Standing space may be shared. */
function reachable(it: FurnitureItem, room: Room, others: FurnitureItem[]): boolean {
  const spaces = standing(it), own = footprint(it)
  return spaces.every((space) => space.every((c) => pointInPolygon(c, room.polygon))) && !others.some((o) => o.kind !== 'rug' && !o.elevation
    && (spaces.some((space) => convexOverlap(space, footprint(o), 0.01)) || (!it.elevation && isFixture(o.kind) && standing(o).some((space) => convexOverlap(own, space, 0.01)))))
}

/** True when a piece covers no window and leaves every doorway open, from both sides of the wall. */
function clearOfOpenings(it: FurnitureItem, p: Pick<Project, 'walls' | 'openings'>): boolean {
  const bottom = it.elevation ?? 0, fp = footprint(it)
  return !p.openings.some((o) => {
    const w = p.walls.find((x) => x.id === o.wallId)
    if (!w || bottom + it.h <= o.sill + 0.05 || bottom >= o.sill + o.height) return false
    const reach = o.sill < 0.1 ? 0.6 : 0.25
    return convexOverlap(fp, wallFootprint({ ...w, thickness: w.thickness + reach * 2 }, ...openingSpan(w, o)), 0.02)
  })
}

/** Places that carry on what is there: next to the last piece of the run, or above a counter for a wall cabinet. Backs line up. */
function runSpots(item: Pick<FurnitureItem, 'kind' | 'w' | 'd'>, room: Room, furniture: FurnitureItem[]): Pick<FurnitureItem, 'x' | 'y' | 'rotation'>[] {
  const hung = item.kind === 'wall-cabinet', hood = item.kind === 'cooker-hood'
  if (!hung && !hood && !RUN.includes(item.kind)) return []
  const here = furniture.filter((f) => pointInPolygon([f.x, f.y], room.polygon)).reverse()
  const at = (o: FurnitureItem, along: number) => {
    const [x, y] = add([o.x, o.y], rotate([along, (item.d - o.d) / 2], o.rotation))
    return { x, y, rotation: o.rotation }
  }
  if (hood) return here.filter((o) => o.kind === 'hob').map((o) => at(o, 0))
  const beside = here.filter((o) => (hung ? o.kind === 'wall-cabinet' : RUN.includes(o.kind))).flatMap((o) => [1, -1].map((side) => at(o, (side * (o.w + item.w)) / 2)))
  const above = hung ? here.filter((o) => RUN.includes(o.kind) && !o.elevation && o.h < 1.2).flatMap((o) => [-1, 1, 0].map((side) => at(o, (side * (o.w - item.w)) / 2))) : []
  return [...beside, ...above]
}

export interface PlacedFixture { item: FurnitureItem; room: Room; fits: boolean }

/** Stands a new fixture against a wall of the first room with a spot clear of doors and other pieces. `fits` is false when none has one. */
export function placeFixture(p: Pick<Project, 'walls' | 'openings' | 'stairs' | 'rooms' | 'furniture'>, item: Omit<FurnitureItem, 'x' | 'y' | 'rotation'>, rooms: Room[]): PlacedFixture | undefined {
  const tries = rooms.map((room): PlacedFixture => {
    // Kitchens and laundries keep windows and doorways clear, however tight the room is.
    const clear = (it: FurnitureItem) => (BATHROOM_KINDS as readonly FurnitureKind[]).includes(it.kind) || clearOfOpenings(it, p)
    const arrange = (ok: (it: FurnitureItem) => boolean) => arrangeFurniture({ ...p, rooms: [room] }, [{ item, room: room.name, spots: runSpots(item, room, p.furniture) }], p.furniture, ok)
    const roomy = arrange((it) => clear(it) && reachable(it, room, p.furniture))
    const { items, unplaced } = roomy.unplaced.length ? arrange(clear) : roomy
    return { item: items[0], room, fits: !unplaced.length }
  })
  return tries.find((t) => t.fits) ?? tries[0]
}
