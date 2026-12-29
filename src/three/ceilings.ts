// Sloping ceilings in 3D, and walls that go up to meet them.
import * as THREE from 'three'
import { ceilingParts, openEdges, slopeOf, wallTops, type Slope } from '../core/ceiling'
import type { Floor, Room, Vec2, Wall } from '../core/types'
import { ceilingY } from '../core/walk'
import { cutHoles } from './scene'

type Plan = Pick<Floor, 'walls' | 'rooms' | 'ceilingHeight'>
/** Just under the top of the walls, as flat ceilings are. */
const UNDER = 0.015

function geometryOf(tris: [number, number, number][]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3))
  geo.computeVertexNormals()
  return geo
}

/** The ceiling of a room, and its sides where no wall closes the gap to the ceiling beside it. */
export function ceilingMesh(p: Plan, r: Room, limit: number, holes: Vec2[][], material: THREE.Material): THREE.Mesh[] {
  const parts = ceilingParts(p, r), slope = slopeOf(r, limit, parts)
  const shapes = parts.map((poly) => new THREE.Shape(poly.map(([x, y]) => new THREE.Vector2(x, y))))
  const flat = cutHoles(new THREE.ShapeGeometry(shapes), holes)
  if (!slope) {
    const mesh = new THREE.Mesh(flat.rotateX(Math.PI / 2), material)
    mesh.position.y = ceilingY(p) - UNDER
    mesh.castShadow = true
    return [mesh]
  }
  const pos = flat.getAttribute('position'), index = flat.getIndex(), count = index ? index.count : pos.count, tris: [number, number, number][] = []
  for (let i = 0; i < count; i += 3) {
    const t = [0, 1, 2].map((k): Vec2 => { const v = index ? index.getX(i + k) : i + k; return [pos.getX(v), pos.getY(v)] })
    for (const poly of slope.ridge ? [half(t, slope.ridge, 1), half(t, slope.ridge, -1)] : [t]) {
      const area = poly.reduce((s, [x, y], k) => { const [u, v] = poly[(k + 1) % poly.length]; return s + x * v - u * y }, 0)
      if (Math.abs(area) < 1e-8) continue
      // Facing down.
      const o = area < 0 ? [...poly].reverse() : poly, at = (q: Vec2): [number, number, number] => [q[0], slope.at(q) - UNDER, q[1]]
      for (let k = 1; k + 1 < o.length; k++) tris.push(at(o[0]), at(o[k]), at(o[k + 1]))
    }
  }
  flat.dispose()
  const H = ceilingY(p), sides: [number, number, number][] = []
  for (const [a, b] of openEdges(p, r, slope.ridge)) {
    const ha = slope.at(a), hb = slope.at(b)
    if (ha === H && hb === H) continue
    const q: [number, number, number][] = [[a[0], ha - UNDER, a[1]], [b[0], hb - UNDER, b[1]], [b[0], H - UNDER, b[1]], [a[0], H - UNDER, a[1]]]
    // Seen from this room and from the one beside it.
    sides.push(q[0], q[1], q[2], q[0], q[2], q[3], q[2], q[1], q[0], q[3], q[2], q[0])
  }
  return [tris, sides].filter((t) => t.length).map((t) => { const m = new THREE.Mesh(geometryOf(t), material); m.castShadow = true; return m })
}

/** The part of a triangle on one side of the ridge. */
function half(t: Vec2[], ridge: NonNullable<Slope['ridge']>, side: 1 | -1): Vec2[] {
  return t.flatMap((p, i) => {
    const q = t[(i + 1) % t.length], a = (p[ridge.axis] - ridge.at) * side, b = (q[ridge.axis] - ridge.at) * side, k = a / (a - b)
    return [...(a >= 0 ? [p] : []), ...((a > 0 && b < 0) || (a < 0 && b > 0) ? [[p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k] as Vec2] : [])]
  })
}

/** Walls tall enough for the highest ceiling, and how to bring each point of them down to the ceiling beside it. Under a `roof` they stop below it. Null when every ceiling is flat. */
export function highWalls(p: Plan, covered: boolean, reach: number, roof?: (q: Vec2) => number | null): { walls: Wall[]; shape: (geo: THREE.BufferGeometry) => void } | null {
  const tops = wallTops(p, covered, reach), H = ceilingY(p)
  if (!tops) return null
  return {
    // A low wall, such as a breakfast bar, stays low.
    walls: p.walls.map((w) => (w.height > H - 0.05 ? { ...w, height: Math.max(w.height, tops.highest) } : w)),
    shape(geo) {
      const pos = geo.getAttribute('position')
      for (let i = 0; i < pos.count; i++) if (pos.getY(i) > H) { const q: Vec2 = [pos.getX(i), pos.getZ(i)]; pos.setY(i, Math.max(H, Math.min(pos.getY(i), tops.at(q), roof?.(q) ?? Infinity))) }
    },
  }
}
