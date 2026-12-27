import { describe, expect, it } from 'vitest'
import { FURNITURE_KINDS } from './catalog'
import { findClashes, footprint, wallLength } from './geometry'
import { copyItems, copySpot, groupOf, inBox, isGroup, moveItems, setGroup, snapMove, turnItems } from './move'
import { besideHome, copyRoom, liftRoom, placeRoom, snapRoom } from './moveroom'
import { sampleProject } from './sample'
import { settleTVs } from './stack'
import { emptyProject, type FurnitureItem, type FurnitureKind, type Project, type Vec2, type Wall } from './types'

const wall = (id: string, a: Vec2, b: Vec2): Wall => ({ id, a, b, thickness: 0.2, height: 2.7 })
const piece = (id: string, kind: FurnitureKind, x: number, y: number, more: Partial<FurnitureItem> = {}): FurnitureItem => ({ ...FURNITURE_KINDS[kind], id, kind, name: id, w: 1, d: 0.6, h: 0.8, x, y, rotation: 0, ...more })

/** Two rooms of 4 by 3 side by side, with a door in the wall between them and a window in the wall at the top. */
const home = (): Project => ({
  ...emptyProject(),
  walls: [wall('top', [0, 0], [8, 0]), wall('bottom', [0, 3], [8, 3]), wall('left', [0, 0], [0, 3]), wall('mid', [4, 0], [4, 3]), wall('right', [8, 0], [8, 3])],
  openings: [
    { id: 'door', wallId: 'mid', kind: 'door', t: 0.8, width: 0.8, height: 2.1, sill: 0 },
    { id: 'window', wallId: 'top', kind: 'window', t: 0.75, width: 1.2, height: 1.3, sill: 0.9 },
  ],
  rooms: [
    { id: 'A', name: 'A', polygon: [[0, 0], [4, 0], [4, 3], [0, 3]], floor: 'wood', floorColor: '#ccaa88' },
    { id: 'B', name: 'B', polygon: [[4, 0], [8, 0], [8, 3], [4, 3]], floor: 'wood', floorColor: '#ccaa88' },
  ],
  furniture: [piece('sofa', 'sofa', 2, 1), piece('table', 'coffee-table', 2, 2.2), piece('bed', 'bed', 6, 1.5)],
})

describe('snapping while moving', () => {
  const p = home(), [sofa, table] = p.furniture

  it('meets a wall that comes close, without going into it', () => {
    const { by, guides } = snapMove(p, [sofa], [0, -0.56], 0.08)
    expect(sofa.y + by[1] - 0.3).toBeCloseTo(0.1)
    expect(guides).toHaveLength(2)
    const corner = snapMove(p, [sofa], [-1.45, -0.64], 0.08).by
    expect([sofa.x + corner[0], sofa.y + corner[1]]).toEqual([expect.closeTo(0.6), expect.closeTo(0.4)])
    expect(findClashes(moveItems(p, [sofa], corner))).toEqual([])
  })

  it('meets another piece, or lines up with it', () => {
    expect(table.y + snapMove(p, [table], [0.3, -0.63], 0.08).by[1] - 0.3).toBeCloseTo(1.3)
    // Middles in line.
    expect(table.x + snapMove(p, [table], [0.03, -0.3], 0.08).by[0]).toBeCloseTo(2)
  })

  it('leaves the move alone where nothing is near', () => {
    expect(snapMove(p, [table], [0.3, -0.3], 0.08)).toEqual({ by: [0.3, -0.3], guides: [] })
  })

  it('works in a room that stands at an angle', () => {
    const slope: Project = { ...home(), walls: [wall('s', [0, 0], [4, 4])], furniture: [piece('x', 'sofa', 1, 3, { rotation: 45 })] }
    const { by } = snapMove(slope, slope.furniture, [0.68, -0.68], 0.08)
    // The wall face is 10 cm from its line, and the back of the piece 30 cm from its middle.
    const [x, y] = [1 + by[0], 3 + by[1]]
    expect(Math.abs(x - y) / Math.SQRT2).toBeCloseTo(0.4)
  })

  it('does not stop a TV or a wall cabinet at things below it, or a sofa at a rug', () => {
    const high = { ...p, furniture: [table, piece('up', 'wall-cabinet', 2, 1, { elevation: 1.5 })] }
    expect(snapMove(high, [high.furniture[1]], [0.3, 0.56], 0.05).by).toEqual([0.3, 0.56])
    const rug = { ...p, furniture: [sofa, piece('rug', 'rug', 2, 2.2)] }
    expect(snapMove(rug, [sofa], [0.3, 0.56], 0.05).by).toEqual([0.3, 0.56])
  })

  it('meets walls with the outside of several pieces, and keeps them together', () => {
    const { by } = snapMove(p, [table, sofa], [0, -0.56], 0.08)
    const out = moveItems(p, [table, sofa], by).furniture
    expect(out[0].y - 0.3).toBeCloseTo(0.1)
    expect(out[1].y - out[0].y).toBeCloseTo(1.2)
  })
})

describe('several pieces', () => {
  it('turns them around their shared middle, and back', () => {
    const p = home(), ids = ['sofa', 'table'], once = turnItems(p, ids, 90)
    expect(once.furniture[0]).toMatchObject({ x: 2.6, y: 1.6, rotation: 90 })
    expect(once.furniture[1]).toMatchObject({ x: 1.4, y: 1.6, rotation: 90 })
    expect(once.furniture[2]).toBe(p.furniture[2])
    expect(turnItems(turnItems(turnItems(once, ids, 90), ids, 90), ids, 90).furniture).toEqual(p.furniture)
  })

  it('picks a group as one, and gives a copy a group of its own', () => {
    const p = setGroup(home(), ['sofa', 'table'], 'g')
    expect(groupOf(p.furniture, 'sofa')).toEqual(['sofa', 'table'])
    expect(groupOf(p.furniture, 'bed')).toEqual(['bed'])
    expect(isGroup(p.furniture, ['sofa', 'table'])).toBe(true)
    expect(isGroup(p.furniture, ['sofa', 'bed'])).toBe(false)
    const [a, b] = copyItems(p.furniture.slice(0, 2))
    expect(a.group).toBe(b.group)
    expect(a.group).not.toBe('g')
    expect(copyItems([p.furniture[0]])[0].group).toBeUndefined()
  })

  it('puts a copy next to the original where it fits, in the same room', () => {
    const p = home()
    const by = copySpot(p, [p.furniture[0]])
    expect(by).toEqual([1, 0])
    // No space beside it, so it goes in front.
    const wide = { ...p, furniture: [piece('w', 'sofa', 2, 0.5, { w: 3 })] }
    expect(copySpot(wide, wide.furniture)).toEqual([0, 0.6])
  })

  it('picks what has its middle in the box, drawn in any direction', () => {
    const { furniture } = home()
    expect(inBox(furniture, [3, 3], [1, 0.5])).toEqual(['sofa', 'table'])
    expect(inBox(setGroup(home(), ['sofa', 'bed'], 'g').furniture, [1, 0.5], [3, 1.5])).toEqual(['sofa', 'bed'])
  })

  it('keeps a TV on its cabinet when both are moved, turned or copied', () => {
    const p = { ...home(), furniture: [piece('c', 'tv-console', 2, 1, { h: 0.5 }), piece('tv', 'tv', 2.1, 1, { d: 0.1, elevation: 0.5 })] }
    for (const next of [moveItems(p, p.furniture, [0.5, 0.5]), turnItems(p, ['c', 'tv'], 90)]) expect(settleTVs(p, next)).toEqual(next)
    const more = { ...p, furniture: [...p.furniture, ...copyItems(p.furniture, [1, 1])] }
    expect(settleTVs(p, more).furniture[3].elevation).toBe(0.5)
  })
})

describe('a whole room', () => {
  const at = (p: Project, id: string) => p.rooms.find((r) => r.id === id)!

  it('copies its own walls, openings and furniture', () => {
    const p = home(), part = copyRoom(p, at(p, 'B'))
    expect(part.walls.map(wallLength)).toEqual([4, 4, 3, 3].map((v) => expect.closeTo(v)))
    expect(part.openings.map((o) => o.kind).sort()).toEqual(['door', 'window'])
    expect(part.openings.find((o) => o.kind === 'window')!.t).toBeCloseTo(0.5)
    expect(part.furniture.map((f) => f.name)).toEqual(['bed'])
    const placed = placeRoom(p, part, besideHome(p, part))
    expect(placed.walls).toHaveLength(9)
    expect(placed.rooms[2].polygon[0]).toEqual([9, 0])
    expect(new Set([...placed.walls, ...placed.openings, ...placed.furniture, ...placed.rooms].map((v) => v.id)).size).toBe(9 + 4 + 4 + 3)
  })

  it('leaves the walls another room needs when it moves away', () => {
    const p = home(), { rest, part } = liftRoom(p, at(p, 'B'))
    expect(rest.walls.map((w) => w.id)).toEqual(['top', 'bottom', 'left', 'mid'])
    expect(rest.openings.map((o) => o.id)).toEqual(['door', 'window'])
    expect(rest.furniture.map((f) => f.id)).toEqual(['sofa', 'table'])
    const moved = placeRoom(rest, part, [0, 5])
    expect(at(moved, 'B').polygon[0]).toEqual([4, 5])
    expect(moved.furniture.find((f) => f.id === 'bed')).toMatchObject({ x: 6, y: 6.5 })
    expect(moved.walls).toHaveLength(8)
  })

  it('makes one wall again where it lands on another one', () => {
    const p = home(), { rest, part } = liftRoom(p, at(p, 'B'))
    const back = placeRoom(rest, part, [0, 0])
    expect(back.walls).toHaveLength(5)
    expect(back.openings).toHaveLength(2)
    // A copy put on the right side of the home shares the wall there, and brings its door along.
    const copy = copyRoom(p, at(p, 'B')), joined = placeRoom(p, copy, [4, 0])
    expect(joined.walls).toHaveLength(8)
    expect(joined.openings.find((o) => o.wallId === 'right')).toMatchObject({ kind: 'door', t: expect.closeTo(0.8) })
  })

  it('snaps to the ends of the walls that stay', () => {
    const p = home(), copy = copyRoom(p, at(p, 'A'))
    expect(snapRoom(p, copy, [8.07, -0.04], 0.1).by).toEqual([expect.closeTo(8), expect.closeTo(0)])
    expect(snapRoom(p, copy, [8.5, 0.5], 0.1).by).toEqual([8.5, 0.5])
  })

  it('copies every room of the sample home with walls on all sides', () => {
    const p = sampleProject()
    for (const room of p.rooms) {
      const part = copyRoom(p, room)
      expect(part.walls.length, room.name).toBeGreaterThan(0)
      for (const o of part.openings) expect(o.t > 0 && o.t < 1 && part.walls.some((w) => w.id === o.wallId)).toBe(true)
      const { rest, part: lifted } = liftRoom(p, room), back = placeRoom(rest, lifted, [0, 0])
      expect(back.furniture).toHaveLength(p.furniture.length)
      expect(back.openings.length, room.name).toBe(p.openings.length)
      for (const f of back.furniture) expect(footprint(f)).toHaveLength(4)
    }
  })
})
