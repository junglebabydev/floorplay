// Flat views of the walls of a room, as you see them standing inside: doors, windows, what stands against the wall,
// sockets and switches, and their sizes. Metres, x from the left of the wall, y up from the floor.
import { slopeOf } from './ceiling'
import { curvePieces } from './curve'
import type { Drawing, Prim } from './drawing'
import { add, dist, dot, footprint, normalize, openingSpan, projectOnSegment, scale, signedArea, sub, wallDir, wallLength, wallNormal } from './geometry'
import { MARK_KINDS, markSymbol, wrapText } from './marks'
import { innerOutline, sizeText } from './measure'
import { inRoom } from './move'
import { WALL_COLOR, wallPaint } from './paint'
import { neighbours } from './floors'
import { ceilingY } from './walk'
import type { MarkKind, OpeningKind, Project, Room, Vec2 } from './types'

/** Furniture this close to a wall is drawn on it. */
const NEAR = 0.35
const SHORT = 0.3

interface Box { from: number; to: number; bottom: number; top: number }
export interface WallView {
  name: string
  width: number
  height: number
  /** The line of a sloping ceiling along the wall, from left to right. */
  ceiling?: Vec2[]
  /** Parts of the side with no wall, such as an open kitchen. */
  open: Box[]
  color: string
  curved: boolean
  openings: (Box & { id: string; kind: OpeningKind })[]
  furniture: (Box & { id: string; name: string })[]
  marks: { id: string; kind: MarkKind; at: number; height: number; text?: string }[]
}

interface Part { a: Vec2; b: Vec2; curve?: string }

/** Where a side is on the plan, for its name. */
function where(parts: Part[]): string {
  const out = parts.reduce<Vec2>((s, { a, b }) => { const d = sub(b, a); return add(s, [d[1], -d[0]]) }, [0, 0])
  const [x, y] = normalize(out)
  return Math.abs(x) > 0.8 ? (x > 0 ? 'right' : 'left') : Math.abs(y) > 0.8 ? (y > 0 ? 'bottom' : 'top') : `${y > 0 ? 'bottom' : 'top'} ${x > 0 ? 'right' : 'left'}`
}

/** The walls of a room, going round clockwise from the one at the top of the plan. */
export function wallViews(p: Project, room: Room): WallView[] {
  if (room.polygon.length < 3) return []
  const faces = innerOutline(p, room.polygon), poly = signedArea(faces) > 0 ? faces : [...faces].reverse()
  // Going clockwise on the plan, the wall is on the left, so it runs from left to right for someone who faces it.
  const beside = (a: Vec2, b: Vec2) => p.walls.filter((w) => {
    if (wallLength(w) < 0.01 || Math.abs(dot(wallDir(w), normalize(sub(b, a)))) < 0.99) return false
    const off = [a, b].map((q) => Math.abs(dot(sub(q, w.a), wallNormal(w)))), s = [a, b].map((q) => dot(sub(q, w.a), wallDir(w)))
    return Math.max(...off) < w.thickness / 2 + 0.05 && Math.min(wallLength(w), Math.max(...s)) - Math.max(0, Math.min(...s)) > 0.03
  })
  const sides = poly.map((a, i): Part => {
    const b = poly[(i + 1) % poly.length], round = beside(a, b).find((w) => curvePieces(p.walls, w))
    return { a, b, curve: round?.curve!.id }
  })
  // The pieces of a curve are unrolled into one wall.
  const start = sides.findIndex((s, i) => !s.curve || s.curve !== sides[(i + sides.length - 1) % sides.length].curve)
  const groups: Part[][] = []
  for (let i = 0; i < sides.length; i++) {
    const s = sides[(Math.max(0, start) + i) % sides.length], last = groups[groups.length - 1]
    if (s.curve && last?.[0].curve === s.curve) last.push(s)
    else groups.push([s])
  }
  const things = inRoom(p, room).filter((f) => f.kind !== 'rug').map((f) => ({ f, fp: footprint(f) }))
  const views = groups.map((parts): WallView => {
    const width = parts.reduce((s, x) => s + dist(x.a, x.b), 0)
    const view: WallView = { name: where(parts), width, height: 0, open: [], color: WALL_COLOR, curved: parts.length > 1, openings: [], furniture: [], marks: [] }
    const solid: (Box & { color: string })[] = [], pieces = new Map<string, Box & { name: string; away: number }>()
    let before = 0
    for (const { a, b } of parts) {
      const d = normalize(sub(b, a)), long = dist(a, b), out: Vec2 = [d[1], -d[0]], at0 = before
      const clip = (s: number) => at0 + Math.max(0, Math.min(long, s)), on = (q: Vec2) => dot(sub(q, a), d)
      before += long
      for (const w of beside(a, b)) {
        const ends = [on(w.a), on(w.b)].sort((x, y) => x - y), from = clip(ends[0] - w.thickness), to = clip(ends[1] + w.thickness)
        const paint = wallPaint(w, dot(wallNormal(w), out) < 0 ? 'left' : 'right', [room]).sort((x, y) => y.to - y.from - (x.to - x.from))[0]
        solid.push({ from, to, bottom: 0, top: w.height, color: paint?.color ?? WALL_COLOR })
        for (const o of p.openings.filter((x) => x.wallId === w.id)) {
          const [s0, s1] = openingSpan(w, o).map((s) => on(add(w.a, scale(wallDir(w), s)))).sort((x, y) => x - y), box = { from: clip(s0), to: clip(s1), bottom: o.sill, top: Math.min(w.height, o.sill + o.height) }
          if (box.to - box.from > 0.05 && !view.openings.some((x) => x.id === o.id)) view.openings.push({ id: o.id, kind: o.kind, ...box })
        }
      }
      for (const { f, fp } of things) {
        const away = Math.min(...fp.map((q) => -dot(sub(q, a), out))), s = fp.map(on)
        const from = clip(Math.min(...s)), to = clip(Math.max(...s))
        // Its middle is in the room, so it is on this side of the wall. A piece right past the end of the wall is not on it.
        if (away > NEAR || to - from < 0.05) continue
        const had = pieces.get(f.id), bottom = f.elevation ?? 0
        pieces.set(f.id, { name: f.name, bottom, top: bottom + f.h, from: Math.min(from, had?.from ?? from), to: Math.max(to, had?.to ?? to), away: Math.min(away, had?.away ?? away) })
      }
      for (const m of p.marks ?? []) {
        if (m.height == null || MARK_KINDS[m.kind].height == null || view.marks.some((x) => x.id === m.id)) continue
        const near = projectOnSegment(m.at, a, b)
        if (near.distance < 0.08) view.marks.push({ id: m.id, kind: m.kind, at: at0 + near.t * long, height: m.height, text: m.text })
      }
    }
    view.height = Math.max(0, ...solid.map((s) => s.top)) || p.ceilingHeight
    const slope = slopeOf(room, neighbours(p).above ? ceilingY(p) : Infinity)
    if (slope) {
      let along = 0
      view.ceiling = parts.flatMap(({ a, b }): Vec2[] => {
        const long = dist(a, b), d = scale(sub(b, a), 1 / (long || 1)), start = along, r = slope.ridge
        along += long
        const top = r && Math.abs(d[r.axis]) > 1e-6 ? (r.at - a[r.axis]) / d[r.axis] : -1
        return [0, ...(top > 0.01 && top < long - 0.01 ? [top] : []), long].map((s): Vec2 => [start + s, slope.at(add(a, scale(d, s)))])
      })
      view.height = Math.max(...view.ceiling.map((q) => q[1]))
    }
    view.color = [...solid].sort((x, y) => y.to - y.from - (x.to - x.from))[0]?.color ?? WALL_COLOR
    let at = 0
    for (const s of [...solid.sort((x, y) => x.from - y.from), { from: width, to: width }]) { if (s.from - at > 0.1) view.open.push({ from: at, to: s.from, bottom: 0, top: view.height }); at = Math.max(at, s.to) }
    // The ones that stand furthest from the wall are in front.
    view.furniture = [...pieces].map(([id, { away, ...x }]) => ({ id, away, ...x })).sort((x, y) => x.away - y.away).map(({ away: _, ...x }) => x)
    view.openings.sort((x, y) => x.from - y.from)
    return view
  }).filter((v) => (v.width >= SHORT || v.openings.length > 0) && !(v.open.length === 1 && v.open[0].to - v.open[0].from > v.width - 0.1))
  const first = Math.max(0, views.findIndex((v) => v.name === 'top'))
  return [...views.slice(first), ...views.slice(0, first)].map((v, i) => ({ ...v, name: `Wall ${i + 1}: ${v.name} of the plan${v.curved ? ', rolled out flat' : ''}` }))
}

const WORDS: Record<OpeningKind, string> = { door: 'Door', 'double-door': 'Double door', 'sliding-door': 'Sliding door', 'folding-door': 'Folding door', window: 'Window', opening: 'Doorway' }

/** A flat view as a drawing, with its sizes. */
export function wallDrawing(v: WallView): Drawing {
  const prims: Prim[] = [], box = (b: Box): Vec2[] => [[b.from, -b.bottom], [b.to, -b.bottom], [b.to, -b.top], [b.from, -b.top]]
  // Letters grow with the wall, because a wide wall is shown smaller.
  const big = Math.max(1, Math.min(2, v.width / 4.5)), gap = 0.2 * big
  const size = (a: Vec2, b: Vec2, tall = false) => {
    const long = dist(a, b)
    if (long < 0.05) return
    const tick: Vec2 = tall ? [0.04, 0] : [0, 0.04]
    prims.push({ t: 'line', layer: 'sizes', a, b })
    for (const q of [a, b]) prims.push({ t: 'line', layer: 'sizes', a: add(q, tick), b: sub(q, tick) })
    prims.push({ t: 'text', layer: 'sizes', at: scale(add(a, b), 0.5), text: long < 0.4 ? long.toFixed(2) : sizeText(long), size: Math.min(0.11 * big, long * 0.4), ...(tall && { turn: -90 }) })
  }
  prims.push({ t: 'poly', layer: 'face', closed: true, fill: v.color, pts: v.ceiling ? [[v.width, 0], [0, 0], ...v.ceiling.map(([x, y]): Vec2 => [x, -y])] : box({ from: 0, to: v.width, bottom: 0, top: v.height }) })
  for (const o of v.open) {
    prims.push({ t: 'poly', layer: 'face', closed: true, fill: '#ffffff', pts: box(o) }, { t: 'text', layer: 'room-text', at: [(o.from + o.to) / 2, -v.height / 2], text: 'No wall here', size: Math.min(0.12, (o.to - o.from) / 7) })
  }
  // The floor.
  prims.push({ t: 'poly', layer: 'walls', closed: true, pts: box({ from: -0.1, to: v.width + 0.1, bottom: -0.04, top: 0 }) })
  for (const o of v.openings) {
    const wide = o.to - o.from, high = o.top - o.bottom
    prims.push({ t: 'poly', layer: 'windows', closed: true, pts: box(o) })
    if (o.kind !== 'opening') prims.push({ t: 'poly', layer: 'windows', closed: true, pts: box({ from: o.from + 0.05, to: o.to - 0.05, bottom: o.bottom + (o.bottom > 0 ? 0.05 : 0), top: o.top - 0.05 }) })
    if (o.kind === 'double-door' || o.kind === 'sliding-door' || (o.kind === 'window' && wide > 1.1)) prims.push({ t: 'line', layer: 'windows', a: [o.from + wide / 2, -o.bottom], b: [o.from + wide / 2, -o.top] })
    prims.push({ t: 'text', layer: 'room-text', at: [o.from + wide * (wide > 1.1 ? 0.75 : 0.5) + (wide > 0.6 && wide <= 1.1 ? 0.08 : 0), -(o.bottom + high * 0.72)], text: WORDS[o.kind], size: Math.min(0.1 * big, wide / (wide > 1.1 ? 14 : 7)) })
    // Its height, and how high it starts.
    const x = o.from + Math.min(0.14, wide / 4)
    size([x, -o.bottom], [x, -o.top], true)
    if (o.bottom > 0.05) size([x, 0], [x, -o.bottom], true)
  }
  for (const f of v.furniture) {
    const wide = f.to - f.from, high = f.top - f.bottom, lines = wrapText(f.name, Math.max(6, Math.min(14, Math.max(...f.name.split(' ').map((x) => x.length))), Math.floor(wide / 0.055 / big)), Math.max(1, Math.min(3, Math.floor(high / 0.13 / big))))
    prims.push({ t: 'poly', layer: 'furniture', closed: true, pts: box(f) })
    const letter = Math.min(0.1 * big, high * 0.6, (wide * 1.75) / Math.max(...lines.map((l) => l.length), 1))
    if (letter > 0.03) lines.forEach((text, i) => prims.push({ t: 'text', layer: 'furniture-text', at: [f.from + wide / 2, -(f.bottom + high / 2) + (i - (lines.length - 1) / 2) * letter * 1.2], text, size: letter }))
  }
  for (const m of v.marks) {
    for (const s of markSymbol(m.kind, [m.at, -m.height], 0.06)) prims.push({ t: 'poly', layer: 'marks', ...s })
    prims.push({ t: 'text', layer: 'marks', at: [m.at, -m.height + 0.06 + 0.06 * big], text: `${Math.round(m.height * 100)} cm`, size: 0.07 * big })
  }
  // Along the floor: the wall from corner to opening to corner, and the whole below it.
  const stops = [0, ...v.openings.flatMap((o) => [o.from, o.to]), v.width].filter((x, i, all) => i === 0 || x - Math.max(...all.slice(0, i)) > 0.02)
  if (stops[stops.length - 1] < v.width - 0.001) stops[stops.length - 1] = v.width
  if (stops.length > 2) stops.slice(1).forEach((x, i) => size([stops[i], gap], [x, gap]))
  const below = stops.length > 2 ? gap * 2.1 : gap
  size([0, below], [v.width, below])
  const [left, right] = v.ceiling ? [v.ceiling[0][1], v.ceiling[v.ceiling.length - 1][1]] : [v.height, v.height]
  size([-gap * 1.2, 0], [-gap * 1.2, -left], true)
  if (Math.abs(right - left) > 0.02) size([v.width + gap * 1.2, 0], [v.width + gap * 1.2, -right], true)
  const peak = v.ceiling?.find((q, i, all) => i > 0 && i < all.length - 1 && q[1] > Math.max(left, right) + 0.02)
  if (peak) size([peak[0], 0], [peak[0], -peak[1]], true)
  return { prims, min: [-gap * 1.8, -v.height], max: [v.width + (Math.abs(right - left) > 0.02 ? gap * 1.8 : 0.1), below + 0.08 * big] }
}
