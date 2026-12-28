import { homeBounds, type V3 } from './cameras'
import { ceilingOver } from './ceiling'
import { floorName, openFloorId, storeyHeight, storeysOf, wholePlan } from './floors'
import { add, labelPoint, pointInPolygon, polygonArea } from './geometry'
import { backWish, cutBehind, roomBehind, viewSolids, type Cut, type Solids } from './smallroom'
import type { Project, Vec2 } from './types'
import { EYE, roomSpot, storeyBlocks } from './walk'

export interface Shot {
  kind: 'orbit' | 'overview' | 'room'
  floor: number
  title: string
  roomView?: { fov: number; cut: Cut | null; ahead: Vec2 }
  duration: number
  pose: (t: number) => { pos: V3; look: V3 }
}

const ease = (t: number) => t * t * (3 - 2 * t)

// Keep the eye and cut fixed through the pan. Turn away from close cabinets and partitions.
function clearFacing(at: Vec2, facing: number, solids: Solids, polygon: Vec2[]) {
  const clear = (angle: number) => [-0.22, 0, 0.22].every((offset) =>
    !cutBehind(at, angle + offset + Math.PI, 0.85, solids))
  for (const turn of [0, 1, -1, 2, -2, 3, -3, 4]) {
    const angle = facing + turn * Math.PI / 4
    if (clear(angle) && pointInPolygon(add(at, [0.85 * Math.cos(angle), 0.85 * Math.sin(angle)]), polygon)) return angle
  }
  return facing
}

export interface TourOptions { allFloors?: boolean; showRoof?: boolean; showFurniture?: boolean }

export function tourShots(p: Project, { allFloors, showRoof, showFurniture = true }: TourOptions = {}) {
  const storeys = storeysOf(p)
  const house = allFloors || (showRoof && p.roof) ? storeys : storeys.filter((s) => s.floor.id === openFloorId(p))
  const multi = house.length > 1
  const { centre: [x, z], span } = homeBounds(multi ? wholePlan(p) : p)
  const last = house[house.length - 1], bottom = house[0].elevation
  const height = last.elevation + storeyHeight(last.floor) - bottom
  const y = bottom + height / 2, radius = Math.hypot(span * 0.75, height * 0.6) * 2.1
  const shots: Shot[] = [{
    kind: 'orbit', floor: 0, duration: 7, title: multi ? p.name : [p.name, floorName(last.floor)].join(' · '),
    pose(t) {
      const a = -0.6 + ease(t) * Math.PI * 0.85, tilt = multi ? 0.45 : 0.85
      const d = radius * Math.cos(tilt)
      return { pos: [x + d * Math.cos(a), y + radius * Math.sin(tilt), z + d * Math.sin(a)], look: [x, y, z] }
    },
  }]
  house.forEach(({ floor, elevation, covered }, i) => {
    const name = floorName(floor)
    const { centre: [cx, cz], span: size } = homeBounds(floor)
    if (multi) shots.push({
      kind: 'overview', floor: i, duration: 2.5, title: name,
      pose(t) {
        return { pos: [cx, elevation + size * (1.3 - ease(t) * 0.1) + 1, cz + size * 0.32], look: [cx, elevation, cz] }
      },
    })
    const blocks = storeyBlocks(house, i, showFurniture), ceiling = ceilingOver(floor, covered)
    const solids = viewSolids(house[i], showFurniture)
    for (const room of floor.rooms) {
      if (room.polygon.length < 3 || polygonArea(room.polygon) < 0.05) continue
      let spot = roomSpot(room, blocks)
      // In a packed room the walking spot can default to the center, inside furniture.
      if (solids.all.some((s) => pointInPolygon(spot.at, s.poly))) {
        spot = roomSpot(room, { ...blocks, furniture: solids.all.map((s) => s.poly), loose: [] })
      }
      const stand = pointInPolygon(spot.at, room.polygon) ? spot.at : labelPoint(room.polygon)
      const facing = clearFacing(stand, spot.facing, solids, room.polygon)
      const wish = backWish(room), fov = wish ? 74 : 64, tilt = wish ? -0.36 : -0.2
      const high = Math.tan(fov * Math.PI / 360)
      const back = roomBehind(stand, facing, wish, { high, wide: high * 16 / 9, tilt }, solids)
      const along = (d: number) => add(stand, [Math.cos(facing) * d, Math.sin(facing) * d])
      const eye = along(-back), cut = cutBehind(stand, facing, back, solids)
      const h = elevation + Math.max(0.6, Math.min(EYE, ceiling(stand) - 0.15, ceiling(eye) - 0.15))
      shots.push({
        roomView: { fov, cut, ahead: along(0.85) },
        kind: 'room', floor: i, duration: 2.8, title: name + ' · ' + room.name,
        pose(t) {
          const a = facing + (ease(t) - 0.5) * (wish ? 0.22 : 0.44)
          return { pos: [eye[0], h, eye[1]], look: [eye[0] + Math.cos(a), h + Math.tan(tilt), eye[1] + Math.sin(a)] }
        },
      })
    }
  })
  return { house, shots }
}
