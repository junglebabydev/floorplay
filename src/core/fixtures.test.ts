import { describe, expect, it } from 'vitest'
import { FURNITURE_KINDS } from './catalog'
import { BATHROOM_KINDS, fixtureRooms, fixtureSymbol, placeFixture } from './fixtures'
import { findClashes, footprint, pointInPolygon, rotate } from './geometry'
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
    for (const kind of BATHROOM_KINDS) for (const rotation of [0, 90, 215]) {
      const f = { ...piece(kind), x: 3, y: 2, rotation }
      const lines = fixtureSymbol(f)
      expect(lines.length).toBeGreaterThan(1)
      const outer = footprint({ ...f, w: f.w + 0.001, d: f.d + 0.001 })
      for (const l of lines) for (const q of l.pts) expect(pointInPolygon(q, outer)).toBe(true)
    }
    expect(fixtureSymbol({ ...piece('sofa'), x: 0, y: 0, rotation: 0 })).toEqual([])
  })
})
