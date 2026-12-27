// Turns a floor-plan trace from an AI model (coordinates normalised to 0..1000 on each image axis)
// into a clean plan in metres: calibrated scale, squared walls, joined corners, openings on walls.
import { dist, lerp, polygonArea, projectOnSegment, round, snapOrtho } from './geometry'
import { FLOOR_FINISHES, guessFloor } from './catalog'
import { validStairPath } from './stairs'
import type { FloorFinish, Opening, OpeningKind, Room, Stair, Vec2, Wall } from './types'
import { uid } from './types'

export interface TraceWall { x1: number; y1: number; x2: number; y2: number; exterior: boolean }
export interface TraceOpening { kind: OpeningKind; x1: number; y1: number; x2: number; y2: number }
export interface TraceRoom { name: string; polygon: number[][]; area_m2: number | null; floor: FloorFinish | null }
/** path runs along the middle of the steps from this floor; x1..y2 are the two ends of the first step's edge. */
export interface TraceStair { direction: 'up' | 'down'; path: number[][]; x1: number; y1: number; x2: number; y2: number }
export interface TraceDimension { x1: number; y1: number; x2: number; y2: number; metres: number }
export interface TraceResult {
  walls: TraceWall[]
  openings: TraceOpening[]
  rooms: TraceRoom[]
  stairs?: TraceStair[]
  dimensions: TraceDimension[]
  notes: string
}

export type ScaleSource = 'dimensions' | 'room-areas' | 'guess'

export interface NormalizedTrace {
  scale: number
  scaleSource: ScaleSource
  walls: Wall[]
  openings: Opening[]
  stairs: Stair[]
  rooms: Room[]
  warnings: string[]
}

/** The usual width of a single door, in metres. */
const DOOR = 0.85

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN
}

/**
 * Metres per image pixel. Prefers printed dimension lines, then room areas printed on the plan,
 * then takes single doors to be about 85 cm wide,
 * and falls back to assuming the drawing spans about 14 m.
 */
export function estimateScale(t: TraceResult, W: number, H: number): { scale: number; source: ScaleSource } {
  const px = (x: number, y: number): Vec2 => [(x / 1000) * W, (y / 1000) * H]
  const fromDims = t.dimensions
    .map((d) => d.metres / dist(px(d.x1, d.y1), px(d.x2, d.y2)))
    .filter((s) => Number.isFinite(s) && s > 0)
  if (fromDims.length) return { scale: median(fromDims), source: 'dimensions' }
  const fromRooms = t.rooms
    .filter((r) => r.area_m2 && r.area_m2 > 1 && r.polygon.length >= 3)
    .map((r) => Math.sqrt(r.area_m2! / polygonArea(r.polygon.map(([x, y]) => px(x, y)))))
    .filter((s) => Number.isFinite(s) && s > 0)
  if (fromRooms.length) return { scale: median(fromRooms), source: 'room-areas' }
  const xs = t.walls.flatMap((w) => [w.x1, w.x2]).map((x) => (x / 1000) * W)
  const ys = t.walls.flatMap((w) => [w.y1, w.y2]).map((y) => (y / 1000) * H)
  const spanPx = xs.length ? Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) : Math.max(W, H)
  const doors = t.openings.filter((o) => o.kind === 'door').map((o) => dist(px(o.x1, o.y1), px(o.x2, o.y2))).filter((d) => d > 0)
  const byDoor = DOOR / median(doors)
  // One odd door says little, and no home is 2 m or 80 m across.
  if (doors.length >= 2 && spanPx * byDoor > 4 && spanPx * byDoor < 40) return { scale: byDoor, source: 'guess' }
  return { scale: 14 / Math.max(spanPx, 1), source: 'guess' }
}

/** Whether the drawing is stretched: its long sizes across and its long sizes up and down give clearly different scales. */
function outOfScale(t: TraceResult, W: number, H: number): boolean {
  const across: number[] = [], up: number[] = []
  for (const d of t.dimensions) {
    const x = (Math.abs(d.x2 - d.x1) / 1000) * W, y = (Math.abs(d.y2 - d.y1) / 1000) * H
    // Short sizes are too rough to judge by.
    if (d.metres < 2.5) continue
    if (x > y * 10) across.push(d.metres / x)
    else if (y > x * 10) up.push(d.metres / y)
  }
  return across.length > 0 && up.length > 0 && Math.abs(Math.log(median(across) / median(up))) > 0.12
}

export const OPENING_DEFAULTS: Record<OpeningKind, { height: number; sill: number; min: number; max: number }> = {
  'door': { height: 2.1, sill: 0, min: 0.6, max: 1.2 },
  'double-door': { height: 2.1, sill: 0, min: 1.2, max: 2.4 },
  'sliding-door': { height: 2.3, sill: 0, min: 0.6, max: 5 },
  'folding-door': { height: 2.1, sill: 0, min: 0.6, max: 3 },
  'window': { height: 1.4, sill: 0.8, min: 0.4, max: 5 },
  'opening': { height: 2.1, sill: 0, min: 0.6, max: 4 },
}

export function normalizeTrace(t: TraceResult, W: number, H: number, opts: { ceiling?: number; scale?: number } = {}): NormalizedTrace {
  const warnings: string[] = []
  const est = estimateScale(t, W, H)
  const s = opts.scale ?? est.scale
  const source: ScaleSource = opts.scale ? 'dimensions' : est.source
  if (source === 'guess') warnings.push('No dimensions or room areas found, so the scale is a guess. Use Set scale on a wall you know the length of.')
  if (est.source === 'dimensions' && !opts.scale && outOfScale(t, W, H)) warnings.push('The sizes printed on this plan do not match how it is drawn, so some rooms may come out too long or too short. Check the ones that matter with Sizes, and type the right length on a wall.')
  const ceiling = opts.ceiling ?? 2.7
  const m = (x: number, y: number): Vec2 => [round((x / 1000) * W * s), round((y / 1000) * H * s)]

  // 1. Walls in metres, squared to the page when nearly horizontal or vertical.
  let walls: Wall[] = t.walls.map((tw) => {
    let a = m(tw.x1, tw.y1), b = m(tw.x2, tw.y2)
    const ang = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI
    const a180 = Math.abs(ang)
    if (a180 < 5 || a180 > 175) { const y = (a[1] + b[1]) / 2; a = [a[0], y]; b = [b[0], y] }
    else if (Math.abs(a180 - 90) < 5) { const x = (a[0] + b[0]) / 2; a = [x, a[1]]; b = [x, b[1]] }
    return { id: uid('wall'), a, b, thickness: tw.exterior ? 0.2 : 0.12, height: ceiling }
  })

  // 2. Join corners: endpoints within 15 cm become one point.
  const tol = 0.15
  const pts: { w: Wall; end: 'a' | 'b' }[] = walls.flatMap((w) => [{ w, end: 'a' as const }, { w, end: 'b' as const }])
  const used = new Set<number>()
  for (let i = 0; i < pts.length; i++) {
    if (used.has(i)) continue
    const group = [i]
    for (let j = i + 1; j < pts.length; j++) if (!used.has(j) && dist(pts[i].w[pts[i].end], pts[j].w[pts[j].end]) < tol) group.push(j)
    if (group.length < 2) continue
    // Keep squared walls square: take x from vertical walls and y from horizontal ones when possible.
    const xs = group.map((k) => pts[k].w[pts[k].end][0]), ys = group.map((k) => pts[k].w[pts[k].end][1])
    const p: Vec2 = [round(median(xs)), round(median(ys))]
    group.forEach((k) => { used.add(k); pts[k].w[pts[k].end] = [...p] as Vec2 })
  }

  // 3. T-junctions: an endpoint close to the middle of another wall lands on it.
  for (const w of walls)
    for (const end of ['a', 'b'] as const)
      for (const other of walls) {
        if (other === w) continue
        const pr = projectOnSegment(w[end], other.a, other.b)
        if (pr.distance > 0.005 && pr.distance < tol && pr.t > 0.02 && pr.t < 0.98) w[end] = [round(pr.point[0]), round(pr.point[1])]
      }

  const before = walls.length
  walls = walls.filter((w) => dist(w.a, w.b) >= 0.2)
  if (walls.length < before) warnings.push(`${before - walls.length} very short wall pieces were dropped.`)

  // 4. A wall that stops at a door or window goes on through it.
  for (const to of t.openings) {
    const a = m(to.x1, to.y1), b = m(to.x2, to.y2), len = dist(a, b)
    if (len < 0.4) continue
    const c = lerp(a, b, 0.5)
    const along = (w: Wall) => Math.abs(((b[0] - a[0]) * (w.b[0] - w.a[0]) + (b[1] - a[1]) * (w.b[1] - w.a[1])) / (len * dist(w.a, w.b))) > 0.95
    if (walls.some((w) => along(w) && projectOnSegment(c, w.a, w.b).distance < 0.3)) continue
    // The nearest wall end or wall at each end of the gap. A gap that touches nothing stays out.
    const meet = (p: Vec2): { at: Vec2; w: Wall } | null => {
      let best: { at: Vec2; w: Wall } | null = null, least = 0.35
      for (const w of walls) for (const at of [w.a, w.b, projectOnSegment(p, w.a, w.b).point]) {
        // Ends come first, so corners stay joined.
        const d = dist(p, at) + (at === w.a || at === w.b ? 0 : 0.1)
        if (d < least) { least = d; best = { at: [round(at[0]), round(at[1])], w } }
      }
      return best
    }
    const from = meet(a), to2 = meet(b)
    if (!from || !to2 || dist(from.at, to2.at) < 0.4) continue
    // Only straight across or straight down. A slanted one is a door leaf drawn open, not a wall.
    if (Math.min(Math.abs(from.at[0] - to2.at[0]), Math.abs(from.at[1] - to2.at[1])) > 0.05) continue
    const thickness = Math.min(from.w.thickness, to2.w.thickness)
    walls.push({ id: uid('wall'), a: from.at, b: to2.at, thickness, height: ceiling })
  }

  // 5. Openings sit on the nearest wall.
  const openings: Opening[] = []
  let orphans = 0
  for (const to of t.openings) {
    const a = m(to.x1, to.y1), b = m(to.x2, to.y2)
    const c = lerp(a, b, 0.5)
    const oLen = dist(a, b)
    let best: { w: Wall; t: number; d: number; score: number } | null = null
    for (const w of walls) {
      const pr = projectOnSegment(c, w.a, w.b)
      // An opening runs along its wall: penalise walls at an angle to it, so a door at a T-junction
      // goes on the wall it is drawn along rather than the partition that meets it.
      const wl = dist(w.a, w.b)
      const cos = oLen > 1e-6 && wl > 1e-6 ? Math.abs(((b[0] - a[0]) * (w.b[0] - w.a[0]) + (b[1] - a[1]) * (w.b[1] - w.a[1])) / (oLen * wl)) : 1
      const score = pr.distance + (1 - cos) * 0.5
      if (!best || score < best.score) best = { w, t: pr.t, d: pr.distance, score }
    }
    if (!best || best.d > 0.6) { orphans++; continue }
    const def = OPENING_DEFAULTS[to.kind] ?? OPENING_DEFAULTS.opening
    // It stays between the two ends of its wall, moved along a little or made narrower.
    const wl = dist(best.w.a, best.w.b), room = Math.floor((wl - 0.1) * 20) / 20
    const width = Math.min(room, Math.max(def.min, Math.min(def.max, round(dist(a, b), 0.05))))
    if (width < 0.3) { orphans++; continue }
    const half = width / 2 / wl, at = Math.max(half, Math.min(1 - half, best.t))
    openings.push({ id: uid('open'), wallId: best.w.id, kind: to.kind, t: at, width, height: def.height, sill: def.sill })
  }
  if (orphans) warnings.push(`${orphans} doors or windows were not near any wall and were skipped.`)

  // 6. Rooms.
  const rooms: Room[] = t.rooms
    .filter((r) => r.polygon.length >= 3)
    .map((r) => {
      const floor = r.floor ?? guessFloor(r.name)
      return {
        id: uid('room'),
        name: r.name.trim() || 'Room',
        polygon: r.polygon.map(([x, y]) => m(x, y)),
        floor,
        floorColor: FLOOR_FINISHES[floor].color,
        labelledArea: r.area_m2 ?? undefined,
      }
    })

  // 7. Stairs, squared to the page like the walls.
  const stairs: Stair[] = (t.stairs ?? []).flatMap((ts) => {
    const path: Vec2[] = []
    for (const [x, y] of ts.path) {
      const p = m(x, y), prev = path[path.length - 1]
      if (!prev) path.push(p)
      else if (dist(p, prev) >= 0.05) path.push(snapOrtho(prev, p, 8))
    }
    if (!validStairPath(path)) return []
    const width = dist(m(ts.x1, ts.y1), m(ts.x2, ts.y2))
    return [{ id: uid('stair'), path, width: width > 0.3 ? Math.max(0.6, Math.min(3, round(width, 0.05))) : 0.9, direction: ts.direction }]
  })

  return { scale: s, scaleSource: source, walls, openings, stairs, rooms, warnings }
}
