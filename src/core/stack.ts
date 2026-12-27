// A TV stands on the cabinet it is put on: it goes up when it is over one, moves with it, and comes down when it leaves.
import { add, footprint, pointInPolygon, rotate, sub } from './geometry'
import type { FurnitureItem, FurnitureKind, Project } from './types'

const HOLDS_TV: FurnitureKind[] = ['tv-console', 'sideboard', 'dresser', 'cabinet', 'desk', 'nightstand', 'side-table', 'coffee-table', 'bookcase']
/** Higher than this, a TV hangs on the wall rather than standing on the piece. */
const TOO_HIGH = 1.3

const holds = (f: FurnitureItem) => HOLDS_TV.includes(f.kind) && !f.elevation && f.h <= TOO_HIGH
/** A TV taller than it is wide has its own floor stand. */
const canLift = (f: FurnitureItem) => f.kind === 'tv' && f.h < f.w
const same = (a: number, b: number) => Math.abs(a - b) < 0.002
const stayed = (a: FurnitureItem, b: FurnitureItem) => a.x === b.x && a.y === b.y && a.rotation === b.rotation

/** The highest piece under the middle of a TV. */
const under = (tv: FurnitureItem, all: FurnitureItem[]): FurnitureItem | undefined =>
  all.filter((f) => f.id !== tv.id && holds(f) && pointInPolygon([tv.x, tv.y], footprint(f))).sort((a, b) => b.h - a.h)[0]

function settleFloor(before: FurnitureItem[], after: FurnitureItem[]): FurnitureItem[] {
  let changed = false
  const out = after.map((tv) => {
    if (!canLift(tv)) return tv
    const was = before.find((f) => f.id === tv.id)
    // A height typed by hand stays as typed.
    if (was && was.elevation !== tv.elevation) return tv
    const base = was && under(was, before)
    // One hung on the wall keeps its height. A copy of a TV that stood on something counts as standing.
    const standing = !tv.elevation || (was ? Boolean(base && same(base.h, tv.elevation)) : after.some((f) => holds(f) && same(f.h, tv.elevation!)))
    if (!standing) return tv

    let next = tv
    const now = was?.elevation && base && stayed(was, tv) ? after.find((f) => f.id === base.id) : undefined
    if (now && base && !stayed(base, now)) {
      const turn = now.rotation - base.rotation
      const [x, y] = add([now.x, now.y], rotate(sub([tv.x, tv.y], [base.x, base.y]), turn))
      next = { ...tv, x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000, rotation: (((tv.rotation + turn) % 360) + 360) % 360 }
    }
    const elevation = under(next, after)?.h
    if (elevation !== tv.elevation) next = { ...next, elevation }
    if (next !== tv) changed = true
    return next
  })
  return changed ? out : after
}

/** The home after an edit, with every TV standing on what is under it. Give the same home twice to put right one that was saved earlier. */
export function settleTVs(before: Project, after: Project): Project {
  const old = [before, ...(before.otherFloors ?? [])].map((f) => f.furniture)
  const settle = <T extends { furniture: FurnitureItem[] }>(floor: T): T => {
    const { furniture } = floor
    if (before !== after && old.includes(furniture)) return floor
    const ids = new Set(furniture.map((f) => f.id))
    const settled = settleFloor(old.find((list) => list.some((f) => ids.has(f.id))) ?? [], furniture)
    return settled === furniture ? floor : { ...floor, furniture: settled }
  }
  const open = settle(after), others = after.otherFloors?.map(settle)
  return others?.some((f, i) => f !== after.otherFloors![i]) ? { ...open, otherFloors: others } : open
}
