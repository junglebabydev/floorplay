// Reads a 3D model of a piece of furniture (.glb) and turns it into something light and safe to keep: standing
// on the floor, centred, squared up, with fewer triangles and smaller pictures. Files come from people and from
// AI services, so nothing in one is trusted: no outside links are followed, and only shapes and surfaces are kept.
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { squareYaw } from '../core/modelfit'
import type { ModelRef } from '../core/types'

const MAX_TRIANGLES = 40_000
const TOO_MANY = 200_000
const MAX_PICTURE = 1024
export const MAX_MODEL_BYTES = 80 * 1024 * 1024

export interface CleanModel {
  file: Blob
  size: ModelRef['size']
  /** Every point as x, y, z, to work out which way it faces. */
  points: Float32Array
}

async function parse(data: ArrayBuffer): Promise<THREE.Object3D> {
  const manager = new THREE.LoadingManager()
  // A model file can point at pictures on other sites. Those are never fetched.
  manager.setURLModifier((url) => (/^(blob|data):/.test(url) ? url : 'data:,'))
  const loader = new GLTFLoader(manager)
  const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js')
  loader.setMeshoptDecoder(MeshoptDecoder)
  return (await loader.parseAsync(data, '')).scene
}

const isGlb = (data: ArrayBuffer) => data.byteLength > 20 && new DataView(data).getUint32(0, true) === 0x46546c67

/** Only the parts of a surface that furniture needs. */
function plainMaterial(source: THREE.Material): THREE.MeshStandardMaterial {
  const s = source as THREE.MeshPhysicalMaterial
  const glass = (s.transmission ?? 0) > 0.3
  const m = new THREE.MeshStandardMaterial({
    color: s.color ?? '#cccccc', map: s.map ?? null, normalMap: s.normalMap ?? null,
    roughness: s.roughness ?? 0.8, roughnessMap: s.roughnessMap ?? null,
    // Bare metal is black in a view with nothing around it to reflect.
    metalness: Math.min(s.metalness ?? 0, 0.3), metalnessMap: s.metalnessMap ?? null,
    side: s.side, vertexColors: s.vertexColors, alphaTest: s.alphaTest,
    transparent: s.transparent || glass, opacity: glass ? 0.35 : s.opacity, depthWrite: !glass && s.depthWrite,
  })
  if (s.normalScale) m.normalScale.copy(s.normalScale)
  for (const t of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap]) if (t) t.userData = { mimeType: t === m.map && (m.transparent || m.alphaTest > 0) ? 'image/png' : 'image/jpeg' }
  return m
}

/** Every mesh with its place in the model worked into its points. */
export function flatten(root: THREE.Object3D): THREE.Mesh[] {
  root.updateMatrixWorld(true)
  const out: THREE.Mesh[] = []
  root.traverseVisible((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh || Array.isArray(mesh.material) || !mesh.geometry.getAttribute('position')?.count) return
    let geo = new THREE.BufferGeometry()
    for (const name of ['position', 'normal', 'uv', 'color']) {
      const a = mesh.geometry.getAttribute(name)
      if (!a) continue
      // Plain numbers, whatever way the file packed them.
      const n = name === 'color' ? 3 : a.itemSize, values = new Float32Array(a.count * n)
      for (let i = 0; i < a.count; i++) for (let c = 0; c < n; c++) values[i * n + c] = a.getComponent(i, c)
      geo.setAttribute(name, new THREE.BufferAttribute(values, n))
    }
    const index = mesh.geometry.getIndex()
    if (index) geo.setIndex(new THREE.BufferAttribute(Uint32Array.from(index.array), 1))
    else geo = mergeVertices(geo)
    if (!geo.getAttribute('normal')) geo.computeVertexNormals()
    const copies = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1
    const material = plainMaterial(mesh.material)
    for (let k = 0; k < copies; k++) {
      const at = mesh.matrixWorld.clone()
      if (copies > 1 || (mesh as THREE.InstancedMesh).isInstancedMesh) { const m = new THREE.Matrix4(); (mesh as THREE.InstancedMesh).getMatrixAt(k, m); at.multiply(m) }
      const g = geo.clone().applyMatrix4(at)
      if (at.determinant() < 0) { const ix = g.getIndex()!.array; for (let i = 0; i < ix.length; i += 3) [ix[i], ix[i + 1]] = [ix[i + 1], ix[i]] }
      out.push(new THREE.Mesh(g, material))
    }
  })
  return out
}

export const triangles = (meshes: THREE.Mesh[]) => meshes.reduce((n, m) => n + m.geometry.getIndex()!.count / 3, 0)

/** Brings the whole model down to about `most` triangles, keeping its outline and where its picture sits. */
export async function simplify(meshes: THREE.Mesh[], most: number) {
  const total = triangles(meshes)
  if (total <= most) return
  const { MeshoptSimplifier } = await import('three/addons/libs/meshopt_simplifier.module.js')
  await MeshoptSimplifier.ready
  for (const mesh of meshes) {
    const geo = mesh.geometry, index = geo.getIndex()!.array as Uint32Array
    const target = Math.max(3, Math.floor(((index.length / 3) * most) / total) * 3)
    const [fewer] = MeshoptSimplifier.simplify(index, geo.getAttribute('position').array as Float32Array, 3, Math.min(target, index.length), 0.02)
    // Keep only the points still in use.
    const [remap, count] = MeshoptSimplifier.compactMesh(fewer)
    const next = new THREE.BufferGeometry()
    for (const [name, a] of Object.entries(geo.attributes) as [string, THREE.BufferAttribute][]) {
      const values = new Float32Array(count * a.itemSize)
      for (let i = 0; i < a.count; i++) if (remap[i] !== 0xffffffff) values.set(a.array.subarray(i * a.itemSize, (i + 1) * a.itemSize), remap[i] * a.itemSize)
      next.setAttribute(name, new THREE.BufferAttribute(values, a.itemSize))
    }
    next.setIndex(new THREE.BufferAttribute(fewer, 1))
    geo.dispose()
    mesh.geometry = next
  }
}

/** Squares the model up, centres it and stands it on the floor. Returns its size and all its points. */
export function settle(meshes: THREE.Mesh[]): { size: ModelRef['size']; points: Float32Array } {
  const all = () => {
    const out = new Float32Array(meshes.reduce((n, m) => n + m.geometry.getAttribute('position').array.length, 0))
    let at = 0
    for (const m of meshes) { const a = m.geometry.getAttribute('position').array as Float32Array; out.set(a, at); at += a.length }
    return out
  }
  const yaw = squareYaw(all())
  if (yaw) meshes.forEach((m) => m.geometry.rotateY((-yaw * Math.PI) / 180))
  const box = new THREE.Box3()
  for (const m of meshes) { m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox!) }
  const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3())
  if (![size.x, size.y, size.z].every((v) => Number.isFinite(v) && v > 0)) throw new Error('This 3D file is flat or empty.')
  meshes.forEach((m) => m.geometry.translate(-c.x, -box.min.y, -c.z))
  return { size: [size.x, size.z, size.y], points: all() }
}

/** Turns any .glb into the light version Floorimate keeps. Runs in the browser. */
export async function cleanModel(data: ArrayBuffer): Promise<CleanModel> {
  if (!isGlb(data)) throw new Error('This is not a .glb file. Export the model as GLB and try again.')
  if (data.byteLength > MAX_MODEL_BYTES) throw new Error('This 3D file is too big. Use one under 80 MB.')
  let root: THREE.Object3D
  try { root = await parse(data) } catch (e) {
    throw new Error(/draco|ktx2/i.test(String(e)) ? 'This 3D file is compressed in a way Floorimate cannot open. Export it again without compression.' : 'This 3D file could not be opened.')
  }
  const meshes = flatten(root)
  if (!meshes.length) throw new Error('There is no 3D shape in this file.')
  await simplify(meshes, MAX_TRIANGLES)
  if (triangles(meshes) > TOO_MANY) throw new Error('This 3D model is too detailed to show in a home. Use a simpler version.')
  const { size, points } = settle(meshes)
  const scene = new THREE.Scene()
  scene.add(...meshes)
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js')
  const out = await new GLTFExporter().parseAsync(scene, { binary: true, maxTextureSize: MAX_PICTURE })
  return { file: new Blob([out as ArrayBuffer], { type: 'model/gltf-binary' }), size, points }
}

/** Opens a model made by cleanModel. It may come from a project file someone sent, so it is checked again. */
export async function readModel(file: Blob): Promise<THREE.Object3D> {
  const meshes = flatten(await parse(await file.arrayBuffer()))
  if (!meshes.length || triangles(meshes) > TOO_MANY) throw new Error('This model cannot be shown.')
  const root = new THREE.Group()
  root.add(...meshes)
  return root
}
