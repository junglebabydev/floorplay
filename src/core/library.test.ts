import { Box3 } from 'three'
import { readModel } from '../three/models'
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FURNITURE_KINDS } from './catalog'
import { fromLibrary, libraryFile, libraryItem, libraryModel, loadLibrary, lookAlike, searchLibrary } from './library'
import { sampleProject } from './sample'

const all = await loadLibrary()

describe('furniture library', () => {
  it('has a model and a picture for every piece, a believable size and a safe name', () => {
    expect(all.length).toBeGreaterThan(250)
    expect(new Set(all.map((l) => l.id)).size).toBe(all.length)
    for (const l of all) {
      expect(FURNITURE_KINDS[l.kind], l.name).toBeTruthy()
      const { id } = libraryModel(l)
      expect(fromLibrary(id)).toBe(true)
      expect(existsSync(`public/furniture/${libraryFile(id)}`), l.name).toBe(true)
      expect(existsSync(`public/furniture/${l.id}.webp`), l.name).toBe(true)
      expect(Math.max(...l.size), l.name).toBeLessThan(3.5)
      expect(Math.min(...l.size), l.name).toBeGreaterThan(0)
      expect(l.color).toMatch(/^#[0-9a-f]{6}$/)
    }
    // Nothing left over, and light enough to open on a phone.
    const files = readdirSync('public/furniture')
    expect(files).toHaveLength(all.length * 2)
    for (const f of files) expect(statSync(`public/furniture/${f}`).size, f).toBeLessThan(450_000)
  })

  it.each(['FLOORSHOJI', 'FLOORMASSG'])('loads %s centered on the floor at its listed size', async (id) => {
    const piece = all.find((l) => l.id === id)!
    const item = libraryItem(piece)
    expect(item.elevation).toBeUndefined()
    expect(lookAlike(item, all)).toBeUndefined()
    const model = await readModel(new Blob([new Uint8Array(readFileSync(`public/furniture/${id}.glb`))]))
    const { min, max } = new Box3().setFromObject(model)
    expect(min.y).toBeCloseTo(0, 5)
    expect(min.x + max.x).toBeCloseTo(0, 5)
    expect(min.z + max.z).toBeCloseTo(0, 5)
    expect([max.x - min.x, max.z - min.z, max.y].map(v => +v.toFixed(3))).toEqual(piece.size)
  })

  it('takes no other name for a file of ours', () => {
    for (const id of ['lib-../../etc', 'lib-B07B4L6C47/..', 'a1b2c3', 'lib-', 'LIB-B07B4L6C47']) expect(fromLibrary(id)).toBe(false)
  })

  it('finds pieces by words in any order', () => {
    expect(searchLibrary(all, 'velvet green').every((l) => /green velvet/i.test(l.name))).toBe(true)
    expect(searchLibrary(all, 'gray').length).toBe(searchLibrary(all, 'grey').length)
    expect(searchLibrary(all, '', 'Beds').every((l) => l.kind === 'bed')).toBe(true)
    expect(searchLibrary(all, 'spaceship')).toEqual([])
  })

  it('distinguishes the screen from the massage table', () => {
    const pieces = all.filter((l) => l.id === 'FLOORSHOJI' || l.id === 'FLOORMASSG')
    expect(searchLibrary(pieces, 'screen')).toMatchObject([{ id: 'FLOORSHOJI' }])
    expect(searchLibrary(pieces, 'massage')).toMatchObject([{ id: 'FLOORMASSG' }])
    expect(searchLibrary(pieces, 'table')).toMatchObject([{ id: 'FLOORMASSG' }])
  })

  it('hangs a picture and stands a tall mirror on the floor', () => {
    expect(libraryItem(all.find((l) => l.name === 'Sunset picture')!).elevation).toBeCloseTo(0.97)
    expect(libraryItem(all.find((l) => l.name === 'Tall oak mirror')!).elevation).toBeUndefined()
  })

  it('finds a look-alike of the same kind for most of the sample home, and none for a shape it does not have', () => {
    const pieces = sampleProject().furniture.filter((f) => all.some((l) => l.kind === f.kind))
    const found = pieces.map((f) => [f, lookAlike(f, all)] as const)
    expect(found.filter(([, l]) => l).length).toBeGreaterThan(pieces.length * 0.8)
    for (const [f, l] of found) if (l) expect(l.kind).toBe(f.kind)
    const sofa = { kind: 'sofa' as const, name: 'Sofa', w: 2.2, d: 0.9, h: 0.8, color: '#1d3b2a' }
    expect(lookAlike(sofa, all)?.name).toMatch(/green/i)
    expect(lookAlike({ ...sofa, d: 3 }, all)).toBeUndefined()
    expect(lookAlike({ kind: 'dining-chair', name: 'Dining chair', w: 0.45, d: 0.5, h: 0.95, color: '#888888' }, all)?.section).toBe('Dining chairs')
    // Wood brown is nearer to oak than to red.
    expect(lookAlike({ kind: 'dining-chair', name: 'Chair', w: 0.45, d: 0.5, h: 0.84, color: '#a8743f' }, all)?.name).not.toMatch(/red/i)
  })
})
