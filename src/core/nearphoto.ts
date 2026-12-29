// Near-photo walking: the light in a home is worked out once and saved. This says which parts of a
// home that light depends on, so the app can tell when a saved one is out of date.
import { floorGaps } from './floorgaps'
import { floorsOf } from './floors'
import type { Project, SurfacePicture } from './types'
import { isOutdoor } from './walk'

/** Goes up when the way of working changes so much that saved homes should be made again. */
const VERSION = 1

const mm = (v: number | undefined) => Math.round((v ?? 0) * 1000)

/** Only where there is a picture, so homes without one keep their code. */
const pics = (...list: (SurfacePicture | undefined)[]) => (list.some(Boolean) ? [list.map((p) => (p ? [p.dataUrl, mm(p.width), mm(p.ratio)] : 0))] : [])

/** Everything that changes how the home looks inside. Names, ids and the plan picture do not. */
function looks(p: Project): unknown[] {
  return [VERSION, ...floorsOf(p).map((f) => {
    const wallAt = new Map(f.walls.map((w, i) => [w.id, i]))
    return [
      f.level, mm(f.ceilingHeight), ...(floorGaps(f).size ? ['floor-ceiling-gaps'] : []),
      f.walls.map((w) => [w.a.map(mm), w.b.map(mm), mm(w.thickness), mm(w.height), w.leftColor ?? 0, w.rightColor ?? 0, ...pics(w.leftPicture, w.rightPicture)]),
      f.openings.map((o) => [wallAt.get(o.wallId) ?? -1, o.kind, mm(o.t), mm(o.width), mm(o.height), mm(o.sill), o.flip ? 1 : 0, o.color ?? 0]),
      (f.stairs ?? []).map((s) => [s.path.map((q) => q.map(mm)), mm(s.width), s.direction, s.color ?? 0, ...(s.widths ? [s.widths.map(mm)] : [])]),
      f.rooms.map((r) => [r.polygon.map((q) => q.map(mm)), r.floor, r.floorColor, r.wallColor ?? 0, isOutdoor(r) ? 1 : 0, ...pics(r.floorPicture, r.wallPicture)]),
      f.furniture.map((i) => [i.kind, mm(i.w), mm(i.d), mm(i.h), mm(i.x), mm(i.y), Math.round(i.rotation * 10), mm(i.elevation), i.color, i.accent ?? 0, i.model ? [i.model.id, i.model.turn] : 0]),
    ]
  })]
}

/** A short code for how the home looks. Two homes that look the same get the same one. */
export function lookCode(p: Project): string {
  const s = JSON.stringify(looks(p))
  // cyrb53, twice with different starts. This only has to notice edits, not resist an attack.
  const hash = (seed: number) => {
    let a = 0xdeadbeef ^ seed, b = 0x41c6ce57 ^ seed
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677) }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, '0')
  }
  return hash(1) + hash(2)
}
