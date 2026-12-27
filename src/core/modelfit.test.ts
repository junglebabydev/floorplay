import { describe, expect, it } from 'vitest'
import { fitScale, guessTurn, nextTurn, squareYaw, stretched, turnedSize } from './modelfit'
import { addFloor, openFloor, openFloorId } from './floors'
import type { ModelRef } from './types'
import { allPieces, editPiece } from './pieces'
import { sampleProject } from './sample'

/** Corner and in-between points of boxes given as x0, x1, y0, y1, z0, z1. */
const cloud = (...boxes: number[][]) => {
  const out: number[] = []
  for (const [x0, x1, y0, y1, z0, z1] of boxes) for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) for (let k = 0; k <= 4; k++) out.push(x0 + ((x1 - x0) * i) / 4, y0 + ((y1 - y0) * j) / 4, z0 + ((z1 - z0) * k) / 4)
  return out
}
/** Turns points clockwise seen from above (x right, z towards you). */
const spin = (p: number[], deg: number) => {
  const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180), out = [...p]
  for (let i = 0; i < p.length; i += 3) { out[i] = p[i] * c - p[i + 2] * s; out[i + 2] = p[i] * s + p[i + 2] * c }
  return out
}
// A sofa 2 wide, 1 deep and 1 high, with its back at -z.
const SOFA = cloud([-1, 1, 0, 0.45, -0.5, 0.5], [-1, 1, 0.45, 1, -0.5, -0.3])

describe('fitting a model to a piece', () => {
  it('stretches it to exactly the size given, whichever way it is turned', () => {
    const item = { w: 2.2, d: 0.95, h: 0.8 }
    for (const turn of [0, 90, 180, 270] as const) {
      const m = { turn, size: [2, 1, 1] as ModelRef['size'] }, k = fitScale(item, m)
      turnedSize(m).forEach((v, i) => expect(v * k[i]).toBeCloseTo([2.2, 0.95, 0.8][i]))
    }
    expect(nextTurn(270)).toBe(0)
  })

  it('says so when the size and the shape do not match', () => {
    expect(stretched({ w: 2, d: 1, h: 1 }, { turn: 0, size: [4, 2, 2.2] })).toBeNull()
    expect(stretched({ w: 2, d: 0.5, h: 1 }, { turn: 0, size: [4, 2, 2] })).toEqual({ d: 1, h: 1 })
  })

  it('straightens a model made from a photo at an angle, and leaves round ones alone', () => {
    expect(squareYaw(SOFA)).toBe(0)
    expect(Math.abs(squareYaw(spin(SOFA, 30)) + 30)).toBeLessThanOrEqual(1)
    expect(Math.abs(squareYaw(spin(SOFA, -20)) - 20)).toBeLessThanOrEqual(1)
    const round = Array.from({ length: 360 }, (_, a) => [Math.cos(a), 0, Math.sin(a)]).flat()
    expect(squareYaw(round)).toBe(0)
  })

  it('finds the front from the long side and the tall back', () => {
    const sofa = { kind: 'sofa' as const, w: 2.2, d: 0.95 }
    for (const deg of [0, 90, 180, 270] as const) {
      const size: ModelRef['size'] = deg % 180 ? [1, 2, 1] : [2, 1, 1]
      expect(guessTurn(sofa, size, spin(SOFA, deg))).toBe((360 - deg) % 360)
    }
    // A square chair: only the back can tell.
    const chair = cloud([-0.25, 0.25, 0, 0.45, -0.25, 0.25], [0.2, 0.25, 0.45, 0.9, -0.25, 0.25])
    expect(guessTurn({ kind: 'dining-chair', w: 0.45, d: 0.5 }, [0.5, 0.5, 0.9], chair)).toBe(270)
    expect(guessTurn({ kind: 'coffee-table', w: 1.2, d: 0.6 }, [0.6, 1.2, 0.4], SOFA)).toBe(90)
  })
})

describe('pieces on every floor', () => {
  it('finds and changes a piece on a floor that is not open', () => {
    const p = sampleProject(), up = { ...p.furniture[0], id: 'up' }
    const other = addFloor(p, 'upstairs')
    const home = openFloor({ ...other, furniture: [up] }, openFloorId(p))
    expect(allPieces(home)).toHaveLength(p.furniture.length + 1)
    const next = editPiece(home, 'up', { name: 'Upstairs' })
    expect(next.otherFloors![0].furniture[0].name).toBe('Upstairs')
    expect(next.furniture).toBe(p.furniture)
    expect(editPiece(p, 'none', {})).toEqual(p)
  })
})
