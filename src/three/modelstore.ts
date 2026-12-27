// The furniture models that are loaded, ready to draw. Kept apart from models.ts, which reads model files,
// so the simple shapes do not pull in the file reader.
import * as THREE from 'three'
import { fitScale } from '../core/modelfit'
import type { FurnitureItem } from '../core/types'

const loaded = new Map<string, THREE.Object3D>()

export const modelLoaded = (id: string) => loaded.has(id)

/** Takes a model that stands on y = 0, centred on x and z (see readModel). */
export function keepModel(id: string, o: THREE.Object3D) {
  o.traverse((c) => { if ((c as THREE.Mesh).isMesh) (c as THREE.Mesh).geometry.userData.shared = true })
  loaded.set(id, o)
}

/** Frees the models that no open home uses. */
export function dropModels(keep: Set<string>) {
  for (const [id, o] of loaded) {
    if (keep.has(id)) continue
    loaded.delete(id)
    o.traverse((c) => {
      const mesh = c as THREE.Mesh
      if (!mesh.isMesh) return
      mesh.geometry.dispose()
      const m = mesh.material as THREE.MeshStandardMaterial
      for (const t of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap, m.emissiveMap]) t?.dispose()
      m.dispose()
    })
  }
}

/** The piece's real model at exactly its width, depth and height, or undefined while there is none to draw. */
export function modelObject(item: FurnitureItem): THREE.Object3D | undefined {
  const source = item.model && loaded.get(item.model.id)
  if (!source) return undefined
  const [w, d, h] = fitScale(item, item.model!)
  const turned = new THREE.Group(), fitted = new THREE.Group()
  turned.rotation.y = (-item.model!.turn * Math.PI) / 180
  turned.add(source.clone(true))
  fitted.scale.set(w, h, d)
  fitted.add(turned)
  return fitted
}
