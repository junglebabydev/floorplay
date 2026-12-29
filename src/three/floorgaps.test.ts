import { Mesh, Raycaster, Vector3 } from 'three'
import { expect, it } from 'vitest'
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
  const floor = bakeScene(plan).meshes.find((m) => m.tag === 'floor' && m.room === 0)!
  expect(Math.min(...floor.pos.filter((_, i) => i % 3 === 0))).toBeCloseTo(490)
})
