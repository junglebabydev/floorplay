import * as THREE from 'three'
import { afterEach, describe, expect, it } from 'vitest'
import type { FurnitureItem } from '../core/types'
import { buildFurniture, placeFurniture } from './furniture'
import { cleanModel, flatten, settle, simplify, triangles } from './models'
import { dropModels, keepModel } from './modelstore'
import { disposeObject } from './scene'

const model = (geo: THREE.BufferGeometry, place: (m: THREE.Mesh) => void = () => {}) => {
  const root = new THREE.Group(), mesh = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ color: '#884422', metalness: 1 }))
  place(mesh)
  root.add(mesh)
  return root
}
const sofa: FurnitureItem = { id: 's', kind: 'sofa', name: 'Sofa', w: 2.2, d: 0.95, h: 0.8, color: '#888888', x: 3, y: 4, rotation: 90, model: { id: 'm', turn: 90, size: [1, 3, 2] } }
afterEach(() => dropModels(new Set()))

describe('furniture models', () => {
  it('stand on the floor, centred and squared up', () => {
    const meshes = flatten(model(new THREE.BoxGeometry(2, 1, 0.5), (m) => { m.position.set(5, 7, -3); m.rotation.y = 0.4 }))
    const { size } = settle(meshes)
    size.map((v, i) => expect(Math.abs(v - [2, 0.5, 1][i])).toBeLessThan(0.05))
    const box = new THREE.Box3().setFromObject(meshes[0])
    expect(box.min.y).toBeCloseTo(0)
    expect(box.getCenter(new THREE.Vector3()).x).toBeCloseTo(0)
  })

  it('keep faces pointing outwards when a part is mirrored', () => {
    const [mesh] = flatten(model(new THREE.BoxGeometry(1, 1, 1), (m) => m.scale.set(-1, 1, 1)))
    const p = mesh.geometry.getAttribute('position'), n = mesh.geometry.getAttribute('normal'), ix = mesh.geometry.getIndex()!
    const at = (i: number) => new THREE.Vector3().fromBufferAttribute(p, ix.getX(i))
    const face = at(1).sub(at(0)).cross(at(2).sub(at(0)))
    expect(face.dot(new THREE.Vector3().fromBufferAttribute(n, ix.getX(0)))).toBeGreaterThan(0)
  })

  it('lose triangles but not their size', async () => {
    const meshes = flatten(model(new THREE.TorusKnotGeometry(1, 0.3, 300, 60)))
    const before = new THREE.Box3().setFromObject(meshes[0]).getSize(new THREE.Vector3())
    await simplify(meshes, 5000)
    expect(triangles(meshes)).toBeLessThan(6000)
    const after = new THREE.Box3().setFromObject(meshes[0]).getSize(new THREE.Vector3())
    expect(after.distanceTo(before)).toBeLessThan(0.05)
    expect(meshes[0].geometry.getAttribute('uv').count).toBe(meshes[0].geometry.getAttribute('position').count)
  })

  it('refuse what is not a model', async () => {
    await expect(cleanModel(new TextEncoder().encode('<html>not a model, sorry</html>').buffer as ArrayBuffer)).rejects.toThrow('not a .glb')
  })

  it('fill exactly the footprint and height of the piece in the home', () => {
    const geo = new THREE.BoxGeometry(1, 2, 3).translate(0, 1, 0)
    keepModel('m', model(geo))
    const g = buildFurniture(sofa)
    placeFurniture(g, sofa)
    const box = new THREE.Box3().setFromObject(g), size = box.getSize(new THREE.Vector3())
    // Turned a quarter, so its width runs along z.
    expect([size.x, size.y, size.z].map((v) => +v.toFixed(4))).toEqual([0.95, 0.8, 2.2])
    expect(box.min.y).toBeCloseTo(0)
    expect(box.getCenter(new THREE.Vector3()).x).toBeCloseTo(3)
  })

  it('share their shape between copies, which survives one being removed', () => {
    const geo = new THREE.BoxGeometry(1, 2, 3)
    let freed = 0
    geo.addEventListener('dispose', () => freed++)
    keepModel('m', model(geo))
    disposeObject(buildFurniture(sofa))
    expect(freed).toBe(0)
    dropModels(new Set())
    expect(freed).toBe(1)
  })

  it('fall back to the simple shape while the model is missing', () => {
    const box = new THREE.Box3().setFromObject(buildFurniture(sofa)).getSize(new THREE.Vector3())
    expect(box.x).toBeCloseTo(sofa.w, 1)
  })
})
