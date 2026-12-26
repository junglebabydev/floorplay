// Bathroom fixtures: their symbols on a floor plan, and which bathroom a new one belongs in.
import { arrangeFurniture } from './arrange'
import { add, convexOverlap, footprint, pointInPolygon, rotate } from './geometry'
import type { FurnitureItem, FurnitureKind, Project, Room, Vec2 } from './types'

export const BATHROOM_KINDS = ['toilet', 'basin', 'shower', 'bathtub'] as const satisfies readonly FurnitureKind[]

export const isFixture = (kind: FurnitureKind): boolean => (BATHROOM_KINDS as readonly FurnitureKind[]).includes(kind)

export interface SymbolLine { pts: Vec2[]; closed: boolean }

const ellipse = (cx: number, cy: number, rx: number, ry: number, seg = 28): SymbolLine =>
  ({ pts: Array.from({ length: seg }, (_, i): Vec2 => { const t = (i / seg) * Math.PI * 2; return [cx + Math.cos(t) * rx, cy + Math.sin(t) * ry] }), closed: true })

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
  } else return []
  return lines.map((l) => ({ ...l, pts: l.pts.map((q) => add(rotate(q, f.rotation), [f.x, f.y])) }))
}

const BATHROOM = /bath|\bw\.?c\b|toilet|powder|shower|en-?suite|washroom|restroom/i

/** Rooms to try for a new fixture, best first: only the picked room, else the bathroom being fitted out, then bathrooms without one. */
export function fixtureRooms(p: Pick<Project, 'rooms' | 'furniture'>, kind: FurnitureKind, picked?: { roomId?: string; itemId?: string }): Room[] {
  const rooms = p.rooms.filter((r) => r.polygon.length >= 3)
  const chosen = rooms.find((r) => r.id === picked?.roomId)
  if (chosen) return [chosen]
  const has = (r: Room) => p.furniture.some((f) => f.kind === kind && pointInPolygon([f.x, f.y], r.polygon))
  const last = p.furniture.find((f) => f.id === picked?.itemId && isFixture(f.kind))
  const current = last && rooms.find((r) => pointInPolygon([last.x, last.y], r.polygon))
  const all = [...(current ? [current] : []), ...rooms.filter((r) => r !== current && BATHROOM.test(r.name))]
  return [...all.filter((r) => !has(r)), ...all.filter(has)]
}

/** Floor a person needs in front of a fixture to use it. */
const STANDING = 0.5
const standing = (f: FurnitureItem): Vec2[] => {
  const [x, y] = add([f.x, f.y], rotate([0, (f.d + STANDING) / 2], f.rotation))
  return footprint({ x, y, w: f.w, d: STANDING, rotation: f.rotation })
}

/** True when a new fixture can be reached and does not stand in front of another one. Standing space may be shared. */
function reachable(it: FurnitureItem, room: Room, others: FurnitureItem[]): boolean {
  const space = standing(it), own = footprint(it)
  return space.every((c) => pointInPolygon(c, room.polygon)) && !others.some((o) => o.kind !== 'rug' && !o.elevation
    && (convexOverlap(space, footprint(o), 0.01) || (isFixture(o.kind) && convexOverlap(own, standing(o), 0.01))))
}

export interface PlacedFixture { item: FurnitureItem; room: Room; fits: boolean }

/** Stands a new fixture against a wall of the first room with a spot clear of doors and other pieces. `fits` is false when none has one. */
export function placeFixture(p: Pick<Project, 'walls' | 'openings' | 'stairs' | 'rooms' | 'furniture'>, item: Omit<FurnitureItem, 'x' | 'y' | 'rotation'>, rooms: Room[]): PlacedFixture | undefined {
  const tries = rooms.map((room): PlacedFixture => {
    const arrange = (ok?: (it: FurnitureItem) => boolean) => arrangeFurniture({ ...p, rooms: [room] }, [{ item, room: room.name }], p.furniture, ok)
    const roomy = arrange((it) => reachable(it, room, p.furniture))
    const { items, unplaced } = roomy.unplaced.length ? arrange() : roomy
    return { item: items[0], room, fits: !unplaced.length }
  })
  return tries.find((t) => t.fits) ?? tries[0]
}
