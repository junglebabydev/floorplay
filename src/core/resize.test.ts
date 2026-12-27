import { describe, expect, it } from 'vitest'
import { dist, rotate } from './geometry'
import { FURNITURE_KINDS } from './catalog'
import { clearances } from './clearance'
import { CORNERS, EDGES, fromCm, handleAt, handleCursor, resizeItem, sizeTo, toCm, type Handle } from './resize'
import type { FurnitureItem, Vec2, Wall } from './types'

const sofa = { x: 2, y: 3, w: 2.2, d: 0.95, rotation: 0 }
const opposite = ([x, y]: Handle): Handle => [-x, -y] as unknown as Handle

describe('dragging an edge or corner', () => {
  it('changes only the width from the right edge, and keeps the left edge still', () => {
    const r = resizeItem(sofa, [1, 0], [3.1, 3], [2.9, 3.4])
    expect(r).toMatchObject({ w: 2, d: 0.95, y: 3 })
    expect(r.x - r.w / 2).toBeCloseTo(0.9)
  })

  it('keeps the other side still for every handle at any angle', () => {
    for (const rotation of [0, 37, 90, 180, 270]) for (const h of [...CORNERS, ...EDGES]) {
      const it0 = { ...sofa, rotation }, from = handleAt(it0, h)
      const by = rotate([h[0] * 0.3, h[1] * 0.2], rotation), to: Vec2 = [from[0] + by[0], from[1] + by[1]]
      const r = { ...it0, ...resizeItem(it0, h, from, to) }
      expect(r.w).toBeCloseTo(h[0] ? 2.5 : 2.2)
      expect(r.d).toBeCloseTo(h[1] ? 1.15 : 0.95)
      expect(dist(handleAt(r, opposite(h)), handleAt(it0, opposite(h)))).toBeCloseTo(0)
      expect(dist(handleAt(r, h), to)).toBeCloseTo(0)
    }
  })

  it('ends on whole centimetres, and leaves a size alone until it is really dragged', () => {
    expect(resizeItem(sofa, [1, 0], [0, 0], [0.1234, 0]).w).toBe(2.32)
    const exact = { ...sofa, w: 0.595 }
    expect(resizeItem(exact, [1, 1], [0, 0], [0.004, 0.1])).toMatchObject({ w: 0.595, d: 1.05 })
  })

  it('never turns a piece inside out', () => {
    const r = resizeItem(sofa, [-1, 0], [0, 0], [9, 0])
    expect(r.w).toBe(0.05)
    expect(r.x + r.w / 2).toBeCloseTo(3.1)
    expect(resizeItem({ ...sofa, d: 0.02 }, [0, 1], [0, 0], [0, -1]).d).toBe(0.02)
  })

  it('shows the pointer for the direction on screen', () => {
    expect(handleCursor([1, 0], 0)).toBe('ew-resize')
    expect(handleCursor([1, 0], 90)).toBe('ns-resize')
    expect(handleCursor([1, 1], 0)).toBe('nwse-resize')
    expect(handleCursor([-1, 1], 0)).toBe('nesw-resize')
    expect(handleCursor([-1, -1], 270)).toBe('nesw-resize')
  })
})

/** Three units in a row against the wall at the top, whose face is at y = 0.1. The room ends at x = 4.9. */
const wall = (id: string, a: Vec2, b: Vec2): Wall => ({ id, a, b, thickness: 0.2, height: 2.7 })
const unit = (id: string, x: number): FurnitureItem => ({ ...FURNITURE_KINDS['kitchen-counter'], id, kind: 'kitchen-counter', name: id, w: 0.6, d: 0.6, x, y: 0.4, rotation: 0 })
const kitchen = { walls: [wall('n', [0, 0], [5, 0]), wall('e', [5, 0], [5, 4])], openings: [], furniture: [unit('a', 1.3), unit('b', 1.9), unit('c', 4)] }
const [a, b, c] = kitchen.furniture

describe('a piece in a row or against a wall', () => {
  it('keeps the touching side still when a size is typed', () => {
    const wide = sizeTo(kitchen, b, 'w', 0.8)
    expect(wide.x - wide.w / 2).toBeCloseTo(1.6)
    const left = sizeTo(kitchen, a, 'w', 0.8)
    expect(left.x + left.w / 2).toBeCloseTo(1.6)
    const deep = sizeTo(kitchen, b, 'd', 0.65)
    expect(deep.y - deep.d / 2).toBeCloseTo(0.1)
  })

  it('counts the small gap that new pieces are placed with as against the wall', () => {
    const off = { ...b, y: 0.45 }
    const deep = sizeTo({ ...kitchen, furniture: [off] }, off, 'd', 0.7)
    expect(deep.y - deep.d / 2).toBeCloseTo(0.15)
  })

  it('grows from the middle when nothing touches it', () => {
    expect(sizeTo(kitchen, c, 'w', 0.8)).toMatchObject({ x: 4, w: 0.8, d: 0.6 })
  })

  it('meets a wall or a neighbour when the edge comes close, and keeps clear otherwise', () => {
    const gaps = clearances(kitchen, c)
    expect(resizeItem(c, [1, 0], [0, 0], [0.57, 0], gaps).w).toBeCloseTo(1.2)
    expect(resizeItem(c, [1, 0], [0, 0], [0.5, 0], gaps).w).toBe(1.1)
    const met = resizeItem(c, [-1, 0], [0, 0], [-1.52, 0], gaps)
    expect(met.x - met.w / 2).toBeCloseTo(2.2)
    // A side that touches already can still be moved a little.
    expect(resizeItem(b, [-1, 0], [0, 0], [0.02, 0], clearances(kitchen, b)).w).toBe(0.58)
  })
})

describe('typed sizes', () => {
  it('waits while the box is empty or not a size', () => {
    for (const t of ['', ' ', '0', '-', '-5', 'x']) expect(fromCm(t)).toBeNull()
  })
  it('keeps millimetres exactly', () => {
    expect(fromCm('180')).toBe(1.8)
    expect(fromCm('59.5')).toBe(0.595)
    expect(toCm(0.595)).toBe(59.5)
    expect(toCm(0.012)).toBe(1.2)
  })
})
