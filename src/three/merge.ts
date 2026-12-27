// Joins shapes that never move apart, so that the graphics card draws many of them at once. This is what keeps a big home smooth on a phone.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

/** One mesh for all the given ones of the same material and shadows, placed as in `parent`. Meshes that cannot be joined come back as they are. */
export function mergeMeshes(meshes: THREE.Mesh[], parent: THREE.Object3D): THREE.Mesh[] {
  const sets = new Map<string, THREE.Mesh[]>()
  const out: THREE.Mesh[] = []
  for (const m of meshes) {
    if (Array.isArray(m.material) && m.material.length === 1) m.material = m.material[0]
    if (Array.isArray(m.material) || m.geometry.userData.shared) { out.push(m); continue }
    const key = `${m.material.uuid}|${m.castShadow}|${m.receiveShadow}`
    sets.set(key, [...(sets.get(key) ?? []), m])
  }
  parent.updateWorldMatrix(true, true)
  // Some may not be in a group yet.
  for (const m of meshes) if (!m.parent) m.updateMatrixWorld()
  const back = parent.matrixWorld.clone().invert()
  for (const set of sets.values()) {
    if (set.length < 2) { out.push(...set); continue }
    const names = Object.keys(set[0].geometry.attributes).filter((n) => set.every((m) => m.geometry.attributes[n]))
    const parts = set.map((m) => {
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()
      for (const n of Object.keys(g.attributes)) if (!names.includes(n)) g.deleteAttribute(n)
      return g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(back, m.matrixWorld))
    })
    const one = new THREE.Mesh(mergeGeometries(parts), set[0].material)
    one.castShadow = set[0].castShadow
    one.receiveShadow = set[0].receiveShadow
    Object.assign(one.userData, set[0].userData)
    for (const g of [...parts, ...set.map((m) => m.geometry)]) g.dispose()
    out.push(one)
  }
  return out
}

/** Joins everything in a group. What is in it can no longer be told apart or moved. */
export function flatten(group: THREE.Object3D) {
  const parts: THREE.Mesh[] = []
  group.traverse((o) => { if ((o as THREE.Mesh).isMesh) parts.push(o as THREE.Mesh) })
  const joined = mergeMeshes(parts, group)
  // What was not joined keeps its place inside its own group.
  for (const m of parts) if (!joined.includes(m)) m.removeFromParent()
  for (const m of joined) if (!parts.includes(m)) group.add(m)
}
