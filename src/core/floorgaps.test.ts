import { expect, it } from 'vitest'
import { bendWall } from './curve'
import { floorGaps } from './floorgaps'
import { pointInPolygon } from './geometry'
import { lookCode } from './nearphoto'
import { emptyProject, type Project, type Room, type Vec2 } from './types'

const rect = (x = 0, end = 5): Vec2[] => [[x, 0], [end, 0], [end, 4], [x, 4]]
const room = (id: string, polygon: Vec2[]): Room => ({ id, name: id, floor: 'tile', floorColor: '#cccccc', polygon })
function home(rooms: Room[], outline = rect(), thickness = 0.1): Project {
  const walls = outline.map((a, i) => ({ a, b: outline[(i + 1) % outline.length], id: String(i), thickness, height: 2.7 }))
  return { ...emptyProject(), walls, rooms }
}
const owner = (p: Project, q: Vec2) => [...floorGaps(p)].find(([, polys]) => polys.some((poly) => pointInPolygon(q, poly)))?.[0]

it('extends the adjoining room up to the wall and keeps the open ground clear', () => {
  const p = home([room('a', rect(0.4))])
  expect(owner(home([room('a', rect(0.0505))]), [0.0502, 2])).toBe('a')
  expect(owner(p, [0.051, 2])).toBe('a')
  expect(owner(p, [0.41, 2])).toBeUndefined()
  expect(owner(p, [-0.06, 2])).toBeUndefined()
  expect(floorGaps({ ...p, walls: p.walls.slice(0, 3) }).size).toBe(0)
  expect(lookCode(p)).not.toBe('09851c72c5a37206cd18adc3e361')
  expect(lookCode(p)).not.toBe('19a00ef4750fd10247693f03ccb2') // Floor strips alone.
})

it('keeps the previous light code when the rooms reach the walls', () => {
  const p = home([room('a', rect())])
  expect(floorGaps(p).size).toBe(0)
  expect(lookCode(p)).toBe('0533271e2f9b461fb312d6c26cc8')
  expect(floorGaps(home([room('a', rect(0.05))])).size).toBe(0)
})

it('stops at a wall around an empty space', () => {
  const p = home([room('a', rect(0, 2))])
  p.walls.push({ ...p.walls[0], id: 'divider', a: [3, 0], b: [3, 4] })
  expect(owner(p, [2.8, 1])).toBe('a')
  expect(owner(p, [3.2, 1])).toBeUndefined()
})

it.each(['Garden', 'Balcony', 'Courtyard'])('keeps a %s clear', (name) => {
  const p = home([room('a', rect(0, 2)), room(name, rect(3))])
  expect(owner(p, [2.8, 1])).toBe('a')
  expect(owner(p, [3.2, 1])).toBeUndefined()
  expect(floorGaps(home([room(name, rect(3))])).size).toBe(0)
})

it('splits a shared gap at the midpoint', () => {
  const p = home([room('a', rect(0, 2)), room('b', rect(3))])
  expect(owner(p, [2.49, 2])).toBe('a')
  expect(owner(p, [2.51, 2])).toBe('b')
})

it('follows a thin angled wall without leaking', () => {
  const p = home([room('a', rect(1.2))], [[1, 0], [5, 0], [5, 4], [0, 4]], 0.02)
  for (const [x, y] of floorGaps(p).get('a')!.flat()) expect(x + y / 4).toBeGreaterThan(1)
  for (let y = 0.1; y < 4; y += 0.1) expect(owner(p, [1.011 - y / 4, y])).toBe('a')
})

it('follows a curved wall', () => {
  const p = bendWall(home([room('a', rect(0.2))], rect(), 0.03), '3', 0.5)
  const x = Math.min(...p.walls.map((w) => w.a[0]))
  expect(owner(p, [x + 0.03, 2])).toBe('a')
  expect(owner(p, [x - 0.03, 2])).toBeUndefined()
})

it.each(['door', 'double-door', 'folding-door', 'sliding-door', 'opening'] as const)('splits a %s at the wall center', (kind) => {
  const p = home([room('a', rect(0, 2.95)), room('b', rect(3.3))])
  p.walls.push({ ...p.walls[0], id: 'divider', a: [3, 0], b: [3, 4] })
  const opening = { id: 'o', wallId: 'divider', kind, t: 0.5, width: 1, height: 2, sill: 0 }
  p.openings = [{ ...opening, kind: 'window', sill: 0.9 }]
  expect(owner(p, [2.98, 2])).toBeUndefined()
  p.openings = [opening]
  expect(owner(p, [2.99, 2])).toBe('a')
  expect(owner(p, [3.01, 2])).toBe('b')
  expect(owner(p, [3.01, 1.49])).toBeUndefined()
  p.rooms = p.rooms.slice(0, 1)
  expect(owner(p, [3.04, 2])).toBe('a')
  expect(owner(p, [3.051, 2])).toBeUndefined()
  p.openings = [{ ...opening, wallId: '3' }]
  expect(owner(p, [-0.04, 2])).toBeUndefined()
  p.rooms = [room('a', rect(0.05, 2.95))]
  expect(owner(p, [-0.04, 2])).toBe('a')
  expect(owner(p, [-0.051, 2])).toBeUndefined()
})

it('shares the strip above a narrow room wrapped by a U-shaped room', () => {
  const p = home([
    room('U', [[0, 0.45], [2, 0.45], [2, 3], [3, 3], [3, 0.45], [5, 0.45], [5, 4], [0, 4]]),
    room('middle', [[2, 0.45], [3, 0.45], [3, 3], [2, 3]]),
  ])
  expect(owner(p, [2.5, 0.2])).toBe('middle')
  expect(owner(p, [1, 0.2])).toBe('U')
  expect(owner(p, [4, 0.2])).toBe('U')
})

it('keeps strips together across unrelated corners in a rotated 64-room home', () => {
  const p = emptyProject(), c = Math.cos(0.07), s = Math.sin(0.07)
  for (let i = 0; i < 64; i++) {
    const box = (dx: number, dy: number): Vec2[] =>
      [[dx, dy], [5 - dx, dy], [5 - dx, 4 - dy], [dx, 4 - dy]].map(([u, v]) => {
        const x = i % 8 * 5 + u, y = Math.floor(i / 8) * 4 + v
        return [x * c - y * s, x * s + y * c]
      })
    p.rooms.push(room(String(i), box(0.2, 0.3)))
    for (const w of home([], box(0, 0)).walls) p.walls.push({ ...w, id: String(p.walls.length) })
  }
  const gaps = floorGaps(p)
  expect(gaps.size).toBe(64)
  expect([...gaps.values()].flat().length).toBeLessThan(3000)
})
