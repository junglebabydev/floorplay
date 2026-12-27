// Painted walls: one mesh per solid piece of wall, with its own colour on each side.
import * as THREE from 'three'
import { dist, dot, projectOnSegment, scale, wallDir, wallLength, wallNormal, type WallPiece } from '../core/geometry'
import { colorBeyond, facingRooms, pictureStart, WALL_COLOR, WALL_SIDES, wallPaint, type WallSide } from '../core/paint'
import type { Room, SurfacePicture, Vec2, Wall } from '../core/types'
import { mat } from './furniture'
import { pictureTexture } from './textures'

type P3 = [number, number, number]

interface End {
  /** How far each face runs past the end of the wall's line. */
  left: number
  right: number
  /** Whether the end can be seen, rather than being buried in another wall. */
  bare: boolean
}

/**
 * How a wall finishes at an end. At a corner the outer faces meet at the edge and the inner ones stop inside the
 * other wall, so no face lies on or just behind another: those show through as thin lines once colours differ.
 */
function wallEnd(w: Wall, end: 'a' | 'b', walls: Wall[]): End {
  const p = w[end], h = w.thickness / 2
  // Everything here points away from the end.
  const u: Vec2 = scale(wallDir(w), end === 'a' ? 1 : -1), left = wallNormal(w)
  const met: { v: Vec2; h: number }[] = []
  for (const o of walls) {
    // A lower wall cannot hide this end.
    if (o === w || wallLength(o) < 0.01 || o.height < w.height - 0.001) continue
    const v = wallDir(o), oh = o.thickness / 2
    if (dist(o.a, p) < 0.01) met.push({ v, h: oh })
    else if (dist(o.b, p) < 0.01) met.push({ v: scale(v, -1), h: oh })
    else {
      const on = projectOnSegment(p, o.a, o.b)
      if (on.distance < oh && on.t > 0 && on.t < 1) met.push({ v, h: oh }, { v: scale(v, -1), h: oh })
    }
  }
  const across = met.filter(({ v }) => Math.abs(dot(v, u)) < 0.999)
  // Another wall runs straight past: stop in the middle of it.
  if (across.some((x) => across.some((y) => dot(x.v, y.v) < -0.999))) return { left: 0, right: 0, bare: false }
  // Another wall carries straight on: stop where it starts. A thicker wall shows a step.
  const on = met.find(({ v }) => dot(v, u) < -0.999)
  if (on) return { left: 0, right: 0, bare: h > on.h + 0.001 }
  if (!across.length) return { left: h, right: h, bare: true }
  const out: End = { left: 0, right: 0, bare: false }
  for (const { v, h: oh } of across) {
    const cos = dot(v, u), reach = Math.max(0, Math.min((oh + h * cos) / Math.sqrt(1 - cos * cos), 4 * h))
    const side = dot(v, left) > 0 ? 'right' : 'left'
    out[side] = Math.max(out[side], reach)
  }
  return out
}

const SKIRT_H = 0.08, SKIRT_D = 0.012

/** Skirting boards along both sides of a wall, wherever it faces a room that `wants` them. */
export function skirtingBoxes(w: Wall, pieces: WallPiece[], walls: Wall[], rooms: Room[], wants: (r: Room) => boolean): THREE.BufferGeometry[] {
  const L = wallLength(w), d = wallDir(w), n = wallNormal(w)
  const ends = { a: wallEnd(w, 'a', walls), b: wallEnd(w, 'b', walls) }
  const out: THREE.BufferGeometry[] = []
  for (const pc of pieces) {
    if (pc.bottom > 0 || pc.top < SKIRT_H * 2) continue
    for (const side of WALL_SIDES) facingRooms(w, side, rooms).forEach((q, i, all) => {
      if (!q.room || !wants(q.room)) return
      // Round an outside corner the board runs on by its own thickness, so the two boards meet.
      const past = (e: End) => (e[side] ? e[side] + SKIRT_D : 0)
      const from = Math.max(pc.from, i ? q.from : 0) - (pc.from < 0.001 && !i ? past(ends.a) : 0)
      const to = Math.min(pc.to, i < all.length - 1 ? q.to : L) + (pc.to > L - 0.001 && i === all.length - 1 ? past(ends.b) : 0)
      if (to - from < 0.01) return
      const off = (w.thickness / 2 + SKIRT_D / 2) * (side === 'left' ? 1 : -1), mid = (from + to) / 2
      out.push(new THREE.BoxGeometry(to - from, SKIRT_H, SKIRT_D).rotateY(-Math.atan2(d[1], d[0])).translate(w.a[0] + d[0] * mid + n[0] * off, SKIRT_H / 2, w.a[1] + d[1] * mid + n[1] * off))
    })
  }
  return out
}

const pictureMats = new WeakMap<THREE.Texture, THREE.MeshStandardMaterial>()
/** The material for a person's own picture, or the plain colour until the picture is open. */
function paper(picture: SurfacePicture, color: string): THREE.Material {
  const map = pictureTexture(picture)
  if (!map) return mat(color, 0.9)
  let m = pictureMats.get(map)
  if (!m) {
    pictureMats.set(map, (m = new THREE.MeshStandardMaterial({ map, roughness: 0.85 })))
    m.userData.color = color // for the light job, which gets no pictures
  }
  return m
}

/** Turns the solid pieces of a wall (see wallPieces) into meshes. */
export function wallMeshes(w: Wall, pieces: WallPiece[], walls: Wall[], rooms: Room[]): THREE.Mesh[] {
  const L = wallLength(w), d = wallDir(w), n = wallNormal(w), h = w.thickness / 2
  const sides = WALL_SIDES.map((side) => ({ side, off: side === 'left' ? h : -h, paint: wallPaint(w, side, rooms) }))
  const ends = { a: wallEnd(w, 'a', walls), b: wallEnd(w, 'b', walls) }
  const at = (s: number, off: number, y: number): P3 => [w.a[0] + d[0] * s + n[0] * off, y, w.a[1] + d[1] * s + n[1] * off]
  /** Edges around a door or window take the wall's colour when both sides agree. */
  const trim = (s: number) => {
    const [a, b] = sides.map(({ paint }) => (paint.find((q) => s <= q.to) ?? paint[paint.length - 1]).color)
    return a === b ? a : WALL_COLOR
  }
  return pieces.map((pc) => {
    const first = pc.bottom === 0 && pc.from < 0.001, last = pc.bottom === 0 && pc.to > L - 0.001
    const { bottom, top } = pc
    // Parts above and below an opening reach a hair into the wall beside them, so no light line shows at the seam.
    const seam = bottom > 0 || top < w.height - 0.001 ? 0.002 : 0
    const from = (side: WallSide) => (first ? -ends.a[side] : pc.from - seam), to = (side: WallSide) => (last ? L + ends.b[side] : pc.to + seam)
    const faces = new Map<string | SurfacePicture, { pos: number[]; nor: number[]; uv: number[]; material: THREE.Material }>()
    const quad = (color: string, normal: P3, a: P3, b: P3, c: P3, e: P3, picture?: SurfacePicture, start = 0) => {
      let f = faces.get(picture ?? color)
      if (!f) faces.set(picture ?? color, (f = { pos: [], nor: [], uv: [], material: picture ? paper(picture, color) : mat(color, 0.9) }))
      const u = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(new THREE.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2]))
      const order = u.dot(new THREE.Vector3(...normal)) > 0 ? [a, b, c, a, c, e] : [a, c, b, a, e, c]
      // In metres: along the wall to the right as you face it, and up from the floor.
      for (const v of order) { f.pos.push(...v); f.nor.push(...normal); f.uv.push(...(normal[1] ? [v[0], v[2]] : [v[0] * normal[2] - v[2] * normal[0] - start, v[1]])) }
    }
    for (const { side, off, paint } of sides) {
      const normal: P3 = [n[0] * Math.sign(off), 0, n[1] * Math.sign(off)]
      paint.forEach((q, i) => {
        const s0 = i === 0 ? from(side) : Math.max(from(side), q.from), s1 = i === paint.length - 1 ? to(side) : Math.min(to(side), q.to)
        if (s1 - s0 > 1e-4) quad(q.color, normal, at(s0, off, bottom), at(s1, off, bottom), at(s1, off, top), at(s0, off, top), q.picture, q.picture && pictureStart(w, [normal[2], -normal[0]], q.room))
      })
    }
    const mid = trim((pc.from + pc.to) / 2)
    const level = (color: string, y: number, up: number) => quad(color, [0, up, 0], at(from('left'), h, y), at(to('left'), h, y), at(to('right'), -h, y), at(from('right'), -h, y))
    // Tops of full-height walls stay plain: they cross each other at the corners.
    level(top > w.height - 0.001 ? WALL_COLOR : mid, top, 1)
    level(mid, bottom, -1)
    // Only the bare part of an end is drawn: an edge left behind the piece beside it would show as a thin line.
    const end = (color: string, s: number, k: number, beside: WallPiece[]) => {
      let bare: [number, number][] = [[bottom, top]]
      for (const q of beside) bare = bare.flatMap(([y0, y1]): [number, number][] => [[y0, Math.min(y1, q.bottom)], [Math.max(y0, q.top), y1]]).filter(([y0, y1]) => y1 - y0 > 0.001)
      for (const [y0, y1] of bare) quad(color, [d[0] * k, 0, d[1] * k], at(s, h, y0), at(s, -h, y0), at(s, -h, y1), at(s, h, y1))
    }
    if (!first) end(trim(pc.from), from('left'), -1, pieces.filter((q) => Math.abs(q.to - pc.from) < 0.001))
    else if (ends.a.bare) end(colorBeyond(w, 'a', rooms), from('left'), -1, [])
    if (!last) end(trim(pc.to), to('left'), 1, pieces.filter((q) => Math.abs(q.from - pc.to) < 0.001))
    else if (ends.b.bare) end(colorBeyond(w, 'b', rooms), to('left'), 1, [])

    const geo = new THREE.BufferGeometry()
    const all = [...faces.values()]
    geo.setAttribute('position', new THREE.Float32BufferAttribute(all.flatMap((f) => f.pos), 3))
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(all.flatMap((f) => f.nor), 3))
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(all.flatMap((f) => f.uv), 2))
    let start = 0
    all.forEach((f, i) => { const count = f.pos.length / 3; geo.addGroup(start, count, i); start += count })
    const mesh = new THREE.Mesh(geo, all.map((f) => f.material))
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.userData.wallId = w.id
    return mesh
  })
}
