// Colours of walls and doors. Each side of a wall has its own colour: the one picked for that side,
// else the wall colour of the room it faces, else the plain default.
import { add, pointInPolygon, scale, wallDir, wallLength, wallNormal } from './geometry'
import type { Opening, Room, SurfacePicture, Vec2, Wall } from './types'

export const WALL_COLOR = '#f1efea'
export const DOOR_COLOR = '#5a3420'
export const FRAME_COLOR = '#3b3a36'

/** A side of a wall, seen walking from a to b. */
export type WallSide = 'left' | 'right'
export const WALL_SIDES: WallSide[] = ['left', 'right']

/** How far in front of a wall to look for the room it faces. */
const REACH = 0.05

/** What a door is painted until someone picks another colour. A sliding door is glass, so its colour is the frame's. */
export const doorColor = (o: Pick<Opening, 'kind' | 'color'>): string => o.color ?? (o.kind === 'sliding-door' ? FRAME_COLOR : DOOR_COLOR)

const roomAt = (p: Vec2, rooms: Room[]) => rooms.find((r) => r.polygon.length >= 3 && pointInPolygon(p, r.polygon))

export interface FacingSpan { from: number; to: number; room?: Room }

/** The rooms one side of a wall faces, from wall.a to wall.b in metres. A long wall can pass several. */
export function facingRooms(w: Wall, side: WallSide, rooms: Room[]): FacingSpan[] {
  const L = wallLength(w), d = wallDir(w)
  const n = scale(wallNormal(w), side === 'left' ? 1 : -1)
  const start = add(w.a, scale(n, w.thickness / 2 + REACH))
  // Where the line in front of the wall crosses a room's edge, the room may change.
  const cuts = [0, L]
  for (const r of rooms) r.polygon.forEach((p, i) => {
    const q = r.polygon[(i + 1) % r.polygon.length]
    const off = (v: Vec2) => (v[0] - start[0]) * n[0] + (v[1] - start[1]) * n[1]
    const along = (v: Vec2) => (v[0] - start[0]) * d[0] + (v[1] - start[1]) * d[1]
    const a = off(p), b = off(q)
    if (a > 0 === b > 0) return
    const s = along(p) + (along(q) - along(p)) * (a / (a - b))
    if (s > 0 && s < L) cuts.push(s)
  })
  cuts.sort((x, y) => x - y)
  const out: FacingSpan[] = []
  for (let i = 1; i < cuts.length; i++) {
    const from = cuts[i - 1], to = cuts[i]
    if (to - from < 0.001) continue
    const room = roomAt(add(start, scale(d, (from + to) / 2)), rooms), last = out[out.length - 1]
    if (last && last.room === room) last.to = to
    else out.push({ from, to, room })
  }
  return out
}

export interface PaintSpan { from: number; to: number; color: string; picture?: SurfacePicture; room?: Room }

/** The colours along one side of a wall. */
export function wallPaint(w: Wall, side: WallSide, rooms: Room[]): PaintSpan[] {
  const own = side === 'left' ? w.leftColor : w.rightColor
  const picture = side === 'left' ? w.leftPicture : w.rightPicture
  if (own && !picture) return [{ from: 0, to: wallLength(w), color: own }]
  return facingRooms(w, side, rooms).map(({ from, to, room }) => (picture
    ? { from, to, color: own ?? WALL_COLOR, picture, room }
    : { from, to, color: room?.wallColor ?? WALL_COLOR, ...(room?.wallPicture && { picture: room.wallPicture, room }) }))
}

/**
 * Where a picture on this side of a wall starts, measured along `right`, the way the wall runs when you face it.
 * It starts in the corner of the room, so it lines up on every piece of a wall that is cut in parts.
 */
export function pictureStart(w: Wall, right: Vec2, room?: Room): number {
  const along = (p: Vec2) => p[0] * right[0] + p[1] * right[1]
  // Round a curve it carries on from piece to piece.
  if (w.curve) return along(w.a) - w.curve.at * Math.sign(along(wallDir(w)))
  return Math.min(...(room ? room.polygon : [w.a, w.b]).map(along)) + (room ? w.thickness / 2 : 0)
}

/** What to call each side of a wall: the room it faces, so people know which side they are painting. */
export function wallSideNames(w: Wall, rooms: Room[]): Record<WallSide, string> {
  const name = (side: WallSide) => {
    const faced = facingRooms(w, side, rooms).filter((s) => s.room).sort((a, b) => b.to - b.from - (a.to - a.from))
    const names = [...new Set(faced.map((s) => s.room!.name))]
    return names.length > 1 ? `${names[0]} + ${names.length - 1} more` : names[0]
  }
  const left = name('left'), right = name('right')
  if (left && left === right) return { left: `${left}, side 1`, right: `${left}, side 2` }
  if (!left && !right) return { left: 'Side 1', right: 'Side 2' }
  return { left: left ?? 'Other side', right: right ?? 'Other side' }
}

/** The colour just past the end of a wall, which its end face shows. */
export function colorBeyond(w: Wall, end: 'a' | 'b', rooms: Room[]): string {
  const out = w.thickness / 2 + REACH, d = wallDir(w)
  return roomAt(end === 'a' ? add(w.a, scale(d, -out)) : add(w.b, scale(d, out)), rooms)?.wallColor ?? WALL_COLOR
}
