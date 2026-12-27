// Markers on the plan: notes, and where sockets, switches, lights and pipes are or should come.
import { add, labelPoint, pointInPolygon, projectOnSegment, scale, sub, wallNormal } from './geometry'
import type { MarkKind, PlanMark, Project, Vec2 } from './types'

export interface MarkDef { label: string; /** What to write next to it, for example. */ hint: string; /** Usual height above the floor in metres. Kinds without one are not on a wall. */ height?: number }

export const MARK_KINDS: Record<MarkKind, MarkDef> = {
  note: { label: 'Note', hint: 'For example: paint this wall in March' },
  socket: { label: 'Socket', hint: 'For example: double, for the fridge', height: 0.3 },
  switch: { label: 'Switch', hint: 'For example: bedroom lights', height: 1.2 },
  light: { label: 'Light', hint: 'For example: hanging lamp' },
  network: { label: 'Internet or TV', hint: 'For example: router', height: 0.3 },
  water: { label: 'Water pipe', hint: 'For example: hot and cold', height: 0.5 },
  drain: { label: 'Drain', hint: 'For example: washing machine' },
}
export const markKinds = Object.keys(MARK_KINDS) as MarkKind[]
export const MARK_COLOR = '#7a3b9a'
/** Longer notes than this are cut. */
export const NOTE_LENGTH = 300

type Stroke = { pts: Vec2[]; closed: boolean }
const ring = (r: number, n = 24): Stroke => ({ closed: true, pts: Array.from({ length: n }, (_, i): Vec2 => { const a = (i * 2 * Math.PI) / n; return [Math.cos(a) * r, Math.sin(a) * r] }) })
const line = (...pts: Vec2[]): Stroke => ({ pts, closed: false })

/** What each kind looks like, in a circle of radius 1. The outline comes first. */
const SYMBOLS: Record<MarkKind, Stroke[]> = {
  note: [ring(1), line([-0.45, -0.3], [0.45, -0.3]), line([-0.45, 0], [0.45, 0]), line([-0.45, 0.3], [0.15, 0.3])],
  socket: [ring(1), line([-0.3, -0.35], [-0.3, 0.35]), line([0.3, -0.35], [0.3, 0.35])],
  switch: [ring(1), ring(0.22, 12), line([0.15, -0.15], [0.62, -0.62])],
  light: [ring(1), line([-0.7, -0.7], [0.7, 0.7]), line([-0.7, 0.7], [0.7, -0.7])],
  network: [ring(1), { closed: true, pts: [[-0.55, -0.45], [0.55, -0.45], [0.55, 0.25], [-0.55, 0.25]] }, line([-0.3, 0.55], [0.3, 0.55])],
  water: [ring(1), { closed: true, pts: [[0, -0.65], [0.3, -0.15], [0.42, 0.2], [0.27, 0.5], [0, 0.6], [-0.27, 0.5], [-0.42, 0.2], [-0.3, -0.15]] }],
  drain: [ring(1), ring(0.5, 16), line([-0.35, 0], [0.35, 0]), line([0, -0.35], [0, 0.35])],
}

export const markSymbol = (kind: MarkKind, at: Vec2, r: number): Stroke[] => SYMBOLS[kind].map((s) => ({ ...s, pts: s.pts.map((q) => add(at, scale(q, r))) }))

/** Where a marker lands. What belongs on a wall goes to the face of the nearest one, and a light lines up with its room and the other lights. */
export function snapMark(p: Pick<Project, 'walls' | 'rooms' | 'marks'>, kind: MarkKind, q: Vec2, tol: number, skip?: string): Vec2 {
  const tidy = (v: Vec2): Vec2 => [Math.round(v[0] * 1000) / 1000, Math.round(v[1] * 1000) / 1000]
  if (kind === 'light') {
    const room = p.rooms.find((r) => pointInPolygon(q, r.polygon))
    const lines = [...(room ? [middleOf(room.polygon)] : []), ...(p.marks ?? []).filter((m) => m.kind === 'light' && m.id !== skip).map((m) => m.at)]
    return tidy(([0, 1] as const).map((k) => {
      const [best] = lines.map((v) => v[k]).sort((a, b) => Math.abs(a - q[k]) - Math.abs(b - q[k]))
      return best != null && Math.abs(best - q[k]) <= tol ? best : q[k]
    }) as Vec2)
  }
  if (MARK_KINDS[kind].height == null) return tidy(q)
  let best: { off: number; at: Vec2 } | undefined
  for (const w of p.walls) {
    const on = projectOnSegment(q, w.a, w.b), off = on.distance - w.thickness / 2
    if (off > tol || (best && off >= best.off)) continue
    const n = wallNormal(w), [dx, dy] = sub(q, on.point), side = dx * n[0] + dy * n[1] < 0 ? -1 : 1
    best = { off, at: add(on.point, scale(n, (side * w.thickness) / 2)) }
  }
  return tidy(best?.at ?? q)
}

function middleOf(poly: Vec2[]): Vec2 {
  const xs = poly.map((q) => q[0]), ys = poly.map((q) => q[1])
  const mid: Vec2 = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]
  return pointInPolygon(mid, poly) ? mid : labelPoint(poly)
}

/** Whether a marker belongs to a room. One on a wall of the room does, when it is on this side of the wall. */
export function markInRoom(m: PlanMark, polygon: Vec2[]): boolean {
  if (pointInPolygon(m.at, polygon)) return true
  // A room outline that follows the wall faces has its markers right on the line.
  return polygon.some((a, i) => projectOnSegment(m.at, a, polygon[(i + 1) % polygon.length]).distance < 0.02)
}

/** Text in short lines, for next to a marker. */
export function wrapText(text: string, width: number, most = Infinity): string[] {
  const lines: string[] = []
  for (const part of text.trim().split(/\n+/)) {
    let now = ''
    for (const word of part.split(/\s+/)) {
      // A word longer than a line, or a language without spaces, is cut.
      const bits = [...word].length > width ? [...word].reduce<string[]>((a, c, i) => { if (i % width) a[a.length - 1] += c; else a.push(c); return a }, []) : [word]
      for (const b of bits) {
        if (now && [...now].length + 1 + [...b].length > width) { lines.push(now); now = b } else now = now ? `${now} ${b}` : b
      }
    }
    if (now) lines.push(now)
  }
  return lines.length > most ? [...lines.slice(0, most - 1), `${lines[most - 1]}…`] : lines
}

/** Markers from a file or a link: only what this app could have made itself. */
export function checkedMarks(data: unknown): PlanMark[] | undefined {
  if (!Array.isArray(data)) return undefined
  const out = data.slice(0, 1000).flatMap((m: Partial<PlanMark> | null): PlanMark[] => {
    if (!m || typeof m.id !== 'string' || !markKinds.includes(m.kind!) || !Array.isArray(m.at) || !Number.isFinite(m.at[0]) || !Number.isFinite(m.at[1])) return []
    return [{
      id: m.id, kind: m.kind!, at: [m.at[0], m.at[1]],
      ...(typeof m.text === 'string' && m.text ? { text: m.text.slice(0, NOTE_LENGTH) } : {}),
      ...(typeof m.height === 'number' && m.height >= 0 && m.height < 20 ? { height: m.height } : {}),
    }]
  })
  return out.length ? out : undefined
}
