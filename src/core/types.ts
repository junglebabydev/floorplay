// The plan model. Framework-free so it can be reused outside the web app (for example an MCP App).
// Units are metres. Plan coordinates: x grows to the right (east), y grows down the page (south).
// In 3D, plan (x, y) maps to world (x, 0, y) with Y up.

export type Vec2 = [number, number]

/** A person's own picture of a floor, tile or wallpaper. It repeats over the whole surface. */
export interface SurfacePicture {
  dataUrl: string
  /** Metres that one picture covers from left to right. */
  width: number
  /** Its height divided by its width. */
  ratio: number
}

export interface Wall {
  id: string
  a: Vec2
  b: Vec2
  thickness: number
  height: number
  /** Colour picked for one side (left and right as you walk from a to b). Without one, the side takes the wall colour of the room it faces. */
  leftColor?: string
  rightColor?: string
  /** The person's own picture on one side. The colour of that side is then its average. */
  leftPicture?: SurfacePicture
  rightPicture?: SurfacePicture
  /** Set on every piece of a curved wall. See curve.ts. */
  curve?: Curve
}

/** A curved wall is a row of short straight walls, so everything that works on walls works on it. */
export interface Curve {
  /** The same on all its pieces. */
  id: string
  /** How round it is: twice the depth of the bow over the distance between its ends. 1 is half a circle. Positive bows to the left, walking from start to end. */
  bulge: number
  /** Metres from the start of the curve to this piece, along the wall. */
  at: number
  /** How far the left face runs past each end to meet the next piece, over half the thickness. The right face stops that much short. */
  miter: [a: number, b: number]
}

export type OpeningKind = 'door' | 'double-door' | 'sliding-door' | 'folding-door' | 'window' | 'opening'

export interface Opening {
  id: string
  wallId: string
  kind: OpeningKind
  /** Centre of the opening along the wall, 0 at wall.a and 1 at wall.b. */
  t: number
  width: number
  height: number
  /** Height of the bottom edge above the floor (0 for doors). */
  sill: number
  /** Door swings to the other side of the wall. */
  flip?: boolean
  /** Colour of a door and its frame. */
  color?: string
}

export interface Stair {
  id: string
  /** The line you walk, along the middle of the steps: starts on this floor, one point per turn, ends at the far end. */
  path: Vec2[]
  width: number
  /** One width per straight run, when they are not all `width`. */
  widths?: number[]
  /** Which way the steps go from this floor. */
  direction: 'up' | 'down'
  /** Colour of the whole flight. Without one: wooden steps with light fronts. */
  color?: string
}

/** A tape measure left on the plan, from one point to another. */
export interface Measure { id: string; a: Vec2; b: Vec2 }

export type MarkKind = 'note' | 'socket' | 'switch' | 'light' | 'network' | 'water' | 'drain'

/** A note, or a marker for a socket, switch, light or pipe. See marks.ts. */
export interface PlanMark { id: string; kind: MarkKind; at: Vec2; text?: string; /** Above the floor, in metres. */ height?: number }

export type FloorFinish = 'marble' | 'parquet' | 'wood' | 'herringbone' | 'chevron' | 'tile' | 'large-tile' | 'hex-tile' | 'checker' | 'mosaic' | 'terrazzo'
  | 'carpet' | 'concrete' | 'deck' | 'brick' | 'stone' | 'grass' | 'plain'

/** `slope` rises from one side of the room to the other. `peak` rises from two sides to the middle. */
export interface CeilingShape {
  shape: 'slope' | 'peak'
  /** Heights above the floor at the lowest and the highest place. */
  low: number
  high: number
  /** The side of the plan where it is lowest. For a peak, that side and the one across. */
  side: 'top' | 'right' | 'bottom' | 'left'
}

export interface Roof {
  kind: 'gable' | 'hip' | 'shed' | 'flat'
  /** Degrees. */
  pitch: number
  /** How far it runs out past the walls. */
  overhang: number
  /** Quarter turns: which way the ridge runs, or which side a single slope faces. */
  turn?: 1 | 2 | 3
  color?: string
}

export interface Room {
  id: string
  name: string
  polygon: Vec2[]
  floor: FloorFinish
  floorColor: string
  /** The person's own picture instead of the finish. `floorColor` is then its average, for the plan and where the picture is missing. */
  floorPicture?: SurfacePicture
  /** Colour of the walls as seen from inside this room. */
  wallColor?: string
  /** The person's own picture on those walls. `wallColor` is then its average. */
  wallPicture?: SurfacePicture
  /** A sloping ceiling. Without one it is flat, at the height of the walls. See ceiling.ts. */
  ceiling?: CeilingShape
  /** Area printed on the source plan, if any. Used to check the scale. */
  labelledArea?: number
}

export type FurnitureKind =
  | 'sofa' | 'armchair' | 'ottoman' | 'coffee-table' | 'side-table' | 'tv-console' | 'tv'
  | 'sideboard' | 'dining-table' | 'dining-chair' | 'high-chair' | 'bed' | 'nightstand'
  | 'wardrobe' | 'dresser' | 'desk' | 'office-chair' | 'bookcase' | 'crib' | 'rug'
  | 'floor-lamp' | 'plant' | 'cabinet' | 'toilet' | 'basin' | 'shower' | 'bathtub'
  | 'kitchen-counter' | 'kitchen-sink' | 'hob' | 'wall-cabinet' | 'cooker-hood' | 'kitchen-island' | 'fridge' | 'dishwasher'
  | 'washing-machine' | 'dryer'
  | 'tree' | 'bush' | 'hedge' | 'flower-bed' | 'fence' | 'pool' | 'parasol' | 'sun-lounger' | 'garden-bench' | 'barbecue' | 'shed' | 'car' | 'other'

/** A real 3D model of a piece, in place of the simple shape. The model itself is kept apart, under its id. */
export interface ModelRef {
  id: string
  /** Degrees to turn it, clockwise from above, so its front faces the front of the piece. */
  turn: 0 | 90 | 180 | 270
  /** Its own width, depth and height before turning. Only the proportions matter. */
  size: [w: number, d: number, h: number]
}

export interface FurnitureItem {
  id: string
  kind: FurnitureKind
  name: string
  /** Footprint width (along its front), depth and height in metres. */
  w: number
  d: number
  h: number
  color: string
  accent?: string
  /** Centre of the footprint in plan metres. */
  x: number
  y: number
  /** Degrees, clockwise when seen from above. 0 means the front faces down the page (+y). */
  rotation: number
  /** Height above the floor for pieces that sit on something else, such as a TV on a console. */
  elevation?: number
  notes?: string
  /** Small JPEG data URL of the source photo. */
  photo?: string
  model?: ModelRef
  /** Pieces with the same group are picked and moved together. */
  group?: string
  /** Where the size came from. */
  sizeSource?: 'catalog' | 'estimate' | 'manual'
}

export interface PlanImage {
  dataUrl: string
  /** Natural pixel size of the image. */
  width: number
  height: number
  /** Metres per image pixel. */
  scale: number
  /** Plan position of the image's top-left corner, in metres. */
  x: number
  y: number
  opacity: number
  visible: boolean
  /** True while nobody has checked the scale. Missing on homes saved before this was recorded: see scaleIsGuess. */
  scaleGuess?: boolean
}

/** One floor of a home. All floors share the same plan coordinates, so a point sits right above the same point below. */
export interface Floor {
  id: string
  /** Missing until someone types a name: see floorName. */
  name?: string
  /** 0 is the ground floor, 1 the floor above it, -1 the basement. No gaps. */
  level: number
  ceilingHeight: number
  image?: PlanImage
  walls: Wall[]
  openings: Opening[]
  stairs?: Stair[]
  rooms: Room[]
  furniture: FurnitureItem[]
  measures?: Measure[]
  marks?: PlanMark[]
}

/**
 * A home. The plan in it (walls, rooms, furniture and so on) is the floor that is open. The other floors wait in
 * `otherFloors`, so everything that works on one plan works on any floor. See floors.ts.
 */
export interface Project {
  version: 1
  id: string
  name: string
  createdAt: string
  updatedAt: string
  ceilingHeight: number
  image?: PlanImage
  walls: Wall[]
  openings: Opening[]
  /** Missing on homes saved before stairs existed. */
  stairs?: Stair[]
  rooms: Room[]
  furniture: FurnitureItem[]
  measures?: Measure[]
  marks?: PlanMark[]
  /** For real sunlight: a city from `PLACES`, and where north is, in degrees clockwise from the top of the plan. */
  sun?: { city?: string; north?: number }
  /** The roof over the whole home. See roof.ts. */
  roof?: Roof
  /** Which floor is open. Missing on homes with one floor. */
  floor?: Pick<Floor, 'id' | 'name' | 'level'>
  otherFloors?: Floor[]
}

export const DEFAULT_WALL_THICKNESS = 0.15
export const DEFAULT_CEILING = 2.7

export function uid(prefix = 'id'): string {
  const rnd = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10)
  return `${prefix}_${rnd}`
}

export function emptyProject(name = 'My home'): Project {
  const now = new Date().toISOString()
  return { version: 1, id: uid('proj'), name, createdAt: now, updatedAt: now, ceilingHeight: DEFAULT_CEILING, walls: [], openings: [], rooms: [], furniture: [] }
}
