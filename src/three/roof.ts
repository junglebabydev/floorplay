// The roof in 3D, from the shape worked out in core/roof.ts.
import * as THREE from 'three'
import { WALL_COLOR } from '../core/paint'
import { ROOF_COLOR, roofShape } from '../core/roof'
import type { Project } from '../core/types'
import { mat, tint } from './furniture'
import { floorTexture } from './textures'

const THICK = 0.12, LIFT = 0.02

/** The whole roof, standing on a home whose ground floor is at height 0. Null when there is none. */
export function buildRoof(p: Project): THREE.Group | null {
  const shape = roofShape(p)
  if (!shape) return null
  const color = p.roof!.color ?? ROOF_COLOR, flat = p.roof!.kind === 'flat' || p.roof!.pitch < 3
  const top: number[] = [], uv: number[] = [], under: number[] = [], sides: number[] = []
  const a = new THREE.Vector3(), b = new THREE.Vector3(), n = new THREE.Vector3()
  for (const part of shape.parts) {
    for (const { at: face, past } of part.faces) {
      a.set(...face[1]).sub(b.set(...face[0]))
      n.set(...face[2]).sub(b)
      const up = n.cross(a).y > 0 ? face : [...face].reverse()
      n.normalize().multiplyScalar(n.y < 0 ? -1 : 1)
      // Tiles lie in rows across the slope, whichever way it faces.
      const across = Math.abs(n.x) > Math.abs(n.z) ? 2 : 0, steep = 1 / Math.max(0.3, n.y)
      const low = (v: [number, number, number]): [number, number, number] => [v[0], v[1] - THICK, v[2]]
      for (let k = 1; k + 1 < up.length; k++) {
        for (const v of [up[0], up[k + 1], up[k]]) { top.push(v[0], v[1], v[2]); uv.push(v[across], v[2 - across] * steep) }
        if (past) for (const v of [up[0], up[k], up[k + 1]]) under.push(...low(v))
      }
      if (past) up.forEach((v, i) => { const w = up[(i + 1) % up.length]; sides.push(...v, ...w, ...low(w), ...v, ...low(w), ...low(v)) })
    }
  }
  const gables = shape.parts.flatMap((part) => part.gables.flatMap(({ a: s, b: e, tops, from, out }) => {
    // Flush with the wall below, and just inside the tiles.
    const put = (q: [number, number], h: number) => [q[0] - out[0] * 0.004, part.base + Math.max(0, h - THICK / 2), q[1] - out[1] * 0.004]
    const A = put(s, 0), B = put(e, 0), C = put(e, tops[1]), D = put(s, tops[0])
    A[1] = part.base - LIFT + (from?.[0] ?? 0); B[1] = part.base - LIFT + (from?.[1] ?? 0)
    if (from) { C[1] = part.base + tops[1]; D[1] = part.base + tops[0] }
    return [...A, ...B, ...C, ...A, ...C, ...D]
  }))
  const g = new THREE.Group(), tex = flat ? null : floorTexture('brick', color)
  g.name = 'Roof'
  const add = (pos: number[], m: THREE.Material, map?: number[]) => {
    if (!pos.length) return
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    if (map) geo.setAttribute('uv', new THREE.Float32BufferAttribute(map, 2))
    geo.computeVertexNormals()
    const mesh = new THREE.Mesh(geo, m)
    mesh.castShadow = mesh.receiveShadow = true
    g.add(mesh)
  }
  add(top, tex ? new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, side: THREE.DoubleSide }) : mat(color, 0.9, 0, { side: THREE.DoubleSide }), uv)
  const edge = mat(tint(color, -0.08), 0.8, 0, { side: THREE.DoubleSide })
  add(under, edge)
  add(sides, edge)
  add(gables, mat(WALL_COLOR, 0.9, 0, { side: THREE.DoubleSide }))
  // A hair above the walls, which end right where it starts.
  g.position.y = LIFT
  g.rotation.y = -shape.angle
  return g
}
