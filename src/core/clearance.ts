// The free floor around a piece of furniture: how far each of its sides is from the nearest thing, so people
// can see whether there is room to walk past or open a drawer.
import { add, footprint, openingSpan, projectOnSegment, rotate, sub, wallFootprint, wallLength } from './geometry'
import { stairSteps } from './stairs'
import type { FurnitureItem, Project, Vec2, Wall } from './types'

export type Side = 'front' | 'back' | 'left' | 'right'
export const SIDES: Side[] = ['front', 'back', 'left', 'right']

export interface Gap {
  side: Side
  /** Metres to the nearest thing. 0 when they touch or overlap. */
  distance: number
  /** What is there: a wall, door, window or doorway (all measured as if closed), stairs, or the name of another piece. */
  to: string
  /** The line to draw, from the side of the piece to the thing it meets. */
  from: Vec2
  end: Vec2
}

/** Pieces that only touch along an edge, or stand a hair apart, are not in front of each other. */
const EDGE = 0.02
/** Turns that bring each side of a piece to the front (+y). Left and right are as you see them facing its front. */
const TURN: Record<Side, number> = { front: 0, left: 90, back: 180, right: 270 }

/** The part of a polygon with x between lo and hi. */
function slice(poly: Vec2[], lo: number, hi: number): Vec2[] {
  const cut = (pts: Vec2[], at: number, keep: 1 | -1) => pts.flatMap((a, i) => {
    const b = pts[(i + 1) % pts.length], ia = (a[0] - at) * keep >= 0, ib = (b[0] - at) * keep >= 0
    const cross: Vec2 = [at, a[1] + ((at - a[0]) / (b[0] - a[0])) * (b[1] - a[1])]
    return [...(ia ? [a] : []), ...(ia !== ib ? [cross] : [])]
  })
  return cut(cut(poly, lo, 1), hi, -1)
}

type Home = Pick<Project, 'walls' | 'openings' | 'stairs' | 'furniture'>

/** What a point on a wall is: the wall itself, or the opening there. */
function wallPart(p: Home, w: Wall, at: Vec2): string {
  const s = projectOnSegment(at, w.a, w.b).t * wallLength(w)
  const o = p.openings.find((x) => { const [s0, s1] = openingSpan(w, x); return x.wallId === w.id && s > s0 && s < s1 })
  return !o ? 'wall' : o.kind === 'window' ? 'window' : o.kind === 'opening' ? 'doorway' : 'door'
}

/** The gap on each side that has something in line with it. An open side gives nothing. */
export function clearances(p: Home, item: FurnitureItem): Gap[] {
  const low = item.elevation ?? 0, top = low + item.h
  const things: { name: string; poly: Vec2[]; wall?: Wall }[] = p.walls.filter((w) => w.height > low + EDGE).map((w) => ({ name: 'wall', poly: wallFootprint(w), wall: w }))
  // Furniture stands on a rug, so only the walls matter to it.
  if (item.kind !== 'rug') {
    if (!low) things.push(...(p.stairs ?? []).flatMap(stairSteps).map((poly) => ({ name: 'stairs', poly })))
    for (const f of p.furniture) {
      const e = f.elevation ?? 0
      if (f.id !== item.id && f.kind !== 'rug' && e + EDGE < top && low + EDGE < e + f.h) things.push({ name: f.name, poly: footprint(f) })
    }
  }
  return SIDES.flatMap((side) => {
    const deg = item.rotation + TURN[side], across = side === 'left' || side === 'right'
    const half = (across ? item.d : item.w) / 2, edge = (across ? item.w : item.d) / 2
    // Off the middle at the front, where the turning handle is.
    const line = side === 'front' ? half * 0.5 : 0
    let best: Gap | undefined
    const ux = rotate([1, 0], -deg), uy = rotate([0, 1], -deg)
    /** Off to one side, or behind: true for nearly everything in a big home, so it is checked first and cheaply. */
    const aside = (poly: Vec2[]) => {
      let lo = Infinity, hi = -Infinity, far = -Infinity
      for (const [px, py] of poly) {
        const dx = px - item.x, dy = py - item.y, x = dx * ux[0] + dy * uy[0], y = dx * ux[1] + dy * uy[1]
        if (x < lo) lo = x
        if (x > hi) hi = x
        if (y > far) far = y
      }
      return hi < EDGE - half || lo > half - EDGE || far <= edge + EDGE / 2
    }
    for (const t of things) {
      if (aside(t.poly)) continue
      const seen = slice(t.poly.map((q) => rotate(sub(q, [item.x, item.y]), -deg)), -half + EDGE, half - EDGE)
      if (!seen.length || Math.max(...seen.map((q) => q[1])) <= edge + EDGE / 2) continue
      const near = Math.min(...seen.map((q) => q[1])), distance = Math.max(0, near - edge)
      if (best && best.distance <= distance) continue
      const xs = seen.filter((q) => q[1] < near + 0.001).map((q) => q[0])
      const x = Math.max(Math.min(...xs), Math.min(Math.max(...xs), line))
      const place = (y: number) => add(rotate([x, y], deg), [item.x, item.y])
      const end = place(edge + distance)
      best = { side, distance, to: t.wall ? wallPart(p, t.wall, end) : t.name, from: place(edge), end }
    }
    return best ? [best] : []
  })
}

/** A distance as people say it: 85 cm, 1.24 m. */
export const gapText = (metres: number): string => (metres < 0.995 ? `${Math.round(metres * 100)} cm` : `${metres.toFixed(2)} m`)
