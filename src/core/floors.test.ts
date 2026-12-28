import { describe, expect, it } from 'vitest'
import { addFloor, borrowedStairs, checkedProject, copyLayout, editStair, floorName, floorsOf, footing, heightOn, lineUp, MAX_FLOORS, neighbours, onFloor, openFloor, openFloorId, removeFloor, renameFloor, settleStairs, shiftFloor, stairsMiss, storeysOf, houseWalls, type Footing, type Storey } from './floors'
import { dist } from './geometry'
import { sampleProject } from './sample'
import { moveSide, runWidths, sideLine } from './stairs'
import { emptyProject, type FurnitureItem, type Project, type Stair, type Vec2, type Wall } from './types'
import { roomSpot, storeyBlocks, walkStep } from './walk'

const wall = (id: string, a: Vec2, b: Vec2): Wall => ({ id, a, b, thickness: 0.1, height: 2.7 })
/** One 8 x 6 m room, with a wall that makes its left and right sides differ. */
function plan(name: string): Project {
  return {
    ...emptyProject(name),
    walls: [wall('n', [0, 0], [8, 0]), wall('s', [0, 6], [8, 6]), wall('w', [0, 0], [0, 6]), wall('e', [8, 0], [8, 6]), wall('m', [5, 0], [5, 2])],
    rooms: [{ id: 'r', name: 'Hall', polygon: [[0, 0], [8, 0], [8, 6], [0, 6]], floor: 'wood', floorColor: '#aa8866' }],
  }
}
/** An L: along the bottom, then up the page. */
const UP: Stair = { id: 'u', path: [[2, 4], [4.5, 4], [4.5, 1.5]], width: 0.9, direction: 'up' }
const DOWN: Stair = { id: 'd', path: [[4.5, 1.5], [4.5, 4], [2, 4]], width: 0.9, direction: 'down' }
const FULL = { ...plan('x') }

function house(lower: Stair[] = [UP], upper: Stair[] = [DOWN]): Project {
  const p = addFloor({ ...plan('Home'), stairs: lower }, 'upstairs')
  return { ...p, walls: FULL.walls, rooms: FULL.rooms, stairs: upper }
}
const names = (p: Project) => floorsOf(p).map((f) => `${f.level} ${floorName(f)}`)

describe('floors of a home', () => {
  it('leaves a home with one floor as it was', () => {
    const p = sampleProject()
    expect(floorsOf(p)).toHaveLength(1)
    expect(openFloor(p, 'nowhere')).toBe(p)
    expect(JSON.stringify(removeFloor(addFloor(p, 'upstairs'), 'nope'))).toContain('otherFloors')
    const back = removeFloor(addFloor(p, 'upstairs'), openFloorId(addFloor(p, 'upstairs')))
    const added = addFloor(p, 'upstairs')
    expect(JSON.parse(JSON.stringify(removeFloor(added, openFloorId(added))))).toEqual(JSON.parse(JSON.stringify(p)))
    expect(back.otherFloors).toHaveLength(1)
  })

  it('switches floors without losing or mixing anything', () => {
    const p = sampleProject(), ground = openFloorId(p)
    const up = addFloor({ ...p, stairs: [UP], image: { dataUrl: 'x', width: 1, height: 1, scale: 1, x: 0, y: 0, opacity: 1, visible: true } }, 'upstairs')
    expect([up.walls, up.rooms, up.furniture, up.stairs, up.image]).toEqual([[], [], [], undefined, undefined])
    const back = openFloor(up, ground)
    expect(back.walls).toEqual(p.walls)
    expect(back.stairs).toEqual([UP])
    expect(back.image?.dataUrl).toBe('x')
    expect(floorsOf(back)).toEqual(floorsOf(up))
  })

  it('names and numbers floors, also when the home began upstairs', () => {
    let p = addFloor(plan('Home'), 'downstairs')
    expect(names(p)).toEqual(['0 Ground floor', '1 Floor 1'])
    expect(p.floor!.level).toBe(0)
    p = addFloor(addFloor(p, 'upstairs'), 'basement')
    expect(names(p)).toEqual(['-1 Basement', '0 Ground floor', '1 Floor 1', '2 Floor 2'])
    expect(floorName(renameFloor(p, 'Cellar').floor!)).toBe('Cellar')
    p = removeFloor(p, floorsOf(p)[2].id)
    expect(names(p)).toEqual(['-1 Basement', '0 Ground floor', '1 Floor 1'])
    p = removeFloor(p, floorsOf(p)[2].id)
    expect(names(removeFloor(p, floorsOf(p)[1].id))).toEqual(['0 Ground floor'])
  })

  it('stops at the most floors a home can have, and keeps the last one', () => {
    let p = plan('Tower')
    for (let i = 0; i < 9; i++) p = addFloor(p, 'upstairs')
    expect(floorsOf(p)).toHaveLength(MAX_FLOORS)
    const one = plan('One')
    expect(removeFloor(one, openFloorId(one))).toBe(one)
  })

  it('edits a floor that is not open, and ignores one that is gone', () => {
    const p = house(), below = neighbours(p).below!
    const q = onFloor(p, below.id, (f) => ({ ...f, rooms: [] }))
    expect(q.floor!.id).toBe(p.floor!.id)
    expect(q.rooms).toHaveLength(1)
    expect(neighbours(q).below!.rooms).toHaveLength(0)
    expect(onFloor(p, 'gone', (f) => ({ ...f, rooms: [] }))).toBe(p)
  })

  it('copies the walls and rooms of another floor as new ones', () => {
    const p = addFloor(plan('Home'), 'upstairs'), q = copyLayout(p, neighbours(p).below!)
    expect(q.walls.map((w) => w.a)).toEqual(plan('x').walls.map((w) => w.a))
    expect(q.walls.some((w) => w.id === 'n')).toBe(false)
    expect(q.rooms[0].name).toBe('Room 1')
  })
})

describe('home files', () => {
  it('opens homes saved before there were floors', () => {
    const p: Project = JSON.parse(JSON.stringify(sampleProject()))
    expect(checkedProject(p, 'no')).toEqual(p)
    const own = { dataUrl: 'data:image/jpeg;base64,AA==', width: 0.6, ratio: 1 }, away = { ...own, dataUrl: 'https://example.com/a.jpg' }
    const q = { ...p, rooms: p.rooms.map((r) => ({ ...r, floorPicture: own, wallPicture: away })), walls: p.walls.map((w) => ({ ...w, leftPicture: { ...own, width: 0 } })) }
    expect(checkedProject(q, 'no')).toEqual({ ...p, rooms: p.rooms.map((r) => ({ ...r, floorPicture: own })) })
    expect(() => checkedProject({ version: 1 }, 'not a home')).toThrow('not a home')
  })

  it('keeps a good place for the sun, and drops a broken one', () => {
    const home = emptyProject()
    expect(checkedProject({ ...home, sun: { city: 'London', north: 90 } }, 'no').sun).toEqual({ city: 'London', north: 90 })
    expect(checkedProject({ ...home, sun: { city: 5, north: 'up' } }, 'no').sun).toEqual({ north: 0 })
  })

  it('keeps every floor, and drops broken ones', () => {
    const p = JSON.parse(JSON.stringify(house()))
    expect(floorsOf(checkedProject(p, 'no')).map((f) => f.id)).toEqual(floorsOf(p).map((f) => f.id))
    p.otherFloors.push({ id: 'bad' }, null, { ...p.otherFloors[0] })
    p.otherFloors[0].level = 40
    delete p.otherFloors[0].furniture
    const q = checkedProject(p, 'no')
    expect(floorsOf(q).map((f) => f.level)).toEqual([0, 1])
    expect(q.otherFloors![0].furniture).toEqual([])
  })
})

describe('stairs between floors', () => {
  it('takes stairs drawn on both floors as one flight that reaches the next floor', () => {
    const [low, high] = storeysOf(house())
    expect(low.flights).toHaveLength(1)
    expect(high.elevation).toBeCloseTo(3)
    expect([low.loose, high.loose]).toEqual([[], []])
    const f = low.flights[0]
    expect(f.riser * (f.steps.length + 1)).toBeCloseTo(3)
    expect(f.riser).toBeLessThanOrEqual(0.21)
    expect(high.floorHoles).toEqual(low.ceilingHoles)
    expect(houseWalls(low)[0].height).toBeCloseTo(3)
    expect(houseWalls(high)[0].height).toBe(2.7)
  })

  it('uses the longer drawing when one plan cuts the stairs off', () => {
    const [low] = storeysOf(house([{ ...UP, path: [[2, 4], [3.2, 4]] }]))
    expect(low.flights).toHaveLength(1)
    expect(low.flights[0].path).toEqual(UP.path)
  })

  it('shows stairs drawn on one floor on the other too', () => {
    const p = house([UP], [])
    expect(borrowedStairs(p)).toMatchObject([{ direction: 'down', path: DOWN.path }])
    const q = house([], [DOWN])
    expect(borrowedStairs(openFloor(q, neighbours(q).below!.id))).toMatchObject([{ direction: 'up', path: UP.path }])
    expect(borrowedStairs(house())).toEqual([])
    expect(borrowedStairs(sampleProject())).toEqual([])
  })

  it('changes both drawings of the same stairs, whichever floor is open and whichever is built', () => {
    const short: Stair = { ...DOWN, path: [[4.5, 1.5], [4.5, 4]] }
    // The last run up the page is made 0.3 m wider to the right, from the floor where it is `run`.
    for (const [p, id, run, side] of [[house([UP], [short]), 'd', 0, -1], [openFloor(house([UP], [short]), neighbours(house([UP], [short])).below!.id), 'u', 1, 1]] as const) {
      const q = editStair(p, id, (s) => ({ ...moveSide(s, { run, side }, 0.3)!, color: '#123456' }))
      const f = storeysOf(q)[0].flights[0]
      expect(f.color).toBe('#123456')
      expect(Math.max(...f.outline.map((v) => v[0]))).toBeCloseTo(5.25)
      expect(runWidths(f.lower!).map((w) => +w.toFixed(3))).toEqual([0.9, 1.2])
      expect(sideLine(f.upper!, { run: 0, side: -1 }).a[0]).toBeCloseTo(5.25)
    }
  })

  it('keeps the runs straight when only one of the two drawings goes on', () => {
    const p = house([UP], [{ ...DOWN, path: [[4.5, 2.5], [4.5, 4], [2, 4]] }])
    const wide = storeysOf(editStair(p, 'd', (s) => moveSide(s, { run: 0, side: -1 }, 0.3)!))[0].flights[0]
    expect(wide.lower!.path.map((v) => v.map((n) => +n.toFixed(3)))).toEqual([[2, 4], [4.65, 4], [4.65, 1.5]])
    const longer = storeysOf(editStair(p, 'd', (s) => ({ ...s, path: [...s.path.slice(0, 2), [1.5, 4]] })))[0].flights[0]
    expect(longer.lower!.path).toEqual([[1.5, 4], [4.5, 4], [4.5, 1.5]])
  })

  it('turns stairs the right way when they would leave the home through its lowest or highest floor', () => {
    const wrong: Stair = { ...UP, id: 'w', direction: 'down' }
    const p = settleStairs(house([wrong]))
    const [low] = storeysOf(p)
    expect([low.loose, low.floorHoles]).toEqual([[], []])
    expect(low.flights).toHaveLength(1)
    expect(low.flights[0]).toMatchObject({ path: UP.path, lower: { id: 'w', direction: 'up' }, upper: { id: 'd' } })
    // Also when it was drawn from the far end.
    expect(storeysOf(settleStairs(house([{ ...DOWN, id: 'w' }])))[0].flights).toMatchObject([{ path: UP.path, lower: { id: 'w', path: UP.path } }])
    expect(storeysOf(settleStairs(house([UP], [{ ...DOWN, direction: 'up' }])))[0].flights).toMatchObject([{ lower: { id: 'u' }, upper: { id: 'd', path: DOWN.path } }])
    expect(settleStairs(p)).toBe(p)
  })

  it('leaves stairs down to a basement, and stairs down somewhere else', () => {
    for (const p of [house(), house([{ ...UP, id: 'cellar', direction: 'down', path: [[1, 1], [3, 1]] }]), addFloor(house([UP, { ...DOWN, id: 'cellar' }]), 'basement')]) expect(settleStairs(p)).toBe(p)
    // Drawn before the basement is there: kept, but no hole in the ground yet.
    const p = house([UP, { ...DOWN, id: 'cellar' }])
    expect(settleStairs(p)).toBe(p)
    expect(storeysOf(p)[0]).toMatchObject({ loose: [], floorHoles: [] })
  })

  it('moves both drawings together, and leaves other stairs alone', () => {
    const p = house([UP, { ...UP, id: 'cellar', direction: 'down', path: [[1, 1], [3, 1]] }])
    const q = editStair(p, 'd', (s) => ({ ...s, path: s.path.map((v): Vec2 => [v[0] + 0.5, v[1]]) }))
    const [low] = storeysOf(q)
    expect(low.flights).toHaveLength(1)
    expect(low.flights[0].lower!.path).toEqual([[2.5, 4], [5, 4], [5, 1.5]])
    expect(low.loose.map((s) => s.path)).toEqual([[[1, 1], [3, 1]]])
  })

  it('keeps stairs that lead nowhere as they were', () => {
    const [low, high] = storeysOf(house([UP, { ...UP, id: 'cellar', direction: 'down', path: [[1, 1], [3, 1]] }], [DOWN, { ...UP, id: 'attic' }]))
    expect(low.loose.map((s) => s.id)).toEqual(['cellar'])
    expect(high.loose.map((s) => s.id)).toEqual(['attic'])
  })
})

describe('lining floors up', () => {
  const moved = (p: Project) => shiftFloor(p, [13.37, -4.2])
  it('puts the stairs on top of each other', () => {
    const p = moved(house())
    expect(stairsMiss(p)?.level).toBe(0)
    expect(borrowedStairs(p)).toEqual([])
    const r = lineUp(p)!
    expect(r.by).toBe('stairs')
    expect(dist(r.project.stairs![0].path[0], DOWN.path[0])).toBeLessThan(0.01)
    expect(dist(r.project.walls[0].a, [0, 0])).toBeLessThan(0.01)
    expect(stairsMiss(r.project)).toBeUndefined()
  })
  it('does not take stairs that only cross for the same ones', () => {
    expect(stairsMiss(shiftFloor(house(), [2.4, -1]))?.level).toBe(0)
    expect(stairsMiss(shiftFloor(house(), [0.15, -0.1]))).toBeUndefined()
  })
  it('works with stairs that one plan cuts off', () => {
    const r = lineUp(moved(house([{ ...UP, path: [[2, 4], [3.2, 4]] }])))!
    expect(dist(r.project.walls[0].a, [0, 0])).toBeLessThan(0.01)
  })
  it('falls back on the walls', () => {
    const r = lineUp(moved(house([], [])))!
    expect(r.by).toBe('walls')
    expect(dist(r.project.walls[0].a, [0, 0])).toBeLessThan(0.01)
    expect(lineUp(sampleProject())).toBeNull()
  })
})

/** Walks a route the way walk mode does. */
function walk(h: Storey[], from: Vec2, start: number, route: Vec2[], solid = true) {
  let at = from, foot: Footing = { storey: start, y: h[start].elevation, climbing: false }, jump = 0
  for (const goal of route) for (let k = 0; k < 400 && dist(at, goal) > 0.06; k++) {
    const l = dist(at, goal), move: Vec2 = [((goal[0] - at[0]) / l) * 0.05, ((goal[1] - at[1]) / l) * 0.05]
    at = solid ? walkStep(at, move, storeyBlocks(h, foot.storey)) : [at[0] + move[0], at[1] + move[1]]
    const next = footing(h, foot, at)
    jump = Math.max(jump, Math.abs(next.y - foot.y))
    foot = next
  }
  return { at, foot, jump }
}
const CLIMB: Vec2[] = [[1.6, 4], [4.5, 4], [4.5, 0.8]]

describe('walking on stairs', () => {
  const h = storeysOf(house())
  it('climbs to the next floor and comes back down, step by step', () => {
    const up = walk(h, [1, 5], 0, CLIMB)
    expect(up.foot).toEqual({ storey: 1, y: h[1].elevation, climbing: false })
    expect(up.jump).toBeLessThan(0.5)
    const down = walk(h, up.at, 1, [...CLIMB].reverse())
    expect(down.foot).toEqual({ storey: 0, y: 0, climbing: false })
    expect(down.at[0]).toBeLessThan(1.8)
  })
  it('works when walls do not stop you, and from the side goes past the stairs', () => {
    expect(walk(h, [1, 5], 0, CLIMB, false).foot.storey).toBe(1)
    expect(walk(h, [6, 3], 0, [[3, 3], [3, 5]], false).foot).toMatchObject({ storey: 0, y: 0 })
    // Across the middle of the opening upstairs, you stay upstairs.
    expect(walk(h, [6, 3], 1, [[2, 3]], false).foot.storey).toBe(1)
  })
  it('stops you at the sides of the stairs and at the edge of the opening', () => {
    expect(walk(h, [6, 2.5], 0, [[3, 2.5]]).at[0]).toBeGreaterThan(5)
    expect(walk(h, [6, 3.5], 1, [[3, 3.5]]).at[0]).toBeGreaterThan(5)
    expect(walk(h, [1, 4], 1, [[4, 4]]).at[0]).toBeLessThan(2)
  })
  it('is not stopped by a wall or furniture across the stairs', () => {
    const p = house()
    const box: FurnitureItem = { id: 'f', kind: 'cabinet', name: 'Box', w: 1, d: 1, h: 1, color: '#ffffff', x: 1.7, y: 4, rotation: 0 }
    p.walls = [...p.walls, wall('x', [3, 3], [3, 5]), wall('y', [4, 1.3], [5, 1.3])]
    p.otherFloors = p.otherFloors!.map((f) => ({ ...f, walls: [...f.walls, wall('z', [3.5, 3], [3.5, 5])], furniture: [box] }))
    const g = storeysOf(p), up = walk(g, [1, 5], 0, CLIMB)
    expect(up.foot.storey).toBe(1)
    expect(walk(g, up.at, 1, [...CLIMB].reverse()).foot.storey).toBe(0)
  })
  it('goes up two floors on stairs that stand above each other', () => {
    const p = addFloor({ ...house(), stairs: [DOWN, { ...UP, id: 'u2' }] }, 'upstairs')
    const g = storeysOf({ ...p, walls: FULL.walls, rooms: FULL.rooms })
    const one = walk(g, [1, 5], 0, CLIMB)
    expect(one.foot.storey).toBe(1)
    const two = walk(g, [1, 5], 1, CLIMB)
    expect(two.foot).toMatchObject({ storey: 2, y: g[2].elevation })
    expect(walk(g, two.at, 2, [...CLIMB].reverse()).foot.storey).toBe(1)
  })
  it('never arrives in a room on top of the stairs', () => {
    for (const i of [0, 1]) expect(heightOn(h[0].flights[0], roomSpot(h[i].floor.rooms[0], storeyBlocks(h, i)).at)).toBeNull()
  })
})
