import { describe, expect, it } from 'vitest'
import { bendWall, bowOf, checkedCurve, curveLength, curvePieces, hangAt, keepRound, refit, wholeWall } from './curve'
import { shiftFloor } from './floors'
import { dist, pointInPolygon, polygonArea, wallFootprint, wallLength } from './geometry'
import { planSizes, setInsideLength } from './measure'
import { copyRoom, liftRoom, placeRoom } from './moveroom'
import { rescaleProject } from './ops'
import { emptyProject, type Opening, type Project, type Vec2, type Wall } from './types'

const wall = (id: string, a: Vec2, b: Vec2): Wall => ({ id, a, b, thickness: 0.2, height: 2.7 })
/** Two rooms side by side, 4 by 4 m each, with a wall between them that ends in the middle of the top and the bottom wall. */
const home = (): Project => ({
  ...emptyProject('Test'),
  walls: [wall('top', [0, 0], [8, 0]), wall('right', [8, 0], [8, 4]), wall('bottom', [8, 4], [0, 4]), wall('left', [0, 4], [0, 0]), wall('mid', [4, 0], [4, 4])],
  openings: [{ id: 'win', wallId: 'top', kind: 'window', t: 0.25, width: 1.2, height: 1.3, sill: 0.9 }, { id: 'door', wallId: 'top', kind: 'door', t: 0.8, width: 0.9, height: 2.1, sill: 0 }],
  rooms: [
    { id: 'A', name: 'A', polygon: [[0, 0], [4, 0], [4, 4], [0, 4]], floor: 'wood', floorColor: '#fff', labelledArea: 15 },
    { id: 'B', name: 'B', polygon: [[4, 0], [8, 0], [8, 4], [4, 4]], floor: 'wood', floorColor: '#fff' },
  ],
})
const top = (p: Project) => wholeWall(p.walls, 'top')
const area = (p: Project) => p.rooms.reduce((s, r) => s + polygonArea(r.polygon), 0)
/** The area between a chord and its arc. */
const cap = (chord: number, bow: number) => { const r = (chord * chord) / 8 / bow + bow / 2, t = 2 * Math.asin(chord / 2 / r); return (r * r * (t - Math.sin(t))) / 2 }

describe('curved walls', () => {
  it('bends a wall round, and gives doors and windows a straight piece', () => {
    const p = bendWall(home(), 'top', 1), row = top(p)
    expect(row.length).toBeGreaterThan(5)
    expect(curvePieces(p.walls, row[2])).toEqual(row)
    expect(row[0].a).toEqual([0, 0])
    expect(row[row.length - 1].b).toEqual([8, 0])
    // Out of the home, which is to the left from the top left corner.
    expect(Math.min(...row.map((w) => w.a[1]))).toBeCloseTo(-1, 1)
    expect(bowOf(row)).toBeCloseTo(1, 6)
    for (const o of p.openings) expect(wallLength(row.find((w) => w.id === o.wallId)!)).toBeGreaterThanOrEqual(o.width + 0.09)
    expect(new Set(p.walls.map((w) => w.id)).size).toBe(p.walls.length)
  })

  it('takes the rooms and the walls joined to it along', () => {
    const p = bendWall(home(), 'top', 1), mid = p.walls.find((w) => w.id === 'mid')!
    expect(mid.a[0]).toBeCloseTo(4, 3)
    expect(mid.a[1]).toBeLessThan(-0.95)
    expect(area(p)).toBeGreaterThan(32 + cap(8, 1) * 0.97)
    expect(area(p)).toBeLessThan(32 + cap(8, 1))
    expect(p.rooms[0].labelledArea).toBeUndefined()
    expect(pointInPolygon([3.5, -0.5], p.rooms[0].polygon)).toBe(true)
    expect(pointInPolygon([4.5, -0.5], p.rooms[1].polygon)).toBe(true)
  })

  it('goes back to what it was when it is made straight', () => {
    for (const bow of [1, -1.2, 4]) {
      const p = bendWall(bendWall(home(), 'top', bow), 'top', 0), was = home()
      expect(p.walls).toEqual(was.walls)
      p.openings.forEach((o, i) => { expect(o.t).toBeCloseTo(was.openings[i].t, 2); expect(o.wallId).toBe('top') })
      p.rooms.forEach((r, i) => { expect(r.polygon.length).toBe(4); r.polygon.forEach((q, k) => expect(dist(q, was.rooms[i].polygon[k])).toBeLessThan(0.01)) })
    }
  })

  it('bends again and again without drifting', () => {
    let p = bendWall(home(), 'top', 0.5)
    for (let i = 0; i < 40; i++) p = bendWall(p, 'top', 0.5 + (i % 5) * 0.3)
    p = bendWall(p, 'top', 0.5)
    const once = bendWall(home(), 'top', 0.5)
    expect(top(p).length).toBe(top(once).length)
    top(p).forEach((w, i) => expect(dist(w.a, top(once)[i].a)).toBeLessThan(0.03))
    expect(area(p)).toBeCloseTo(area(once), 1)
  })

  it('is at most half a circle', () => {
    const row = top(bendWall(home(), 'top', 9))
    expect(bowOf(row)).toBeCloseTo(4, 6)
    expect(curveLength(row)).toBeCloseTo(Math.PI * 4, 6)
  })

  it('leaves no gap between the pieces', () => {
    for (const bow of [1, -1]) {
      const row = top(bendWall(home(), 'top', bow))
      row.slice(1).forEach((w, i) => {
        const [, e1, e2] = wallFootprint(row[i]), [s1, , , s2] = wallFootprint(w)
        expect(dist(e1, s1)).toBeLessThan(0.006)
        expect(dist(e2, s2)).toBeLessThan(0.006)
      })
    }
  })

  it('stays round when an end, the plan or the scale moves', () => {
    const p = bendWall(home(), 'top', 1)
    const dragged = keepRound(p, { ...p, walls: p.walls.map((w) => ({ ...w, a: dist(w.a, [8, 0]) < 0.01 ? [9, 0] as Vec2 : w.a, b: dist(w.b, [8, 0]) < 0.01 ? [9, 0] as Vec2 : w.b })) })
    expect(top(dragged).length).toBeGreaterThan(5)
    expect(top(dragged)[top(dragged).length - 1].b).toEqual([9, 0])
    expect(bowOf(top(dragged))).toBeCloseTo(9 / 8, 3)
    expect(top(shiftFloor(p, [2.5, 1.25])).length).toBe(top(p).length)
    expect(top(rescaleProject(p, 1.37)).length).toBe(top(p).length)
    const wider = setInsideLength(p, 'bottom', 9, 'a')
    expect(wider).not.toBe(p)
    expect(top(wider)[top(wider).length - 1].b[0]).toBeCloseTo(9.2, 2)
    expect(top(wider).length).toBeGreaterThan(5)
  })

  it('takes a door or window anywhere, and one that got wider', () => {
    const p = hangAt(bendWall<Project>({ ...home(), openings: [] }, 'top', 2), { id: 'new', wallId: 'top', kind: 'window', t: 0, width: 1.2, height: 1, sill: 1 }, [6.5, -1.2])
    const at = (q: Project) => { const o = q.openings.find((x) => x.id === 'new')!, w = q.walls.find((x) => x.id === o.wallId)!; return { w, x: w.a[0] + (w.b[0] - w.a[0]) * o.t } }
    expect(at(p).x).toBeCloseTo(6.5, 0)
    expect(wallLength(at(p).w)).toBeCloseTo(1.3, 1)
    const wide = refit({ ...p, openings: p.openings.map((o): Opening => ({ ...(o as Opening), width: 2 })) }, at(p).w.id)
    expect(wallLength(at(wide).w)).toBeCloseTo(2.1, 1)
    // More than fits: still one wall, with everything on it.
    const full = refit({ ...p, openings: [1, 2, 3, 4].map((i): Opening => ({ ...(p.openings[0] as Opening), id: `o${i}`, width: 4 })) }, at(p).w.id)
    expect(curvePieces(full.walls, full.walls[0])).not.toBeNull()
    expect(full.openings.every((o) => full.walls.some((w) => w.id === o.wallId))).toBe(true)
  })

  it('copies and moves with its room as a curve of its own', () => {
    const p = bendWall(home(), 'right', 1), room = p.rooms[1], copy = copyRoom(p, room)
    const round = copy.walls.filter((w) => w.curve)
    expect(round.length).toBe(wholeWall(p.walls, 'right').length)
    expect(curvePieces(copy.walls, round[0])).not.toBeNull()
    expect(round[0].curve!.id).not.toBe('right')
    const { rest, part } = liftRoom(p, room), back = placeRoom(rest, part, [3, 0])
    expect(wholeWall(back.walls, 'right').length).toBe(round.length)
  })

  it('gives a round side no sizes of its own, and reads broken curves as straight walls', () => {
    const p = bendWall(home(), 'top', 2)
    const inside = planSizes(p).filter((s) => s.kind === 'room')
    expect(inside.length).toBeGreaterThan(2)
    expect(inside.every((s) => s.metres > 1)).toBe(true)
    const w = top(p)[1]
    expect(checkedCurve(w)).toBe(w)
    expect('curve' in checkedCurve({ ...w, curve: { ...w.curve!, bulge: NaN } })).toBe(false)
    expect(curvePieces(p.walls.filter((x) => x.id !== w.id), top(p)[0])).toBeNull()
  })
})
