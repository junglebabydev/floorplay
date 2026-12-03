// Camera presets for View mode: the whole home from above, and a look into each main room from the
// corner opposite its farthest point, at eye level with a wide lens, so the whole room fits.
import { labelPoint, pointInPolygon, polygonArea } from './geometry'
import type { Project, Vec2 } from './types'

export type V3 = [number, number, number]
export interface CameraPreset {
  id: string
  label: string
  pos: V3
  target: V3
  /** Vertical field of view, degrees. */
  fov: number
  /** Low walls (cut-away) suit the views from above; room views show walls full height. */
  lowWalls: boolean
}

export function homeBounds(p: Pick<Project, 'walls' | 'rooms'>): { centre: Vec2; span: number } {
  const xs: number[] = [], ys: number[] = []
  p.walls.forEach((w) => { xs.push(w.a[0], w.b[0]); ys.push(w.a[1], w.b[1]) })
  p.rooms.forEach((r) => r.polygon.forEach(([x, y]) => { xs.push(x); ys.push(y) }))
  if (!xs.length) return { centre: [0, 0], span: 8 }
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
  return { centre: [(x0 + x1) / 2, (y0 + y1) / 2], span: Math.max(x1 - x0, y1 - y0, 4) }
}

/** World coordinates are (plan x, height, plan y). */
export function overviewPreset(p: Pick<Project, 'walls' | 'rooms'>): CameraPreset {
  const { centre: [cx, cy], span } = homeBounds(p)
  const dir: V3 = [-0.5, 0.85, 0.8]
  const len = Math.hypot(...dir), dist = span * 1.15
  return { id: 'overview', label: 'Whole home', pos: [cx + (dir[0] / len) * dist, (dir[1] / len) * dist, cy + (dir[2] / len) * dist], target: [cx, 0, cy], fov: 45, lowWalls: true }
}

export function roomPreset(room: { id: string; name: string; polygon: Vec2[] }): CameraPreset {
  const poly = room.polygon
  const centre = labelPoint(poly)
  const far = poly.reduce((best, v) => (Math.hypot(v[0] - centre[0], v[1] - centre[1]) > Math.hypot(best[0] - centre[0], best[1] - centre[1]) ? v : best), poly[0])
  let stand: Vec2 = centre
  for (const k of [0.85, 0.7, 0.55, 0.35, 0.15]) {
    const s: Vec2 = [centre[0] + (centre[0] - far[0]) * k, centre[1] + (centre[1] - far[1]) * k]
    if (pointInPolygon(s, poly)) { stand = s; break }
  }
  // From high in the corner, look down at the middle of the room, like an estate agent's photo.
  return { id: `room-${room.id}`, label: room.name, pos: [stand[0], 2.1, stand[1]], target: [centre[0], 0.25, centre[1]], fov: 72, lowWalls: false }
}

/**
 * Whole home plus up to `maxRooms` rooms: furnished rooms first, then the biggest. Skips small rooms
 * (under 6 m2) and service spaces (baths, stores, utility, balcony), which read badly at eye level.
 */
export function viewPresets(p: Pick<Project, 'walls' | 'rooms'> & Partial<Pick<Project, 'furniture'>>, maxRooms = 5): CameraPreset[] {
  const seen = new Set<string>()
  const furnished = (poly: Vec2[]) => (p.furniture ?? []).some((f) => pointInPolygon([f.x, f.y], poly))
  const rooms = p.rooms
    .filter((r) => r.polygon.length >= 3 && polygonArea(r.polygon) >= 6 && !/bath|wc|toilet|powder|store|utility|laundry|yard|balcony|terrace|closet|ledge/i.test(r.name))
    .map((r) => ({ r, area: polygonArea(r.polygon), has: furnished(r.polygon) }))
    .sort((a, b) => Number(b.has) - Number(a.has) || b.area - a.area)
    .map(({ r }) => r)
    .filter((r) => { const k = r.name.trim().toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true })
    .slice(0, maxRooms)
  return [overviewPreset(p), ...rooms.map(roomPreset)]
}
