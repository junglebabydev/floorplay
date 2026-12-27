// Suggested kitchens: runs of counter with a sink, a hob and a fridge along one, two or three walls, sometimes
// with an island. Rules, not AI, like suggest.ts. The person can say where the water pipe is; the sink then goes there.
import { rotFacing } from './arrange'
import { FURNITURE_KINDS } from './catalog'
import { add, dist, dot, scale, sub } from './geometry'
import { zone, type Piece, type RoomSpace, type WallFace } from './roomspace'
import { uid, type FurnitureItem, type FurnitureKind, type Vec2 } from './types'

/** Floor kept free in front of kitchen pieces, to stand and open doors. */
export const KITCHEN_FLOOR = 0.8
/** How far the sink may be from the water pipe. */
export const PIPE_REACH = 0.6

/** Counters stand right against the wall. */
const GAP = 0.005
const DEPTH = FURNITURE_KINDS['kitchen-counter'].d
/** The square where two runs meet, which only one of them can use. */
const CORNER = DEPTH + GAP
/** Counters come in any width from a narrow filler up. */
const FILLER = 0.15, WIDEST = 1.2
/** Worktop wanted beside a hob or a sink. */
const BESIDE = 0.3

/** Part of a wall to put a run on, measured from `from`. A leg that starts in a corner keeps its first stretch free or fills it with a plain counter. */
interface Leg { from: Vec2; dir: Vec2; inward: Vec2; length: number; start: 'wall' | 'corner'; end: 'wall' | 'corner'; fillCorner?: boolean }
export type KitchenShape = 'One wall' | 'L-shape' | 'Two walls' | 'U-shape' | 'With an island'
export interface Kitchen { shape: KitchenShape; pieces: Piece[]; score: number; sink: FurnitureItem }

const mm = (v: number) => Math.round(v * 1000) / 1000

function piece(kind: FurnitureKind, at: Vec2, inward: Vec2, size: Partial<Pick<FurnitureItem, 'w' | 'd'>> = {}, corner = false): Piece {
  const { label, elevation, ...k } = { ...FURNITURE_KINDS[kind], ...size }
  const item: FurnitureItem = { id: uid('item'), kind, name: label, w: mm(k.w), d: k.d, h: k.h, color: k.color, accent: k.accent, elevation, x: mm(at[0]), y: mm(at[1]), rotation: Math.round(rotFacing(inward)) % 360, sizeSource: 'estimate' }
  const w = item.w / 2, d = item.d / 2, front = zone(item, -w, d, w, d + KITCHEN_FLOOR), back = zone(item, -w, -d - KITCHEN_FLOOR, w, -d)
  if (elevation || corner) return { item, clear: [], use: { from: [], min: 0 } }
  if (kind === 'kitchen-island') return { item, clear: [front, back], use: { from: [front, back], min: 2 } }
  return { item, clear: [front], use: { from: [front], min: kind === 'kitchen-counter' ? 0 : 1 } }
}
const onLeg = (l: Leg, kind: FurnitureKind, from: number, w: number, corner = false, d = FURNITURE_KINDS[kind].d) => {
  return piece(kind, add(add(l.from, scale(l.dir, from + w / 2)), scale(l.inward, GAP + d / 2)), l.inward, { w, d }, corner)
}

/** Stretches of a wall where a counter can stand: clear of doors, other walls and pieces already there. */
function stretches(space: RoomSpace, face: WallFace): [number, number][] {
  const out: [number, number][] = [], step = 0.05
  let from = -1
  for (let s = 0; s <= face.length + 1e-6; s += step) {
    const last = s + step > face.length + 1e-6
    const probe = onLeg({ from: face.from, dir: face.along, inward: face.inward, length: face.length, start: 'wall', end: 'wall' }, 'kitchen-counter', s, step)
    const free = !last && space.fits([{ ...probe, clear: [] }], [])
    if (free && from < 0) from = s
    if (!free && from >= 0) { out.push([from, s]); from = -1 }
  }
  return out.filter(([a, b]) => b - a >= 0.6)
}

interface Stretch { face: WallFace; from: number; to: number }

const leg = (s: Stretch, from: number, to: number, start: Leg['start'] = 'wall', end: Leg['end'] = 'wall', fillCorner = false): Leg =>
  ({ from: add(s.face.from, scale(s.face.along, from)), dir: s.face.along, inward: s.face.inward, length: to - from, start, end, fillCorner })
const turned = (l: Leg): Leg => ({ ...l, from: add(l.from, scale(l.dir, l.length)), dir: scale(l.dir, -1), start: l.end, end: l.start })

/** The part of a long wall to use: at either end, in the middle, or around the pipe. */
function windows(s: Stretch, most: number, pipe?: Vec2): Leg[] {
  const L = s.to - s.from
  if (L <= most) return [leg(s, s.from, s.to)]
  const starts = [s.from, s.to - most, s.from + (L - most) / 2]
  if (pipe) { const p = dot(sub(pipe, s.face.from), s.face.along); for (const k of [0.25, 0.5, 0.75]) starts.push(Math.max(s.from, Math.min(s.to - most, p - most * k))) }
  return [...new Set(starts.map((x) => mm(x)))].map((a) => leg(s, a, a + most))
}

/** Every way to lay runs along the walls of the room. */
function shapes(space: RoomSpace, pipe?: Vec2): { shape: KitchenShape; legs: Leg[] }[] {
  const all: Stretch[] = space.faces.flatMap((face) => stretches(space, face).map(([from, to]) => ({ face, from, to })))
  const out: { shape: KitchenShape; legs: Leg[] }[] = []
  for (const s of all) for (const most of [3.6, 2.8]) if (s.to - s.from >= 2.3) out.push(...windows(s, most, pipe).map((l) => ({ shape: 'One wall' as const, legs: [l] })))

  /** Both walls run into the same inner corner: `a` at its end, `b` at its start. */
  const meet = (a: Stretch, b: Stretch) => Math.abs(dot(a.face.along, b.face.along)) < 0.02 && dot(a.face.inward, b.face.along) > 0.9 && a.face.length - a.to < 0.06 && b.from < 0.06
    && dist(add(a.face.from, scale(a.face.along, a.face.length)), b.face.from) < 0.15
  const pairs = all.flatMap((a) => all.filter((b) => b !== a && meet(a, b)).map((b): [Stretch, Stretch] => [a, b]))
  // Two runs share a corner: the first fills it, the second starts beside it.
  const arm = (s: Stretch, most: number) => leg(s, s.from, Math.min(s.to, s.from + most), 'corner')
  const tail = (s: Stretch, most: number) => turned(leg(s, Math.max(s.from, s.to - most), s.to, 'wall', 'corner'))
  for (const [a, b] of pairs) for (const [la, lb] of [[3, 3], [3, 2], [2, 3], [2.4, 1.6], [1.6, 2.4]]) {
    const A = tail(a, la), B = arm(b, lb)
    if (A.length >= CORNER + 0.6 && B.length >= CORNER + 0.6) out.push({ shape: 'L-shape', legs: [{ ...A, fillCorner: true }, B] })
  }
  for (const [a, m] of pairs) for (const [m2, b] of pairs) {
    if (m2 !== m || a === b || m.to - m.from > 4.2 || m.to - m.from < CORNER * 2 + KITCHEN_FLOOR) continue
    for (const most of [3, 2.2, 1.6]) {
      const A = tail(a, most), B = arm(b, most)
      if (A.length >= CORNER + 0.6 && B.length >= CORNER + 0.6) out.push({ shape: 'U-shape', legs: [leg(m, m.from, m.to, 'corner', 'corner', true), A, B] })
    }
  }
  for (const a of all) for (const b of all) {
    if (a === b || dot(a.face.inward, b.face.inward) > -0.99 || dot(sub(b.face.from, a.face.from), a.face.inward) <= 0) continue
    // Each pair once, from the first of the two.
    if (all.indexOf(a) > all.indexOf(b) || dot(sub(b.face.from, a.face.from), a.face.inward) > 3.2) continue
    for (const A of windows(a, 3, pipe)) for (const B of windows(b, 3, pipe)) if (A.length >= 1.2 && B.length >= 1.2) out.push({ shape: 'Two walls', legs: [A, B] })
  }
  return out
}

type Unit = { kind: 'kitchen-sink' | 'hob' | 'fridge'; from: number; w: number; d?: number }

/** The stretch of a leg that takes units, without its corners. */
const free = (l: Leg): [number, number] => [l.start === 'corner' ? CORNER : 0, l.length - (l.end === 'corner' ? CORNER : 0)]

/** Fills the space between the units of a leg with counters. Null when what is left is an odd sliver. */
function fill(l: Leg, units: Unit[]): { counters: [number, number][] } | null {
  const [a, b] = free(l), sorted = [...units].sort((x, y) => x.from - y.from), counters: [number, number][] = []
  let at = a
  const gaps: [number, number, boolean][] = []
  for (const u of sorted) { gaps.push([at, u.from, at === a && l.start === 'wall']); at = u.from + u.w }
  gaps.push([at, b, l.end === 'wall'])
  for (const [from, to, edge] of gaps) {
    const g = to - from
    if (g < -0.001) return null
    if (g < 0.005) continue
    if (g < FILLER) { if (edge) continue; return null }
    counters.push([from, to])
  }
  return { counters }
}

/** Sink, hob and fridge placed on the legs in every sensible way, best first. */
function plans(space: RoomSpace, legs: Leg[], pipe?: Vec2): { units: Unit[][]; score: number }[] {
  const out: { units: Unit[][]; score: number }[] = [], hob = FURNITURE_KINDS.hob
  const point = (l: Leg, s: number) => add(add(l.from, scale(l.dir, s)), scale(l.inward, 0.3))
  const nearWindow = (l: Leg, s: number) => Math.min(9, ...space.windows.map((w) => dist(w, add(l.from, scale(l.dir, s)))))
  const spots = (a: number, b: number, w: number) => { const ss: number[] = []; for (let s = a; s <= b - w + 1e-6; s += 0.1) ss.push(mm(s)); if (b - w > a) ss.push(mm(b - w)); return ss }
  for (const fridge of [{ w: 0.7, d: 0.7 }, { w: 0.6, d: 0.6 }]) legs.forEach((fl, fi) => {
    const [fa, fb] = free(fl)
    // The fridge stands at an end of a run, so it does not cut the worktop in two.
    const ends = [...(fl.end === 'wall' ? [fb - fridge.w] : []), ...(fl.start === 'wall' ? [fa] : [])].filter((f) => f >= fa - 1e-6)
    for (const f of ends) {
      const room = legs.map((l, i): [number, number] => { const [a, b] = free(l); return i !== fi ? [a, b] : f > fa + 0.01 ? [a, f] : [f + fridge.w, b] })
      legs.forEach((sl, si) => { for (const sw of [0.8, 0.6]) for (const s of spots(...room[si], sw)) {
        const sinkAt = point(sl, s + sw / 2), off = pipe ? dist(sinkAt, add(pipe, scale(sl.inward, 0.3))) : 0
        if (pipe && off > PIPE_REACH) continue
        legs.forEach((hl, hi) => { for (const h of spots(...room[hi], hob.w)) {
          if (hi === si && h < s + sw + BESIDE - 0.001 && s < h + hob.w + BESIDE - 0.001) continue
          // Worktop on both sides of the hob. In a corner that also lets the oven door open.
          const [a, b] = room[hi]
          if (h - a < BESIDE - 0.001 || b - h - hob.w < BESIDE - 0.001) continue
          const units = legs.map((): Unit[] => [])
          units[fi].push({ kind: 'fridge', from: f, ...fridge }); units[si].push({ kind: 'kitchen-sink', from: s, w: sw }); units[hi].push({ kind: 'hob', from: h, w: hob.w })
          const fills = legs.map((l, i) => fill(l, units[i]))
          if (fills.some((x) => !x)) continue
          const worktop = fills.reduce((n, x) => n + x!.counters.reduce((m, [p, q]) => m + q - p, 0), 0)
          const H = point(hl, h + hob.w / 2), F = point(fl, f + fridge.w / 2), round = dist(sinkAt, H) + dist(H, F) + dist(F, sinkAt)
          // A short walk between the three, but not on top of each other.
          const walk = -Math.max(0, round - 6.5) * 0.3 - Math.max(0, 3.4 - round) * 0.4
          const light = pipe ? -off * 1.5 : -Math.min(2, nearWindow(sl, s + sw / 2)) * 0.4
          out.push({ units, score: Math.min(3, worktop) * 0.7 + walk + light - ((sl.start === 'corner' && s - room[si][0] < 0.2) || (sl.end === 'corner' && room[si][1] - s - sw < 0.2) ? 0.5 : 0) + (sw === 0.8 ? 0.3 : 0) + (fridge.w === 0.7 ? 0.3 : 0) - (nearWindow(hl, h + hob.w / 2) < 0.9 ? 1.5 : 0) })
        } })
      } })
    }
  })
  return out.sort((a, b) => b.score - a.score)
}

/** The pieces of a plan: units, counters between them, a dishwasher by the sink where there is plenty of worktop, and cabinets above. */
function build(space: RoomSpace, legs: Leg[], units: Unit[][]): Piece[] {
  const spans = legs.map((l, i) => fill(l, units[i])!.counters), total = spans.flat().reduce((n, [a, b]) => n + b - a, 0)
  let washed = total < 1.6
  return legs.flatMap((l, i) => {
    const out: Piece[] = units[i].map((u) => onLeg(l, u.kind, u.from, u.w, false, u.d)), above: [number, number][] = []
    if (l.fillCorner) for (const [at, on] of [[0, l.start], [l.length - CORNER, l.end]] as const) if (on === 'corner') out.push(onLeg(l, 'kitchen-counter', at, CORNER, true))
    const sink = units[i].find((u) => u.kind === 'kitchen-sink')
    if (sink) above.push([sink.from, sink.from + sink.w])
    for (let [a, b] of spans[i]) {
      above.push([a, b])
      const dw = FURNITURE_KINDS.dishwasher.w
      if (!washed && sink && b - a >= dw + FILLER && (Math.abs(b - sink.from) < 0.005 || Math.abs(a - sink.from - sink.w) < 0.005)) {
        const at = Math.abs(b - sink.from) < 0.005 ? b - dw : a, [lo, hi] = free(l)
        // Not right in a corner, where its door would hit the other run.
        if ((l.start === 'wall' || at - lo > 0.1) && (l.end === 'wall' || hi - at - dw > 0.1)) {
          out.push(onLeg(l, 'dishwasher', at, dw)); washed = true
          if (at === a) a += dw; else b -= dw
        }
      }
      const n = Math.ceil((b - a) / WIDEST - 1e-6), w = (b - a) / n
      for (let k = 0; k < n; k++) out.push(onLeg(l, 'kitchen-counter', a + k * w, w))
    }
    const hob = units[i].find((u) => u.kind === 'hob'), hood = hob && onLeg(l, 'cooker-hood', hob.from, hob.w)
    if (hood && space.fits([hood], [])) out.push(hood)
    // Cabinets hang over the worktop and the sink, but not over the hob or in front of a window.
    for (const [a, b] of above) {
      const n = Math.ceil((b - a) / 0.9 - 1e-6), w = (b - a) / n
      for (let k = 0; k < n && w >= BESIDE; k++) { const c = onLeg(l, 'wall-cabinet', a + k * w, w); if (space.fits([c], [])) out.push(c) }
    }
    return out
  })
}

/** An island in front of the longest run, with floor on both sides. */
function withIsland(space: RoomSpace, legs: Leg[], pieces: Piece[]): Piece[] | null {
  const l = [...legs].sort((a, b) => b.length - a.length)[0]
  for (const [w, d] of [[1.8, 0.9], [1.5, 0.8], [1.2, 0.8]]) for (const out of [1, 1.2, KITCHEN_FLOOR + 0.02]) for (const off of [0, 0.3, -0.3, 0.6, -0.6]) {
    // The worktop reaches over the back for stools, so its doors face the run.
    const island = piece('kitchen-island', add(add(l.from, scale(l.dir, l.length / 2 + off)), scale(l.inward, GAP + DEPTH + out + d / 2)), scale(l.inward, -1), { w, d })
    if (space.fits([island], pieces) && space.walkway([...pieces, island], 0.6)) return [...pieces, island]
  }
  return null
}

/** The best kitchen of each shape that fits, best first. With `avoid`, only kitchens with the sink well away from that place. */
export function suggestKitchens(space: RoomSpace, pipe?: Vec2, avoid?: Vec2): Kitchen[] {
  const tries = shapes(space, pipe).flatMap(({ shape, legs }) => plans(space, legs, pipe).slice(0, 12).map((p) => ({ shape, legs, ...p }))).sort((a, b) => b.score - a.score)
  const best = new Map<KitchenShape, Kitchen>(), looks = new Map<KitchenShape, number>()
  for (const t of tries) {
    if (best.has(t.shape) && (t.shape === 'Two walls' || t.shape === 'U-shape' || best.has('With an island'))) continue
    const seen = looks.get(t.shape) ?? 0
    if (seen >= 80) continue
    looks.set(t.shape, seen + 1)
    const pieces = build(space, t.legs, t.units), sink = pieces.find((p) => p.item.kind === 'kitchen-sink')!.item
    if (avoid && dist([sink.x, sink.y], avoid) < 1) continue
    // Neighbours in a run touch by design, so each piece is checked against the room and the other runs.
    if (!space.fits(pieces, []) || !apart(space, pieces) || !space.walkway(pieces, 0.6)) continue
    const score = t.score + space.walkway(pieces) * 0.5 + (t.shape === 'One wall' ? 0 : 0.3)
    if (!best.has(t.shape)) best.set(t.shape, { shape: t.shape, pieces, score, sink })
    if ((t.shape === 'One wall' || t.shape === 'L-shape') && !best.has('With an island')) {
      const more = withIsland(space, t.legs, pieces)
      if (more) best.set('With an island', { shape: 'With an island', pieces: more, score: score + 0.2, sink })
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score)
}

/** No piece stands in the floor that another one needs. */
const apart = (space: RoomSpace, pieces: Piece[]) => { const low = pieces.filter((p) => !p.item.elevation); return low.every((p, i) => space.fits([p], low.slice(0, i))) }

/** The place on the nearest wall of a room, for marking a pipe. */
export function onNearestWall(space: RoomSpace, at: Vec2): Vec2 | undefined {
  const spots = space.faces.map((f) => add(f.from, scale(f.along, Math.max(0, Math.min(f.length, dot(sub(at, f.from), f.along))))))
  return spots.sort((a, b) => dist(a, at) - dist(b, at))[0]
}
