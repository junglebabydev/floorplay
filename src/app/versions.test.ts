import { describe, expect, it } from 'vitest'
import { sampleProject } from '../core/sample'
import type { Project } from '../core/types'
import { addVersion, bigChange, KEEP, openVersion, type History } from './versions'

const PNG = 'data:image/png;base64,iVBORw0KGgo='
const SAMPLE = sampleProject()
const home = (n = 0): Project => {
  const p = SAMPLE
  return { ...p, updatedAt: new Date(1e12 + n * 1000).toISOString(), image: { dataUrl: PNG, width: 10, height: 10, scale: 1, x: 0, y: 0, opacity: 1, visible: true }, furniture: p.furniture.map((f, i) => (i < 2 ? { ...f, photo: PNG } : f)) }
}
const none: History = { list: [], pictures: [] }

describe('earlier versions of a home', () => {
  it('gives back the home as it was, and stores a picture once', async () => {
    const h = await addVersion(await addVersion(none, home(1)), home(2), 'With the big sofa')
    expect(h.pictures).toEqual([PNG])
    expect(JSON.stringify(h.list)).not.toContain('base64')
    expect(h.list.map((v) => v.name)).toEqual(['With the big sofa', undefined])
    expect(await openVersion(h, h.list[1])).toEqual(home(1))
  })

  it('keeps named versions when automatic ones pile up, and drops unused pictures', async () => {
    let h = await addVersion(none, { ...home(0), image: { ...home().image!, dataUrl: 'data:old' } })
    h = await addVersion(h, home(1), 'Mine')
    for (let i = 2; i < KEEP.auto + 6; i++) h = await addVersion(h, home(i))
    expect(h.list).toHaveLength(KEEP.auto + 1)
    expect(h.list.at(-1)!.name).toBe('Mine')
    expect(h.pictures).toEqual([PNG])
  })

  it('knows a big change from a small one', () => {
    const p = home()
    expect(bigChange(p, { ...p, furniture: p.furniture.slice(1) })).toBe(false)
    expect(bigChange(p, { ...p, furniture: [] })).toBe(true)
    expect(bigChange(p, { ...p, walls: p.walls.map((w) => ({ ...w, id: `${w.id}x` })) })).toBe(true)
    expect(bigChange(p, { ...p, walls: p.walls.slice(1) })).toBe(false)
  })
})
