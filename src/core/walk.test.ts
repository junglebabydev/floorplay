import { describe, expect, it } from 'vitest'
import { isOuterDoor, lightField, sunDirection } from './light'
import { dist, pointInPolygon } from './geometry'
import { sampleProject } from './sample'
import { emptyProject, type FurnitureItem, type Opening, type Project, type Vec2, type Wall } from './types'
import { BODY, ceilingY, clearLine, isOutdoor, roomSpot, walkBlocks, walkFree, walkRooms, walkStep } from './walk'

/** Two 4 x 4 m rooms side by side, joined by a door in the shared wall, with a window in the far left wall. */
function twoRooms(door: Partial<Opening> = {}, furniture: FurnitureItem[] = []): Project {
  const wall = (id: string, a: Vec2, b: Vec2): Wall => ({ id, a, b, thickness: 0.1, height: 2.7 })
  return {
    ...emptyProject(),
    walls: [wall('n', [0, 0], [8, 0]), wall('s', [0, 4], [8, 4]), wall('w', [0, 0], [0, 4]), wall('e', [8, 0], [8, 4]), wall('m', [4, 0], [4, 4])],
    openings: [
      { id: 'd', wallId: 'm', kind: 'door', t: 0.5, width: 0.9, height: 2.1, sill: 0, ...door },
      { id: 'win', wallId: 'w', kind: 'window', t: 0.5, width: 2, height: 1.4, sill: 0.8 },
    ],
    rooms: [
      { id: 'l', name: 'Bedroom', polygon: [[0, 0], [4, 0], [4, 4], [0, 4]], floor: 'wood', floorColor: '#aa8866' },
      { id: 'r', name: 'Living', polygon: [[4, 0], [8, 0], [8, 4], [4, 4]], floor: 'wood', floorColor: '#aa8866' },
    ],
    furniture,
  }
}
const box = (x: number, y: number, w = 1, d = 1): FurnitureItem => ({ id: 'f', kind: 'cabinet', name: 'Box', w, d, h: 1, color: '#ffffff', x, y, rotation: 0 })

describe('walking', () => {
  const blocks = walkBlocks(twoRooms())

  it('stops at a wall, however long the step', () => {
    const p = walkStep([2, 1], [30, 0], blocks)
    expect(p[0]).toBeCloseTo(4 - 0.05 - BODY, 2)
    expect(p[1]).toBeCloseTo(1, 2)
  })

  it('slides along a wall it meets at an angle', () => {
    const p = walkStep([3, 1], [1.5, 0.5], blocks)
    expect(p[0]).toBeLessThan(3.75)
    expect(p[1]).toBeGreaterThan(1.4)
  })

  it('goes through a doorway but not through a window', () => {
    expect(walkStep([2, 2], [4, 0], blocks)[0]).toBeCloseTo(6, 1)
    expect(walkStep([2, 2], [-4, 0], blocks)[0]).toBeGreaterThan(0.2)
  })

  it('passes every kind of door, across its whole width', () => {
    for (const kind of ['door', 'double-door', 'sliding-door', 'folding-door', 'opening'] as const) {
      const b = walkBlocks(twoRooms({ kind, width: 1.8 }))
      for (const y of [1.4, 2, 2.6]) expect(walkStep([2, y], [4, 0], b)[0], kind).toBeCloseTo(6, 1)
    }
  })

  it('passes a door that is narrow, low, or has a wall drawn across it', () => {
    expect(walkStep([2, 2], [4, 0], walkBlocks(twoRooms({ width: 0.4 })))[0]).toBeCloseTo(6, 1)
    expect(walkStep([2, 2], [4, 0], walkBlocks(twoRooms({ height: 1.5 })))[0]).toBeCloseTo(6, 1)
    const p = twoRooms()
    p.walls.push({ id: 'x', a: [4.12, 0], b: [4.12, 4], thickness: 0.1, height: 2.7 })
    expect(walkStep([2, 2], [4, 0], walkBlocks(p))[0]).toBeCloseTo(6, 1)
  })

  it('passes a door with furniture right in front of it', () => {
    expect(walkStep([2, 2], [4, 0], walkBlocks(twoRooms({}, [box(4.6, 2), box(3.4, 2)])))[0]).toBeCloseTo(6, 1)
  })

  it('never lets furniture shut you in', () => {
    // A row of cupboards cuts the right room in two, and its second door is on the far side.
    const p = twoRooms({}, [box(6.2, 2, 0.6, 3.9)])
    expect(walkStep([5.3, 2], [2, 0], walkBlocks(p))[0]).toBeCloseTo(7.3, 1)
    // With a way round it, the same cupboards stop you.
    p.furniture = [box(6.2, 1.6, 0.6, 2.6)]
    expect(walkStep([5.3, 1.6], [2, 0], walkBlocks(p))[0]).toBeLessThan(5.8)
  })

  it('walks round furniture, unless it is hidden or lies flat', () => {
    const p = twoRooms({}, [box(2, 1)])
    expect(walkStep([0.8, 1], [1.5, 0], walkBlocks(p))[0]).toBeLessThan(1.5)
    expect(walkStep([0.8, 1], [1.5, 0], walkBlocks(p, false))[0]).toBeCloseTo(2.3, 1)
    p.furniture[0].kind = 'rug'
    expect(walkStep([0.8, 1], [1.5, 0], walkBlocks(p))[0]).toBeCloseTo(2.3, 1)
  })

  it('stays put when wedged, and can always turn back', () => {
    // A gap of 20 cm between the box and the wall.
    const b = walkBlocks(twoRooms({}, [box(2, 0.75)]))
    const stuck = walkStep([0.8, 0.3], [2, -0.2], b)
    expect(stuck[0]).toBeLessThan(1.6)
    expect(walkStep(stuck, [-0.4, 0.3], b)[0]).toBeLessThan(stuck[0] - 0.2)
  })

  it('gets out again when walls turn solid while you stand in one', () => {
    const out = walkStep([4, 1], [0.05, 0], blocks)
    expect(Math.abs(out[0] - 4)).toBeGreaterThan(0.05 + BODY - 0.01)
  })

  it('goes through walls when asked to, but stays near the home', () => {
    const home = { centre: [4, 2] as Vec2, span: 8 }
    expect(walkFree([2, 1], [4, 0], home)).toEqual([6, 1])
    expect(walkFree([2, 1], [500, -500], home)).toEqual([13, -7])
  })

  it('knows what a wall hides', () => {
    expect(clearLine([2, 2], [6, 2], blocks.walls)).toBe(true)
    expect(clearLine([2, 1], [6, 1], blocks.walls)).toBe(false)
  })
})

describe('the sample home', () => {
  const p = sampleProject(), blocks = walkBlocks(p)

  it('begins in the living room and finds a free spot in every room', () => {
    expect(walkRooms(p)[0].name).toBe('Living / Dining')
    for (const r of walkRooms(p)) {
      const { at } = roomSpot(r, blocks)
      expect(pointInPolygon(at, r.polygon), r.name).toBe(true)
      expect(dist(walkStep(at, [0.001, 0], blocks), at), r.name).toBeLessThan(0.01)
    }
  })

  it('leaves the balcony open to the sky', () => {
    expect(p.rooms.filter(isOutdoor).map((r) => r.name).sort()).toEqual(['Balcony', 'Yard'])
    expect(ceilingY(p)).toBe(2.8)
    expect(ceilingY({ ...p, ceilingHeight: 3.5 })).toBe(2.8)
  })
})

describe('light', () => {
  const p = twoRooms(), up: [number, number, number] = [0, 1, 0]

  it('is brighter near the window, and darker in a corner', () => {
    const f = lightField(p)
    expect(f.at([0.8, 0, 2], up)).toBeGreaterThan(f.at([3.4, 0, 0.6], up) * 1.2)
    expect(f.at([6, 0, 2], up)).toBeGreaterThan(f.at([7.9, 0, 0.1], up))
  })

  it('gives an edge buried in the wall the light beside it, not black', () => {
    const f = lightField(p)
    for (const at of [[0, 0, 2], [4, 0, 1], [8, 0, 4]] as [number, number, number][]) expect(f.at(at, up)).toBeGreaterThan(0.2)
  })

  it('is darker under furniture', () => {
    expect(lightField(twoRooms({}, [box(6, 2)])).at([5.45, 0, 2], up)).toBeLessThan(lightField(p).at([5.45, 0, 2], up))
  })

  it('puts the sun where it shines in through the glass', () => {
    const [x, h] = sunDirection(p)
    expect(x).toBeLessThan(-0.5)
    expect(h).toBeGreaterThan(0.3)
  })

  it('tells a front door from a door between rooms', () => {
    expect(isOuterDoor(p, p.walls[4], p.openings[0])).toBe(false)
    expect(isOuterDoor(p, p.walls[2], { ...p.openings[0], wallId: 'w' })).toBe(true)
  })
})
