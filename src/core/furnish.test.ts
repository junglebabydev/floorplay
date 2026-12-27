import { describe, expect, it } from 'vitest'
import { FURNITURE_KINDS } from './catalog'
import { furnish, withinRoom } from './furnish'
import type { FurnitureKind, Room } from './types'

const room = (name: string, x: number): Room => ({ id: name, name, polygon: [[x, 0], [x + 5, 0], [x + 5, 4], [x, 4]], floor: 'plain', floorColor: '#ffffff' })
const home = { walls: [], openings: [], stairs: [], rooms: [room('Living', 0), room('Kitchen', 6)], furniture: [] }
const piece = (kind: FurnitureKind, where?: string) => { const { label, w, d, h, color } = FURNITURE_KINDS[kind]; return { room: where, item: { id: `${kind}-${Math.random()}`, kind, name: label, w, d, h, color } } }

describe('Furnishing a home', () => {
  it('stands the TV on the console, and a second TV somewhere else', () => {
    const { items } = furnish(home, [piece('tv', 'Living'), piece('tv', 'Living'), piece('tv-console', 'Living')])
    const con = items.find((f) => f.kind === 'tv-console')!, [a, b] = items.filter((f) => f.kind === 'tv')
    expect(a).toMatchObject({ x: con.x, y: con.y, rotation: con.rotation, elevation: con.h })
    expect([b.x, b.y]).not.toEqual([con.x, con.y])
  })

  it('lines kitchen pieces up in the kitchen', () => {
    const { items, unplaced } = furnish(home, [piece('kitchen-counter'), piece('hob'), piece('fridge')])
    expect(unplaced).toEqual([])
    expect(items.every((f) => f.x > 6)).toBe(true)
  })

  it('still adds a fitting when the home has no room for it', () => {
    expect(furnish({ ...home, rooms: [home.rooms[0]] }, [piece('fridge')]).items).toHaveLength(1)
  })

  it('keeps an estimated size inside its room', () => {
    expect(withinRoom({ w: 6, d: 0.9 }, home.rooms[0])).toEqual({ w: 4.75, d: 0.9 })
    expect(withinRoom({ w: 2, d: 0.9 }, home.rooms[0])).toEqual({ w: 2, d: 0.9 })
  })
})
