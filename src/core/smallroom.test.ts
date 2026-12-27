import { describe, expect, it } from 'vitest'
import { storeysOf } from './floors'
import { bareEnds, outsideTest, splitOutside } from './outside'
import { sampleProject } from './sample'
import { backWish, cutBehind, gentleBack, roomBehind, viewSolids, type Lens } from './smallroom'
import { emptyProject, type FurnitureItem, type Project, type Vec2, type Wall } from './types'

const wall = (id: string, a: Vec2, b: Vec2, height = 2.7): Wall => ({ id, a, b, thickness: 0.1, height })
/** A 1.6 x 2.4 m bathroom next to a 5 x 5 m living room. Its top wall and the living room's are one wall. */
const home = (furniture: FurnitureItem[] = []): Project => ({
  ...emptyProject(),
  walls: [wall('n', [0, 0], [6.6, 0]), wall('w', [0, 0], [0, 2.4]), wall('bs', [0, 2.4], [1.6, 2.4]), wall('m', [1.6, 0], [1.6, 5]), wall('e', [6.6, 0], [6.6, 5]), wall('s', [1.6, 5], [6.6, 5])],
  openings: [{ id: 'd', wallId: 'm', kind: 'door', t: 0.24, width: 0.7, height: 2.1, sill: 0 }, { id: 'win', wallId: 'm', kind: 'window', t: 0.75, width: 1, height: 1.2, sill: 0.9 }],
  rooms: [
    { id: 'b', name: 'Bathroom', polygon: [[0, 0], [1.6, 0], [1.6, 2.4], [0, 2.4]], floor: 'tile', floorColor: '#cccccc' },
    { id: 'l', name: 'Living', polygon: [[1.6, 0], [6.6, 0], [6.6, 5], [1.6, 5]], floor: 'wood', floorColor: '#aa8866' },
  ],
  furniture,
})
const lens: Lens = { high: Math.tan(Math.PI * 31 / 180), wide: Math.tan(Math.PI * 31 / 180) * 16 / 9, tilt: 0 }
const UP = -Math.PI / 2
const solids = (p = home()) => viewSolids(storeysOf(p)[0])

describe('the view in small rooms', () => {
  it('steps back in a bathroom and not in a living room', () => {
    const [bath, living] = home().rooms
    expect(backWish(bath)).toBeGreaterThan(1.4)
    expect(backWish(living)).toBe(0)
    expect(backWish(undefined)).toBe(0)
  })

  it('goes through the wall behind, which is then cut away', () => {
    const back = roomBehind([0.8, 2], UP, 1.6, lens, solids())
    // The wall face is 0.35 m behind.
    expect(back).toBeGreaterThan(0.8)
    const cut = cutBehind([0.8, 2], UP, back, solids())!
    expect(cut.n[1]).toBeCloseTo(-1)
    expect(cut.at[1]).toBeCloseTo(2.35)
    expect(cutBehind([0.8, 2], UP, 0.2, solids())).toBeNull()
  })

  it('never shows anything beside the room', () => {
    const at: Vec2 = [0.8, 2], back = roomBehind(at, UP, 1.6, lens, solids())
    // The edges of the picture reach the cut inside the side walls.
    expect((2 + back - 2.35) * lens.wide).toBeLessThanOrEqual(0.75)
  })

  it('stays in the room when looking into a corner, or straight up', () => {
    const s = solids()
    for (const [facing, tilt] of [[UP + Math.PI / 4, 0], [UP, 1.2]] as const) {
      const back = roomBehind([0.8, 2], facing, 1.6, { ...lens, tilt }, s)
      expect(cutBehind([0.8, 2], facing, back, s)).toBeNull()
    }
  })

  it('changes gently while turning', () => {
    const s = solids()
    let last = gentleBack([0.8, 1.6], 0, 1.6, lens, s)
    for (let a = 0.02; a < Math.PI * 2; a += 0.02) {
      const next = gentleBack([0.8, 1.6], a, 1.6, lens, s)
      expect(Math.abs(next - last), `at ${a.toFixed(2)}`).toBeLessThan(0.3)
      last = next
    }
  })

  it('looks over a basin but not through a tall cabinet', () => {
    const box = (h: number): FurnitureItem => ({ id: 'f', kind: 'cabinet', name: 'Box', w: 0.8, d: 0.35, h, color: '#ffffff', x: 0.8, y: 2.17, rotation: 0 })
    const cut = (h: number) => cutBehind([0.8, 1.6], UP, 1, solids(home([box(h)])))!.at[1]
    expect(cut(0.8)).toBeCloseTo(2.35)
    expect(cut(2)).toBeCloseTo(1.995)
  })
})

describe('outside walls', () => {
  it('splits a wall where the outside begins, and keeps doors and windows with their part', () => {
    const { plan, outside } = splitOutside(home())
    const parts = plan.walls.filter((w) => w.id.startsWith('m~'))
    expect(parts.map((w) => outside.has(w.id))).toEqual([false, true])
    expect(parts[0].b[1]).toBeCloseTo(2.4, 0)
    expect(plan.openings.find((o) => o.id === 'd')!.wallId).toBe('m~0')
    const win = plan.openings.find((o) => o.id === 'win')!, w = parts[1]
    expect(win.wallId).toBe('m~1')
    expect(w.a[1] + (w.b[1] - w.a[1]) * win.t).toBeCloseTo(3.75)
    for (const id of ['n', 'w', 'bs', 'e', 's']) expect(outside.has(id), id).toBe(true)
    expect(bareEnds(plan.walls, outside)).toHaveLength(2)
  })

  it('takes a closed gap between rooms as inside, and a balcony as outside', () => {
    const p = home()
    p.rooms = [p.rooms[1]]
    expect(outsideTest(p)([0.8, 1.2])).toBe(false)
    p.rooms = home().rooms.map((r) => (r.id === 'b' ? { ...r, name: 'Balcony' } : r))
    expect(outsideTest(p)([0.8, 1.2])).toBe(true)
  })

  it('keeps every opening of the sample home where it was', () => {
    const p = sampleProject(), { plan } = splitOutside(p)
    const at = (q: Project, id: string) => { const o = q.openings.find((x) => x.id === id)!, w = q.walls.find((x) => x.id === o.wallId)!; return [0, 1].map((k) => w.a[k] + (w.b[k] - w.a[k]) * o.t) }
    for (const o of p.openings) at(p, o.id).forEach((v, k) => expect(at(plan, o.id)[k]).toBeCloseTo(v, 3))
  })
})
