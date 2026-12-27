import { describe, expect, it } from 'vitest'
import { convexOverlap, doorSwingZone, findClashes, footprint, openingSpan, pointInPolygon, rotate, wallFootprint } from './geometry'
import { onNearestWall, PIPE_REACH } from './kitchen'
import { RoomSpace, WALKWAY } from './roomspace'
import { joinsOf } from './runs'
import { sampleProject } from './sample'
import { guessUse, layoutText, ROOM_USES, roomsToFurnish, suggestLayouts, type Layout, type RoomUse } from './suggest'
import type { FurnitureItem, Opening, Project, Room, Vec2, Wall } from './types'

type Home = Pick<Project, 'walls' | 'openings' | 'rooms' | 'furniture'>
const USES = Object.keys(ROOM_USES) as RoomUse[]
const named = (name: string, polygon: Vec2[] = [[0, 0], [4, 0], [4, 4], [0, 4]]): Room => ({ id: name, name, polygon, floor: 'plain', floorColor: '#ffffff' })

/** A room of its own, turned by any angle, with a door on the left end of the first wall and a window opposite. */
function box(w: number, d: number, name = 'Bedroom', deg = 0, openings?: Opening[]): Home {
  const c = ([[0, 0], [w, 0], [w, d], [0, d]] as Vec2[]).map((q) => rotate(q, deg))
  const walls: Wall[] = c.map((a, i) => ({ id: `w${i}`, a, b: c[(i + 1) % 4], thickness: 0.15, height: 2.7 }))
  return {
    walls, rooms: [named(name, c)], furniture: [],
    openings: openings ?? [
      { id: 'door', wallId: 'w0', kind: 'door', t: 0.6 / w, width: 0.85, height: 2.1, sill: 0, flip: true },
      { id: 'window', wallId: 'w2', kind: 'window', t: 0.5, width: Math.min(1.5, w - 0.6), height: 1.2, sill: 0.9 },
    ],
  }
}

/** Can a disc as wide as the promised path get from every door to every other one? Worked out on its own coarse grid, apart from the planner's. */
function doorsJoin(home: Home, room: Room, items: FurnitureItem[], width: number): boolean {
  const step = 0.1, half = width / 2 - 0.03
  const shapes = [...items.filter((i) => i.kind !== 'rug' && !i.elevation).map(footprint), ...home.walls.flatMap((w) => {
    const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), holes = home.openings.filter((o) => o.wallId === w.id && o.kind !== 'window').map((o) => openingSpan(w, o)).sort((a, b) => a[0] - b[0])
    const cuts = [0, ...holes.flat(), L]
    return Array.from({ length: cuts.length / 2 }, (_, i) => wallFootprint(w, cuts[i * 2], cuts[i * 2 + 1]))
  })]
  const disc = (x: number, y: number): Vec2[] => Array.from({ length: 12 }, (_, i) => [x + half * Math.cos(i * Math.PI / 6), y + half * Math.sin(i * Math.PI / 6)])
  const xs = room.polygon.map((q) => q[0]), ys = room.polygon.map((q) => q[1]), free = new Map<string, Vec2>()
  for (let i = 0; Math.min(...xs) + i * step < Math.max(...xs); i++) for (let j = 0; Math.min(...ys) + j * step < Math.max(...ys); j++) {
    const q: Vec2 = [Math.min(...xs) + i * step, Math.min(...ys) + j * step]
    if (pointInPolygon(q, room.polygon) && !shapes.some((s) => convexOverlap(disc(...q), s, 0))) free.set(`${i},${j}`, q)
  }
  const doors = home.openings.filter((o) => o.kind !== 'window').flatMap((o) => {
    const w = home.walls.find((x) => x.id === o.wallId)!, strip = wallFootprint({ ...w, thickness: w.thickness + 1.4 }, ...openingSpan(w, o))
    const cells = [...free].filter(([, q]) => pointInPolygon(q, strip)).map(([k]) => k)
    return cells.length ? [cells] : []
  })
  if (doors.length < 2) return true
  const seen = new Set(doors[0]), todo = [...doors[0]]
  while (todo.length) {
    const [i, j] = todo.pop()!.split(',').map(Number)
    for (const k of [`${i + 1},${j}`, `${i - 1},${j}`, `${i},${j + 1}`, `${i},${j - 1}`]) if (free.has(k) && !seen.has(k)) { seen.add(k); todo.push(k) }
  }
  return doors.every((d) => d.some((k) => seen.has(k)))
}

function check(home: Home, room: Room, l: Layout) {
  expect(findClashes({ ...home, furniture: l.items })).toEqual([])
  expect(l.walkway).toBeGreaterThanOrEqual(WALKWAY)
  for (const i of l.items) {
    expect(footprint(i).every((c) => pointInPolygon(c, room.polygon))).toBe(true)
    for (const o of home.openings) {
      const w = home.walls.find((x) => x.id === o.wallId)!
      // Doorways are clear on both sides, tall pieces are not in front of windows.
      if (o.kind !== 'window') expect(convexOverlap(footprint(i), wallFootprint({ ...w, thickness: w.thickness + 1.3 }, ...openingSpan(w, o)), 0.02)).toBe(false)
      else if ((i.elevation ?? 0) + i.h > o.sill + 0.5) expect(convexOverlap(footprint(i), wallFootprint({ ...w, thickness: w.thickness + 0.5 }, ...openingSpan(w, o)), 0.02)).toBe(false)
      const swing = doorSwingZone(w, o)
      if (swing) expect(convexOverlap(footprint(i), swing, 0.02)).toBe(false)
    }
  }
  expect(doorsJoin(home, room, l.items, l.walkway)).toBe(true)
}

describe('suggested layouts', () => {
  const sample: Project = { ...sampleProject(), furniture: [] }

  it('furnishes every room of the sample home, clear of doors and with room to walk', () => {
    const rooms = roomsToFurnish(sample).empty.filter((r) => r.use)
    expect(rooms.map((r) => r.room.name)).toEqual(['Living / Dining', 'Kitchen', 'Bedroom 2', 'Bedroom 3', 'Master Bedroom', 'Study'])
    for (const { room, use } of rooms) {
      const layouts = suggestLayouts(sample, room, use!)
      expect(layouts.length).toBeGreaterThanOrEqual(2)
      for (const l of layouts) check(sample, room, l)
    }
  }, 60000)

  it('keeps its promises in rooms of all sizes, for every use, also turned', () => {
    for (const [w, d, deg] of [[2.2, 2.4, 0], [2.6, 3, 0], [3, 3.2, 90], [3.4, 4, 30], [5, 4, 0], [7, 4.5, 17]] as const)
      for (const use of USES) {
        const home = box(w, d, 'Room', deg)
        for (const l of suggestLayouts(home, home.rooms[0], use)) check(home, home.rooms[0], l)
      }
  }, 60000)

  it('keeps a path between two doors', () => {
    const home = box(4, 3.4, 'Bedroom', 0, [
      { id: 'a', wallId: 'w3', kind: 'door', t: 0.5, width: 0.8, height: 2.1, sill: 0 },
      { id: 'b', wallId: 'w1', kind: 'opening', t: 0.5, width: 0.9, height: 2.1, sill: 0 },
    ])
    const layouts = suggestLayouts(home, home.rooms[0], 'bedroom')
    expect(layouts.length).toBeGreaterThan(0)
    for (const l of layouts) check(home, home.rooms[0], l)
  })

  it('works from pieces already in the room, and does not put anything on them', () => {
    const home = box(5, 5)
    home.furniture = [{ id: 'mine', kind: 'kitchen-counter', name: 'Counter', w: 2, d: 0.6, h: 0.9, color: '#fff', x: 1.2, y: 4.6, rotation: 180 }]
    for (const l of suggestLayouts(home, home.rooms[0], 'bedroom')) expect(findClashes({ ...home, furniture: [...home.furniture, ...l.items] })).toEqual([])
  })

  it('suggests nothing rather than something that does not fit', () => {
    const tiny = box(1.5, 1.6)
    expect(suggestLayouts(tiny, tiny.rooms[0], 'bedroom')).toEqual([])
    const small = box(2.6, 3)
    expect(suggestLayouts(small, small.rooms[0], 'dining').every((l) => l.title !== 'Table for eight')).toBe(true)
  })

  it('offers layouts that differ', () => {
    const home = box(4.5, 4)
    const layouts = suggestLayouts(home, home.rooms[0], 'bedroom')
    expect(layouts).toHaveLength(3)
    expect(new Set(layouts.map((l) => l.title)).size).toBe(3)
    expect(new Set(layouts.flatMap((l) => l.items.map((i) => i.id))).size).toBe(layouts.flatMap((l) => l.items).length)
  })

  it('works in a room with no walls or doors drawn', () => {
    const home: Home = { walls: [], openings: [], furniture: [], rooms: [named('Bedroom')] }
    expect(suggestLayouts(home, home.rooms[0], 'bedroom')).toEqual([])
  })

  it('measures the narrowest path', () => {
    const home = box(4, 4), space = new RoomSpace(home, home.rooms[0])
    expect(space.walkway([])).toBe(1)
    const block = (x: number, w: number) => ({ item: { id: 'x', kind: 'other' as const, name: 'x', w, d: 0.4, h: 1, color: '#fff', x, y: 2, rotation: 0 }, clear: [], use: { from: [[[0.2, 3], [3.8, 3], [3.8, 3.8], [0.2, 3.8]] as Vec2[]], min: 1 } })
    // From wall to wall there is no way past; leaving 80 cm at one side there is.
    expect(space.walkway([block(2, 3.8)])).toBe(0)
    expect(space.walkway([block(1.55, 2.95)])).toBeGreaterThanOrEqual(0.7)
    expect(space.walkway([block(1.55, 2.95)])).toBeLessThanOrEqual(0.9)
  })
})

describe('suggested kitchens', () => {
  const near = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1])

  it('always has a sink, a hob and a fridge, with worktop beside the hob', () => {
    for (const [w, d, deg] of [[1.8, 3, 0], [2.4, 2.4, 0], [3, 3, 30], [3.8, 4.2, 90], [6, 5, 0]] as const) {
      const home = box(w, d, 'Kitchen', deg), layouts = suggestLayouts(home, home.rooms[0], 'kitchen')
      expect(layouts.length).toBeGreaterThanOrEqual(2)
      for (const l of layouts) {
        check(home, home.rooms[0], l)
        for (const k of ['kitchen-sink', 'hob', 'fridge']) expect(l.items.filter((i) => i.kind === k)).toHaveLength(1)
        const hob = l.items.find((i) => i.kind === 'hob')!, joins = joinsOf(hob, l.items)!
        expect(joins.left && joins.right).toBe(true)
      }
    }
  })

  it('hangs cabinets over the worktop, never over the hob or a window', () => {
    const home = box(3.8, 4.2, 'Kitchen')
    for (const l of suggestLayouts(home, home.rooms[0], 'kitchen')) {
      const low = l.items.filter((i) => !i.elevation && i.kind !== 'fridge')
      for (const c of l.items.filter((i) => i.kind === 'wall-cabinet')) {
        expect(c.elevation).toBeGreaterThan(1.3)
        expect(low.some((i) => i.kind !== 'hob' && convexOverlap(footprint(c), footprint(i), 0.05))).toBe(true)
        expect(low.some((i) => i.kind === 'hob' && convexOverlap(footprint(c), footprint(i), 0.02))).toBe(false)
        expect(convexOverlap(footprint(c), wallFootprint({ ...home.walls[2], thickness: 0.6 }, ...openingSpan(home.walls[2], home.openings[1])), 0.02)).toBe(false)
      }
    }
  })

  it('keeps the sink at the water pipe', () => {
    const home = box(3.8, 4.2, 'Kitchen'), space = new RoomSpace(home, home.rooms[0])
    const pipe = onNearestWall(space, [0.4, 2.5])!
    expect(pipe[0]).toBeCloseTo(0.075, 2)
    const layouts = suggestLayouts(home, home.rooms[0], 'kitchen', pipe)
    expect(layouts.length).toBeGreaterThan(0)
    for (const l of layouts) { const s = l.items.find((i) => i.kind === 'kitchen-sink')!; expect(near([s.x - 0.3, s.y], pipe)).toBeLessThanOrEqual(PIPE_REACH + 0.05) }
  })

  it('counts a kitchen with kitchen pieces as furnished', () => {
    const home = box(3.8, 4.2, 'Kitchen'), [l] = suggestLayouts(home, home.rooms[0], 'kitchen')
    expect(roomsToFurnish(home).empty[0].use).toBe('kitchen')
    expect(roomsToFurnish({ ...home, furniture: l.items }).furnished).toHaveLength(1)
    expect(layoutText(l.items)).toMatch(/m of worktop, sink, hob and oven, fridge/)
  })
})

describe('joined kitchen pieces', () => {
  const at = (id: string, x: number, y: number, rotation = 0, extra: Partial<FurnitureItem> = {}): FurnitureItem => ({ id, kind: 'kitchen-counter', name: id, w: 1, d: 0.6, h: 0.9, color: '#fff', x, y, rotation, ...extra })

  it('joins neighbours in a row, and lets go when one moves away', () => {
    const a = at('a', 0, 0), b = at('b', 1, 0)
    expect(joinsOf(a, [a, b])).toMatchObject({ left: false, right: true })
    expect(joinsOf(b, [a, b])).toMatchObject({ left: true, right: false })
    expect(joinsOf(a, [a, { ...b, x: 1.1 }])).toMatchObject({ left: false, right: false })
    expect(joinsOf(a, [a, { ...b, h: 0.7 }])).toMatchObject({ left: false, right: false })
  })

  it('turns a corner: one worktop, and no doors behind the other run', () => {
    // A row along the top, and one down the left side that stands against its front.
    const a = at('a', 0, 0), b = at('b', -0.2, 0.8, 270)
    const ja = joinsOf(a, [a, b])!, jb = joinsOf(b, [a, b])!
    expect(ja.covered![0]).toBeCloseTo(-0.5)
    expect(ja.covered![1]).toBeCloseTo(0.1)
    expect(jb.left !== jb.right).toBe(true)
  })

  it('puts tiles up to the cabinets that hang above, and leaves other furniture alone', () => {
    const a = at('a', 0, 0), c = at('c', 0, -0.125, 0, { kind: 'wall-cabinet', d: 0.35, h: 0.7, elevation: 1.45 })
    expect(joinsOf(a, [a, c])!.hangs).toBe(1.45)
    expect(joinsOf({ ...a, kind: 'sofa' }, [a, c])).toBeUndefined()
  })
})

describe('which rooms', () => {
  it('reads what a room is for from its name', () => {
    const use = (n: string) => guessUse(named(n))
    expect(['Living / Dining', 'Living', 'Dining', 'Bedroom 2', 'Master Bedroom', 'Kids room', 'Nursery', 'Study', 'BR 3', 'Wet kitchen'].map(use)).toEqual(['living-dining', 'living', 'dining', 'bedroom', 'bedroom', 'kids', 'baby', 'study', 'bedroom', 'kitchen'])
    expect(['Pantry', 'Master Bath', 'WC', 'Balcony', 'Household shelter', 'Hallway', 'Walk-in wardrobe', 'Room 7'].map(use)).toEqual(Array(8).fill(null))
  })

  it('leaves furnished rooms alone, whatever they have', () => {
    const p = sampleProject(), { empty, furnished } = roomsToFurnish(p)
    expect(furnished.map((r) => r.name)).toContain('Study')
    expect(empty.map((r) => r.room.name)).toContain('Kitchen')
    expect(empty.some((r) => furnished.includes(r.room))).toBe(false)
  })

  it('lists what is in a layout', () => {
    const it = (kind: FurnitureItem['kind'], name: string, w: number): FurnitureItem => ({ id: name + w, kind, name, w, d: 1, h: 1, color: '#fff', x: 0, y: 0, rotation: 0 })
    expect(layoutText([it('nightstand', 'Nightstand', 0.4), it('bed', 'Double bed', 1.6), it('nightstand', 'Nightstand', 0.41), it('rug', 'Rug', 3)])).toBe('Double bed, 2 nightstands and rug')
  })
})
