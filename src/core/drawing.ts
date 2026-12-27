// A 2D drawing of a plan as simple primitives (polygons, lines, arcs, text) in plan metres.
// Shared by the CAD (DXF) and PDF exports so both show the same thing.
import { add, dist, foldingPanels, labelPoint, lerp, normalize, openingSpan, roomAreaText, scale, sub, wallDir, wallFootprint, wallLength, wallNormal, footprint } from './geometry'
import { fixtureSymbol, planOutline, isHung } from './fixtures'
import { MARK_KINDS, markSymbol, wrapText } from './marks'
import { planSizes, sizeText, textTurn } from './measure'
import { stairArrow, stairLabel, stairLabelPoint, stairSteps } from './stairs'
import type { Opening, Project, Vec2, Wall } from './types'

export type Layer = 'face' | 'stairs' | 'walls' | 'windows' | 'doors' | 'rooms' | 'room-text' | 'furniture' | 'furniture-text' | 'sizes' | 'marks'

export type Prim =
  | { t: 'poly'; layer: Layer; pts: Vec2[]; closed: boolean; /** Its own colour instead of the one of the layer. */ fill?: string }
  | { t: 'line'; layer: Layer; a: Vec2; b: Vec2 }
  /** Arc around c from point `from` to point `to`, the short way round. */
  | { t: 'arc'; layer: Layer; c: Vec2; r: number; from: Vec2; to: Vec2 }
  | { t: 'text'; layer: Layer; at: Vec2; text: string; size: number; /** Degrees, clockwise. */ turn?: number }

export interface Drawing { prims: Prim[]; min: Vec2; max: Vec2 }

const GAP_KINDS = new Set(['door', 'double-door', 'sliding-door', 'folding-door', 'opening'])

function wallPrims(w: Wall, openings: Opening[]): Prim[] {
  const out: Prim[] = []
  const L = wallLength(w)
  if (L < 0.01) return out
  const own = openings.filter((o) => o.wallId === w.id).map((o) => ({ o, s: openingSpan(w, o) })).sort((a, b) => a.s[0] - b.s[0])
  // Solid runs between door-type gaps.
  let cursor = 0
  for (const { o, s } of own) {
    if (!GAP_KINDS.has(o.kind)) continue
    if (s[0] - cursor > 0.005) out.push({ t: 'poly', layer: 'walls', pts: wallFootprint(w, cursor, s[0]), closed: true })
    cursor = Math.max(cursor, s[1])
  }
  if (L - cursor > 0.005) out.push({ t: 'poly', layer: 'walls', pts: wallFootprint(w, cursor, L), closed: true })

  const d = wallDir(w), n = wallNormal(w)
  const at = (s: number, off = 0): Vec2 => add(add(w.a, scale(d, s)), scale(n, off))
  for (const { o, s: [s0, s1] } of own) {
    const width = s1 - s0
    if (o.kind === 'window') {
      out.push({ t: 'poly', layer: 'windows', pts: wallFootprint(w, s0, s1), closed: true })
      out.push({ t: 'line', layer: 'windows', a: at(s0), b: at(s1) })
    } else if (o.kind === 'sliding-door') {
      out.push({ t: 'line', layer: 'doors', a: at(s0, -w.thickness * 0.15), b: at(s0 + width * 0.55, -w.thickness * 0.15) })
      out.push({ t: 'line', layer: 'doors', a: at(s1 - width * 0.55, w.thickness * 0.15), b: at(s1, w.thickness * 0.15) })
    } else if (o.kind === 'folding-door') {
      for (const [a, b] of foldingPanels(w, o, w.thickness / 2)) out.push({ t: 'line', layer: 'doors', a, b })
    } else if (o.kind === 'door' || o.kind === 'double-door') {
      const side = o.flip ? -1 : 1
      const leaves: [number, number, number][] = o.kind === 'double-door' ? [[s0, width / 2, 1], [s1, width / 2, -1]] : [[s0, width, 1]]
      for (const [h, r, dir] of leaves) {
        const hinge = at(h, side * w.thickness / 2)
        const tip = at(h, side * (w.thickness / 2 + r))
        const end = at(h + dir * r, side * w.thickness / 2)
        out.push({ t: 'line', layer: 'doors', a: hinge, b: tip })
        out.push({ t: 'arc', layer: 'doors', c: hinge, r, from: tip, to: end })
      }
    } else if (o.kind === 'opening') {
      out.push({ t: 'line', layer: 'doors', a: at(s0), b: at(s1) })
    }
  }
  return out
}

export interface DrawingOptions {
  furniture?: boolean
  /** Leave out the names of the furniture. */
  unnamed?: boolean
  /** Label furniture with numbers (for a list beside the plan) instead of names. */
  numbered?: boolean
  /** Write the size of every room, of the whole home, of doors and windows, and the tape measures. */
  sizes?: boolean
  /** Notes and markers with their text beside them, or numbered for a list beside the plan. Left out when not given. */
  marks?: 'text' | 'numbers'
}

export function planDrawing(p: Project, opts: DrawingOptions = {}): Drawing {
  const prims: Prim[] = []
  for (const r of p.rooms) {
    if (r.polygon.length < 3) continue
    prims.push({ t: 'poly', layer: 'rooms', pts: r.polygon, closed: true })
    const c = labelPoint(r.polygon)
    prims.push({ t: 'text', layer: 'room-text', at: [c[0], c[1] - 0.14], text: r.name, size: 0.2 })
    prims.push({ t: 'text', layer: 'room-text', at: [c[0], c[1] + 0.14], text: `${roomAreaText(r)} m2`, size: 0.16 })
  }
  for (const s of p.stairs ?? []) {
    const steps = stairSteps(s)
    if (!steps.length) continue
    for (const pts of steps) prims.push({ t: 'poly', layer: 'stairs', pts, closed: true })
    for (const [a, b] of stairArrow(s)) prims.push({ t: 'line', layer: 'stairs', a, b })
    prims.push({ t: 'text', layer: 'stairs', at: stairLabelPoint(s), text: stairLabel(s), size: 0.14 })
  }
  for (const w of p.walls) prims.push(...wallPrims(w, p.openings))
  if (opts.furniture !== false) {
    p.furniture.forEach((f, i) => {
      const fp = footprint(f)
      prims.push({ t: 'poly', layer: 'furniture', pts: planOutline(f), closed: true })
      for (const s of fixtureSymbol(f)) prims.push({ t: 'poly', layer: 'furniture', ...s })
      if (opts.unnamed) return
      const label = opts.numbered ? String(i + 1) : f.name
      const size = opts.numbered ? Math.min(0.24, Math.max(0.12, Math.min(f.w, f.d) * 0.45)) : Math.min(0.14, Math.max(0.07, f.w / Math.max(6, f.name.length) * 1.4))
      // Rugs sit under other pieces, so their label goes near a corner instead of the middle.
      // So does the label of a wall cabinet, which hangs over the counter.
      const at = f.kind === 'rug' || isHung(f.kind) ? lerp([f.x, f.y], fp[0], 0.72) : ([f.x, f.y] as Vec2)
      prims.push({ t: 'text', layer: 'furniture-text', at, text: label, size: f.kind === 'rug' ? Math.min(size, 0.14) : size })
    })
  }
  if (opts.sizes) {
    const line = (a: Vec2, b: Vec2, text: string, size: number) => {
      const d = normalize(sub(b, a)), tick: Vec2 = [-d[1] * 0.06, d[0] * 0.06]
      prims.push({ t: 'line', layer: 'sizes', a, b })
      for (const q of [a, b]) prims.push({ t: 'line', layer: 'sizes', a: add(q, tick), b: sub(q, tick) })
      prims.push({ t: 'text', layer: 'sizes', at: scale(add(a, b), 0.5), text, size, turn: textTurn(a, b) })
    }
    for (const s of planSizes(p)) line(s.a, s.b, sizeText(s.metres), s.kind === 'outside' ? 0.22 : Math.min(0.17, s.metres * 0.2))
    for (const m of p.measures ?? []) line(m.a, m.b, sizeText(dist(m.a, m.b)), 0.17)
    // Doors and windows by their width, in the wall.
    for (const o of p.openings) {
      const w = p.walls.find((x) => x.id === o.wallId)
      if (!w) continue
      const at = lerp(w.a, w.b, o.t)
      prims.push({ t: 'text', layer: 'sizes', at, text: String(Math.round(o.width * 100)), size: Math.min(0.14, w.thickness * 0.9), turn: textTurn(w.a, w.b) })
    }
  }
  if (opts.marks) (p.marks ?? []).forEach((m, i) => {
    const r = 0.13
    for (const s of markSymbol(m.kind, m.at, r)) prims.push({ t: 'poly', layer: 'marks', ...s })
    const words = opts.marks === 'numbers' ? [String(i + 1)] : [...wrapText(m.text ?? '', 28), ...(m.height != null && MARK_KINDS[m.kind].height != null ? [`${Math.round(m.height * 100)} cm`] : [])]
    words.forEach((text, k) => prims.push({ t: 'text', layer: 'marks', at: [m.at[0], m.at[1] + r + 0.13 + k * 0.17], text, size: opts.marks === 'numbers' ? 0.18 : 0.13 }))
  })
  const xs: number[] = [], ys: number[] = []
  for (const q of prims) {
    const pts = q.t === 'poly' ? q.pts : q.t === 'line' ? [q.a, q.b] : q.t === 'arc' ? [q.from, q.to, q.c] : [q.at]
    for (const [x, y] of pts) { xs.push(x); ys.push(y) }
  }
  const min: Vec2 = xs.length ? [Math.min(...xs), Math.min(...ys)] : [0, 0]
  const max: Vec2 = xs.length ? [Math.max(...xs), Math.max(...ys)] : [1, 1]
  return { prims, min, max }
}

/** Start and end angles (radians, counter-clockwise in a y-up frame) for an arc primitive, short way round. */
export function arcAnglesYUp(c: Vec2, from: Vec2, to: Vec2): [number, number] {
  let a0 = Math.atan2(-(from[1] - c[1]), from[0] - c[0])
  let a1 = Math.atan2(-(to[1] - c[1]), to[0] - c[0])
  let sweep = a1 - a0
  while (sweep <= -Math.PI) sweep += 2 * Math.PI
  while (sweep > Math.PI) sweep -= 2 * Math.PI
  if (sweep < 0) [a0, a1] = [a1, a0]
  return [a0, a1]
}
