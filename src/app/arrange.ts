// What people do with the picked pieces or room: copy, paste, turn, group, delete. Shared by the keyboard, the plan and the panels.
import { openFloorId } from '../core/floors'
import { convexOverlap, footprint, labelPoint, pointInPolygon } from '../core/geometry'
import { isOutdoor } from '../core/walk'
import { refit, wholeWall } from '../core/curve'
import { copyItems, copySpot, groupOf, inRoom, isGroup, middle, moveItems, setGroup, turnItems } from '../core/move'
import { besideHome, copyRoom, placeRoom, roomThere, type RoomPart } from '../core/moveroom'
import { uid, type FurnitureItem, type Project, type Vec2 } from '../core/types'
import { useStore, type Selection } from './store'

/** The ids of the picked pieces. */
export const pickedIds = (s: Selection): string[] => (s?.type === 'furniture' ? [s.id] : s?.type === 'pieces' ? s.ids : [])

const state = () => useStore.getState()
const picked = (): FurnitureItem[] => { const { project, selection } = state(), ids = pickedIds(selection); return project?.furniture.filter((f) => ids.includes(f.id)) ?? [] }
const pick = (ids: string[]) => state().select({ type: 'pieces', ids })

/** Picks a piece and its group. With `more`, adds them to what is picked, or takes them out. */
export function pickPiece(id: string, more = false) {
  const { project, selection } = state()
  if (!project) return
  const ids = groupOf(project.furniture, id), now = pickedIds(selection)
  pick(!more ? ids : now.includes(id) ? now.filter((x) => !ids.includes(x)) : [...now, ...ids])
}

export function pickAll() {
  const { project, showFurniture } = state()
  if (project && showFurniture) pick(project.furniture.map((f) => f.id))
}

export function pickInRoom(roomId: string) {
  const { project, notify } = state(), room = project?.rooms.find((r) => r.id === roomId)
  if (!project || !room) return
  const items = inRoom(project, room)
  if (items.length) pick(items.map((f) => f.id))
  else notify(`There is no furniture in ${room.name} yet.`)
}

function add(items: FurnitureItem[]) {
  state().update((p) => ({ ...p, furniture: [...p.furniture, ...items] }))
  pick(items.map((f) => f.id))
}

export function duplicatePicked() {
  const { project } = state(), items = picked()
  if (project && items.length) add(copyItems(items, copySpot(project, items)))
}

export function turnPicked(deg: number) {
  const ids = pickedIds(state().selection)
  if (ids.length) state().update((p) => turnItems(p, ids, deg))
}

export function nudgePicked(by: Vec2) {
  const items = picked()
  if (items.length) state().update((p) => moveItems(p, items, by), `nudge:${items.map((f) => f.id).join()}`)
}

export function deletePicked() {
  const ids = pickedIds(state().selection)
  if (!ids.length) return
  state().update((p) => ({ ...p, furniture: p.furniture.filter((f) => !ids.includes(f.id)) }))
  state().select(null)
}

/** Removes whatever is picked. A wall takes its doors and windows along. */
export function deleteSelected() {
  const { selection: sel, update, select } = state()
  if (!sel) return
  if (sel.type === 'furniture' || sel.type === 'pieces') { deletePicked(); return }
  const { project } = state(), opening = sel.type === 'opening' ? project?.openings.find((o) => o.id === sel.id) : undefined
  const gone = new Set(sel.type === 'wall' && project ? wholeWall(project.walls, sel.id).map((w) => w.id) : [])
  const tidy = (p: Project) => (opening ? refit(p, opening.wallId) : p)
  update((p) => tidy({
    ...p,
    walls: p.walls.filter((w) => !gone.has(w.id)),
    openings: p.openings.filter((o) => o.id !== sel.id && !gone.has(o.wallId)),
    stairs: p.stairs?.filter((s) => s.id !== sel.id),
    rooms: p.rooms.filter((r) => r.id !== sel.id),
    ...(p.marks ? { marks: p.marks.filter((m) => m.id !== sel.id) } : {}),
    ...(p.measures ? { measures: p.measures.filter((m) => m.id !== sel.id) } : {}),
  }))
  select(null)
}

export function groupPicked() {
  const { project, selection, update } = state(), ids = pickedIds(selection)
  if (project && ids.length > 1 && !isGroup(project.furniture, ids)) update((p) => setGroup(p, ids, uid('group')))
}

export function ungroupPicked() {
  const { project, selection, update } = state(), ids = pickedIds(selection)
  if (project?.furniture.some((f) => ids.includes(f.id) && f.group)) update((p) => setGroup(p, ids, undefined))
}

// ---------- a whole room ----------
function putRoom(part: RoomPart, by: Vec2) {
  state().update((p) => placeRoom(p, part, by))
  state().select({ type: 'room', id: part.room.id })
  useStore.setState((s) => ({ planMoved: s.planMoved + 1, tool: 'select', panel: 'rooms' }))
}

/** Copies a room with its walls, doors, windows and furniture, and puts the copy next to the home. */
export function duplicateRoom(roomId: string) {
  const { project, notify } = state(), room = project?.rooms.find((r) => r.id === roomId)
  if (!project || !room) return
  const part = copyRoom(project, { ...room, name: `${room.name} copy` })
  putRoom(part, besideHome(project, part))
  notify('The copy is next to your home. Drag its round handle to put it in place.')
}

// ---------- copy and paste ----------
let clipboard: { home: string; floor: string; items?: FurnitureItem[]; room?: RoomPart } | null = null

/** Remembers what is picked. False when there is nothing to copy. */
export function copyPicked(): boolean {
  const { project, selection } = state(), items = picked()
  const room = selection?.type === 'room' ? project?.rooms.find((r) => r.id === selection.id) : undefined
  if (!project || !(items.length || room)) return false
  const from = { home: project.id, floor: openFloorId(project) }
  clipboard = room ? { ...from, room: copyRoom(project, room) } : { ...from, items }
  return true
}

/** Pastes next to the original, or in the same spot on another floor. In another home, pieces land at `at`. */
export function paste(at: Vec2): boolean {
  const { project } = state()
  if (!project || !clipboard) return false
  const { home, floor, items, room } = clipboard
  if (room) {
    // A copy of the copy, so it can be pasted again.
    const part = copyRoom({ ...project, ...room, rooms: [room.room] }, room.room)
    putRoom(part, home === project.id && !roomThere(project, part.room) ? [0, 0] : besideHome(project, part))
  } else if (items) {
    const mid = middle(items)
    add(copyItems(items, home !== project.id ? [at[0] - mid[0], at[1] - mid[1]] : floor === openFloorId(project) ? copySpot(project, items) : [0, 0]))
  }
  return true
}

/** Where a new piece lands: the selected room, else the middle of the plan. */
export function dropPoint(p: Project, roomId?: string): Vec2 {
  const room = p.rooms.find((r) => r.id === roomId)
  if (room) return labelPoint(room.polygon)
  const pts: Vec2[] = [...p.walls.flatMap((w) => [w.a, w.b]), ...p.rooms.flatMap((r) => r.polygon)]
  if (!pts.length) return [0, 0]
  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1])
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]
}

/** Where a new garden piece lands: the picked room, else a garden with space, else next to the home. Never on another piece. */
export function gardenPoint(p: Project, { w, d }: { w: number; d: number }, roomId?: string): Vec2 {
  const free = ([x, y]: Vec2) => !p.furniture.some((f) => convexOverlap(footprint({ x, y, w, d, rotation: 0 }), footprint(f), 0.02)), picked = p.rooms.find((r) => r.id === roomId)
  for (const r of picked ? [picked] : p.rooms.filter((q) => q.polygon.length > 2 && isOutdoor(q))) {
    const [cx, cy] = labelPoint(r.polygon)
    // Rings around the middle.
    for (let ring = 0; ring < 14; ring++) for (let i = 0; i < Math.max(1, ring * 8); i++) {
      const t = (i / Math.max(1, ring * 8)) * Math.PI * 2, at: Vec2 = [Math.round((cx + Math.cos(t) * ring * 0.5) * 100) / 100, Math.round((cy + Math.sin(t) * ring * 0.5) * 100) / 100]
      if (footprint({ x: at[0], y: at[1], w, d, rotation: 0 }).every((q) => pointInPolygon(q, r.polygon)) && free(at)) return at
    }
    if (picked) return [cx, cy]
  }
  const pts: Vec2[] = [...p.walls.flatMap((q) => [q.a, q.b]), ...p.rooms.flatMap((r) => r.polygon)]
  if (!pts.length) return [0, 0]
  const x = Math.max(...pts.map((q) => q[0])) + 0.8 + w / 2, top = Math.min(...pts.map((q) => q[1])) + d / 2
  for (let i = 0; i < 60; i++) { const at: Vec2 = [Math.round((x + Math.floor(i / 20) * 3) * 100) / 100, Math.round((top + (i % 20) * 0.5) * 100) / 100]; if (free(at)) return at }
  return [x, top]
}

/** The keys that work on what is picked, on the plan and in 3D. `middle` is where a paste goes. */
export function editKeys(e: KeyboardEvent, middle: Vec2) {
  const st = state(), key = e.key.toLowerCase(), done = (did: void | boolean) => { if (did !== false) e.preventDefault() }
  if (e.metaKey || e.ctrlKey) {
    if (key === 'z') done(e.shiftKey ? st.redo() : st.undo())
    else if (key === 'c' && !getSelection()?.toString()) done(copyPicked())
    else if (key === 'v') done(paste(middle))
    else if (key === 'd') done(duplicatePicked())
    else if (key === 'a') done(pickAll())
    else if (key === 'g') done(e.shiftKey ? ungroupPicked() : groupPicked())
    return
  }
  const sel = st.selection
  if (!sel || !st.project) return
  if (e.key === 'Delete' || e.key === 'Backspace') { done(deleteSelected()); return }
  if (sel.type !== 'furniture' && sel.type !== 'pieces') return
  if (key === 'r') turnPicked(e.shiftKey ? 15 : 90)
  if (e.key.startsWith('Arrow')) {
    const k = e.shiftKey ? 0.1 : 0.01
    done(nudgePicked({ ArrowLeft: [-k, 0], ArrowRight: [k, 0], ArrowUp: [0, -k], ArrowDown: [0, k] }[e.key] as Vec2))
  }
}
