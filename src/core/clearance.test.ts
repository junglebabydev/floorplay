import { describe, expect, it } from 'vitest'
import { FURNITURE_KINDS } from './catalog'
import { clearances, gapText } from './clearance'
import { dist } from './geometry'
import type { FurnitureItem, FurnitureKind, Opening, Vec2, Wall } from './types'

const wall = (id: string, a: Vec2, b: Vec2): Wall => ({ id, a, b, thickness: 0.2, height: 2.7 })
/** A 5 x 4 m room, measured between wall centrelines; 4.8 x 3.8 m inside. */
const walls = [wall('n', [0, 0], [5, 0]), wall('e', [5, 0], [5, 4]), wall('s', [5, 4], [0, 4]), wall('w', [0, 4], [0, 0])]
const at = (kind: FurnitureKind, x: number, y: number, rotation = 0, more: Partial<FurnitureItem> = {}): FurnitureItem => {
  const { label, w, d, h, color } = FURNITURE_KINDS[kind]
  return { id: kind, kind, name: label, w, d, h, color, x, y, rotation, ...more }
}
const openings: Opening[] = [{ id: 'd', wallId: 's', kind: 'opening', t: 0.1, width: 0.9, height: 2.1, sill: 0 }]
const gaps = (item: FurnitureItem, others: FurnitureItem[] = [], w = walls) => Object.fromEntries(clearances({ walls: w, openings, furniture: [item, ...others] }, item).map((g) => [g.side, g]))

describe('space around a piece', () => {
  it('measures to the face of the wall on every side', () => {
    const g = gaps(at('sofa', 2, 1, 0, { w: 2, d: 1 }))
    expect(g.back).toMatchObject({ to: 'wall' })
    expect(g.back.distance).toBeCloseTo(0.4)
    expect(g.front.distance).toBeCloseTo(2.4)
    // Facing the front of the sofa, its left is where you see it.
    expect(g.left.distance).toBeCloseTo(0.9)
    expect(g.right.distance).toBeCloseTo(1.9)
    for (const x of Object.values(g)) expect(dist(x.from, x.end)).toBeCloseTo(x.distance)
  })

  it('says when the thing in line is a doorway', () => {
    expect(gaps(at('sofa', 4.4, 2, 0, { w: 0.8 })).front).toMatchObject({ to: 'doorway', distance: expect.closeTo(1.425) })
  })

  it('turns with the piece', () => {
    const g = gaps(at('sofa', 2, 2, 90, { w: 2, d: 1 }))
    // Turned a quarter clockwise, the front faces left on the page.
    expect(g.front.distance).toBeCloseTo(1.4)
    expect(g.back.distance).toBeCloseTo(2.4)
  })

  it('stops at the nearest piece in line, by name', () => {
    const table = at('coffee-table', 2, 2.2, 0, { w: 1, d: 0.6 })
    expect(gaps(at('sofa', 2, 1, 0, { w: 2, d: 1 }), [table]).front).toMatchObject({ to: 'Coffee table', distance: expect.closeTo(0.4) })
    // Beside the sofa's path, not in front of it.
    expect(gaps(at('sofa', 2, 1, 0, { w: 2, d: 1 }), [{ ...table, x: 3.5 }]).front.to).toBe('wall')
  })

  it('gives 0 for pieces that touch or overlap, and ignores rugs', () => {
    const sofa = at('sofa', 2, 1, 0, { w: 2, d: 1 })
    expect(gaps(sofa, [at('side-table', 3.25, 1)]).right.distance).toBeCloseTo(0)
    expect(gaps(sofa, [at('armchair', 3, 1)]).right.distance).toBe(0)
    expect(gaps(sofa, [at('rug', 2, 2)]).front.to).toBe('wall')
    expect(gaps(at('rug', 2, 2), [sofa]).back.to).toBe('wall')
  })

  it('compares only what is at the same height', () => {
    const cabinet = at('wall-cabinet', 1, 0.3, 0, { elevation: 1.45 }), counter = at('kitchen-counter', 2.2, 0.4), fridge = at('fridge', 2.2, 0.45)
    expect(gaps(cabinet, [counter]).right.to).toBe('wall')
    expect(gaps(cabinet, [fridge]).right.to).toBe('Fridge')
  })

  it('says nothing about an open side', () => {
    expect(gaps(at('sofa', 2, 1), [], [walls[0]]).front).toBeUndefined()
  })

  it('measures to the nearest corner of a turned piece', () => {
    const g = gaps(at('sofa', 2, 1, 0, { w: 2, d: 1 }), [at('ottoman', 2, 2.5, 45, { w: 0.6, d: 0.6 })])
    expect(g.front.distance).toBeCloseTo(1 - 0.3 * Math.SQRT2)
    expect(g.front.end[0]).toBeCloseTo(2)
  })

  it('writes distances the way people say them', () => {
    expect([0.04, 0.85, 0.996, 1.236].map(gapText)).toEqual(['4 cm', '85 cm', '1.00 m', '1.24 m'])
  })
})
