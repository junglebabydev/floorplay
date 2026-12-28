import { round } from './geometry'
import { OPENING_DEFAULTS } from './trace'
import type { Opening, PlanImage, Project, Vec2 } from './types'

/** Before anything is measured, a plan picture is assumed to be this many metres along its longest side. */
const GUESS_M = 14
export const guessScale = (width: number, height: number): number => GUESS_M / Math.max(width, height)

/** Whether the plan's sizes are still only a guess. */
export const scaleIsGuess = (im: PlanImage): boolean => im.scaleGuess ?? Math.abs(im.scale / guessScale(im.width, im.height) - 1) < 1e-6

/**
 * A typed length in metres. Takes a unit (12275 mm, 1227.5 cm, 12.275 m); without one, a number too big to be
 * metres in a home is read as the millimetres that plans are printed in.
 */
export function parseLength(s: string): number | null {
  const m = /^(\d*[.,]?\d+|\d+[.,])(mm|cm|m)?$/.exec(s.toLowerCase().replace(/\s/g, ''))
  const v = m ? parseFloat(m[1].replace(',', '.')) : NaN
  if (!(v > 0)) return null
  const unit = m![2] ?? (v >= 200 ? 'mm' : 'm')
  return unit === 'mm' ? v / 1000 : unit === 'cm' ? v / 100 : v
}

/** Openings traced from the picture scale with it. One placed at a real-world size before the scale was set keeps that size. */
function rescaleOpening(o: Opening, factor: number): number {
  const width = round(o.width * factor, 0.01), { min, max } = OPENING_DEFAULTS[o.kind]
  const real = (w: number) => w >= min && w <= max
  return real(o.width) && !real(width) ? o.width : width
}

/**
 * Rescales the plan about the origin after the user calibrates against a known length.
 * Walls, rooms, openings, stairs, the plan image and furniture positions scale; furniture sizes stay real.
 */
export function rescaleProject(p: Project, factor: number): Project {
  const f = (v: Vec2): Vec2 => [round(v[0] * factor), round(v[1] * factor)]
  return {
    ...p,
    walls: p.walls.map((w) => ({ ...w, a: f(w.a), b: f(w.b), ...(w.curve && { curve: { ...w.curve, at: w.curve.at * factor } }) })),
    rooms: p.rooms.map((r) => ({ ...r, polygon: r.polygon.map(f) })),
    openings: p.openings.map((o) => ({ ...o, width: rescaleOpening(o, factor) })),
    stairs: p.stairs?.map((s) => ({ ...s, path: s.path.map(f), width: round(s.width * factor, 0.01), ...(s.widths ? { widths: s.widths.map((w) => round(w * factor)) } : {}) })),
    ...(p.measures ? { measures: p.measures.map((m) => ({ ...m, a: f(m.a), b: f(m.b) })) } : {}),
    ...(p.marks ? { marks: p.marks.map((m) => ({ ...m, at: f(m.at) })) } : {}),
    furniture: p.furniture.map((it) => ({ ...it, x: round(it.x * factor), y: round(it.y * factor) })),
    image: p.image ? { ...p.image, scale: p.image.scale * factor, x: p.image.x * factor, y: p.image.y * factor, scaleGuess: false } : undefined,
  }
}

export function touch(p: Project): Project {
  return { ...p, updatedAt: new Date().toISOString() }
}
