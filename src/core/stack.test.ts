import { describe, expect, it } from 'vitest'
import { FURNITURE_KINDS } from './catalog'
import { findClashes } from './geometry'
import { settleTVs } from './stack'
import { emptyProject, type FurnitureItem, type FurnitureKind, type Project } from './types'

const piece = (id: string, kind: FurnitureKind, x: number, y: number, more: Partial<FurnitureItem> = {}): FurnitureItem => {
  const { w, d, h, color } = FURNITURE_KINDS[kind]
  return { id, kind, name: id, w, d, h, color, x, y, rotation: 0, ...more }
}
const home = (...furniture: FurnitureItem[]): Project => ({ ...emptyProject('Home'), furniture })
const edit = (p: Project, id: string, patch: Partial<FurnitureItem>) => settleTVs(p, { ...p, furniture: p.furniture.map((f) => (f.id === id ? { ...f, ...patch } : f)) })
const get = (p: Project, id: string) => p.furniture.find((f) => f.id === id)!

describe('a TV on its cabinet', () => {
  const apart = home(piece('cabinet', 'tv-console', 0, 0), piece('tv', 'tv', 0, 3))
  const on = edit(apart, 'tv', { y: 0.05 })

  it('goes on top when dragged there, without a clash, and comes down again', () => {
    expect(get(on, 'tv').elevation).toBe(0.55)
    expect(findClashes(on)).toEqual([])
    expect(get(edit(on, 'tv', { y: 3 }), 'tv').elevation).toBeUndefined()
  })
  it('goes up when the cabinet is moved under it', () => {
    expect(get(edit(apart, 'cabinet', { y: 3 }), 'tv')).toMatchObject({ y: 3, elevation: 0.55 })
  })
  it('moves, turns and changes height with the cabinet', () => {
    expect(get(edit(on, 'cabinet', { x: 1, y: 2 }), 'tv')).toMatchObject({ x: 1, y: 2.05, elevation: 0.55 })
    expect(get(edit(on, 'cabinet', { rotation: 90 }), 'tv')).toMatchObject({ x: -0.05, y: 0, rotation: 90, elevation: 0.55 })
    expect(get(edit(on, 'cabinet', { h: 0.7 }), 'tv').elevation).toBe(0.7)
  })
  it('comes down when the cabinet is removed', () => {
    expect(get(settleTVs(on, { ...on, furniture: on.furniture.filter((f) => f.id === 'tv') }), 'tv').elevation).toBeUndefined()
  })
  it('puts a copy dropped beside the cabinet on the floor', () => {
    const copy = { ...get(on, 'tv'), id: 'copy', y: 2 }
    expect(get(settleTVs(on, { ...on, furniture: [...on.furniture, copy] }), 'copy').elevation).toBeUndefined()
  })
  it('leaves a TV on the wall and a typed height alone', () => {
    const wall = home(piece('cabinet', 'tv-console', 0, 0), piece('tv', 'tv', 0, 0, { elevation: 1.1 }))
    expect(get(edit(wall, 'cabinet', { x: 2 }), 'tv')).toMatchObject({ x: 0, elevation: 1.1 })
    expect(get(edit(on, 'tv', { elevation: 1 }), 'tv').elevation).toBe(1)
  })
  it('still warns about a TV on its own floor stand', () => {
    const p = edit(home(piece('cabinet', 'tv-console', 0, 0), piece('tv', 'tv', 0, 3, { w: 1, h: 1.45 })), 'tv', { y: 0 })
    expect(findClashes(p)).toHaveLength(1)
  })
  it('puts right a home saved before this, on every floor', () => {
    const wrong = [piece('cabinet', 'tv-console', 0, 0), piece('tv', 'tv', 0, 0.05)]
    const upstairs = { id: 'up', level: 1, walls: [], openings: [], rooms: [], furniture: wrong.map((f) => ({ ...f, id: `${f.id}2` })) }
    const p = { ...home(...wrong), otherFloors: [upstairs] } as unknown as Project
    const fixed = settleTVs(p, p)
    expect(get(fixed, 'tv').elevation).toBe(0.55)
    expect(fixed.otherFloors![0].furniture[1].elevation).toBe(0.55)
    expect(settleTVs(fixed, fixed)).toBe(fixed)
  })
})
