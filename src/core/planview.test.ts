import { describe, expect, it } from 'vitest'
import { labelSize, pinch, zoomAt } from './planview'

const view = { s: 50, ox: 10, oy: 20 }

describe('the plan on the screen', () => {
  it('zooms around a point, within limits', () => {
    const z = zoomAt(view, [110, 70], 2)
    expect(z.s).toBe(100)
    // The plan point under the pointer: 2 m across, 1 m down.
    expect([2 * z.s + z.ox, 1 * z.s + z.oy]).toEqual([110, 70])
    expect(zoomAt(view, [0, 0], 1000).s).toBe(400)
    expect(zoomAt(view, [0, 0], 0.0001).s).toBe(4)
  })

  it('follows two fingers: spread apart, it zooms, and moved together, it slides', () => {
    const z = pinch(view, [[100, 100], [200, 100]], [[80, 160], [280, 160]])
    expect(z.s).toBe(100)
    const at = [(150 - view.ox) / view.s, (100 - view.oy) / view.s]
    expect(at[0] * z.s + z.ox).toBeCloseTo(180)
    expect(at[1] * z.s + z.oy).toBeCloseTo(160)
    expect(pinch(view, [[0, 0], [100, 0]], [[5, 7], [105, 7]])).toEqual({ s: 50, ox: 15, oy: 27 })
  })

  it('shrinks a label to fit, and leaves it out when nobody could read it', () => {
    expect(labelSize('WC', 100)).toBe(12)
    expect(labelSize('Master Bedroom', 80)).toBeCloseTo(10.2, 1)
    expect(labelSize('Master Bedroom', 40)).toBe(0)
  })
})
