// Turns a home into the plain description that the light job (render/nearphoto.py) works from: every surface as
// triangles in metres, and the furniture with its kind and size, so the job can put a detailed piece in its place.
import * as THREE from 'three'
import { openingSpan, wallDir, wallLength, wallNormal } from '../core/geometry'
import { storeysOf, wholePlan } from '../core/floors'
import { sunDirection } from '../core/light'
import { outsideTest } from '../core/outside'
import type { FloorFinish, FurnitureItem, Project, Vec2 } from '../core/types'
import { ceilingY, isOutdoor } from '../core/walk'
import { buildInterior } from './interior'

/** Triangles, three points each, x y z in tenths of a millimetre. Y is up. */
export interface BakeMesh { tag: 'wall' | 'floor' | 'ceiling' | 'skirting' | 'opening' | 'glass' | 'stairs'; floor: number; outside: boolean; room?: number; color: string; rough: number; metal: number; opacity: number; pos: number[] }
export interface BakeItem extends Pick<FurnitureItem, 'kind' | 'x' | 'y' | 'rotation' | 'w' | 'd' | 'h' | 'color' | 'accent' | 'model'> { floor: number; elevation: number; /** The app's simple shape, for when there is nothing better. */ shape: Pick<BakeMesh, 'color' | 'rough' | 'metal' | 'opacity' | 'pos'>[] }
export interface BakeScene {
  version: 1
  sun: [number, number, number]
  floors: { elevation: number; ceiling: number; rooms: { polygon: Vec2[]; floor: string; color: string; outdoor: boolean }[]; lamps: Vec2[]; /** Glass that lets daylight in: its middle, size and the way out. */ windows: { at: [number, number, number]; w: number; h: number; out: Vec2 }[] }[]
  meshes: BakeMesh[]
  items: BakeItem[]
}

/** The light job has detailed pictures of some floors only. The others use the nearest one in their own colour. */
const BAKED: Partial<Record<FloorFinish, FloorFinish>> = { herringbone: 'parquet', chevron: 'parquet', 'large-tile': 'tile', 'hex-tile': 'tile', checker: 'tile', mosaic: 'tile', terrazzo: 'marble', brick: 'concrete', stone: 'concrete', grass: 'carpet' }

const soup = (mesh: THREE.Mesh): { m: THREE.MeshStandardMaterial; pos: number[] }[] => {
  const geo = (mesh.geometry.getIndex() ? mesh.geometry.toNonIndexed() : mesh.geometry.clone()).applyMatrix4(mesh.matrixWorld)
  const at = geo.getAttribute('position').array
  const mats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshStandardMaterial[]
  const groups = geo.groups.length && mats.length > 1 ? geo.groups : [{ start: 0, count: at.length / 3, materialIndex: 0 }]
  return groups.map((g) => ({ m: mats[g.materialIndex ?? 0], pos: Array.from(at.slice(g.start * 3, (g.start + g.count) * 3), (v) => Math.round(v * 1e4)) }))
}
const surface = (m: THREE.MeshStandardMaterial) => ({ color: (m.userData.color as string | undefined)?.slice(1) ?? m.color.getHexString(), rough: m.roughness ?? 1, metal: m.metalness ?? 0, opacity: m.transparent ? m.opacity : 1 })

export function bakeScene(p: Project): BakeScene {
  const house = storeysOf(p)
  const out: BakeScene = { version: 1, sun: sunDirection(wholeSun(p)), floors: [], meshes: [], items: [] }
  house.forEach((storey, floor) => {
    const plan = storey.floor
    // Real models are left out here: the job gets the files themselves.
    const plain = { ...storey, floor: { ...plan, furniture: plan.furniture.map((f) => ({ ...f, model: undefined })) } }
    const inside = buildInterior(plain, { cell: 1000, furniture: true })
    inside.poseDoors()
    inside.root.updateMatrixWorld(true)
    const shapes = new Map<string, BakeItem['shape']>()
    inside.root.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) return
      let id = '', opening = false, stairs = false, ends = false
      for (let q: THREE.Object3D | null = mesh; q; q = q.parent) { id ||= q.userData.itemId ?? ''; opening ||= Boolean(q.userData.openingId); stairs ||= Boolean(q.userData.stairId); ends ||= q.name === 'Ends' }
      if (ends) return
      for (const { m, pos } of soup(mesh)) {
        const look = surface(m)
        if (id) { const list = shapes.get(id) ?? []; shapes.set(id, list); list.push({ ...look, pos }); continue }
        const room = mesh.userData.roomId ?? mesh.userData.ceiling
        const tag = opening ? (look.opacity < 1 ? 'glass' : 'opening') : stairs ? 'stairs' : mesh.userData.wallId ? 'wall' : mesh.userData.ceiling ? 'ceiling' : mesh.userData.roomId ? 'floor' : 'skirting'
        out.meshes.push({ tag, floor, outside: Boolean(mesh.userData.outside), ...(room && { room: plan.rooms.findIndex((r) => r.id === room) }), ...look, pos })
      }
    })
    for (const f of plan.furniture) out.items.push({ floor, kind: f.kind, x: f.x, y: f.y, rotation: f.rotation, w: f.w, d: f.d, h: f.h, elevation: storey.elevation + (f.elevation ?? 0), color: f.color, accent: f.accent, model: f.model, shape: shapes.get(f.id) ?? [] })
    const isOut = outsideTest(plan)
    out.floors.push({
      elevation: storey.elevation, ceiling: ceilingY(plan), lamps: inside.lamps,
      rooms: plan.rooms.map((r) => ({ polygon: r.polygon, floor: r.floorPicture ? 'plain' : BAKED[r.floor] ?? r.floor, color: r.floorColor, outdoor: isOutdoor(r) })),
      windows: plan.openings.flatMap((o) => {
        const w = plan.walls.find((x) => x.id === o.wallId)
        if (!w || wallLength(w) < 0.01 || (o.kind !== 'window' && o.kind !== 'sliding-door')) return []
        const [s0, s1] = openingSpan(w, o), s = (s0 + s1) / 2, d = wallDir(w), n = wallNormal(w), far = w.thickness / 2 + 0.2
        const side = [1, -1].find((k) => isOut([w.a[0] + d[0] * s + n[0] * far * k, w.a[1] + d[1] * s + n[1] * far * k]))
        return side ? [{ at: [w.a[0] + d[0] * s, storey.elevation + o.sill + o.height / 2, w.a[1] + d[1] * s] as [number, number, number], w: s1 - s0, h: o.height, out: [n[0] * side, n[1] * side] as Vec2 }] : []
      }),
    })
    inside.dispose()
  })
  return out
}

/** The sun stands where it does in walk mode: worked out from the floor that is open to the ground. */
const wholeSun = (p: Project) => storeysOf(p).find((s) => s.floor.level === 0)?.floor ?? { ...p, ...wholePlan(p) }
