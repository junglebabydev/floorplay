import { describe, expect, it } from 'vitest'
import { measureFrame, pickFrames, samplesFor, type FrameSample } from './frames'

const W = 32, H = 24
const paint = (fn: (x: number, y: number) => number) => Array.from({ length: W * H * 4 }, (_, i) => (i % 4 === 3 ? 255 : fn(Math.floor(i / 4) % W, Math.floor(i / 4 / W))))
/** A view of one room: the colour says which. */
const view = (t: number, room: number, sharpness = 100, light = 0.5): FrameSample => ({ t, sharpness, detail: 1, light, look: Array.from({ length: 12 }, (_, i) => (i % 4 === room ? 1 : 0.2)) })

describe('Stills from a video', () => {
  it('sees that a crisp frame is sharper than a blurred one', () => {
    const crisp = measureFrame(0, paint((x) => (x % 8 < 4 ? 220 : 40)), W, H)
    const blurred = measureFrame(0, paint((x) => 130 + 90 * Math.sin((x / 8) * 2 * Math.PI)), W, H)
    expect(crisp.sharpness).toBeGreaterThan(blurred.sharpness * 2)
    expect(crisp.light).toBeCloseTo(130 / 255, 1)
  })

  it('takes one crisp still of each room, in filming order', () => {
    const samples = [0, 1, 2].flatMap((room) => [view(room * 4, room, 10), view(room * 4 + 1, room, 100), view(room * 4 + 2, room, 12), view(room * 4 + 3, room, 9)])
    expect(pickFrames(samples, 12)).toEqual([1, 5, 9])
  })

  it('never takes more than asked, and spreads them out', () => {
    const samples = Array.from({ length: 40 }, (_, i): FrameSample => ({ ...view(i, 0), look: Array.from({ length: 12 }, (_, k) => Math.abs(Math.sin(i * 0.7 + k))) }))
    const times = pickFrames(samples, 6)
    expect(times).toHaveLength(6)
    expect(times[5] - times[0]).toBeGreaterThan(20)
  })

  it('leaves out black frames, and gives nothing for a black video', () => {
    expect(pickFrames([view(0, 0, 100, 0.01), view(1, 1)], 5)).toEqual([1])
    expect(pickFrames([view(0, 0, 0, 0)], 5)).toEqual([])
  })

  it('looks at long videos no more than 90 times', () => {
    expect([3, 30, 600].map(samplesFor)).toEqual([12, 60, 90])
  })
})
