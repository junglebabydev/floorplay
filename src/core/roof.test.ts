import { describe, expect, it } from 'vitest'
import { ceilingOver, checkedCeiling, openEdges, slopeOf, wallTops } from './ceiling'
import { wallViews } from './elevation'
import { addFloor, checkedProject, storeysOf } from './floors'
import { checkedRoof, roofAt, roofShape } from './roof'
import { emptyProject, type CeilingShape, type Project, type Roof, type Room, type Vec2 } from './types'

/** Walls round an outline and one room in it. Walls are 20 cm thick and 2.5 m high. */
const home = (pts: Vec2[], extra: Partial<Project> = {}): Project => ({
  ...emptyProject(), ceilingHeight: 2.5,
  walls: pts.map((a, i) => ({ id: `w${i}`, a, b: pts[(i + 1) % pts.length], thickness: 0.2, height: 2.5 })),
  rooms: [{ id: 'r', name: 'Living', polygon: pts, floor: 'wood', floorColor: '#aaaaaa' }], ...extra,
})
const BOX: Vec2[] = [[0, 0], [10, 0], [10, 6], [0, 6]], L: Vec2[] = [[0, 0], [10, 0], [10, 6], [4, 6], [4, 11], [0, 11]]
const roof = (r: Partial<Roof> = {}): Roof => ({ kind: 'gable', pitch: 45, overhang: 0.5, ...r })
const top = (p: Project) => { const s = roofShape(p)!; return Math.max(...s.parts.flatMap((x) => x.faces.flatMap((f) => f.at).map((v) => v[1]))) }
const inside = (p: Project, step = 0.25) => {
  const s = roofShape(p)!, out: number[] = []
  // The lowest part of any face right over the rooms, away from the walls.
  for (const part of s.parts) for (const f of part.faces) for (const v of f.at) if (v[0] > 0.2 + step && v[0] < 3.8 - step && v[2] > 0.2 + step && v[2] < 10.8 - step) out.push(v[1] - part.base)
  return out
}

describe('roof', () => {
  it('puts a gable along the longer side, with walls up to it at both ends', () => {
    const p = home(BOX, { roof: roof() }), s = roofShape(p)!
    expect(s.parts).toHaveLength(1)
    expect(s.parts[0].base).toBe(2.5)
    // 6.2 m across the outside at 45 degrees.
    expect(top(p)).toBeCloseTo(2.5 + 3.1, 5)
    expect(roofAt(s, [5, 3])).toBeCloseTo(5.6, 5)
    expect(roofAt(s, [0.5, 3])).toBeCloseTo(5.6, 5)
    expect(roofAt(s, [20, 3])).toBeNull()
    const ends = s.parts[0].gables
    expect(ends.every((g) => g.out[0] !== 0)).toBe(true)
    expect(ends.reduce((m, g) => Math.max(m, ...g.tops), 0)).toBeCloseTo(3.1, 5)
    expect(ends.reduce((a, g) => a + ((g.b[1] - g.a[1]) * (g.tops[0] + g.tops[1])) / 2, 0)).toBeCloseTo(2 * 3.1 * 3.1, 2)
    // Turned, the ridge runs along the shorter side and is higher.
    expect(top({ ...p, roof: roof({ turn: 1 }) })).toBeCloseTo(2.5 + 5.1, 5)
  })
  it('slopes a hip roof down on every side, and needs no gables', () => {
    const p = home(BOX, { roof: roof({ kind: 'hip' }) }), s = roofShape(p)!
    expect(s.parts[0].gables).toEqual([])
    expect(top(p)).toBeCloseTo(5.6, 5)
    expect(roofAt(s, [0.4, 3])).toBeCloseTo(3, 5)
    // The edge comes down past the walls.
    expect(Math.min(...s.parts[0].faces.flatMap((f) => f.at).map((v) => v[1]))).toBeCloseTo(2, 5)
  })
  it('follows an L shape and never hangs into the rooms', () => {
    for (const kind of ['gable', 'hip'] as const) {
      const p = home(L, { roof: roof({ kind }) }), s = roofShape(p)!
      expect(s.parts).toHaveLength(1)
      expect(roofAt(s, [2, 10])).toBeGreaterThan(2.7)
      expect(roofAt(s, [8, 10])).toBeNull()
      expect(Math.min(0, ...inside(p))).toBeGreaterThan(-1e-6)
      // Every face is the highest one there, so nothing hangs under the roof.
      for (const { at: f } of s.parts[0].faces) { const [x, y, z] = [0, 1, 2].map((k) => f.reduce((m, v) => m + v[k] / f.length, 0)); if (y > 2.51) expect(s.parts[0].at([x, z])).toBeCloseTo(y - 2.5, 4) }
      // Together they cover the home once.
      const area = s.parts[0].faces.filter((f) => !f.past).reduce((sum, { at: f }) => sum + Math.abs(f.reduce((m, [x, , y], i) => { const [u, , v] = f[(i + 1) % f.length]; return m + x * v - u * y }, 0)) / 2, 0)
      expect(area).toBeCloseTo(10.2 * 6.2 + 4.2 * 5, 3)
      // A garden that is drawn up to the middle of the walls changes nothing.
      const g = { ...p, rooms: [...p.rooms, { id: 'g', name: 'Garden', polygon: [[4, 6], [15, 6], [15, 15], [4, 15]] as Vec2[], floor: 'grass' as const, floorColor: '#aaaaaa' }] }
      expect(roofShape(g)!.parts[0].over).toEqual(s.parts[0].over)
    }
  })
  it('closes the step where one part of the roof stands above another', () => {
    // A wide wing beside a narrow body, and one that is a plain box.
    const T: Vec2[] = [[0, 0], [12, 0], [12, 4], [9, 4], [9, 7], [2, 7], [2, 4], [0, 4]], s = roofShape(home(T, { roof: roof({ overhang: 0 }) }))!.parts[0]
    for (const g of s.gables.filter((x) => x.from)) g.from!.forEach((f, i) => expect(g.tops[i]).toBeGreaterThanOrEqual(f))
    // Every step between points next to each other has something in front of it.
    const near = (q: Vec2) => s.gables.some((g) => Math.min(g.a[0], g.b[0]) - 0.03 < q[0] && Math.max(g.a[0], g.b[0]) + 0.03 > q[0] && Math.min(g.a[1], g.b[1]) - 0.03 < q[1] && Math.max(g.a[1], g.b[1]) + 0.03 > q[1])
    let steps = 0
    for (let x = 0; x < 12; x += 0.02) for (const y of [1.03, 2.51, 3.77]) if (Math.abs(s.at([x, y]) - s.at([x + 0.02, y])) > 0.05) { steps++; expect(near([x + 0.01, y])).toBe(true) }
    for (let y = 0; y < 6.9; y += 0.02) for (const x of [3.03, 5.51, 8.17]) if (Math.abs(s.at([x, y]) - s.at([x, y + 0.02])) > 0.05) { steps++; expect(near([x, y + 0.01])).toBe(true) }
    expect(steps).toBeGreaterThan(0)
  })
  it('makes one slope that is lowest where it is turned to', () => {
    const s = (turn?: 1 | 2 | 3) => roofShape(home(BOX, { roof: roof({ kind: 'shed', turn }) }))!
    expect(roofAt(s(), [5, 6])!).toBeLessThan(roofAt(s(), [5, 0])!)
    expect(roofAt(s(1), [0, 3])!).toBeLessThan(roofAt(s(1), [10, 3])!)
    expect(roofAt(s(2), [5, 0])!).toBeLessThan(roofAt(s(2), [5, 6])!)
    expect(roofAt(s(3), [10, 3])!).toBeLessThan(roofAt(s(3), [0, 3])!)
    expect(s().parts[0].gables.length).toBeGreaterThan(2)
  })
  it('stands on the top floor, with a lower one over what the top floor leaves open', () => {
    const two = addFloor(home(L, { roof: roof({ kind: 'hip' }) }), 'upstairs'), up = home(BOX)
    const p = { ...two, walls: up.walls.map((w) => ({ ...w, id: `u${w.id}` })), rooms: up.rooms }, s = roofShape(p)!, [low, high] = storeysOf(p)
    expect(s.parts).toHaveLength(2)
    expect(s.parts[1].base).toBeCloseTo(high.elevation + 2.5, 5)
    expect(s.parts[0].base).toBeCloseTo(high.elevation, 5)
    expect(low.elevation).toBe(0)
    expect(checkedProject(JSON.parse(JSON.stringify(p)), 'no')).toEqual(JSON.parse(JSON.stringify(p)))
    expect(s.parts[0].over.every((r) => r.y0 > 5.9)).toBe(true)
  })
  it('turns with a home that is drawn at an angle, and leaves balconies open', () => {
    const a = 0.3, spin = ([x, y]: Vec2): Vec2 => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]
    const p = home(BOX.map(spin), { roof: roof() })
    expect(roofShape(p)!.angle).toBeCloseTo(a, 3)
    expect(top(p)).toBeCloseTo(5.6, 1)
    const b = home(BOX, { roof: roof() })
    b.rooms.push({ id: 'b', name: 'Balcony', polygon: [[10, 0], [12, 0], [12, 6], [10, 6]], floor: 'deck', floorColor: '#aaaaaa' })
    expect(roofAt(roofShape(b)!, [11, 3])).toBeNull()
  })
  it('is left out without one, without walls, and when a file makes no sense', () => {
    expect(roofShape(home(BOX))).toBeNull()
    expect(roofShape({ ...emptyProject(), roof: roof() })).toBeNull()
    for (const bad of [null, 3, {}, { kind: 'toString', pitch: 1, overhang: 1 }, { kind: 'hip', pitch: NaN, overhang: 0 }]) expect(checkedRoof(bad)).toBeUndefined()
    expect(checkedRoof({ kind: 'hip', pitch: 500, overhang: -1, turn: 9, color: 'red' })).toEqual({ kind: 'hip', pitch: 60, overhang: 0 })
    const p = home(BOX)
    expect(checkedProject(p, 'no')).toEqual(p)
    expect(checkedProject({ ...p, roof: 'x', rooms: [{ ...p.rooms[0], ceiling: { shape: 'dome' } }] }, 'no')).toEqual(p)
    const good = { ...p, roof: roof(), rooms: [{ ...p.rooms[0], ceiling: { shape: 'peak', low: 2, high: 4, side: 'top' } }] }
    expect(checkedProject(good, 'no')).toEqual(good)
  })
})

describe('ceiling', () => {
  const room = (ceiling: CeilingShape): Room => ({ ...home(BOX).rooms[0], ceiling }), slope: CeilingShape = { shape: 'slope', low: 2, high: 4, side: 'left' }
  it('rises from its lowest side, or from two sides to the middle', () => {
    const s = slopeOf(room(slope))!, k = slopeOf(room({ ...slope, shape: 'peak', side: 'top' }))!
    expect([0, 5, 10, 12].map((x) => s.at([x, 1]))).toEqual([2, 3, 4, 4])
    expect(slopeOf(room({ ...slope, side: 'bottom' }))!.at([5, 6])).toBe(2)
    expect([0, 1.5, 3, 6].map((y) => k.at([5, y]))).toEqual([2, 3, 4, 2])
    // Under another floor.
    expect(slopeOf(room(slope), 2.5)!.high).toBe(2.5)
    expect(slopeOf({ ...room(slope), name: 'Garden' })).toBeNull()
  })
  it('takes walls up to the ceiling beside them, and no further', () => {
    const p = home(BOX), q = { ...p, rooms: [room(slope)] }, t = wallTops(q, false, 0.1)!
    expect(wallTops(p, false, 0.1)).toBeNull()
    expect(wallTops(q, true, 0.1)).toBeNull()
    expect(t.highest).toBe(4)
    expect(t.at([10, 3])).toBe(4)
    expect(t.at([0, 3])).toBe(2.5)
    expect(t.at([7.5, 0])).toBeCloseTo(3.52, 2)
    expect(ceilingOver(q, false)([5, 3])).toBe(3)
    expect(ceilingOver(q, false)([50, 3])).toBe(2.5)
    expect(openEdges(q, q.rooms[0])).toEqual([])
    expect(openEdges({ ...q, walls: q.walls.slice(1) }, q.rooms[0]).length).toBeGreaterThan(90)
  })
  it('shows in the flat view of each wall', () => {
    const p = home(BOX), views = wallViews({ ...p, rooms: [room({ ...slope, shape: 'peak' })] }, room({ ...slope, shape: 'peak' }))
    expect(views[0].ceiling).toHaveLength(3)
    expect(views[0].height).toBeCloseTo(4, 5)
    expect(views[1].ceiling).toHaveLength(2)
    expect(wallViews(p, p.rooms[0])[0].ceiling).toBeUndefined()
  })
  it('puts heights from a file in order and in range', () => {
    expect(checkedCeiling({ shape: 'slope', low: 30, high: 0, side: 'left' })).toEqual({ shape: 'slope', low: 0.8, high: 8, side: 'left' })
    expect(checkedCeiling({ shape: 'slope', low: 2, high: 3, side: 'up' })).toBeUndefined()
  })
})
