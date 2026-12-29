// The home as you see it from inside, for walk mode: the same walls, floors and doors as the 3D view, plus
// ceilings, ceiling lights, skirting boards, finer surfaces and soft light worked out for every surface.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { dist, projectOnSegment, wallDir, wallLength, wallPieces } from '../core/geometry'
import { heightOn, houseWalls, type Storey } from '../core/floors'
import { ceilingLights, isOuterDoor, lightField, type LightField, type P3 } from '../core/light'
import { joinsOf } from '../core/runs'
import { bareEnds, splitOutside } from '../core/outside'
import { WALL_COLOR } from '../core/paint'
import type { FurnitureItem, Vec2 } from '../core/types'
import { ceilingOver, slopeOf } from '../core/ceiling'
import { ceilingY, isOutdoor } from '../core/walk'
import { ceilingMesh, highWalls } from './ceilings'
import { buildFurniture, placeFurniture } from './furniture'
import { buildHome, cutHoles, disposeObject } from './scene'
import { subdivide } from './slices'
import { plasterTexture } from './textures'
import { skirtingBoxes } from './walls'

const CEILING = '#fbfaf7'
const SKIRTING = '#f4f2ec'

/** Brings the light worked out for a surface into the range the screen can show. */
const tone = (light: number) => Math.min(1.2, 0.02 + 1.75 * (1 - Math.exp(-light * 0.75)))

interface Lit { mesh: THREE.Mesh; room?: Vec2[]; key: string }

export interface Interior {
  root: THREE.Group
  /** Opens the doors near a person. Returns true while one is moving. */
  moveDoors: (at: Vec2, seconds: number) => boolean
  /** Shows or hides the outside walls with their windows and doors. Hidden, they still keep the sun out. */
  showOutside: (show: boolean) => void
  /** Hides door leaves that hang between the person and a view that has stepped back behind them. Returns true if any leaf is hidden. Null hides none. */
  clearDoors: (eye: Vec2 | null, at: Vec2) => boolean
  /** Works out the light a little at a time, so the page stays usable. Yields the fraction processed. */
  bake: Generator<number, void>
  /** Where the ceiling lights are on the plan. */
  lamps: Vec2[]
  /** Puts every door as it stands in a saved picture of the home: inner doors open, outer doors shut. */
  poseDoors: () => void
  dispose: () => void
}

/** One floor of the house, in its place above or below the ground. */
export function buildInterior(storey: Storey, opts: { cell: number; furniture: boolean; /** Height of the roof over the ground floor. */ roof?: ((q: Vec2) => number | null) | null }): Interior {
  // Cut up so that every wall is either an outside wall or an inner one.
  const { plan: p, outside } = splitOutside(storey.floor)
  const place: Storey = { ...storey, floor: p }
  const H = ceilingY(p), over = ceilingOver(p, storey.covered), limit = storey.covered ? H : Infinity
  // Walls beside a high ceiling go up to it. Slopes need points along the wall, also where the light needs none.
  const high = highWalls(p, storey.covered, Math.min(opts.cell, 0.5), (q) => { const y = opts.roof?.(q); return y == null ? null : y - storey.elevation - 0.01 })
  const home = buildHome(high ? { ...p, walls: high.walls } : p, high ? { ...place, floor: { ...p, walls: high.walls } } : place)
  const root = new THREE.Group()
  root.position.y = storey.elevation
  root.add(home.root)
  const lit: Lit[] = []
  const own: THREE.Material[] = []
  const plaster = plasterTexture()
  const wallMats = new Map<THREE.Material, THREE.Material>()
  const surface = (m: THREE.Material) => {
    let out = wallMats.get(m)
    if (!out) {
      const c = (m as THREE.MeshStandardMaterial).clone()
      c.vertexColors = true
      c.bumpMap = plaster
      c.bumpScale = 0.6
      wallMats.set(m, (out = c))
      own.push(c)
    }
    return out
  }

  for (const o of home.walls.children as THREE.Mesh[]) {
    o.geometry = subdivide(o.geometry, high ? Math.min(opts.cell, 0.5) : opts.cell, true)
    high?.shape(o.geometry)
    o.material = Array.isArray(o.material) ? o.material.map(surface) : surface(o.material)
    lit.push({ mesh: o, key: 'wall' })
  }
  for (const o of home.floors.children as THREE.Mesh[]) {
    const m = o.material as THREE.MeshStandardMaterial
    o.geometry = subdivide(o.geometry, opts.cell, true)
    m.vertexColors = true
    if (m.map && !o.userData.flat) { m.bumpMap = m.map; m.bumpScale = 0.8 }
    const room = p.rooms.find((r) => r.id === o.userData.roomId)
    lit.push({ mesh: o, room: room?.polygon, key: `floor ${room?.id}` })
  }

  const ceilingM = new THREE.MeshStandardMaterial({ color: CEILING, roughness: 0.95, vertexColors: true, bumpMap: plaster, bumpScale: 0.4 })
  const skirtM = new THREE.MeshStandardMaterial({ color: SKIRTING, roughness: 0.5, vertexColors: true })
  // Seen from above, the slab still has to stop the sun.
  ceilingM.shadowSide = THREE.DoubleSide
  own.push(ceilingM, skirtM)
  const lampSpots: Vec2[] = []
  for (const r of p.rooms) {
    if (r.polygon.length < 3 || isOutdoor(r)) continue
    const slope = slopeOf(r, limit)
    if (slope) {
      for (const mesh of ceilingMesh(p, r, slope, storey.ceilingHoles, ceilingM)) {
        mesh.geometry = subdivide(mesh.geometry, opts.cell, true)
        mesh.userData.ceiling = r.id
        root.add(mesh)
        lit.push({ mesh, room: r.polygon, key: `ceiling ${r.id}` })
      }
      lampSpots.push(...ceilingLights(r).filter((q) => storey.flights.every((f) => heightOn(f, q) === null)))
      continue
    }
    const geo = cutHoles(new THREE.ShapeGeometry(new THREE.Shape(r.polygon.map(([x, y]) => new THREE.Vector2(x, y)))), storey.ceilingHoles).rotateX(Math.PI / 2)
    const mesh = new THREE.Mesh(subdivide(geo, opts.cell, true), ceilingM)
    // Just below the top of the walls, so no sun slips in over them.
    mesh.position.y = H - 0.015
    mesh.castShadow = true
    mesh.userData.ceiling = r.id
    root.add(mesh)
    lit.push({ mesh, room: r.polygon, key: `ceiling ${r.id}` })
    lampSpots.push(...ceilingLights(r).filter((q) => storey.flights.every((f) => heightOn(f, q) === null)))
  }
  if (lampSpots.length) {
    const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.52, 1.38) }), ring = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.4 })
    own.push(glow, ring)
    const place = (geo: THREE.BufferGeometry, m: THREE.Material, drop: number) => {
      const inst = new THREE.InstancedMesh(geo, m, lampSpots.length)
      lampSpots.forEach(([x, z], i) => inst.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, over([x, z]) - drop, z)))
      root.add(inst)
    }
    place(new THREE.CylinderGeometry(0.055, 0.055, 0.012, 20), ring, 0.021)
    place(new THREE.CylinderGeometry(0.042, 0.042, 0.004, 20), glow, 0.028)
  }

  const outer: THREE.Mesh[] = (home.walls.children as THREE.Mesh[]).filter((o) => outside.has(o.userData.wallId))
  for (const outsideBoards of [false, true]) {
    const boards = p.walls.filter((w) => wallLength(w) >= 0.01 && outside.has(w.id) === outsideBoards).flatMap((w) => skirtingBoxes(w, wallPieces(w, p.openings), p.walls, p.rooms, (r) => !isOutdoor(r) && r.polygon.length >= 3))
    if (!boards.length) continue
    const mesh = new THREE.Mesh(subdivide(mergeGeometries(boards), opts.cell * 2, false), skirtM)
    mesh.geometry.clearGroups()
    mesh.receiveShadow = true
    root.add(mesh)
    lit.push({ mesh, key: 'wall' })
    if (outsideBoards) outer.push(mesh)
  }
  const gone = new Set(p.openings.filter((o) => outside.has(o.wallId)).map((o) => o.id))
  for (const o of home.openings.children) if (gone.has(o.userData.openingId)) o.traverse((c) => { if ((c as THREE.Mesh).isMesh) outer.push(c as THREE.Mesh) })
  // The cut ends of inner walls, which the outside walls cover while they show.
  const ends = new THREE.Group(), endM = new THREE.MeshStandardMaterial({ color: WALL_COLOR, roughness: 0.9 })
  own.push(endM)
  ends.visible = false
  ends.name = 'Ends'
  for (const { wall: w, end } of bareEnds(houseWalls(place), outside)) {
    const d = wallDir(w), k = end === 'a' ? -1 : 1, cap = new THREE.Mesh(new THREE.PlaneGeometry(w.thickness, w.height), endM)
    cap.position.set(w[end][0] + d[0] * k * 0.002, w.height / 2, w[end][1] + d[1] * k * 0.002)
    cap.rotation.y = Math.atan2(d[0] * k, d[1] * k)
    ends.add(cap)
  }
  root.add(ends)
  // Draws nothing, but still throws a shadow.
  const ghost = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })
  own.push(ghost)
  for (const mesh of outer) mesh.userData.outside = true
  const looks = outer.map((mesh) => ({ mesh, material: mesh.material }))

  // Glass lets the sun through.
  home.openings.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && (m.material as THREE.Material).transparent) m.castShadow = false })

  const pieces: { item: FurnitureItem; g: THREE.Group }[] = []
  const pieceMats = new Map<THREE.Material, THREE.Material>()
  if (opts.furniture) for (const item of p.furniture) {
    const g = buildFurniture(item, joinsOf(item, p.furniture))
    placeFurniture(g, item)
    g.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (!mesh.isMesh) return
      const m = mesh.material as THREE.MeshStandardMaterial
      let mine = pieceMats.get(m)
      if (!mine) { mine = m.clone(); mine.vertexColors = true; pieceMats.set(m, mine); own.push(mine) }
      mesh.material = mine
      if (mesh.geometry.userData.shared) { mesh.geometry = mesh.geometry.clone(); mesh.geometry.userData = {} }
      // Some models keep their colours on the points. The light is mixed into them.
      const painted = m.vertexColors ? mesh.geometry.getAttribute('color') : undefined
      if (painted) mesh.userData.painted = painted
      mesh.geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(mesh.geometry.getAttribute('position').count * 3).fill(0.8), 3))
    })
    root.add(g)
    pieces.push({ item, g })
  }

  const doors = home.doors.map((d) => {
    const outer = isOuterDoor(p, d.wall, d.opening)
    const rest = outer && d.opening.kind !== 'sliding-door' ? -1 : 0
    d.set(rest)
    return { ...d, rest, k: rest }
  })

  function* bake(): Generator<number, void> {
    const field: LightField = lightField({ ...storey.floor, furniture: opts.furniture ? p.furniture : [] })
    const known = new Map<string, number>()
    const done: { attr: THREE.BufferAttribute; colors: Float32Array }[] = []
    const total = lit.reduce((sum, { mesh }) => sum + mesh.geometry.getAttribute('position').count, pieces.length)
    let n = 0, processed = 0
    for (const { mesh, room, key } of lit) {
      const pos = mesh.geometry.getAttribute('position'), nor = mesh.geometry.getAttribute('normal')
      const colors = new Float32Array(pos.count * 3)
      for (let i = 0; i < pos.count; i++) {
        const at: P3 = [pos.getX(i), pos.getY(i) + mesh.position.y, pos.getZ(i)], normal: P3 = [nor.getX(i), nor.getY(i), nor.getZ(i)]
        const id = `${key}|${at.map((v) => Math.round(v * 200)).join()}|${normal.map((v) => Math.round(v * 20)).join()}`
        let v = known.get(id)
        if (v === undefined) { known.set(id, (v = tone(field.at(at, normal, room)))); if (++n % 40 === 0) yield (processed + i) / total }
        colors.fill(v, i * 3, i * 3 + 3)
      }
      processed += pos.count
      done.push({ attr: mesh.geometry.getAttribute('color') as THREE.BufferAttribute, colors })
    }
    for (const { item, g } of pieces) {
      // One brightness for the whole piece, a little darker towards the floor.
      const y = (item.elevation ?? 0) + item.h + 0.05
      const v = item.kind === 'rug' ? tone(field.at([item.x, 0.03, item.y], [0, 1, 0])) : tone(field.at([item.x, y, item.y], [0, 1, 0]))
      yield processed++ / total
      const base = new THREE.Vector3(), low = item.kind === 'rug' ? 1 : 0.62
      g.updateMatrixWorld(true)
      g.traverse((o) => {
        const mesh = o as THREE.Mesh
        if (!mesh.isMesh) return
        const pos = mesh.geometry.getAttribute('position'), colors = new Float32Array(pos.count * 3)
        const painted = mesh.userData.painted as THREE.BufferAttribute | undefined
        for (let i = 0; i < pos.count; i++) {
          base.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld)
          const k = THREE.MathUtils.smoothstep(base.y - storey.elevation, 0, 0.45)
          const light = v * (low + (1 - low) * k)
          for (let c = 0; c < 3; c++) colors[i * 3 + c] = light * (painted ? painted.getComponent(i, c) : 1)
        }
        done.push({ attr: mesh.geometry.getAttribute('color') as THREE.BufferAttribute, colors })
      })
    }
    // All at once, so rooms do not change one by one.
    for (const { attr, colors } of done) { (attr.array as Float32Array).set(colors); attr.needsUpdate = true }
  }

  return {
    root,
    moveDoors(at, seconds) {
      let moving = false
      for (const d of doors) {
        const goal = dist(at, d.at) < d.opening.width / 2 + 1.1 ? 1 : d.rest
        if (Math.abs(goal - d.k) < 0.002) continue
        d.k += (goal - d.k) * Math.min(1, seconds * 5)
        if (Math.abs(goal - d.k) < 0.01) d.k = goal
        d.set(d.k)
        moving = true
      }
      return moving
    },
    showOutside(show) {
      for (const { mesh, material } of looks) mesh.material = show ? material : ghost
      ends.visible = !show
    },
    clearDoors(eye, at) {
      let hidden = false
      const a = new THREE.Vector3(), b = new THREE.Vector3()
      for (const d of doors) for (const leaf of d.leaves) {
        let show = true
        if (eye && dist(at, d.at) < d.opening.width + 3) {
          const half = (leaf.geometry as THREE.BoxGeometry).parameters.width / 2
          leaf.updateWorldMatrix(true, false)
          a.set(-half, 0, 0).applyMatrix4(leaf.matrixWorld)
          b.set(half, 0, 0).applyMatrix4(leaf.matrixWorld)
          for (let i = 0; i <= 6 && show; i++) {
            const q: Vec2 = [eye[0] + ((at[0] - eye[0]) * i) / 6, eye[1] + ((at[1] - eye[1]) * i) / 6]
            show = projectOnSegment(q, [a.x, a.z], [b.x, b.z]).distance > 0.3
          }
        }
        leaf.visible = show
        if (!show) hidden = true
      }
      return hidden
    },
    bake: bake(),
    lamps: lampSpots,
    poseDoors() { for (const d of doors) d.set(d.opening.kind === 'sliding-door' ? 0 : isOuterDoor(p, d.wall, d.opening) ? -1 : 1) },
    dispose() { disposeObject(root); own.forEach((m) => m.dispose()) },
  }
}
