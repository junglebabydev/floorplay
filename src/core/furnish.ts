// Puts a list of pieces into a home: fittings along the walls first, then the furniture around them.
import { arrangeFurniture, type ArrangeInput, type ArrangeResult } from './arrange'
import { fixtureRooms, isFixture, placeFixture } from './fixtures'
import { pointInPolygon } from './geometry'
import type { FurnitureItem, Project, Room } from './types'

export function furnish(p: Pick<Project, 'walls' | 'openings' | 'stairs' | 'rooms' | 'furniture'>, pieces: Omit<ArrangeInput, 'spots'>[]): ArrangeResult {
  const items: FurnitureItem[] = [], unplaced: string[] = []
  const now = () => [...p.furniture, ...items]
  // One by one, so kitchen pieces line up.
  for (const { item, room } of pieces.filter((x) => isFixture(x.item.kind))) {
    const named = p.rooms.filter((r) => r.name === room)
    const home = { ...p, furniture: now() }
    const placed = placeFixture(home, item, named.length ? named : fixtureRooms(home, item.kind))
    if (placed?.fits) { items.push(placed.item); continue }
    // No room of its kind, or no space along a wall there: treat it like any other piece.
    const other = arrangeFurniture(p, [{ item, room }], now())
    items.push(...other.items)
    unplaced.push(...other.unplaced)
  }
  const add = (list: ArrangeInput[]) => {
    const res = arrangeFurniture(p, list, now())
    items.push(...res.items)
    unplaced.push(...res.unplaced)
  }
  add(pieces.filter((x) => !isFixture(x.item.kind) && x.item.kind !== 'tv'))
  // A TV stands on the console in its room, when there is one without a TV.
  for (const { item, room } of pieces.filter((x) => x.item.kind === 'tv')) {
    const taken = now().filter((f) => f.kind === 'tv')
    const console = now().find((f) => f.kind === 'tv-console' && p.rooms.some((r) => (!room || r.name === room) && pointInPolygon([f.x, f.y], r.polygon))
      && !taken.some((t) => Math.hypot(t.x - f.x, t.y - f.y) < f.w / 2))
    if (console) items.push({ ...item, x: console.x, y: console.y, rotation: console.rotation, elevation: console.h })
    else add([{ item, room }])
  }
  return { items, unplaced }
}

/** An estimated size kept within the room the piece stands in: the floor plan is measured, a size read from a photo is not. */
export function withinRoom<T extends { w: number; d: number }>(size: T, room: Pick<Room, 'polygon'> | undefined): T {
  if (!room || room.polygon.length < 3) return size
  const [xs, ys] = [0, 1].map((k) => room.polygon.map((q) => q[k]))
  // Room outlines run along the middle of the walls.
  const sides = [xs, ys].map((v) => Math.max(0.3, Math.max(...v) - Math.min(...v) - 0.25)).sort((a, b) => a - b)
  const cap = (v: number, max: number) => Math.min(v, Math.floor(max * 100) / 100)
  return size.w >= size.d
    ? { ...size, w: cap(size.w, sides[1]), d: cap(size.d, sides[0]) }
    : { ...size, w: cap(size.w, sides[0]), d: cap(size.d, sides[1]) }
}
