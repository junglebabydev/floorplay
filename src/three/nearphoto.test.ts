import { describe, expect, it } from 'vitest'
import { lookCode } from '../core/nearphoto'
import { sampleProject } from '../core/sample'
import { tourShots } from '../core/tour'
import { SAMPLE_CODE, tourLightMatches } from '../app/nearphoto'
import { bakeScene } from './bakescene'
import { buildInterior } from './interior'
import { unpack } from './nearphoto'

const pack = (files: Record<string, number[]>, cut = 0) => {
  const about = new TextEncoder().encode(JSON.stringify({ zones: {}, lamps: [], files: Object.entries(files).map(([name, b]) => ({ name, size: b.length })) }))
  const body = Object.values(files).flat(), out = new Uint8Array(8 + about.length + body.length)
  out.set(new TextEncoder().encode('FNP1'))
  new DataView(out.buffer).setUint32(4, about.length, true)
  out.set(about, 8)
  out.set(body, 8 + about.length)
  return out.buffer.slice(0, out.length - cut)
}

describe('Near-photo homes', () => {
  const home = sampleProject()

  it('knows when the light is out of date, and when it is not', () => {
    const code = lookCode(home)
    expect(lookCode({ ...home, id: 'x', name: 'Other', updatedAt: '2020', furniture: home.furniture.map((f) => ({ ...f, id: f.id + 'b', name: 'My piece' })) })).toBe(code)
    expect(lookCode({ ...home, furniture: home.furniture.map((f, i) => (i ? f : { ...f, x: f.x + 0.1 })) })).not.toBe(code)
    expect(lookCode({ ...home, rooms: home.rooms.map((r, i) => (i ? r : { ...r, floorColor: '#123456' })) })).not.toBe(code)
    expect(lookCode({ ...home, walls: home.walls.map((w, i) => (i ? w : { ...w, leftColor: '#123456' })) })).not.toBe(code)
    expect(lookCode({ ...home, rooms: home.rooms.map((r, i) => (i ? r : { ...r, floorPicture: { dataUrl: 'data:image/png;base64,AA==', width: 1, ratio: 1 } })) })).not.toBe(code)
  })

  // When this fails, the sample home changed: make public/nearphoto/sample.bin again (README, "Near-photo walking").
  it('ships light that belongs to the sample home', () => expect(SAMPLE_CODE).toBe(lookCode(home)))

  it('uses only matching light for furnished tours with supported rooms', () => {
    const edited = { ...home, furniture: home.furniture.slice(1) }
    expect(tourLightMatches(home, {}, undefined)).toBe(true)
    expect(tourLightMatches(edited, {}, undefined)).toBe(false)
    expect(tourLightMatches(edited, {}, SAMPLE_CODE)).toBe(false)
    expect(tourLightMatches(edited, {}, lookCode(edited))).toBe(true)
    expect(tourLightMatches(home, { showFurniture: false }, SAMPLE_CODE)).toBe(false)
    expect(tourLightMatches({ ...home, roof: { kind: 'hip', pitch: 30, overhang: 0.3 } }, { showRoof: true }, SAMPLE_CODE)).toBe(false)
    const sloped = sampleProject()
    sloped.rooms[0].ceiling = { shape: 'slope', low: 2, high: 3, side: 'left' }
    expect(tourLightMatches(sloped, {}, lookCode(sloped))).toBe(false)
  })

  it('reports blocked tour views even when the door is already hidden', () => {
    const { house, shots } = tourShots(home)
    const floor = buildInterior(house[0], { cell: 1000, furniture: true })
    floor.poseDoors()
    try {
      const blocked = shots.filter((shot) => {
        const view = shot.roomView
        if (!view) return false
        const { pos } = shot.pose(0)
        const check = () => floor.clearDoors([pos[0], pos[2]], view.ahead)
        const hidden = check()
        expect(check(), shot.title).toBe(hidden)
        return hidden
      })
      expect(blocked.map((s) => s.title.split(' · ').pop())).toEqual(['Utility', 'WC', 'Powder', 'Store'])
    } finally {
      floor.dispose()
    }
  })

  it('describes the whole home for the light job, without names', () => {
    const s = bakeScene(home)
    expect(s.items).toHaveLength(home.furniture.length)
    expect(s.items.every((i) => i.shape.length > 0)).toBe(true)
    expect(s.floors[0].rooms).toHaveLength(home.rooms.length)
    expect(s.floors[0].windows.length).toBeGreaterThan(0)
    for (const tag of ['wall', 'floor', 'ceiling', 'opening', 'glass']) expect(s.meshes.some((m) => m.tag === tag), tag).toBe(true)
    for (const m of s.meshes) { expect(m.pos.length % 9).toBe(0); expect(m.pos.every(Number.isFinite)).toBe(true) }
    const text = JSON.stringify(s)
    for (const f of home.furniture) expect(text).not.toContain(f.name)
  })

  it('splits the file into its parts, and refuses one that is cut off or something else', () => {
    const { part } = unpack(pack({ a: [1, 2], b: [3] }))
    expect([...new Uint8Array(part('a')!)]).toEqual([1, 2])
    expect([...new Uint8Array(part('b')!)]).toEqual([3])
    expect(part('c')).toBeUndefined()
    expect(() => unpack(pack({ a: [1, 2] }, 1))).toThrow(/not complete/)
    expect(() => unpack(new ArrayBuffer(20))).toThrow(/not a near-photo/)
  })
})
