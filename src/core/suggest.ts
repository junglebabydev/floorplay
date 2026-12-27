// Suggested furniture for empty rooms. Rules, not AI: every piece really fits at its printed size, doors and
// windows stay clear, and there is a path to every door and every piece. See roomspace.ts for the checks.
import { rotFacing } from './arrange'
import { FURNITURE_KINDS } from './catalog'
import { isFixture, KITCHEN_KINDS } from './fixtures'
import { add, dist, dot, labelPoint, pointInPolygon, polygonArea, rotate, scale, sub } from './geometry'
import { suggestKitchens, type Kitchen } from './kitchen'
import { RoomSpace, zone, type Home, type Piece, type WallFace } from './roomspace'
import { uid, type FurnitureItem, type FurnitureKind, type Project, type Room, type Vec2 } from './types'

export type RoomUse = 'living-dining' | 'living' | 'dining' | 'bedroom' | 'kids' | 'baby' | 'study' | 'kitchen'

export const ROOM_USES: Record<RoomUse, string> = {
  'living-dining': 'Living and dining room', living: 'Living room', dining: 'Dining room', bedroom: 'Bedroom', kids: "Child's bedroom", baby: "Baby's room", study: 'Study', kitchen: 'Kitchen',
}

export interface Layout {
  title: string
  items: FurnitureItem[]
  /** Narrowest path to walk, in metres, to 10 cm. WIDE_WALKWAY means that or more. */
  walkway: number
  /** Things to know before choosing it. */
  notes: string[]
}

/** What a room is for, going by its name. Null for rooms that are not furnished here, such as bathrooms and balconies. */
export function guessUse(room: Room, rooms: Room[] = [room]): RoomUse | null {
  const n = room.name.toLowerCase()
  if (/living|lounge|family|sitting/.test(n)) {
    const dines = /dining|dinner/.test(n) || (polygonArea(room.polygon) >= 20 && !rooms.some((r) => r !== room && /dining/i.test(r.name)))
    return dines ? 'living-dining' : 'living'
  }
  if (/kitchen/.test(n)) return 'kitchen'
  if (/dining/.test(n)) return 'dining'
  if (/bath|\bw\.?c\b|toilet|powder|shower|en-?suite|washroom|restroom|pantry|store|storage|shelter|utility|laundry|yard|balcon|terrace|patio|deck|corridor|hall|foyer|entry|entrance|lobby|landing|garage|closet|walk-?in|wardrobe|dressing|ledge|lift|stair/.test(n)) return null
  if (/nursery|baby/.test(n)) return 'baby'
  if (/kid|child|\bson\b|daughter/.test(n)) return 'kids'
  if (/study|office|den\b|work/.test(n)) return 'study'
  if (/bed|master|guest|\bbr\b/.test(n)) return 'bedroom'
  return null
}

export interface RoomToFurnish { room: Room; use: RoomUse | null }

/** Rooms with no furniture yet, and the ones left alone because they have some. Rugs do not count, nor do built-in pieces, except kitchen ones in a kitchen. */
export function roomsToFurnish(p: Pick<Project, 'rooms' | 'furniture'>): { empty: RoomToFurnish[]; furnished: Room[] } {
  const rooms = p.rooms.filter((r) => r.polygon.length >= 3)
  const built = (r: Room, f: FurnitureItem) => isFixture(f.kind) && !(guessUse(r, rooms) === 'kitchen' && (KITCHEN_KINDS as readonly FurnitureKind[]).includes(f.kind))
  const has = (r: Room) => p.furniture.some((f) => f.kind !== 'rug' && !built(r, f) && pointInPolygon([f.x, f.y], r.polygon))
  return { empty: rooms.filter((r) => !has(r)).map((room) => ({ room, use: guessUse(room, rooms) })), furnished: rooms.filter(has) }
}

// ---------- Pieces and the space they need ----------

type Size = Partial<Pick<FurnitureItem, 'w' | 'd' | 'h' | 'name' | 'elevation'>>
/** A piece in a group's own terms: x along the wall, y out from it, turned by `turn` degrees from facing the room. */
interface Part extends Size { kind: FurnitureKind; x: number; y: number; turn?: number }

/** Shorter names than the ones in the menu of kinds. */
const NAMES: Partial<Record<FurnitureKind, string>> = { bookcase: 'Bookcase', crib: 'Cot' }
const sizeOf = (kind: FurnitureKind, s: Size = {}) => ({ ...FURNITURE_KINDS[kind], ...s })

/** The floor each kind needs in front of it and around it. */
function needs(it: FurnitureItem, bedSides: number): Piece {
  const w = it.w / 2, d = it.d / 2
  const front = (deep: number, side = 0) => zone(it, -w - side, d, w + side, d + deep)
  const around = (m: number) => [zone(it, -w - m, -d - m, w + m, d + m)]
  const piece = (clear: Vec2[][], from: Vec2[][] = clear, min = 1): Piece => ({ item: it, clear, use: { from, min } })
  switch (it.kind) {
    case 'rug': case 'tv': case 'nightstand': case 'plant': case 'floor-lamp': case 'side-table': case 'coffee-table': case 'dining-table': return piece([], [], 0)
    // Beside the bed, from the pillow end to the middle.
    case 'bed': return piece([], [zone(it, w, -d * 0.4, w + 0.65, d * 0.6), zone(it, -w - 0.65, -d * 0.4, -w, d * 0.6)], bedSides)
    case 'wardrobe': case 'dresser': case 'crib': return piece([front(0.7)])
    case 'sideboard': case 'bookcase': return piece([front(0.6)])
    case 'tv-console': return piece([front(0.4)], [front(0.7)])
    case 'sofa': return piece([front(0.35)], [front(0.6, 0.5)])
    case 'armchair': return piece([front(0.3)], [front(0.6, 0.3)])
    // Room to push the chair back and get up.
    case 'dining-chair': return piece([zone(it, -w, -d - 0.25, w, -d)], around(0.45))
    case 'office-chair': return piece([zone(it, -w, -d - 0.15, w, -d)], around(0.45))
    case 'desk': return piece([], [], 0)
    default: return piece([front(0.5)])
  }
}

interface Candidate { pieces: Piece[]; score: number; at: Vec2; facing: Vec2 }

function group(origin: Vec2, inward: Vec2, parts: Part[], score: number, bedSides = 1): Candidate {
  const along: Vec2 = [inward[1], -inward[0]], base = rotFacing(inward), cm = (v: number) => Math.round(v * 100) / 100
  const pieces = parts.map(({ kind, x, y, turn = 0, ...size }) => {
    const { label, w, d, h, color, accent, elevation, name } = { name: undefined, ...sizeOf(kind, size) }
    const at = add(add(origin, scale(along, x)), scale(inward, y))
    return needs({ id: uid('item'), kind, name: name ?? NAMES[kind] ?? label, w, d, h, color, accent, elevation, x: cm(at[0]), y: cm(at[1]), rotation: (Math.round(base + turn) % 360 + 360) % 360, sizeSource: 'estimate' }, bedSides)
  })
  return { pieces, score, at: [pieces[0].item.x, pieces[0].item.y], facing: inward }
}

// ---------- Where things can go ----------

/** Backs stand this far off the wall. */
const GAP = 0.02

interface Spot { face: WallFace; origin: Vec2; /** Free wall on each side. */ left: number; right: number }

function wallSpots(space: RoomSpace, width: number, step = 0.2): Spot[] {
  return space.faces.flatMap((face) => {
    const lo = width / 2 + GAP, hi = face.length - width / 2 - GAP
    if (hi < lo - 1e-6) return []
    const ss = [lo, hi, face.length / 2]
    for (let s = lo + step; s < hi - 0.05; s += step) ss.push(s)
    return ss.map((s) => ({ face, origin: add(face.from, scale(face.along, s)), left: s - width / 2, right: face.length - s - width / 2 }))
  })
}

const nearest = (p: Vec2, qs: Vec2[]) => Math.min(9, ...qs.map((q) => dist(p, q)))
const middle = (poly: Vec2[]): Vec2 => scale(poly.reduce(add, [0, 0] as Vec2), 1 / poly.length)
/** 1 in a corner, 0 away from one. */
const cornered = (s: Spot) => Math.max(0, 1 - Math.min(s.left, s.right) / 0.4)

interface Ctx { space: RoomSpace; placed: Piece[]; /** Where the kitchen is, if there is one. */ kitchen?: Vec2 }
type Tier = (c: Ctx) => Candidate[]
interface Step {
  /** Sizes to try, best first. The next is only tried when the one before has no place. */
  tiers: Tier[]
  /** need: no layout without it. want: a smaller main piece is better than leaving it out. */
  must?: 'need' | 'want'
  /** What having it is worth when layouts are compared. */
  worth?: number
}

const find = (c: Ctx, kind: FurnitureKind) => c.placed.find((p) => p.item.kind === kind)?.item

/** A piece with its back to a wall. */
const onWall = (kind: FurnitureKind, sizes: Size[], score: (s: Spot, c: Ctx) => number = cornered, extra: (d: number) => Part[] = () => []): Tier[] =>
  sizes.map((size) => (c) => {
    const { w, d } = sizeOf(kind, size)
    return wallSpots(c.space, w).map((s) => group(s.origin, s.face.inward, [{ kind, ...size, x: 0, y: GAP + d / 2 }, ...extra(GAP + d)], score(s, c)))
  })

const bed = (w: number, d: number, name: string, sides: number): Tier => (c) => wallSpots(c.space, w, 0.1).map((s) => {
  const window = nearest(s.origin, c.space.windows) < w / 2 + 0.3 ? 0.4 : 0
  // Doubles go in the middle of their wall, singles into a corner.
  const place = sides === 2 ? Math.min(s.left, s.right, 0.9) * 1.5 - Math.abs(s.left - s.right) * 0.1 : cornered(s) + Math.min(1, Math.max(s.left, s.right)) * 0.5
  const door = nearest(add(s.origin, scale(s.face.inward, d / 2)), c.space.entries.map(middle))
  return group(s.origin, s.face.inward, [{ kind: 'bed', w, d, name, x: 0, y: GAP + d / 2 }], place - window + Math.min(door, 3) * 0.2, sides)
})
const LARGE: Tier[] = [bed(1.8, 2.1, 'Large bed', 2)]
const DOUBLE: Tier[] = [bed(1.6, 2.1, 'Double bed', 2), bed(1.4, 2, 'Small double bed', 2), bed(1.6, 2.1, 'Double bed', 1), bed(1.4, 2, 'Small double bed', 1)]
const SINGLE: Tier[] = [bed(1, 2, 'Single bed', 1), bed(0.9, 1.9, 'Single bed', 1)]

/** Bedside tables on both sides, else one. */
const nightstands: Tier[] = [[1, -1], [1], [-1]].map((sides) => (c) => {
  const b = find(c, 'bed')
  if (!b) return []
  const { d, w } = FURNITURE_KINDS.nightstand, inward = rotate([0, 1], b.rotation), head = sub([b.x, b.y], scale(inward, b.d / 2))
  return [group(head, inward, sides.map((s) => ({ kind: 'nightstand', x: s * (b.w / 2 + w / 2 + 0.03), y: d / 2 })), 0)]
})

const WARDROBES: Size[] = [{ w: 2 }, { w: 1.5 }, { w: 1.2 }, { w: 0.9 }]
const wardrobe = (sizes = WARDROBES): Tier[] => onWall('wardrobe', sizes, (s, c) => cornered(s) + (find(c, 'bed') ? Math.min(3, dist(s.origin, c.placed[0] ? [c.placed[0].item.x, c.placed[0].item.y] : s.origin)) * 0.1 : 0))

const CHAIR = FURNITURE_KINDS['office-chair']
/** A desk against the wall with its chair, near a window where there is one. */
const desk = (sizes: Size[]): Tier[] => onWall('desk', sizes, (s, c) => cornered(s) * 0.4 - nearest(s.origin, c.space.windows) * 0.3, (d) => [{ kind: 'office-chair', x: 0, y: d + 0.04 + CHAIR.d / 2, turn: 180 }])
/** A desk standing free, with the chair behind it looking into the room. */
const facingDesk: Tier = (c) => {
  const w = 1.4, d = 0.7
  return wallSpots(c.space, w).map((s) => {
    const back = GAP + 0.3, y = back + CHAIR.d + 0.04 + d / 2
    return group(s.origin, s.face.inward, [{ kind: 'desk', w, d, x: 0, y }, { kind: 'office-chair', x: 0, y: back + CHAIR.d / 2 }], Math.min(s.left, s.right, 1) - nearest(s.origin, c.space.windows) * 0.1)
  })
}

const near = (kind: FurnitureKind, most: number) => (s: Spot, c: Ctx) => { const f = find(c, kind); return f ? -Math.max(0, dist(s.origin, [f.x, f.y]) - most) : 0 }
const plant = onWall('plant', [{}, { w: 0.4, d: 0.4, h: 1 }], (s, c) => cornered(s) - nearest(s.origin, c.space.windows) * 0.1)
const shelves = onWall('bookcase', [{ w: 1.2, h: 1.8 }, {}])

/** A TV against one wall and a sofa looking at it, against the opposite wall or standing free with a path behind. */
const sofaAndTv = (sofaW: number, consoleW: number): Tier => (c) => {
  const con = sizeOf('tv-console', { w: consoleW }), tv = sizeOf('tv', consoleW < 1.5 ? { w: 1.1, h: 0.7 } : {}), sofa = sizeOf('sofa', { w: sofaW })
  const out: Candidate[] = []
  for (const s of wallSpots(c.space, consoleW)) {
    const across = c.space.reach(s.origin, s.face.inward), atWall = across - 0.03 - sofa.d
    const fronts: [number, number][] = [[atWall, 0.7], ...[2.4, 2.8, 3.2].filter((f) => across - f - sofa.d >= 0.75).map((f): [number, number] => [f, 0])]
    for (const [front, bonus] of fronts) {
      if (front < 1.9 || front > 4.4) continue
      const seat = add(s.origin, scale(s.face.inward, front))
      const score = bonus - Math.abs(front - 2.8) * 0.5 - Math.min(1.5, Math.abs(s.left - s.right) / 2) * 0.15 + (c.kitchen ? Math.min(6, dist(seat, c.kitchen)) * 0.2 : 0) - Math.min(4, nearest(seat, c.space.windows)) * 0.4
      out.push(group(s.origin, s.face.inward, [
        { kind: 'sofa', w: sofaW, x: 0, y: front + sofa.d / 2, turn: 180 },
        { kind: 'tv-console', w: consoleW, x: 0, y: GAP + con.d / 2 },
        { kind: 'tv', w: tv.w, h: tv.h, x: 0, y: GAP + con.d / 2, elevation: con.h },
      ], score))
    }
  }
  return out
}
const LIVING: Tier[] = [sofaAndTv(2.2, 1.8), sofaAndTv(1.8, 1.4), sofaAndTv(1.5, 1.2)]
const BIG_LIVING: Tier[] = [sofaAndTv(2.8, 1.8), ...LIVING]
const SMALL_LIVING: Tier[] = LIVING.slice(1)

const TABLE = FURNITURE_KINDS['coffee-table']
/** Things arranged around the sofa, in front of its middle. */
const bySofa = (parts: (sofa: FurnitureItem) => Part[]): Tier => (c) => {
  const s = find(c, 'sofa')
  if (!s) return []
  const facing = rotate([0, 1], s.rotation)
  return [group(add([s.x, s.y], scale(facing, s.d / 2)), facing, parts(s), 0)]
}
const TABLE_Y = 0.4 + TABLE.d / 2
const coffeeTable = [bySofa(() => [{ kind: 'coffee-table', x: 0, y: TABLE_Y }]), bySofa(() => [{ kind: 'coffee-table', w: 0.8, d: 0.5, x: 0, y: 0.65 }])]
const rug = [bySofa((s) => [{ kind: 'rug', w: s.w + 0.2, d: 1.6, x: 0, y: TABLE_Y }]), bySofa((s) => [{ kind: 'rug', w: s.w - 0.2, d: 1.2, x: 0, y: TABLE_Y }])]
const armchairX = TABLE.w / 2 + 0.45 + FURNITURE_KINDS.armchair.d / 2
const armchairs = (sides: number[][]) => sides.map((ss) => bySofa(() => ss.map((x) => ({ kind: 'armchair', x: x * armchairX, y: TABLE_Y, turn: x > 0 ? 90 : -90 }))))
const sideTable = [1, -1].map((x) => bySofa((s) => [{ kind: 'side-table', x: x * (s.w / 2 + 0.3), y: -s.d / 2 }]))

/** A dining table with chairs, standing free. */
const dining = (w: number, d: number, perSide: number, ends = 0): Tier => (c) => {
  const chair = FURNITURE_KINDS['dining-chair'], out = d / 2 + 0.03 + chair.d / 2, end = w / 2 + 0.03 + chair.d / 2
  const parts: Part[] = [{ kind: 'dining-table', w, d, x: 0, y: 0 }]
  for (let i = 0; i < perSide; i++) { const x = ((i + 0.5) / perSide - 0.5) * w; parts.push({ kind: 'dining-chair', x, y: out, turn: 180 }, { kind: 'dining-chair', x, y: -out }) }
  if (ends) parts.push({ kind: 'dining-chair', x: end, y: 0, turn: 90 }, { kind: 'dining-chair', x: -end, y: 0, turn: -90 })
  const longest = [...c.space.faces].sort((a, b) => b.length - a.length)[0]
  const axes: Vec2[] = longest ? [longest.inward, longest.along] : [[0, 1], [1, 0]]
  const xs = c.space.room.polygon.map((q) => q[0]), ys = c.space.room.polygon.map((q) => q[1]), spots: Candidate[] = []
  const sofa = find(c, 'sofa'), main = labelPoint(c.space.room.polygon)
  for (let x = Math.min(...xs); x <= Math.max(...xs); x += 0.2) for (let y = Math.min(...ys); y <= Math.max(...ys); y += 0.2) {
    const open = c.space.openness([x, y])
    if (open < d / 2 + 0.4) continue
    const score = Math.min(open, 1.8) * 0.8 - (c.kitchen ? dist([x, y], c.kitchen) * 0.25 : 0) + (sofa ? Math.min(4, dist([x, y], [sofa.x, sofa.y])) * 0.15 : -dist([x, y], main) * 0.5)
    for (const inward of axes) spots.push(group([x, y], inward, parts, score))
  }
  return spots
}
/** A small table with one side against the wall and a chair at each end. */
const wallDining: Tier = (c) => wallSpots(c.space, 0.8).map((s) => {
  const end = 0.4 + 0.03 + 0.25
  return group(s.origin, s.face.inward, [{ kind: 'dining-table', w: 0.8, d: 0.7, x: 0, y: GAP + 0.35 }, { kind: 'dining-chair', x: end, y: GAP + 0.35, turn: 90 }, { kind: 'dining-chair', x: -end, y: GAP + 0.35, turn: -90 }], c.kitchen ? -dist(s.origin, c.kitchen) * 0.25 : 0)
})
const SIX = dining(1.8, 0.9, 3), FOUR = dining(1.3, 0.8, 2), EIGHT = dining(2, 1, 3, 1)
const sideboard = onWall('sideboard', [{}, { w: 1.2 }], (s, c) => near('dining-table', 1)(s, c) + Math.min(s.left, s.right, 1) * 0.2)

// ---------- Layouts ----------

interface Recipe { title: string; steps: Step[] }

const need = (tiers: Tier[]): Step => ({ tiers, must: 'need' })
const want = (tiers: Tier[], worth = 1): Step => ({ tiers, must: 'want', worth })
const extra = (tiers: Tier[], worth = 0.3): Step => ({ tiers, worth })
const lounge = [extra(coffeeTable, 0.5), extra(rug, 0.2)]

const RECIPES: Record<Exclude<RoomUse, 'kitchen'>, Recipe[]> = {
  'living-dining': [
    { title: 'Table for the family', steps: [need(LIVING), ...lounge, want([SIX, FOUR, wallDining]), extra(armchairs([[1], [-1]])), extra(sideboard), extra(plant, 0.1)] },
    { title: 'Room for guests', steps: [need(BIG_LIVING), ...lounge, need(armchairs([[1, -1], [1], [-1]])), need([EIGHT, SIX, FOUR]), extra(sideTable, 0.1), extra(plant, 0.1)] },
    { title: 'With a work corner', steps: [need(LIVING), ...lounge, need([FOUR, wallDining]), need(desk([{}, { w: 1 }])), extra(shelves), extra(plant, 0.1)] },
  ],
  living: [
    { title: 'Sofa and TV', steps: [need(LIVING), ...lounge, extra(armchairs([[1], [-1]])), extra(sideTable, 0.1), extra(plant, 0.1)] },
    { title: 'Room for guests', steps: [need(BIG_LIVING), ...lounge, need(armchairs([[1, -1]])), extra(shelves), extra(plant, 0.1)] },
    { title: 'With a work corner', steps: [need(LIVING), ...lounge, need(desk([{}, { w: 1 }])), extra(shelves), extra(plant, 0.1)] },
    { title: 'More open floor', steps: [need(SMALL_LIVING), extra(rug, 0.2), extra(plant, 0.1)] },
  ],
  dining: [
    { title: 'Table for six', steps: [need([SIX]), extra(sideboard), extra(plant, 0.1)] },
    { title: 'Table for eight', steps: [need([EIGHT]), extra(sideboard), extra(plant, 0.1)] },
    { title: 'Table for four', steps: [need([FOUR]), extra(sideboard), extra(plant, 0.1)] },
    { title: 'Table for two', steps: [need([wallDining]), extra(sideboard), extra(plant, 0.1)] },
  ],
  bedroom: [
    { title: 'Bed and storage', steps: [need([...DOUBLE, ...SINGLE]), want(wardrobe()), extra(nightstands), extra(onWall('dresser', [{}]), 0.2), extra(plant, 0.1)] },
    { title: 'With a desk', steps: [need([...DOUBLE, ...SINGLE]), need(desk([{}, { w: 1 }])), want(wardrobe()), extra(nightstands)] },
    { title: 'Larger bed', steps: [need(LARGE), want(wardrobe()), extra(nightstands), extra(onWall('armchair', [{}]), 0.2), extra(plant, 0.1)] },
    { title: 'Single bed, more floor', steps: [need(SINGLE), want(wardrobe()), extra(nightstands), extra(onWall('dresser', [{}]), 0.2)] },
  ],
  kids: [
    { title: 'Bed and homework desk', steps: [need(SINGLE), want(wardrobe(WARDROBES.slice(1))), want(desk([{ w: 1 }])), extra(onWall('bookcase', [{}]))] },
    { title: 'Two beds', steps: [need(SINGLE), need(onWall('bed', [{ w: 1, d: 2, name: 'Single bed' }, { w: 0.9, d: 1.9, name: 'Single bed' }])), want(wardrobe(WARDROBES.slice(1))), extra(nightstands), extra(onWall('bookcase', [{}]))] },
    { title: 'More floor to play', steps: [need(SINGLE), want(wardrobe(WARDROBES.slice(2))), extra(onWall('bookcase', [{ w: 0.8, h: 0.9, name: 'Low bookcase' }]))] },
  ],
  baby: [
    { title: 'Cot and feeding chair', steps: [need(onWall('crib', [{}], (s, c) => cornered(s) + Math.min(2, nearest(s.origin, c.space.windows)) * 0.3)), want(onWall('dresser', [{}])), want(onWall('armchair', [{}])), extra(onWall('wardrobe', WARDROBES.slice(2)))] },
    { title: 'Cot and a bed for you', steps: [need(SINGLE), need(onWall('crib', [{}])), want(onWall('dresser', [{}])), extra(onWall('wardrobe', WARDROBES.slice(2)))] },
  ],
  study: [
    { title: 'Desk by the wall', steps: [need(desk([{ w: 1.6, d: 0.7 }, {}, { w: 1 }])), extra(shelves), extra(onWall('armchair', [{}]), 0.2), extra(plant, 0.1)] },
    { title: 'Desk facing the room', steps: [need([facingDesk]), extra(shelves), extra(plant, 0.1)] },
    { title: 'Desk and guest bed', steps: [need(SINGLE), need(desk([{ w: 1.4 }, {}, { w: 1 }])), extra(shelves)] },
  ],
}

/** How many different places for the main piece are worked out in full, and how many are looked at to find them. */
const STARTS = 4, LOOKS = 60

/** The best places of a tier that pass every check, no two alike. */
function pick(c: Ctx, tier: Tier, most: number, avoid?: Candidate): Candidate[] {
  const out: Candidate[] = []
  let looks = 0
  for (const cand of tier(c).sort((a, b) => b.score - a.score)) {
    if (out.length >= most || looks >= LOOKS) break
    const alike = (o: Candidate, d: number) => dot(o.facing, cand.facing) > 0.9 && dist(o.at, cand.at) < d
    if (out.some((o) => alike(o, 0.8)) || (avoid && alike(avoid, 1.5))) continue
    if (!c.space.fits(cand.pieces, c.placed)) continue
    looks++
    if (c.space.walkway([...c.placed, ...cand.pieces], 0.6)) out.push(cand)
  }
  return out
}

interface Result { placed: Piece[]; main: Candidate; score: number; complete: boolean }

function furnish(space: RoomSpace, recipe: Recipe, kitchen: Vec2 | undefined, avoid?: Candidate): Result | null {
  let fallback: Result | null = null
  for (const tier of recipe.steps[0].tiers) {
    const results = pick({ space, placed: [], kitchen }, tier, STARTS, avoid).flatMap((main): Result[] => {
      let placed = main.pieces, score = main.score, complete = true
      for (const step of recipe.steps.slice(1)) {
        let hit: Candidate | undefined, at = 0
        for (const t of step.tiers) { hit = pick({ space, placed, kitchen }, t, 1)[0]; if (hit) break; at++ }
        if (hit) { placed = [...placed, ...hit.pieces]; score += (step.worth ?? 1) * (1 - at * 0.15) + Math.max(-1, Math.min(1, hit.score)) * 0.2 }
        else if (step.must === 'need') return []
        else if (step.must === 'want') { complete = false; score -= 1 }
      }
      return [{ placed, main, complete, score: score + space.walkway(placed) * 0.8 }]
    }).sort((a, b) => Number(b.complete) - Number(a.complete) || b.score - a.score)
    if (results[0]?.complete) return results[0]
    fallback ??= results[0] ?? null
  }
  return fallback
}

function toLayout(space: RoomSpace, use: RoomUse, title: string, r: Result): Layout {
  const items = r.placed.map((p) => p.item), notes: string[] = [], main = items.find((i) => i.kind === 'bed')
  if (main && main.w >= 1.4 && !r.placed.some((p) => p.item === main && p.use.min === 2)) notes.push('You can only get into the bed from one side.')
  if (main && (use === 'bedroom' || use === 'kids') && !items.some((i) => i.kind === 'wardrobe')) notes.push('There is no space left for a wardrobe.')
  // Rugs and things on top of others are listed last, so the plan draws them in the right order.
  return { title, items: [...items.filter((i) => i.kind === 'rug'), ...items.filter((i) => i.kind !== 'rug')], walkway: space.walkway(r.placed), notes }
}

const contents = (l: Layout) => l.items.map((i) => `${i.kind}${i.w}`).sort().join()

function kitchenLayouts(space: RoomSpace, pipe?: Vec2): Layout[] {
  const toKitchen = (k: Kitchen, title: string = k.shape): Layout => {
    // A kitchen that people also eat in gets a table when there is still space.
    const eats = /dining|eat/i.test(space.room.name) || space.area >= 14
    const table = eats ? [FOUR, wallDining].flatMap((t) => pick({ space, placed: k.pieces }, t, 1))[0] : undefined
    const pieces = [...k.pieces, ...(table?.pieces ?? [])]
    return { title, items: pieces.map((p) => p.item), walkway: space.walkway(pieces), notes: [] }
  }
  const kitchens = suggestKitchens(space, pipe).slice(0, 3), out = kitchens.map((k) => toKitchen(k))
  if (out.length && out.length < 3 && !pipe) {
    const other = suggestKitchens(space, undefined, [kitchens[0].sink.x, kitchens[0].sink.y])[0]
    if (other) out.push(toKitchen(other, `${other.shape}, sink elsewhere`))
  }
  return out
}

/**
 * Up to three different layouts for a room, best first. None when nothing fits with room to walk.
 * `pipe` is where the water comes out of the wall in a kitchen; the sink stays within reach of it.
 */
export function suggestLayouts(home: Home, room: Room, use: RoomUse, pipe?: Vec2): Layout[] {
  const space = new RoomSpace(home, room)
  if (use === 'kitchen') return kitchenLayouts(space, pipe)
  const kitchenRoom = room.name.match(/kitchen/i) ? undefined : home.rooms.find((r) => r !== room && r.polygon.length >= 3 && /kitchen/i.test(r.name))
  const kitchen = kitchenRoom && labelPoint(kitchenRoom.polygon)
  const out: Layout[] = [], found: { recipe: Recipe; result: Result }[] = []
  for (const recipe of RECIPES[use]) {
    if (out.length >= 3) break
    const result = furnish(space, recipe, kitchen)
    if (!result) continue
    const layout = toLayout(space, use, recipe.title, result)
    if (out.some((o) => contents(o) === contents(layout))) continue
    out.push(layout); found.push({ recipe, result })
  }
  // A room that takes few kinds of layout gets the same one the other way round.
  for (const { recipe, result } of found.slice(0, 1)) {
    if (out.length >= 3) break
    const other = furnish(space, recipe, kitchen, result.main)
    if (other) out.push(toLayout(space, use, `${recipe.title}, another way`, other))
  }
  return out
}

/** What is in a layout, in words: "Double bed, 2 nightstands and wardrobe". */
export function layoutText(items: FurnitureItem[]): string {
  if (items.some((i) => i.kind === 'kitchen-counter')) return kitchenText(items)
  const counts = new Map<string, number>()
  for (const i of [...items].sort((a, b) => b.w * b.d - a.w * a.d)) if (i.kind !== 'rug') counts.set(i.name, (counts.get(i.name) ?? 0) + 1)
  if (items.some((i) => i.kind === 'rug')) counts.set('Rug', 1)
  const parts = [...counts].map(([name, n], i) => { const t = i && name !== 'TV' && name !== 'TV console' ? name.toLowerCase() : name; return n > 1 ? `${n} ${name.toLowerCase()}s` : t })
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] ?? ''
}

/** A kitchen in words. Its counters are one worktop to people, however many parts it is made of. */
function kitchenText(items: FurnitureItem[]): string {
  const has = (k: FurnitureKind) => items.some((i) => i.kind === k)
  const top = items.filter((i) => i.kind === 'kitchen-counter').reduce((n, i) => n + i.w, 0), seats = items.filter((i) => i.kind === 'dining-chair').length
  const parts = [`${top.toFixed(1)} m of worktop`, 'sink', 'hob and oven', 'fridge', ...(has('dishwasher') ? ['dishwasher'] : []), ...(has('wall-cabinet') ? ['wall cabinets'] : []), ...(has('cooker-hood') ? ['cooker hood'] : []), ...(has('kitchen-island') ? ['island'] : []), ...(seats ? [`table for ${seats}`] : [])]
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}
