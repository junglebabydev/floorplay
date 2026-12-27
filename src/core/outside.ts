// Which walls are the outside of the home, so walk mode can hide them and keep the inner ones.
import { add, dist, lerp, openingSpan, pointInPolygon, scale, wallDir, wallFootprint, wallLength, wallNormal } from './geometry'
import type { Opening, Project, Vec2, Wall } from './types'
import { isOutdoor } from './walk'

const CELL = 0.1

/** Tells whether a point is outside the home: in the open, or on a balcony. Gaps between rooms that walls close off are inside. */
export function outsideTest(p: Pick<Project, 'walls' | 'rooms'>): (q: Vec2) => boolean {
  const rooms = p.rooms.filter((r) => r.polygon.length >= 3), indoor = rooms.filter((r) => !isOutdoor(r)), outdoor = rooms.filter(isOutdoor)
  const pts = [...p.walls.flatMap((w) => [w.a, w.b]), ...rooms.flatMap((r) => r.polygon)]
  if (!pts.length) return () => true
  const lo = [0, 1].map((k) => Math.min(...pts.map((q) => q[k])) - 0.6), hi = [0, 1].map((k) => Math.max(...pts.map((q) => q[k])) + 0.6)
  const nx = Math.ceil((hi[0] - lo[0]) / CELL), ny = Math.ceil((hi[1] - lo[1]) / CELL)
  // 1 is closed: a wall or a room.
  const cells = new Uint8Array(nx * ny)
  const close = (poly: Vec2[]) => {
    const range = (k: 0 | 1, n: number) => [Math.max(0, Math.floor((Math.min(...poly.map((q) => q[k])) - lo[k]) / CELL)), Math.min(n - 1, Math.ceil((Math.max(...poly.map((q) => q[k])) - lo[k]) / CELL))]
    const [i0, i1] = range(0, nx), [j0, j1] = range(1, ny)
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (pointInPolygon([lo[0] + (i + 0.5) * CELL, lo[1] + (j + 0.5) * CELL], poly)) cells[j * nx + i] = 1
  }
  // Never thinner than the cells, or the outside would leak through.
  for (const w of p.walls) if (wallLength(w) > 0.01) close(wallFootprint({ ...w, thickness: Math.max(w.thickness, CELL * 1.6) }, -CELL / 2, wallLength(w) + CELL / 2))
  for (const r of indoor) close(r.polygon)
  const todo = [0]
  cells[0] = 2
  while (todo.length) {
    const c = todo.pop()!, i = c % nx
    for (const m of [i > 0 ? c - 1 : -1, i < nx - 1 ? c + 1 : -1, c - nx, c + nx]) if (cells[m] === 0) { cells[m] = 2; todo.push(m) }
  }
  return (q) => {
    if (indoor.some((r) => pointInPolygon(q, r.polygon))) return false
    if (outdoor.some((r) => pointInPolygon(q, r.polygon))) return true
    const i = Math.floor((q[0] - lo[0]) / CELL), j = Math.floor((q[1] - lo[1]) / CELL)
    return i < 0 || j < 0 || i >= nx || j >= ny || cells[j * nx + i] === 2
  }
}

/**
 * Finds the outside walls. A wall that is an outside wall for only part of its length is split there, and its doors
 * and windows go with the part they are in.
 */
export function splitOutside<P extends Pick<Project, 'walls' | 'openings' | 'rooms'>>(p: P): { plan: P; outside: Set<string> } {
  const out = outsideTest(p), outside = new Set<string>(), walls: Wall[] = [], openings: Opening[] = p.openings.filter((o) => !p.walls.some((w) => w.id === o.wallId))
  for (const w of p.walls) {
    const own = p.openings.filter((o) => o.wallId === w.id), L = wallLength(w)
    if (L < 0.01) { walls.push(w); openings.push(...own); continue }
    const d = wallDir(w), n = wallNormal(w), off = w.thickness / 2 + 0.15, count = Math.max(1, Math.ceil(L / 0.1))
    const spans: { from: number; to: number; out: boolean }[] = []
    for (let i = 0; i < count; i++) {
      const c = add(w.a, scale(d, ((i + 0.5) * L) / count)), is = [off, -off].some((k) => out(add(c, scale(n, k)))), last = spans[spans.length - 1]
      if (last?.out === is) last.to = ((i + 1) * L) / count
      else spans.push({ from: (i * L) / count, to: ((i + 1) * L) / count, out: is })
    }
    // Short bits are where another wall stands in the way of the test. They go with the longest part beside them.
    while (spans.length > 1) {
      const k = spans.reduce((m, s, i) => (s.to - s.from < spans[m].to - spans[m].from ? i : m), 0), s = spans[k]
      if (s.to - s.from >= 0.45) break
      const size = (q?: { from: number; to: number }) => (q ? q.to - q.from : -1), left = spans[k - 1], right = spans[k + 1]
      if (left && right) { left.to = right.to; spans.splice(k, 2) } else if (size(left) > size(right)) { left.to = s.to; spans.splice(k, 1) } else { right.from = s.from; spans.splice(k, 1) }
    }
    // A door or window is never split.
    for (let i = 1; i < spans.length; i++) for (const o of own) {
      const [s0, s1] = openingSpan(w, o), cut = spans[i].from
      if (cut > s0 - 0.05 && cut < s1 + 0.05) spans[i - 1].to = spans[i].from = cut < (s0 + s1) / 2 ? Math.max(0, s0 - 0.05) : Math.min(L, s1 + 0.05)
    }
    const parts = spans.filter((s) => s.to - s.from > 0.02)
    if (parts.length < 2) { walls.push(w); openings.push(...own); if (parts[0]?.out) outside.add(w.id); continue }
    parts.forEach((s, i) => {
      const id = `${w.id}~${i}`, from = i ? s.from : 0, to = i < parts.length - 1 ? s.to : L
      walls.push({ ...w, id, a: lerp(w.a, w.b, from / L), b: lerp(w.a, w.b, to / L) })
      if (s.out) outside.add(id)
      for (const o of own) { const [s0, s1] = openingSpan(w, o), mid = (s0 + s1) / 2; if (mid >= from && mid < to) openings.push({ ...o, wallId: id, t: (mid - from) / (to - from) }) }
    })
  }
  return { plan: { ...p, walls, openings }, outside }
}

/** Ends of inner walls that stand in an outside wall, which can be seen once that wall is hidden. */
export function bareEnds(walls: Wall[], outside: Set<string>): { wall: Wall; end: 'a' | 'b' }[] {
  const outer = walls.filter((w) => outside.has(w.id) && wallLength(w) > 0.01).map((w) => wallFootprint({ ...w, thickness: w.thickness + 0.04 }, -w.thickness / 2, wallLength(w) + w.thickness / 2))
  return walls.filter((w) => !outside.has(w.id) && dist(w.a, w.b) > 0.01).flatMap((wall) => (['a', 'b'] as const).filter((end) => outer.some((q) => pointInPolygon(wall[end], q))).map((end) => ({ wall, end })))
}
