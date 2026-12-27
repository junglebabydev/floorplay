import { describe, expect, it } from 'vitest'
import { clock, momentAt, placeForZone, PLACES, sunAt, sunHours, sunLook, sunVector } from './sun'

const place = (name: string) => PLACES.find((p) => p.name === name)!
/** The highest the sun gets in a day, by its own geometry: 90 degrees less how far the place is from where the sun is overhead. */
const noon = (name: string, day: string) => {
  const p = place(name)
  return Array.from({ length: 1440 }, (_, m) => sunAt(momentAt(day, m, p.zone), p.lat, p.lon)).sort((a, b) => b.height - a.height)[0]
}

describe('the sun', () => {
  it('gets as high as it should, on the right side', () => {
    const june = noon('London', '2026-06-21'), december = noon('London', '2026-12-21')
    expect(june.height).toBeCloseTo(90 - 51.5 + 23.44, 0)
    expect(december.height).toBeCloseTo(90 - 51.5 - 23.44, 0)
    expect(june.bearing).toBeCloseTo(180, 0)
    const sydney = noon('Sydney', '2026-12-21')
    expect(sydney.height).toBeCloseTo(90 - (33.9 - 23.44), 0)
    expect(Math.min(sydney.bearing, 360 - sydney.bearing)).toBeLessThan(3)
  })

  it('comes up in the east and goes down in the west when days and nights are equal', () => {
    const p = place('Kuala Lumpur'), h = sunHours('2026-03-20', p)!
    expect(sunAt(momentAt('2026-03-20', h.up, p.zone), p.lat, p.lon).bearing).toBeCloseTo(90, -0.5)
    expect(sunAt(momentAt('2026-03-20', h.down, p.zone), p.lat, p.lon).bearing).toBeCloseTo(270, -0.5)
    expect(h.down - h.up).toBeGreaterThan(720)
    expect(h.down - h.up).toBeLessThan(735)
  })

  it('follows the clocks of the place, also in summer time', () => {
    expect(new Date(momentAt('2026-06-21', 12 * 60, 'Europe/London')).toISOString()).toBe('2026-06-21T11:00:00.000Z')
    expect(new Date(momentAt('2026-12-21', 12 * 60, 'Europe/London')).toISOString()).toBe('2026-12-21T12:00:00.000Z')
    expect(new Date(momentAt('2026-12-27', 60, 'Asia/Kuala_Lumpur')).toISOString()).toBe('2026-12-26T17:00:00.000Z')
    // Clocks went forward at 1 in the morning.
    expect(new Date(momentAt('2026-03-29', 3 * 60, 'Europe/London')).toISOString()).toBe('2026-03-29T02:00:00.000Z')
  })

  it('turns with north on the plan', () => {
    const near = (v: number[], w: number[]) => v.forEach((x, i) => expect(x).toBeCloseTo(w[i], 6))
    near(sunVector({ height: 0, bearing: 0 }, 0), [0, 0, -1])
    near(sunVector({ height: 0, bearing: 90 }, 0), [1, 0, 0])
    near(sunVector({ height: 0, bearing: 0 }, 90), [1, 0, 0])
    near(sunVector({ height: 90, bearing: 10 }, 0), [0, 1, 0])
  })

  it('has cities with real time zones, and finds the one for a zone', () => {
    for (const p of PLACES) expect(Number.isFinite(momentAt('2026-01-01', 0, p.zone)), p.name).toBe(true)
    expect(placeForZone('Asia/Kuala_Lumpur')!.name).toBe('Kuala Lumpur')
    expect(placeForZone('America/New_York')!.name).toBe('New York')
    expect(placeForZone('Nowhere/Land')).toBeUndefined()
  })

  it('reads as a clock, and fades at night', () => {
    expect([clock(0), clock(725), clock(1439), clock(1440)]).toEqual(['12:00 AM', '12:05 PM', '11:59 PM', '12:00 AM'])
    expect(sunLook(-5).strength).toBe(0)
    expect(sunLook(60)).toMatchObject({ strength: 1, sky: 1 })
  })
})
