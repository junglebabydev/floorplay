import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { buildHome } from '../three/scene'
import { planDrawing } from './drawing'
import { doorSwingZone, foldingPanels } from './geometry'
import { DOOR_COLOR, facingRooms, WALL_COLOR, wallPaint, wallSideNames } from './paint'
import { emptyProject, type Opening, type Project, type Room, type Vec2, type Wall } from './types'

const wall = (id: string, a: Vec2, b: Vec2, extra: Partial<Wall> = {}): Wall => ({ id, a, b, thickness: 0.1, height: 2.7, ...extra })
const room = (name: string, x0: number, x1: number, y0: number, y1: number, wallColor?: string): Room => ({ id: name, name, polygon: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], floor: 'tile', floorColor: '#cccccc', wallColor })
/** A bath and a bedroom above one hall. `mid` runs left to right between them, so its left side is up. */
const home = (mid: Partial<Wall> = {}, openings: Opening[] = []): Project => ({
  ...emptyProject(),
  walls: [wall('mid', [0, 0], [6, 0], mid), wall('split', [2, -3], [2, 0])],
  openings,
  rooms: [room('Bath', 0, 2, -3, 0, '#112233'), room('Bed', 2, 6, -3, 0, '#445566'), room('Hall', 0, 6, 0, 2)],
})
const door = (extra: Partial<Opening> = {}): Opening => ({ id: 'd', wallId: 'mid', kind: 'folding-door', t: 0.5, width: 0.8, height: 2.1, sill: 0, ...extra })

/** The colour seen when looking at a point of the home from a given spot. */
function seen(p: Project, from: [number, number, number], to: [number, number, number], group: 'walls' | 'openings' = 'walls') {
  const h = buildHome(p)
  h.root.updateMatrixWorld(true)
  const o = new THREE.Vector3(...from)
  const hit = new THREE.Raycaster(o, new THREE.Vector3(...to).sub(o).normalize()).intersectObject(h[group], true)[0]
  const m = (hit?.object as THREE.Mesh | undefined)?.material
  const one = Array.isArray(m) ? m[hit.face!.materialIndex] : m
  return one && `#${(one as THREE.MeshStandardMaterial).color.getHexString()}`
}

describe('wall colours', () => {
  it('finds the rooms along each side', () => {
    const p = home()
    const spans = facingRooms(p.walls[0], 'left', p.rooms)
    expect(spans.map((s) => s.room?.name)).toEqual(['Bath', 'Bed'])
    expect(spans[0].to).toBeCloseTo(2)
    expect(facingRooms(p.walls[0], 'right', p.rooms).map((s) => s.room?.name)).toEqual(['Hall'])
    expect(wallSideNames(p.walls[0], p.rooms)).toEqual({ left: 'Bed + 1 more', right: 'Hall' })
    expect(wallSideNames(p.walls[0], [])).toEqual({ left: 'Side 1', right: 'Side 2' })
  })

  it('names and finds the same sides when the wall was drawn the other way', () => {
    const p = home()
    const back = wall('back', [6, 0], [0, 0])
    expect(facingRooms(back, 'right', p.rooms).map((s) => s.room?.name)).toEqual(['Bed', 'Bath'])
  })

  it('a colour picked for a side wins over the room, and leaves the other side alone', () => {
    const p = home({ leftColor: '#aa0000' })
    expect(wallPaint(p.walls[0], 'left', p.rooms).map((s) => s.color)).toEqual(['#aa0000'])
    expect(wallPaint(p.walls[0], 'right', p.rooms).map((s) => s.color)).toEqual([WALL_COLOR])
  })

  it('shows them in 3D, each room on its own stretch', () => {
    expect(seen(home(), [1, 1, -2], [1, 1, 0])).toBe('#112233')
    expect(seen(home(), [4, 1, -2], [4, 1, 0])).toBe('#445566')
    expect(seen(home(), [4, 1, 2], [4, 1, 0])).toBe(WALL_COLOR)
    expect(seen(home({ rightColor: '#aa0000' }), [4, 1, 2], [4, 1, 0])).toBe('#aa0000')
    // The end of the wall between the rooms must not show through on the hall side.
    expect(seen(home({ rightColor: '#aa0000' }), [2, 1, 2], [2, 1, 0])).toBe('#aa0000')
  })
})

describe('pictures on walls', () => {
  const picture = { dataUrl: 'data:image/png;base64,AA==', width: 0.5, ratio: 1 }

  it('go on every wall of a room, or on one side of one wall', () => {
    const p = home()
    p.rooms[0].wallPicture = picture
    expect(wallPaint(p.walls[0], 'left', p.rooms).map((s) => Boolean(s.picture))).toEqual([true, false])
    const one = home({ rightColor: '#aa0000', rightPicture: picture })
    expect(wallPaint(one.walls[0], 'right', one.rooms)).toMatchObject([{ color: '#aa0000', picture }])
    // Until the picture is open, its average colour shows.
    expect(seen(one, [4, 1, 2], [4, 1, 0])).toBe('#aa0000')
  })

  it('run from left to right as you face the wall, starting in the corner of the room', () => {
    for (const flip of [false, true]) {
      const p = home(flip ? { a: [6, 0], b: [0, 0], leftColor: '#aa0000', leftPicture: picture } : { rightColor: '#aa0000', rightPicture: picture })
      const h = buildHome(p)
      h.root.updateMatrixWorld(true)
      // From the hall, looking up the page: left is x = 0.
      const u = (x: number) => new THREE.Raycaster(new THREE.Vector3(x, 1.2, 1), new THREE.Vector3(0, 0, -1)).intersectObject(h.walls, true)[0].uv!
      expect(u(1).x).toBeCloseTo(0.95)
      expect(u(3).x).toBeCloseTo(2.95)
      expect(u(3).y).toBeCloseTo(1.2)
    }
  })
})

describe('wall corners', () => {
  /** Two walls meeting at the origin, one along each axis, painted differently. */
  const corner = (flip: boolean): Project => ({
    ...emptyProject(),
    walls: [flip ? wall('x', [0, 0], [3, 0], { leftColor: '#aa0000' }) : wall('x', [3, 0], [0, 0], { rightColor: '#aa0000' }), wall('y', [0, 0], [0, 3], { thickness: 0.2, rightColor: '#00aa00' })],
  })
  it.each([true, false])('close at the edge, each face in its own colour (drawn from the corner: %s)', (flip) => {
    // Outer edge at (-0.1, -0.05): the wall along y is thicker.
    expect(seen(corner(flip), [-0.09, 1, -2], [-0.09, 1, 0])).toBe('#aa0000')
    expect(seen(corner(flip), [-2, 1, -0.04], [0, 1, -0.04])).toBe('#00aa00')
    expect(seen(corner(flip), [-0.11, 1, -2], [-0.11, 1, 1])).toBeUndefined()
    // No hole in the top.
    for (const at of [[-0.09, -0.04], [0.09, 0.04], [0, 0], [-0.09, 0.04]]) expect(seen(corner(flip), [at[0], 5, at[1]], [at[0], 0, at[1]])).toBe(WALL_COLOR)
  })
})

it('a full-height wall keeps its end above a low wall', () => {
  const p: Project = { ...emptyProject(), walls: [wall('tall', [0, 0], [3, 0]), wall('low', [0, 0], [0, 3], { height: 1 })] }
  expect(seen(p, [-2, 2, 0], [0, 2, 0])).toBe(WALL_COLOR)
})

describe('folding doors', () => {
  it('fold to one side in two panels and reach half as far as a normal door', () => {
    const p = home({}, [door()]), w = p.walls[0]
    const panels = foldingPanels(w, door())
    expect(panels).toHaveLength(2)
    expect(panels[0][0][0]).toBeCloseTo(2.6)
    expect(panels[0][1][1]).toBeLessThan(-0.2)
    expect(foldingPanels(w, door({ flip: true }))[0][1][1]).toBeGreaterThan(0.2)
    expect(foldingPanels(w, door({ width: 1.8 }))).toHaveLength(4)
    const reach = (o: Opening) => Math.max(...doorSwingZone(w, o)!.map((v) => Math.abs(v[1]))) - 0.05
    expect(reach(door())).toBeCloseTo(0.4)
    expect(reach(door({ kind: 'door' }))).toBeCloseTo(0.8)
    // No panel leaves the clear zone.
    for (const [a, b] of foldingPanels(w, door(), 0.05)) for (const v of [a, b]) expect(Math.abs(v[1])).toBeLessThanOrEqual(0.45)
  })

  it('are drawn on the plan with a gap in the wall', () => {
    const { prims } = planDrawing(home({}, [door()]))
    expect(prims.filter((q) => q.layer === 'doors')).toHaveLength(2)
    expect(prims.filter((q) => q.layer === 'walls')).toHaveLength(3)
  })

  it.each(['door', 'double-door', 'folding-door'] as const)('a %s takes the picked colour, and brown without one', (kind) => {
    const look = (color?: string) => { const o = new Set<string>(); buildHome(home({}, [door({ kind, color })])).openings.traverse((m) => { const x = (m as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined; if (x) o.add(`#${x.color.getHexString()}`) }); return o }
    expect(look()).toContain(DOOR_COLOR)
    expect([...look('#ffffff')]).toEqual(['#ffffff'])
  })
})
