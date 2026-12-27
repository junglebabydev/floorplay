// How the plan sits on the screen: a plan point p (metres) is at p * s + [ox, oy] in screen pixels.
import type { Vec2 } from './types'

export interface PlanView { s: number; ox: number; oy: number }

const NEAR = 400, FAR = 4

/** Zooms by a factor while the point under `at` (screen pixels) stays where it is. */
export function zoomAt(v: PlanView, at: Vec2, k: number): PlanView {
  const s = Math.max(FAR, Math.min(NEAR, v.s * k))
  return { s, ox: at[0] - ((at[0] - v.ox) * s) / v.s, oy: at[1] - ((at[1] - v.oy) * s) / v.s }
}

/** The view after two fingers move from one pair of screen points to another: what was between them stays between them. */
export function pinch(v: PlanView, [a0, b0]: [Vec2, Vec2], [a1, b1]: [Vec2, Vec2]): PlanView {
  const apart = (a: Vec2, b: Vec2) => Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1]))
  const mid = (a: Vec2, b: Vec2): Vec2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  const from = mid(a0, b0), to = mid(a1, b1), z = zoomAt(v, from, apart(a1, b1) / apart(a0, b0))
  return { ...z, ox: z.ox + to[0] - from[0], oy: z.oy + to[1] - from[1] }
}

/** The size of a label that has to fit in a space, in screen pixels, or 0 when it would be too small to read. */
export function labelSize(text: string, space: number, full = 12, least = 8): number {
  const fits = space / Math.max(1, text.length * 0.56)
  return fits >= full ? full : fits >= least ? fits : 0
}
