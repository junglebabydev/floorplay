import { describe, expect, it } from 'vitest'
import { dist, wallLength } from './geometry'
import { planDrawing } from './drawing'
import { addFloor, floorsOf, openFloor, shiftFloor } from './floors'
import { endNames, innerOutline, insideLength, planSizes, setInsideLength, snapTape, textTurn } from './measure'
import { rescaleProject } from './ops'
import { sampleProject } from './sample'
import { emptyProject, type Project, type Vec2, type Wall } from './types'

const wall = (id: string, a: Vec2, b: Vec2, thickness = 0.2): Wall => ({ id, a, b, thickness, height: 2.7 })
/** Two rooms of 4 by 3 side by side, measured to the middle of the walls. */
const home = (): Project => ({
  ...emptyProject(),
  walls: [wall('top', [0, 0], [8, 0]), wall('bottom', [8, 3], [0, 3]), wall('left', [0, 0], [0, 3]), wall('mid', [4, 0], [4, 3], 0.1), wall('right', [8, 0], [8, 3])],
  openings: [
    { id: 'win', wallId: 'top', kind: 'window', t: 0.25, width: 1.2, height: 1.3, sill: 0.9 },
    { id: 'door', wallId: 'mid', kind: 'door', t: 0.5, width: 0.8, height: 2.1, sill: 0 },
  ],
  rooms: [
    { id: 'A', name: 'A', polygon: [[0, 0], [4, 0], [4, 3], [0, 3]], floor: 'wood', floorColor: '#ccaa88', labelledArea: 12 },
    { id: 'B', name: 'B', polygon: [[4, 0], [8, 0], [8, 3], [4, 3]], floor: 'wood', floorColor: '#ccaa88' },
  ],
})
const get = (p: Project, id: string) => p.walls.find((w) => w.id === id)!

describe('typing the length of a wall', () => {
  it('measures between the faces of the walls at its ends', () => {
    const p = home()
    expect(insideLength(p, get(p, 'top'))).toBeCloseTo(7.8)
    expect(insideLength(p, get(p, 'mid'))).toBeCloseTo(2.8)
    expect(insideLength({ walls: [get(p, 'top')] }, get(p, 'top'))).toBe(8)
  })

  it('moves the wall across its end, stretches the others, and takes the rooms along', () => {
    const p = home(), q = setInsideLength(p, 'top', 8.8, 'b')
    expect(insideLength(q, get(q, 'top'))).toBeCloseTo(8.8)
    expect(get(q, 'right')).toMatchObject({ a: [9, 0], b: [9, 3] })
    expect(get(q, 'bottom')).toMatchObject({ a: [9, 3], b: [0, 3] })
    expect(get(q, 'mid')).toBe(get(p, 'mid'))
    expect(q.rooms[1].polygon).toEqual([[4, 0], [9, 0], [9, 3], [4, 3]])
    expect(q.rooms[0]).toBe(p.rooms[0])
    // The window has not moved.
    expect(q.openings[0].t * wallLength(get(q, 'top'))).toBeCloseTo(2)
  })

  it('can keep the other end still', () => {
    const q = setInsideLength(home(), 'top', 8.8, 'a')
    expect(get(q, 'left')).toMatchObject({ a: [-1, 0], b: [-1, 3] })
    expect(get(q, 'right').a).toEqual([8, 0])
    expect(q.openings[0].t * wallLength(get(q, 'top'))).toBeCloseTo(3)
  })

  it('carries walls that stand against the long walls, in a room that gets deeper', () => {
    const q = setInsideLength(home(), 'left', 3.8, 'b')
    expect(get(q, 'mid').b).toEqual([4, 4])
    expect(q.rooms.map((r) => r.polygon[2][1])).toEqual([4, 4])
    expect(q.rooms[0].labelledArea).toBeUndefined()
    expect(q.openings[1].t * wallLength(get(q, 'mid'))).toBeCloseTo(1.5)
  })

  it('does nothing when another wall would turn around', () => {
    const p: Project = { ...home(), walls: [wall('top', [0, 0], [8, 0]), wall('right', [8, 0], [8, 3]), wall('stub', [7, 3], [8, 3])] }
    expect(setInsideLength(p, 'top', 4, 'b')).toBe(p)
    expect(setInsideLength(p, 'top', 0, 'b')).toBe(p)
  })

  it('moves only the end of a wall that stands alone, at any angle', () => {
    const p = { ...home(), walls: [wall('x', [0, 0], [3, 4])] }
    expect(setInsideLength(p, 'x', 10, 'b').walls[0].b).toEqual([6, 8])
  })

  it('names the ends as they are on the plan', () => {
    expect(endNames(get(home(), 'bottom'))).toEqual({ a: 'Right', b: 'Left' })
    expect(endNames(get(home(), 'left'))).toEqual({ a: 'Top', b: 'Bottom' })
  })

  it('gives the length asked for, on every wall of the sample home where it can', () => {
    const p = sampleProject()
    let done = 0
    for (const w of p.walls) for (const end of ['a', 'b'] as const) {
      const want = insideLength(p, w) + 0.1, q = setInsideLength(p, w.id, want, end)
      if (q === p) continue
      done++
      expect(insideLength(q, q.walls.find((x) => x.id === w.id)!), w.id).toBeCloseTo(want, 2)
    }
    expect(done).toBeGreaterThan(p.walls.length * 1.8)
  })
})

describe('sizes on the plan', () => {
  it('follows the faces of the walls, also when the room was drawn on them', () => {
    const p = home()
    expect(innerOutline(p, p.rooms[0].polygon).flat().map((v) => +v.toFixed(3))).toEqual([0.1, 0.1, 3.95, 0.1, 3.95, 2.9, 0.1, 2.9])
    expect(innerOutline(p, [[0.1, 0.1], [2, 0.1], [3.95, 0.1], [3.95, 2.9], [0.1, 2.9]]).flat().map((v) => +v.toFixed(3))).toEqual([0.1, 0.1, 3.95, 0.1, 3.95, 2.9, 0.1, 2.9])
  })

  it('gives a rectangle one width and one depth, and the home its outer size', () => {
    const sizes = planSizes(home())
    expect(sizes.filter((s) => s.kind === 'room').map((s) => +s.metres.toFixed(2))).toEqual([3.85, 2.8, 3.85, 2.8])
    expect(sizes.filter((s) => s.kind === 'outside').map((s) => +s.metres.toFixed(2))).toEqual([8.2, 3.2])
  })

  it('writes them on the drawing only when asked', () => {
    const p = { ...home(), measures: [{ id: 'm', a: [1, 1] as Vec2, b: [2, 1] as Vec2 }] }
    const texts = (sizes: boolean) => planDrawing(p, { sizes }).prims.flatMap((q) => (q.t === 'text' && q.layer === 'sizes' ? [q.text] : []))
    expect(texts(true)).toEqual(['3.85 m', '2.80 m', '3.85 m', '2.80 m', '8.20 m', '3.20 m', '1.00 m', '120', '80'])
    expect(texts(false)).toEqual([])
  })

  it('keeps text the right way up', () => {
    expect(textTurn([0, 0], [1, 0])).toBe(0)
    expect(textTurn([1, 0], [0, 0])).toBe(0)
    expect(textTurn([0, 0], [0, 1])).toBe(-90)
    expect(textTurn([0, 1], [0, 0])).toBe(-90)
  })
})

describe('the tape measure', () => {
  it('starts at a corner or a face, and goes straight across to the other one', () => {
    const p = home()
    expect(snapTape(p, [0.15, 0.13], null, 0.2)).toEqual([0.1, 0.1])
    const a = snapTape(p, [0.15, 1.5], null, 0.2), b = snapTape(p, [3.8, 1.6], a, 0.2)
    expect(a).toEqual([0.1, 1.5])
    expect(b).toEqual([3.95, 1.5])
    expect(dist(a, b)).toBeCloseTo(3.85)
    expect(snapTape(p, [2, 1.6], a, 0.1, true)).toEqual([2, 1.6])
  })

  it('stays with its floor, and moves and scales with the plan', () => {
    const p = { ...home(), measures: [{ id: 'm', a: [1, 1] as Vec2, b: [2, 1] as Vec2 }] }
    expect(shiftFloor(p, [1, 0]).measures![0].a).toEqual([2, 1])
    expect(rescaleProject(p, 2).measures![0].b).toEqual([4, 2])
    const two = addFloor(p, 'upstairs')
    expect(two.measures).toBeUndefined()
    expect(openFloor(two, floorsOf(two)[0].id).measures).toEqual(p.measures)
  })
})
