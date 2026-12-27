import { describe, expect, it } from 'vitest'
import { FURNITURE_KIND_LIST, FURNITURE_KINDS } from './catalog'
import { drawnAsSymbol, fixtureRooms, fixtureSymbol, placeFixture } from './fixtures'
import { convexOverlap, findClashes, footprint, pointInPolygon, rotate } from './geometry'
import { sampleProject } from './sample'
import type { FurnitureItem, FurnitureKind, Project, Room, Vec2, Wall } from './types'

const piece = (kind: FurnitureKind, id: string = kind) => { const { label, w, d, h, color } = FURNITURE_KINDS[kind]; return { id, kind, name: label, w, d, h, color } }

/** Two 2.4 x 2 m bathrooms side by side with walls of the given thickness, each with a door at the bottom. */
function twoBaths(thickness = 0.15): Project {
  const wall = (id: string, a: Vec2, b: Vec2): Wall => ({ id, a, b, thickness, height: 2.7 })
  const room = (id: string, name: string, x: number): Room => ({ id, name, polygon: [[x, 0], [x + 2.4, 0], [x + 2.4, 2], [x, 2]], floor: 'tile', floorColor: '#ccc' })
  return {
    ...sampleProject(), furniture: [], stairs: [],
    walls: [wall('n', [0, 0], [4.8, 0]), wall('s1', [0, 2], [2.4, 2]), wall('s2', [2.4, 2], [4.8, 2]), wall('w', [0, 0], [0, 2]), wall('m', [2.4, 0], [2.4, 2]), wall('e', [4.8, 0], [4.8, 2])],
    openings: ['s1', 's2'].map((wallId) => ({ id: `d-${wallId}`, wallId, kind: 'door' as const, t: 0.8, width: 0.7, height: 2.1, sill: 0, flip: true })),
    rooms: [room('b1', 'Bath 1', 0), room('b2', 'Bath 2', 2.4)],
  }
}

describe('bathroom fixtures', () => {
  it('fits a toilet, basin and shower in a small bathroom without clashes, also with thick walls', () => {
    for (const thickness of [0.1, 0.15, 0.25, 0.3]) {
      const p = twoBaths(thickness)
      for (const kind of ['shower', 'toilet', 'basin'] as const) {
        const { item, fits } = placeFixture(p, piece(kind), [p.rooms[0]])!
        expect(fits, `${kind} with ${thickness} m walls`).toBe(true)
        expect(footprint(item).every((c) => pointInPolygon(c, p.rooms[0].polygon))).toBe(true)
        p.furniture.push(item)
      }
      expect(findClashes(p)).toEqual([])
    }
  })

  it('says so when there is no clear spot', () => {
    const p = twoBaths()
    expect(placeFixture(p, { ...piece('bathtub'), w: 3 }, [p.rooms[0]])!.fits).toBe(false)
  })

  it('skips a bathroom that is too small, unless it was picked', () => {
    const p = twoBaths()
    p.furniture = [{ ...piece('cabinet'), w: 2.1, d: 1.2, x: 1.2, y: 0.8, rotation: 0 }]
    expect(placeFixture(p, piece('bathtub'), fixtureRooms(p, 'bathtub'))).toMatchObject({ room: { id: 'b2' }, fits: true })
    expect(placeFixture(p, piece('bathtub'), fixtureRooms(p, 'bathtub', { roomId: 'b1' }))).toMatchObject({ room: { id: 'b1' }, fits: false })
  })

  it('does not put a fixture where you cannot stand in front of it', () => {
    const p = twoBaths()
    p.furniture = [{ ...piece('bathtub'), x: 1, y: 0.46, rotation: 0 }]
    const { item } = placeFixture(p, piece('toilet'), [p.rooms[0]])!
    const front = rotate([0, item.d / 2 + 0.45], item.rotation)
    const at: Vec2 = [item.x + front[0], item.y + front[1]]
    expect(pointInPolygon(at, p.rooms[0].polygon)).toBe(true)
    expect(pointInPolygon(at, footprint(p.furniture[0]))).toBe(false)
  })

  it('fits out one bathroom at a time', () => {
    const p = twoBaths()
    const at = (kind: FurnitureKind, id: string, x: number): FurnitureItem => ({ ...piece(kind, id), x, y: 1, rotation: 0 })
    expect(fixtureRooms(p, 'toilet')[0].id).toBe('b1')
    p.furniture = [at('toilet', 't2', 3.6)]
    // The toilet in Bath 2 is selected, so its basin goes there too; a second toilet goes to Bath 1.
    expect(fixtureRooms(p, 'basin', { itemId: 't2' })[0].id).toBe('b2')
    expect(fixtureRooms(p, 'toilet', { itemId: 't2' })[0].id).toBe('b1')
    expect(fixtureRooms(p, 'toilet', { roomId: 'b2' })[0].id).toBe('b2')
    expect(fixtureRooms({ ...p, rooms: [{ ...p.rooms[0], name: 'Study' }] }, 'toilet')).toEqual([])
  })

  it('draws symbols that stay inside the footprint at any angle', () => {
    for (const kind of FURNITURE_KIND_LIST.filter((k) => drawnAsSymbol(k) && k !== 'wall-cabinet')) for (const rotation of [0, 90, 215]) {
      const f = { ...piece(kind), x: 3, y: 2, rotation }
      const lines = fixtureSymbol(f)
      expect(lines.length).toBeGreaterThan(0)
      const outer = footprint({ ...f, w: f.w + 0.001, d: f.d + 0.001 })
      for (const l of lines) for (const q of l.pts) expect(pointInPolygon(q, outer)).toBe(true)
    }
    expect(fixtureSymbol({ ...piece('sofa'), x: 0, y: 0, rotation: 0 })).toEqual([])
  })
})

/** A 4 x 3 m kitchen with a window at the top and a door at the bottom, next to a small yard. */
function kitchen(): Project {
  const wall = (id: string, a: Vec2, b: Vec2): Wall => ({ id, a, b, thickness: 0.15, height: 2.7 })
  return {
    ...sampleProject(), furniture: [], stairs: [],
    walls: [wall('n', [0, 0], [4, 0]), wall('s', [0, 3], [4, 3]), wall('w', [0, 0], [0, 3]), wall('e', [4, 0], [4, 3]), wall('yn', [4, 0], [6, 0]), wall('ys', [4, 3], [6, 3]), wall('ye', [6, 0], [6, 3])],
    openings: [
      { id: 'win', wallId: 'n', kind: 'window', t: 0.6, width: 1, height: 1.2, sill: 1 },
      { id: 'door', wallId: 's', kind: 'opening', t: 0.5, width: 0.9, height: 2.1, sill: 0 },
    ],
    rooms: [
      { id: 'k', name: 'Kitchen', polygon: [[0, 0], [4, 0], [4, 3], [0, 3]], floor: 'tile', floorColor: '#ccc' },
      { id: 'y', name: 'Yard', polygon: [[4, 0], [6, 0], [6, 3], [4, 3]], floor: 'tile', floorColor: '#ccc' },
    ],
  }
}
const put = (p: Project, kind: FurnitureKind, n = 0) => {
  const placed = placeFixture(p, { ...piece(kind, `${kind}${n}`), elevation: FURNITURE_KINDS[kind].elevation }, fixtureRooms(p, kind, { itemId: p.furniture.at(-1)?.id }))!
  p.furniture.push(placed.item)
  return placed
}

describe('kitchen and laundry pieces', () => {
  it('lines base pieces up side by side with their backs in line', () => {
    const p = kitchen()
    for (const k of ['fridge', 'kitchen-counter', 'kitchen-sink', 'hob'] as const) expect(put(p, k)).toMatchObject({ fits: true, room: { id: 'k' } })
    expect(findClashes(p)).toEqual([])
    const [a, b] = p.furniture
    expect(b.rotation).toBe(a.rotation)
    const back = (f: FurnitureItem) => { const q = rotate([0, -f.d / 2], f.rotation); return rotate([f.x + q[0], f.y + q[1]], -f.rotation) }
    expect(back(b)[1]).toBeCloseTo(back(a)[1], 1)
    expect(Math.abs(back(b)[0] - back(a)[0])).toBeCloseTo((a.w + b.w) / 2, 1)
  })

  it('hangs wall cabinets above the counter, never over a window or through a fridge', () => {
    const p = kitchen()
    for (const k of ['fridge', 'kitchen-counter', 'kitchen-sink'] as const) put(p, k)
    const cab = put(p, 'wall-cabinet')
    expect(cab.fits).toBe(true)
    expect(p.furniture.slice(1, 3).some((f) => pointInPolygon([cab.item.x, cab.item.y], footprint(f)))).toBe(true)
    for (let i = 1; i < 4; i++) put(p, 'wall-cabinet', i)
    for (const c of p.furniture.filter((f) => f.kind === 'wall-cabinet')) {
      expect(c.elevation).toBeGreaterThan(1)
      expect(c.y < 0.6 && c.x + c.w / 2 > 1.92 && c.x - c.w / 2 < 2.88, 'over the window').toBe(false)
      expect(convexOverlap(footprint(c), footprint(p.furniture[0]))).toBe(false)
    }
  })

  it('keeps an open doorway clear', () => {
    const p = kitchen()
    for (let i = 0; i < 8; i++) put(p, 'kitchen-counter', i)
    const way: Vec2[] = [[1.6, 2.5], [2.4, 2.5], [2.4, 2.9], [1.6, 2.9]]
    for (const f of p.furniture.filter((x) => pointInPolygon([x.x, x.y], p.rooms[0].polygon))) if (f.rotation || f.y > 2) expect(convexOverlap(footprint(f), way), f.id).toBe(false)
  })

  it('leaves room to walk on both sides of an island', () => {
    const p = kitchen()
    p.rooms[0].polygon = [[0, 0], [4, 0], [4, 3], [0, 3]]
    const { item, fits } = put(p, 'kitchen-island')
    expect(fits).toBe(true)
    expect(Math.min(item.y, 3 - item.y) - (item.rotation % 180 ? item.w : item.d) / 2).toBeGreaterThan(0.6)
  })

  it('puts the washer and dryer in the yard, side by side', () => {
    const p = kitchen()
    put(p, 'hob')
    expect(put(p, 'washing-machine').room.id).toBe('y')
    expect(put(p, 'dryer').room.id).toBe('y')
    const [, w, d] = p.furniture
    expect(Math.hypot(w.x - d.x, w.y - d.y)).toBeCloseTo(0.6, 1)
  })

  it('keeps adding counters to the kitchen being fitted out', () => {
    const p = kitchen()
    p.rooms.push({ ...p.rooms[1], id: 'k2', name: 'Wet kitchen' })
    put(p, 'kitchen-counter')
    expect(fixtureRooms(p, 'kitchen-counter', { itemId: 'kitchen-counter0' })[0].id).toBe('k')
  })
})
