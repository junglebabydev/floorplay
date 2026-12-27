import { describe, expect, it } from 'vitest'
import { bendWall } from './curve'
import { wallDrawing, wallViews } from './elevation'
import { sampleProject } from './sample'
import { emptyProject, type Project, type Vec2, type Wall } from './types'

const wall = (id: string, a: Vec2, b: Vec2): Wall => ({ id, a, b, thickness: 0.2, height: 2.7 })
const home = (): Project => ({
  ...emptyProject('Test'),
  walls: [wall('top', [0, 0], [4, 0]), wall('right', [4, 0], [4, 3]), wall('bottom', [4, 3], [0, 3]), wall('left', [0, 3], [0, 0])],
  openings: [{ id: 'win', wallId: 'top', kind: 'window', t: 0.25, width: 1, height: 1.3, sill: 0.9 }, { id: 'door', wallId: 'bottom', kind: 'door', t: 0.25, width: 0.9, height: 2.1, sill: 0 }],
  rooms: [{ id: 'A', name: 'A', polygon: [[0, 0], [4, 0], [4, 3], [0, 3]], floor: 'wood', floorColor: '#fff', wallColor: '#abcdef' }],
  furniture: [{ id: 'bed', kind: 'bed', name: 'Bed', w: 1.6, d: 2, h: 1, color: '#000', x: 2.6, y: 1.1, rotation: 0 }, { id: 'table', kind: 'coffee-table', name: 'Table', w: 0.4, d: 0.4, h: 0.4, color: '#000', x: 1, y: 1.6, rotation: 0 }],
  marks: [{ id: 'm', kind: 'socket', at: [3.6, 0.1], height: 0.3 }, { id: 'n', kind: 'note', at: [3.6, 0.1], text: 'x' }],
})

describe('flat wall views', () => {
  it('shows every wall as seen from inside, with what is on it', () => {
    const views = wallViews(home(), home().rooms[0]), [top, right, bottom, left] = views
    expect(views.map((v) => v.name)).toEqual(['Wall 1: top of the plan', 'Wall 2: right of the plan', 'Wall 3: bottom of the plan', 'Wall 4: left of the plan'])
    expect([top, right].map((v) => [v.width, v.height])).toEqual([[expect.closeTo(3.8, 6), 2.7], [expect.closeTo(2.8, 6), 2.7]])
    expect(top.color).toBe('#abcdef')
    // Facing the top wall, left is left on the plan.
    expect(top.openings).toEqual([{ id: 'win', kind: 'window', from: expect.closeTo(0.4, 6), to: expect.closeTo(1.4, 6), bottom: 0.9, top: 2.2 }])
    expect(top.furniture.map((f) => [f.id, f.from, f.to])).toEqual([['bed', expect.closeTo(1.7, 6), expect.closeTo(3.3, 6)]])
    expect(top.marks.map((m) => [m.id, m.at])).toEqual([['m', expect.closeTo(3.5, 6)]])
    // Facing the bottom wall, it is the other way round: the door is near the right end of the plan, so on the left.
    expect(bottom.openings[0].from).toBeCloseTo(0.45, 6)
    expect(left.openings).toEqual([])
  })

  it('rolls a curved wall out into one', () => {
    const p = bendWall(home(), 'top', 0.8), views = wallViews(p, p.rooms[0])
    expect(views.length).toBe(4)
    expect(views[0].curved).toBe(true)
    expect(views[0].width).toBeGreaterThan(4)
    expect(views[0].openings.length).toBe(1)
    expect(views[0].openings[0].to - views[0].openings[0].from).toBeCloseTo(1, 1)
  })

  it('says where there is no wall, and works for every room of the sample home', () => {
    const p = home()
    const open = { ...p, walls: p.walls.map((w) => (w.id === 'right' ? { ...w, b: [4, 1.5] as Vec2 } : w)) }
    expect(wallViews(open, open.rooms[0])[1].open.length).toBe(1)
    const s = sampleProject()
    for (const r of s.rooms) for (const v of wallViews(s, r)) {
      expect(v.width).toBeGreaterThan(0)
      for (const o of [...v.openings, ...v.furniture]) { expect(o.from).toBeGreaterThanOrEqual(0); expect(o.to).toBeLessThanOrEqual(v.width + 1e-6) }
      for (const q of wallDrawing(v).prims) if (q.t === 'text') { expect(q.size).toBeGreaterThan(0); expect(q.at.every(Number.isFinite)).toBe(true) }
    }
  })
})
