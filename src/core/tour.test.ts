import { expect, it } from 'vitest'
import { sampleProject } from './sample'
import { dot, pointInPolygon, sub } from './geometry'
import { addFloor, storeyHeight } from './floors'
import { tourShots } from './tour'
import { emptyProject, type Room } from './types'
import { EYE } from './walk'

const room: Room = { id: 'r', name: 'Bath', polygon: [[0, 0], [2, 0], [2, 1], [0, 1]], floor: 'wood', floorColor: '#aa8866' }
const rooms = Array.from({ length: 10 }, (_, i) => ({ ...room, id: String(i), name: 'Room ' + i }))
const home = { ...addFloor({ ...emptyProject('Home'), rooms }, 'upstairs'), rooms: [room, { ...room, id: 'line', polygon: room.polygon.slice(0, 2) }] }

it('visits every small room from bottom to top with a floor overview before each group', () => {
  const { house, shots } = tourShots(home, { allFloors: true })
  expect(shots.map((s) => s.title)).toEqual(['Home', 'Ground floor', ...rooms.map((r) => 'Ground floor · ' + r.name), 'Floor 1', 'Floor 1 · Bath'])
  expect(shots.filter((s) => s.kind === 'room').map((s) => s.pose(0.5).pos[1])).toEqual([...rooms.map(() => EYE), storeyHeight(house[0].floor) + EYE])
})

it('keeps only the open upper floor when All Floors is off', () => {
  const { shots } = tourShots(home)
  expect(shots.map((s) => s.kind)).toEqual(['orbit', 'room'])
  expect(shots[1].title).toBe('Floor 1 · Bath')
  expect(shots[1].pose(0).pos[1]).toBeGreaterThan(EYE)
})

it('includes all floors only when the roof view has a roof to show', () => {
  expect(tourShots(home, { showRoof: true }).house).toHaveLength(1)
  const roof = { kind: 'gable' as const, pitch: 30, overhang: 0.3 }
  expect(tourShots({ ...home, roof }, { showRoof: true }).house).toHaveLength(2)
})

it('steps through the back wall of the sample powder room and store and holds the cut through the pan', () => {
  const p = sampleProject()
  const { shots } = tourShots(p)
  for (const name of ['Powder', 'Store']) {
    const shot = shots.find((s) => s.title.endsWith(' · ' + name))!
    const { cut, ahead, fov } = shot.roomView!
    const { pos, look } = shot.pose(0.5)
    expect(fov).toBeGreaterThan(65)
    expect(shot.pose(0).pos).toEqual(shot.pose(1).pos)
    expect(look[1]).toBeLessThan(pos[1])
    expect(dot(sub([pos[0], pos[2]], cut!.at), cut!.n)).toBeLessThan(0)
    expect(dot(sub(ahead, cut!.at), cut!.n)).toBeGreaterThan(0)
    expect(pointInPolygon([pos[0], pos[2]], p.rooms.find((r) => r.name === name)!.polygon)).toBe(false)
  }
})

it('turns away from a tall cabinet in front of the walking spot', () => {
  const polygon: Room['polygon'] = [[0, 0], [3, 0], [3, 2], [0, 2]]
  const walls = polygon.map((a, i) => ({ id: String(i), a, b: polygon[(i + 1) % 4], thickness: 0.1, height: 2.7 }))
  const p = { ...emptyProject(), walls, rooms: [{ ...room, polygon }] }
  const cabinet = { id: 'c', kind: 'cabinet' as const, name: 'Cabinet', x: 1.5, y: 1, w: 0.4, d: 1, h: 2, rotation: 0, color: '#ffffff' }
  const { shots } = tourShots({ ...p, furniture: [cabinet] })
  const { pos, look } = shots[1].pose(0.5)
  expect(look[0]).toBeCloseTo(pos[0])
  expect(Math.abs(pos[0] - cabinet.x)).toBeGreaterThan(cabinet.w / 2)
})
