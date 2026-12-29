import { Mesh, Raycaster, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { ceilingOver, openEdges, wallTops } from '../core/ceiling'
import { storeysOf } from '../core/floors'
import { emptyProject, type Project, type Vec2 } from '../core/types'
import { bakeScene } from './bakescene'
import { buildInterior } from './interior'
import { buildHome } from './scene'

const outline: Vec2[] = [[0, 0], [5, 0], [5, 4], [0, 4]]
const plan: Project = {
  ...emptyProject(),
  walls: outline.map((a, i) => ({ id: String(i), a, b: outline[(i + 1) % 4], height: 2.7, thickness: 0.1 })),
  rooms: [{ id: 'a', name: 'Room', floor: 'tile', floorColor: '#cccccc', polygon: [[1, 0], [5, 0], [5, 4], [1, 4]] }],
}

it('keeps one continuous room mesh with plan coordinates and a stair hole in the gap', () => {
  const { floors } = buildHome({ ...plan, stairs: [{ id: 's', path: [[0.5, 1], [0.5, 3]], width: 0.6, direction: 'down' }] })
  floors.updateMatrixWorld()
  const hits = (x: number) => new Raycaster(new Vector3(x, 1, 1.87), new Vector3(0, -1, 0)).intersectObject(floors)
  expect(hits(0.5)).toHaveLength(0)
  for (const x of [0.11, 0.91, 1.11]) {
    const at = hits(x)
    expect(at).toHaveLength(1)
    expect(at[0].object.userData.roomId).toBe('a')
    expect(at[0].uv!.x).toBeCloseTo(x)
    expect(at[0].uv!.y).toBeCloseTo(-1.87)
  }
})

it('lights the strip in walk mode and sends it to the light job with its room', () => {
  const interior = buildInterior(storeysOf(plan)[0], { cell: 0.4, furniture: false })
  for (const progress of interior.bake) expect(progress).toBeGreaterThanOrEqual(0)
  const mesh = interior.root.getObjectByName('Floors')!.children[0] as Mesh
  const { position, color } = mesh.geometry.attributes
  const strip = Array.from({ length: position.count }, (_, i) => i).filter((i) => position.getX(i) < 0.1)
  expect(strip.length).toBeGreaterThan(0)
  expect(Math.min(...strip.map((i) => color.getX(i)))).toBeGreaterThan(0.1)
  interior.dispose()
  const { meshes } = bakeScene(plan)
  const ceiling = meshes.find((m) => m.tag === 'ceiling' && m.room === 0)!
  expect(Math.min(...ceiling.pos.filter((_, i) => i % 3 === 0))).toBeCloseTo(490)
  const floor = meshes.find((m) => m.tag === 'floor' && m.room === 0)!
  expect(Math.min(...floor.pos.filter((_, i) => i % 3 === 0))).toBeCloseTo(490)
})

function ceilingAt(p: Project, holes: Vec2[][] = []) {
  const interior = buildInterior({ ...storeysOf(p)[0], ceilingHoles: holes }, { cell: 0.4, furniture: false })
  interior.root.updateMatrixWorld()
  const ceilings = interior.root.children.filter((m) => m.userData.ceiling)
  return {
    at: (x: number) => new Raycaster(new Vector3(x, 1, 1.87), new Vector3(0, 1, 0)).intersectObjects(ceilings)[0],
    dispose: interior.dispose,
  }
}

it('covers the gap with a flat ceiling except over stairs', () => {
  const { at, dispose } = ceilingAt(plan, [[[0.3, 1], [0.7, 1], [0.7, 3], [0.3, 3]]])
  expect(at(0.2).object.userData.ceiling).toBe('a')
  expect(at(0.2).point.y).toBeCloseTo(at(1.2).point.y)
  expect(at(0.5)).toBeUndefined()
  dispose()
})

it.each(['slope', 'peak'] as const)('continues a %s across the strip without an internal gable', (shape) => {
  const p: Project = { ...plan, rooms: [{ ...plan.rooms[0], ceiling: { shape, side: 'right', low: 3, high: 4 } }] }
  const { at, dispose } = ceilingAt(p), over = ceilingOver(p, false)
  const heights = [0.5, 1, 1.5].map((x) => at(x).point.y)
  expect(heights[0]).toBeCloseTo(over([0.5, 1.87]) - 0.015)
  expect(heights[0]).not.toBeCloseTo(heights[1])
  expect(heights[1]).toBeCloseTo((heights[0] + heights[2]) / 2)
  expect(wallTops(p, false, 0.1)!.at([0, 2])).toBeGreaterThanOrEqual(at(0.051).point.y)
  expect(openEdges(p, p.rooms[0])).toEqual([])
  dispose()
})

it.each(['balcony', 'walled space'])('leaves a %s open to the sky', (area) => {
  const p = { ...plan, rooms: [...plan.rooms], walls: [...plan.walls] }
  if (area === 'balcony') p.rooms.push({ ...plan.rooms[0], id: 'b', name: 'Balcony', polygon: [[0, 0], [0.7, 0], [0.7, 4], [0, 4]] })
  else p.walls.push({ ...plan.walls[0], id: 'divider', a: [0.7, 0], b: [0.7, 4] })
  const { at, dispose } = ceilingAt(p)
  expect(at(0.9).object.userData.ceiling).toBe('a')
  expect(at(0.4)).toBeUndefined()
  dispose()
})
