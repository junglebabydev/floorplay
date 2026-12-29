// Builds the 3D home from a plan: floors, walls with real openings, doors and windows.
// Pure three.js so the same code can render in the app, in an export, or in a chat widget.
import * as THREE from 'three'
import { floorGaps } from '../core/floorgaps'
import { foldingPanels, isHinged, lerp, openingSpan, wallDir, wallLength, wallPieces } from '../core/geometry'
import { houseWalls, type Flight, type Storey } from '../core/floors'
import { doorColor, FRAME_COLOR } from '../core/paint'
import { SLAB, STAIR_COLOR, stairOutline, stairRiser, stairSteps, subtractConvex } from '../core/stairs'
import type { FloorFinish, Opening, Project, Room, Stair, Vec2, Wall } from '../core/types'
import { slidingPanes } from '../core/walk'
import { mat, tint } from './furniture'
import { flatten, mergeMeshes } from './merge'
import { floorTexture, pictureTexture } from './textures'
import { wallMeshes } from './walls'

const RISER = '#ece7dd'
const WELL = '#cfc9be'

/** A shape in (x, -y), so that turning it flat puts plan y on world +z with the face up. */
const planShape = (poly: Vec2[]) => new THREE.Shape(poly.map(([x, y]) => new THREE.Vector2(x, -y)))

/** Cuts convex holes out of a flat geometry that has not been turned yet. The holes use its own coordinates. */
export function cutHoles(geo: THREE.BufferGeometry, holes: Vec2[][]): THREE.BufferGeometry {
  if (!holes.length) return geo
  const pos = geo.getAttribute('position'), index = geo.getIndex()!
  let pieces: Vec2[][] = []
  for (let i = 0; i < index.count; i += 3) pieces.push([0, 1, 2].map((k): Vec2 => [pos.getX(index.getX(i + k)), pos.getY(index.getX(i + k))]))
  for (const h of holes) pieces = pieces.flatMap((q) => subtractConvex(q, h))
  const flat: Vec2[] = pieces.flatMap((q) => q.slice(1, -1).flatMap((v, i) => [q[0], v, q[i + 2]]))
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.Float32BufferAttribute(flat.flatMap(([x, y]) => [x, y, 0]), 3))
  out.setAttribute('normal', new THREE.Float32BufferAttribute(flat.flatMap(() => [0, 0, 1]), 3))
  out.setAttribute('uv', new THREE.Float32BufferAttribute(flat.flat(), 2))
  geo.dispose()
  return out
}

/** Plan coordinates to those of `planShape`. */
const flipped = (holes: Vec2[][]) => holes.map((h) => h.map(([x, y]): Vec2 => [x, -y]))

/** Steps that go down leave an opening in the floor. */
const stairwells = (stairs: Stair[] = []): Vec2[][] => stairs.filter((s) => s.direction === 'down').flatMap(stairSteps)

/** The ground around the home, open where stairs go down. */
export function groundGeometry(stairs?: Stair[], holes: Vec2[][] = []): THREE.BufferGeometry {
  return cutHoles(new THREE.CircleGeometry(80, 48), flipped([...stairwells(stairs), ...holes])).rotateX(-Math.PI / 2)
}

/** The steps of a flight. `tops` are their heights. */
function stepMeshes(steps: Vec2[][], tops: number[], bottom: number, riser: number, picked?: string): THREE.Mesh[] {
  const color = picked ?? STAIR_COLOR
  // Every other step is a shade apart, so the steps can be told apart from above. Dark colours go lighter.
  const light = new THREE.Color(color).getHSL({ h: 0, s: 0, l: 0 }).l
  const shades = [color, tint(color, light < 0.2 ? 0.05 : -0.04)]
  // Both sides are drawn so that a step cut through by "Cut walls" does not look hollow.
  const sides = mat(picked ?? RISER, 0.85, 0, { side: THREE.DoubleSide })
  return steps.map((poly, i) => {
    const top = tops[i]
    // Two steps deep: solid from the side, and nothing left standing where the walls are cut.
    const from = Math.max(bottom, top - riser * 2)
    const geo = new THREE.ExtrudeGeometry(planShape(poly), { depth: top - from, bevelEnabled: false }).rotateX(-Math.PI / 2)
    const mesh = new THREE.Mesh(geo, [mat(shades[i % 2], 0.6, 0, { side: THREE.DoubleSide }), sides])
    mesh.position.y = from
    mesh.castShadow = true
    mesh.receiveShadow = true
    return mesh
  })
}

/** The sides of an opening for stairs, between two heights. They face into the opening. */
function wellMesh(outline: Vec2[], top: number, bottom: number): THREE.Mesh {
  const turn = outline.reduce((sum, [x1, y1], i) => { const [x2, y2] = outline[(i + 1) % outline.length]; return sum + x1 * y2 - x2 * y1 }, 0)
  const line = turn < 0 ? [...outline].reverse() : outline
  // A hair outside the opening, so where the stairs meet a wall only the wall shows.
  const out = line.map(([x1, y1], i) => { const [x2, y2] = line[(i + 1) % line.length], l = Math.hypot(x2 - x1, y2 - y1) || 1; return [(y2 - y1) / l, (x1 - x2) / l] })
  const o = line.map(([x, y], i): Vec2 => {
    const [n, m] = [out[(i + out.length - 1) % out.length], out[i]], k = 0.003 / Math.max(0.2, 1 + n[0] * m[0] + n[1] * m[1])
    return [x + (n[0] + m[0]) * k, y + (n[1] + m[1]) * k]
  })
  const quads = o.flatMap(([x1, y1], i) => { const [x2, y2] = o[(i + 1) % o.length]; return [x1, top, y1, x1, bottom, y1, x2, bottom, y2, x1, top, y1, x2, bottom, y2, x2, top, y2] })
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(quads, 3))
  geo.computeVertexNormals()
  const well = new THREE.Mesh(geo, mat(WELL, 0.95, 0, { side: THREE.DoubleSide }))
  well.receiveShadow = true
  return well
}

/** Stairs on a floor that is shown by itself. */
function stairGroup(s: Stair, ceiling: number): THREE.Group {
  const g = new THREE.Group()
  g.userData.stairId = s.id
  const steps = stairSteps(s), down = s.direction === 'down'
  const riser = stairRiser(steps.length, ceiling), bottom = down ? -riser * (steps.length + 1) : 0
  if (steps.length) g.add(...stepMeshes(steps, steps.map((_, i) => (i + 1) * riser * (down ? -1 : 1)), bottom, riser, s.color))
  if (down && steps.length) g.add(wellMesh(stairOutline(s), 0, bottom))
  return g
}

/** Stairs up to the floor above, with the edge of the opening they come out of. */
function flightGroup(f: Flight): THREE.Group {
  const g = new THREE.Group()
  if (f.steps.length) g.add(...stepMeshes(f.steps, f.steps.map((_, i) => (i + 1) * f.riser), 0, f.riser, f.color), wellMesh(f.outline, f.rise, f.rise - SLAB - 0.015))
  return g
}

const FLOOR_ROUGHNESS: Partial<Record<FloorFinish, number>> = { marble: 0.25, terrazzo: 0.35, 'large-tile': 0.4, checker: 0.35, carpet: 1, grass: 1, brick: 0.95, stone: 0.9 }

function floorMesh(room: Room, holes: Vec2[][], gaps: Vec2[][] = []): THREE.Mesh {
  const geo = cutHoles(new THREE.ShapeGeometry([room.polygon, ...gaps].map(planShape)), flipped(holes))
  geo.rotateX(-Math.PI / 2)
  const own = room.floorPicture && pictureTexture(room.floorPicture), tex = room.floorPicture ? own : floorTexture(room.floor, room.floorColor)
  const m = new THREE.MeshStandardMaterial({ color: tex ? '#ffffff' : room.floorColor, map: tex ?? undefined, roughness: own ? 0.6 : FLOOR_ROUGHNESS[room.floor] ?? 0.7 })
  const mesh = new THREE.Mesh(geo, m)
  mesh.position.y = 0.002
  mesh.receiveShadow = true
  mesh.userData.roomId = room.id
  // A photo is not a height map, so walk mode leaves it flat.
  mesh.userData.flat = Boolean(own)
  return mesh
}

/** A box between two distances along a wall, from bottom to top, centred on the wall line. */
function wallBox(w: Wall, from: number, to: number, bottom: number, top: number, thickness: number, material: THREE.Material): THREE.Mesh {
  const d = wallDir(w)
  const L = to - from
  const geo = new THREE.BoxGeometry(L, top - bottom, thickness)
  const mesh = new THREE.Mesh(geo, material)
  const mid = (from + to) / 2
  mesh.position.set(w.a[0] + d[0] * mid, (top + bottom) / 2, w.a[1] + d[1] * mid)
  mesh.rotation.y = -Math.atan2(d[1], d[0])
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

/** A door that can open further, for walk mode. */
export interface MovingDoor {
  /** Middle of the doorway on the plan. */
  at: Vec2
  /** 0 is how it stands in the editor, 1 is open wide enough to walk through, and -1 is shut. */
  set: (k: number) => void
  opening: Opening
  wall: Wall
  /** The parts that swing or fold into a room. */
  leaves: THREE.Mesh[]
}

function openingParts(w: Wall, o: Opening, group: THREE.Group, doors: MovingDoor[]) {
  const [s0, s1] = openingSpan(w, o)
  const width = s1 - s0
  const at = lerp(w.a, w.b, (s0 + s1) / 2 / wallLength(w))
  // A picked colour covers the frame too. Windows keep the standard one.
  const frameM = mat((o.kind !== 'window' && o.color) || FRAME_COLOR, 0.5, 0.2)
  const glass = mat('#cfe3ea', 0.05, 0, { transparent: true, opacity: 0.35, depthWrite: false })
  const add = (...ms: THREE.Mesh[]) => { for (const m of ms) { m.userData.openingId = o.id; group.add(m) } }
  const still: THREE.Mesh[] = []
  if (o.kind === 'window' || o.kind === 'sliding-door') {
    const bottom = o.sill, top = Math.min(o.sill + o.height, w.height)
    if (o.kind === 'sliding-door') {
      const { panes: spans, moving, shift } = slidingPanes(w, o), pane = new THREE.Group(), d = wallDir(w)
      spans.forEach(([a, b], i) => { if (i !== moving) still.push(wallBox(w, a, b, bottom, top, 0.02, glass)) })
      const [a, b] = spans[moving]
      pane.add(wallBox(w, a, b, bottom, top, 0.02, glass), wallBox(w, a, a + 0.03, bottom, top, 0.035, frameM), wallBox(w, b - 0.03, b, bottom, top, 0.035, frameM))
      pane.userData.openingId = o.id
      group.add(pane)
      doors.push({ at, opening: o, wall: w, leaves: [], set: (k) => { const s = shift * Math.max(0, k); pane.position.set(d[0] * s, 0, d[1] * s) } })
    } else still.push(wallBox(w, s0, s1, bottom, top, 0.02, glass))
    // frame: sill, head, jambs, and a mullion for wide panes
    still.push(wallBox(w, s0, s1, bottom, bottom + 0.04, w.thickness * 0.6, frameM))
    still.push(wallBox(w, s0, s1, top - 0.04, top, w.thickness * 0.6, frameM))
    still.push(wallBox(w, s0, s0 + 0.04, bottom, top, w.thickness * 0.6, frameM))
    still.push(wallBox(w, s1 - 0.04, s1, bottom, top, w.thickness * 0.6, frameM))
    const panes = Math.max(1, Math.round(width / 1.1))
    for (let i = 1; i < panes; i++) { const x = s0 + (width * i) / panes; still.push(wallBox(w, x - 0.02, x + 0.02, bottom, top, w.thickness * 0.5, frameM)) }
    add(...mergeMeshes(still, new THREE.Group()))
  } else if (isHinged(o.kind)) {
    const leafM = mat(doorColor(o), 0.45)
    const top = Math.min(o.height, w.height)
    still.push(wallBox(w, s0, s0 + 0.04, 0, top, w.thickness + 0.02, frameM))
    still.push(wallBox(w, s1 - 0.04, s1, 0, top, w.thickness + 0.02, frameM))
    still.push(wallBox(w, s0, s1, top - 0.04, top, w.thickness + 0.02, frameM))
    add(...mergeMeshes(still, new THREE.Group()))
    if (o.kind === 'folding-door') {
      const panels = foldingPanels(w, o, 0, 0.04).map(([a, b]) => {
        const panel = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(b[0] - a[0], b[1] - a[1]) - 0.01, top - 0.05, 0.03), leafM)
        panel.castShadow = true
        add(panel)
        return panel
      })
      const set = (k: number) => foldingPanels(w, o, 0, 0.04, ((k < 0 ? 50 + 49 * k : 50 + 36 * k) * Math.PI) / 180).forEach(([a, b], i) => {
        panels[i].position.set((a[0] + b[0]) / 2, (top - 0.05) / 2, (a[1] + b[1]) / 2)
        panels[i].rotation.y = -Math.atan2(b[1] - a[1], b[0] - a[0])
      })
      set(0)
      doors.push({ at, opening: o, wall: w, leaves: panels, set })
      return
    }
    // Leaves stand ajar so the doorway reads from above.
    const leaves = o.kind === 'double-door' ? 2 : 1
    const lw = (width - 0.08) / leaves
    const d = wallDir(w)
    const swings: ((k: number) => void)[] = [], panels: THREE.Mesh[] = []
    for (let i = 0; i < leaves; i++) {
      const hingeAt = i === 0 ? s0 + 0.04 : s1 - 0.04
      const hinge = new THREE.Vector3(w.a[0] + d[0] * hingeAt, 0, w.a[1] + d[1] * hingeAt)
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(lw, top - 0.05, 0.04), leafM)
      const pivot = new THREE.Group()
      pivot.position.copy(hinge)
      // Pivot local +X runs along the wall; local -Z is the wall's left-hand normal (the swing side unless flipped).
      pivot.rotation.y = -Math.atan2(d[1], d[0])
      const open = (i === 0 ? 1 : -1) * (o.flip ? -1 : 1) * (Math.PI / 6)
      const inner = new THREE.Group()
      swings.push((k) => { inner.rotation.y = open * (k < 0 ? 1 + k : 1 + 1.9 * k) })
      inner.rotation.y = open
      leaf.position.set((i === 0 ? 1 : -1) * (lw / 2), (top - 0.05) / 2, 0)
      leaf.castShadow = true
      panels.push(leaf)
      inner.add(leaf)
      pivot.add(inner)
      pivot.userData.openingId = o.id
      group.add(pivot)
    }
    doors.push({ at, opening: o, wall: w, leaves: panels, set: (k) => swings.forEach((f) => f(k)) })
  }
}

export interface HomeObjects {
  root: THREE.Group
  floors: THREE.Group
  walls: THREE.Group
  openings: THREE.Group
  stairs: THREE.Group
  doors: MovingDoor[]
}

/** Builds one floor: by itself, or as it is in the whole house when its `storey` is given. */
export function buildHome(plan: Pick<Project, 'walls' | 'openings' | 'stairs' | 'rooms' | 'ceilingHeight'>, storey?: Storey): HomeObjects {
  const p = storey ? { ...plan, stairs: storey.loose, walls: houseWalls(storey) } : plan
  const root = new THREE.Group(); root.name = 'Home'
  const floors = new THREE.Group(); floors.name = 'Floors'
  const walls = new THREE.Group(); walls.name = 'Walls'
  const openings = new THREE.Group(); openings.name = 'Openings'
  const stairs = new THREE.Group(); stairs.name = 'Stairs'
  const doors: MovingDoor[] = []
  const holes = [...stairwells(p.stairs), ...(storey?.floorHoles ?? [])]
  const gaps = floorGaps(plan)
  for (const r of p.rooms) if (r.polygon.length >= 3) floors.add(floorMesh(r, holes, gaps.get(r.id)))
  for (const s of p.stairs ?? []) stairs.add(stairGroup(s, p.ceilingHeight))
  for (const f of storey?.flights ?? []) stairs.add(flightGroup(f))
  for (const w of p.walls) {
    if (wallLength(w) < 0.01) continue
    const own = p.openings.filter((o) => o.wallId === w.id)
    for (const m of wallMeshes(w, wallPieces(w, own), p.walls, p.rooms)) walls.add(m)
    for (const o of own) openingParts(w, o, openings, doors)
  }
  root.add(floors, walls, openings, stairs)
  return { root, floors, walls, openings, stairs, doors }
}

/** The same for a view where doors stand still: far fewer shapes to draw. */
export function buildStillHome(...args: Parameters<typeof buildHome>): THREE.Group {
  const home = buildHome(...args)
  // Glass lets the sun through.
  home.openings.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && (m.material as THREE.Material).transparent) m.castShadow = false })
  for (const g of [home.walls, home.openings, home.stairs]) flatten(g)
  return home.root
}

export function disposeObject(o: THREE.Object3D) {
  o.traverse((c) => {
    const m = c as THREE.Mesh
    // Every copy of a real furniture model draws the same geometry, which stays loaded.
    if (m.isMesh && !m.geometry?.userData.shared) m.geometry?.dispose()
  })
}

/** Exports the home (and furniture, if given) as a binary glTF file. */
export async function exportGLB(objects: THREE.Object3D[]): Promise<Blob> {
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js')
  const scene = new THREE.Scene()
  for (const o of objects) scene.add(o.clone(true))
  const out = await new GLTFExporter().parseAsync(scene, { binary: true })
  return new Blob([out as ArrayBuffer], { type: 'model/gltf-binary' })
}
