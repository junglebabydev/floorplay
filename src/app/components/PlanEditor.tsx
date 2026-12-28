import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ROUND_KINDS } from '../../core/catalog'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, MapPin, Maximize, Minus, Move, Plus, RulerDimensionLine, SquareDashedMousePointer, X } from 'lucide-react'
import { dist, findClashes, foldingPanels, footprint, labelPoint, lerp, openingSpan, projectOnSegment, roomAreaText, snapOrtho, wallDir, wallFootprint, wallLength, wallNormal } from '../../core/geometry'
import { floorName, lineUp, neighbours, openFloorId, shiftFloor, withAllStairs, borrowedStairs, editStair } from '../../core/floors'
import { parseLength, rescaleProject, scaleIsGuess } from '../../core/ops'
import { endGap, moveSide, runWidths, sideLine, stairArrow, stairLabel, stairLabelPoint, stairOutline, stairSides, stairSteps, validStairPath, wallGap, type StairSide } from '../../core/stairs'
import { FLOOR_FINISHES } from '../../core/catalog'
import { clearances, gapText, type Gap } from '../../core/clearance'
import { CORNERS, EDGES, handleAt, handleCursor, fromCm, resizeItem, toCm, type Handle } from '../../core/resize'
import { inBox, moveItems, snapMove, type Snap } from '../../core/move'
import { labelSize, pinch, zoomAt, type PlanView } from '../../core/planview'
import { MARK_COLOR, MARK_KINDS, markSymbol, snapMark, wrapText } from '../../core/marks'
import { liftRoom, placeRoom, snapRoom, type RoomPart } from '../../core/moveroom'
import { bendWall, curveLength, hangAt, keepRound, pickedWall, wallMiddle, wholeWall } from '../../core/curve'
import { insideLength, planSizes, sizeText, snapTape, textTurn } from '../../core/measure'
import { drawnAsSymbol, fixtureSymbol, planOutline, isFixture, isHung } from '../../core/fixtures'
import { DEFAULT_WALL_THICKNESS, uid, type FurnitureItem, type Opening, type Project, type Stair, type Vec2, type Wall } from '../../core/types'
import { onTouch } from '../device'
import { editKeys, pickedIds, pickPiece } from '../arrange'
import { useStore } from '../store'
import { PiecesActions } from './PiecesActions'
import { WallLength } from './WallLength'
import { Mark } from './Mark'

type Drag =
  /** With a finger, `tap` is what happens if it goes up again without moving. */
  | { kind: 'pan'; sx: number; sy: number; ox: number; oy: number; tap?: () => void; moved?: boolean }
  /** Two fingers, from where they and the plan were. */
  | { kind: 'pinch'; view: PlanView; from: [Vec2, Vec2]; ids: [number, number] }
  /** A finger that looks for the right spot. The point is placed when it goes up. */
  | { kind: 'aim' }
  | { kind: 'floor'; start: Vec2; done: Vec2; key: string }
  /** `was` is the floor and `items` the pieces as they were at the start. `more` adds the piece to the picked ones if it is only clicked. */
  | { kind: 'item'; id: string; start: Vec2; was: Project; items: FurnitureItem[]; moved: boolean; more: boolean; key: string }
  | { kind: 'box'; start: Vec2; base: string[]; moved: boolean }
  | { kind: 'room'; start: Vec2; rest: Project; part: RoomPart; by: Vec2 }
  | { kind: 'rotate'; id: string }
  | { kind: 'resize'; item: FurnitureItem; handle: Handle; start: Vec2; gaps: Gap[]; key: string }
  | { kind: 'end'; wallId: string; end: 'a' | 'b'; origin: Vec2; movers: { id: string; end: 'a' | 'b' }[] }
  /** Bending a wall: `was` is the home before, `a` and `b` its ends. */
  | { kind: 'bend'; id: string; was: Project; a: Vec2; b: Vec2; key: string }
  | { kind: 'opening'; id: string; wallId: string }
  | { kind: 'stair'; id: string; start: Vec2; path: Vec2[] }
  | { kind: 'stair-point'; id: string; i: number }
  /** One side of one run. `gap` is the space to the wall at the start. */
  | { kind: 'stair-side'; id: string; at: StairSide; was: Project; start: Vec2; out: Vec2; gap: number; key: string }
  | { kind: 'mark'; id: string; start: Vec2; at: Vec2 }
  | { kind: 'tape'; id: string; end: 'a' | 'b' }
  | null

const ACCENT = '#2f6f5e'
const OTHER = '#2f6fb0'
const MEASURE = '#1f4e8c'
const GUIDE = '#d6336c'
const TAPE = '#b4540a'
const DEFAULT_STAIR_WIDTH = 0.9
const sideButton = (on: boolean) => `flex items-center gap-1.5 rounded-xl border border-black/10 p-2 text-sm font-medium shadow ${on ? 'bg-[#2f6f5e] text-white' : 'bg-white hover:bg-[#f1f0ec]'}`
const pts = (poly: Vec2[]) => poly.map((p) => `${p[0]},${p[1]}`).join(' ')

function bounds(p: Project): [number, number, number, number] | null {
  const xs: number[] = [], ys: number[] = []
  p.walls.forEach((w) => { xs.push(w.a[0], w.b[0]); ys.push(w.a[1], w.b[1]) })
  p.rooms.forEach((r) => r.polygon.forEach(([x, y]) => { xs.push(x); ys.push(y) }))
  if (!xs.length && p.image) { xs.push(p.image.x, p.image.x + p.image.width * p.image.scale); ys.push(p.image.y, p.image.y + p.image.height * p.image.scale) }
  if (!xs.length && p.otherFloors?.length) { const { below, above } = neighbours(p); (below ?? above)?.walls.forEach((w) => { xs.push(w.a[0], w.b[0]); ys.push(w.a[1], w.b[1]) }) }
  if (!xs.length) return null
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

/** A round handle to drag. For a finger, more than you see can be grabbed. */
function Grip({ at: [x, y], lw, touch, solid, onDown, testId }: { at: Vec2; lw: number; touch: boolean; solid?: boolean; onDown: (e: React.PointerEvent) => void; testId?: string }) {
  return (
    <g data-grab style={{ cursor: 'grab' }} onPointerDown={onDown} data-testid={testId}>
      {touch && <circle cx={x} cy={y} r={22 * lw} fill="transparent" />}
      <circle cx={x} cy={y} r={(touch ? 9 : 7) * lw} fill={solid ? ACCENT : '#fff'} stroke={solid ? '#fff' : ACCENT} strokeWidth={2 * lw} />
    </g>
  )
}

/** One piece on the plan. It is drawn again only when it changes. */
const Piece = memo(function Piece({ f, lw, clash, isSel, showLabels, movable, act }: { f: FurnitureItem; lw: number; clash: boolean; isSel: boolean; showLabels: boolean; movable: boolean; act: React.RefObject<{ onItemDown: (e: React.PointerEvent, f: FurnitureItem) => void }> }) {
  const fp = footprint(f)
  const front = [fp[3], fp[2]]
  return (
    <g data-grab data-item={f.id} onPointerDown={(e) => act.current.onItemDown(e, f)} style={{ cursor: movable ? 'move' : undefined }} opacity={f.elevation ? 0.75 : 1}>
      <polygon points={pts(planOutline(f))} fill={f.color} fillOpacity={isHung(f.kind) ? 0.15 : f.kind === 'rug' ? 0.45 : 0.85} stroke={clash ? '#d23c3c' : isSel ? ACCENT : '#3a3631'} strokeWidth={(clash || isSel ? 2.5 : 1) * lw} strokeDasharray={clash || isHung(f.kind) ? `${5 * lw} ${3 * lw}` : undefined} />
      {!ROUND_KINDS.includes(f.kind) && <line x1={front[0][0]} y1={front[0][1]} x2={front[1][0]} y2={front[1][1]} stroke={clash ? '#d23c3c' : '#3a3631'} strokeWidth={2.5 * lw} />}
      {fixtureSymbol(f).map((s, i) => <path key={i} d={`M${s.pts.map((q) => q.join(' ')).join('L')}${s.closed ? 'Z' : ''}`} fill="none" stroke="#3a3631" strokeWidth={lw} pointerEvents="none" />)}
      {showLabels && Math.min(f.w, f.d) / lw > 26 && f.kind !== 'rug' && !drawnAsSymbol(f.kind) && (
        <text x={f.x} y={f.y} fontSize={Math.min(12 * lw, Math.min(f.w, f.d) * 0.28, isFixture(f.kind) ? (f.w * 1.6) / f.name.length : 12 * lw)} textAnchor="middle" dy="0.35em" fill="#1f1d1a" pointerEvents="none" style={{ paintOrder: 'stroke', stroke: '#ffffffcc', strokeWidth: 3 * lw }}>{f.name.length > 18 ? `${f.name.slice(0, 17)}…` : f.name}</text>
      )}
    </g>
  )
})

export function PlanEditor() {
  const project = useStore((s) => s.project)!
  const { selection, tool, showOtherFloor, showFurniture, showImage, showLabels, showSizes, showMarks, markKind, toggle, update, select, setTool, notify } = useStore()
  const svgRef = useRef<SVGSVGElement>(null)
  // Zero until measured, so the plan is fitted to the real space and not to a guess.
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [cam, setCam] = useState<PlanView>({ s: 40, ox: 40, oy: 40 })
  const [drag, setDrag] = useState<Drag>(null)
  const [cursor, setCursor] = useState<Vec2 | null>(null)
  /** Whether Shift was down when the pointer last moved. */
  const [shift, setShift] = useState(false)
  const [draft, setDraft] = useState<Vec2[]>([])
  const [scaleLine, setScaleLine] = useState<[Vec2, Vec2 | null] | null>(null)
  const [scaleInput, setScaleInput] = useState('')
  /** The first end of a tape measure, while the second is being chosen. */
  const [tape, setTape] = useState<Vec2 | null>(null)
  /** The length typed for the wall being drawn, in centimetres. */
  const [typed, setTyped] = useState('')
  /** Picking several pieces by tapping them, for people without a Shift key. */
  const [several, setSeveral] = useState(false)
  /** The lines that show what a dragged piece meets or lines up with. */
  const [guides, setGuides] = useState<Snap['guides']>([])
  /** The fingers on the plan, in screen pixels. */
  const fingers = useRef(new Map<number, Vec2>())
  const fittedFor = useRef<string | null>(null)

  const floorId = openFloorId(project)
  const other = useMemo(() => { const { below, above } = neighbours(project); return below ?? above }, [project.floor, project.otherFloors]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Stairs drawn on the floor next to this one, which come out here. */
  const borrowed = useMemo(() => borrowedStairs(project), [project.walls, project.stairs, project.floor, project.otherFloors]) // eslint-disable-line react-hooks/exhaustive-deps
  const clashes = useMemo(() => findClashes(withAllStairs(project)), [project.walls, project.openings, project.stairs, project.furniture, project.floor, project.otherFloors])
  const clashIds = useMemo(() => new Set(clashes.flatMap((c) => (c.kind === 'furniture' ? [c.a, c.b] : [c.item]))), [clashes])

  // A line started with one tool must not carry on in another.
  useEffect(() => { setDraft([]); setSeveral(false); setTape(null); setTyped('') }, [tool, floorId])
  useEffect(() => { setScaleLine(null); setScaleInput('') }, [floorId])

  // Track the editor's size.
  useEffect(() => {
    const el = svgRef.current?.parentElement
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    setSize({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [])

  const fit = useCallback(() => {
    const b = bounds(project)
    if (!b) { setCam({ s: 40, ox: size.w / 2, oy: size.h / 2 }); return }
    const [x0, y0, x1, y1] = b
    const pad = 48
    const s = Math.max(5, Math.min((size.w - pad * 2) / Math.max(x1 - x0, 1), (size.h - pad * 2) / Math.max(y1 - y0, 1)))
    setCam({ s, ox: (size.w - (x1 - x0) * s) / 2 - x0 * s, oy: (size.h - (y1 - y0) * s) / 2 - y0 * s })
  }, [project, size])

  // Fit once per project, and again when a first plan image or trace arrives.
  useEffect(() => {
    const key = `${project.id}|${project.walls.length > 0}|${Boolean(project.image)}`
    if (fittedFor.current !== key && size.w > 50) {
      // The first wall drawn by hand over a picture must not zoom the picture away.
      const drawing = fittedFor.current?.startsWith(`${project.id}|`) && project.image && project.walls.length === 1
      fittedFor.current = key
      if (!drawing) fit()
    }
  }, [project.id, project.walls.length, project.image, size, fit])

  const planMoved = useStore((s) => s.planMoved)
  useEffect(() => { if (planMoved) fit() }, [planMoved]) // eslint-disable-line react-hooks/exhaustive-deps

  const onScreen = (e: { clientX: number; clientY: number }): Vec2 => { const r = svgRef.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] }
  const toPlan = (e: { clientX: number; clientY: number }): Vec2 => {
    const r = svgRef.current!.getBoundingClientRect()
    return [(e.clientX - r.left - cam.ox) / cam.s, (e.clientY - r.top - cam.oy) / cam.s]
  }
  const touch = onTouch()
  const snapTol = (touch ? 20 : 12) / cam.s
  /** How close a dragged piece or room comes before it snaps: a few pixels, but never far in the home. */
  const pull = Math.max(0.03, Math.min(0.1, 10 / cam.s))
  /** A click with a slightly unsteady hand is not a drag. */
  /** Markers go to a wall this close. */
  const markTol = Math.max(0.15, Math.min(0.5, (touch ? 28 : 18) / cam.s))
  const still = (a: Vec2, b: Vec2) => dist(a, b) * cam.s < (touch ? 8 : 4)

  /** Snap a point to wall ends, then square it to the previous point unless Shift is held. */
  const snapPoint = (p: Vec2, from: Vec2 | null, free: boolean): Vec2 => {
    let best: Vec2 | null = null, bd = snapTol
    for (const w of project.walls) for (const e of [w.a, w.b]) { const d = dist(p, e); if (d < bd) { bd = d; best = e } }
    if (best) return [...best] as Vec2
    return squarePoint(p, from, free)
  }

  const squarePoint = (p: Vec2, from: Vec2 | null, free: boolean): Vec2 => {
    const q = from && !free ? snapOrtho(from, p, 8) : p
    return [Math.round(q[0] * 100) / 100, Math.round(q[1] * 100) / 100]
  }

  const picked = useMemo(() => pickedIds(selection), [selection])
  const wallById = useMemo(() => new Map(project.walls.map((w) => [w.id, w])), [project.walls])

  // ---------- pointer handling ----------
  const onWheel = (e: React.WheelEvent) => {
    const r = svgRef.current!.getBoundingClientRect()
    setCam((c) => zoomAt(c, [e.clientX - r.left, e.clientY - r.top], Math.exp(-e.deltaY * 0.0015)))
  }

  const finishDraft = () => {
    setTyped('')
    if (tool === 'room' && draft.length >= 3) {
      const id = uid('room')
      update((p) => ({ ...p, rooms: [...p.rooms, { id, name: `Room ${p.rooms.length + 1}`, polygon: draft, floor: 'plain', floorColor: FLOOR_FINISHES.plain.color }] }))
      select({ type: 'room', id })
      useStore.getState().setPanel('rooms')
    }
    if (tool === 'stairs' && draft.length >= 2) {
      if (!validStairPath(draft)) { notify('Those stairs are too short, or turn back too sharply. Click the middle of each corner.', 'error'); setDraft([]); return }
      const id = uid('stair')
      update((p) => ({ ...p, stairs: [...(p.stairs ?? []), { id, path: draft, width: DEFAULT_STAIR_WIDTH, direction: 'up' }] }))
      setTool('select')
      select({ type: 'stair', id })
      useStore.getState().setPanel('plan')
    }
    setDraft([])
  }

  /** Moves the plan with the pointer. A finger that does not move does `tap` instead, so moving the plan never changes the home. */
  const startPan = (e: React.PointerEvent, tap?: () => void) => {
    setDrag({ kind: 'pan', sx: e.clientX, sy: e.clientY, ox: cam.ox, oy: cam.oy, tap })
    svgRef.current!.setPointerCapture(e.pointerId)
  }
  const byFinger = (e: React.PointerEvent) => e.pointerType === 'touch'

  const onBackgroundDown = (e: React.PointerEvent) => {
    const p = toPlan(e)
    if (tool === 'move' && e.button === 0) {
      setDrag({ kind: 'floor', start: p, done: [0, 0], key: `floor:${Date.now()}` })
      svgRef.current!.setPointerCapture(e.pointerId)
      return
    }
    if (e.button === 1 || e.button === 2 || tool === 'select' || tool === 'door' || tool === 'window') {
      const clear = tool === 'select' && e.button === 0
      if (clear && !byFinger(e)) select(null)
      startPan(e, clear && byFinger(e) ? () => select(null) : undefined)
      return
    }
    placePoint(p, e.shiftKey)
  }

  /** The next point of what is being drawn or measured. */
  const placePoint = (p: Vec2, free: boolean) => {
    if (tool === 'wall') {
      const q = snapPoint(p, draft[draft.length - 1] ?? null, free)
      if (draft.length && dist(q, draft[draft.length - 1]) < 0.05) { setDraft([]); return }
      if (draft.length) {
        const a = draft[draft.length - 1]
        update((pr) => ({ ...pr, walls: [...pr.walls, { id: uid('wall'), a, b: q, thickness: DEFAULT_WALL_THICKNESS, height: pr.ceilingHeight }] }))
      }
      setDraft([...(draft.length ? [draft[draft.length - 1]] : []), q])
    } else if (tool === 'room') {
      const q = snapPoint(p, draft[draft.length - 1] ?? null, free)
      if (draft.length >= 3 && dist(q, draft[0]) < snapTol * 1.5) { finishDraft(); return }
      setDraft([...draft, q])
    } else if (tool === 'stairs') {
      // The middle of the steps never meets a wall end, so only square it.
      const q = squarePoint(p, draft[draft.length - 1] ?? null, free)
      if (!draft.length || dist(q, draft[draft.length - 1]) >= 0.05) setDraft([...draft, q])
    } else if (tool === 'mark') {
      const { height } = MARK_KINDS[markKind], id = uid('mark')
      const at = free ? p : snapMark(project, markKind, p, markTol)
      update((pr) => ({ ...pr, marks: [...(pr.marks ?? []), { id, kind: markKind, at, ...(height != null ? { height } : {}) }] }))
      if (!showMarks) toggle('showMarks')
      // A note is nothing without its words. The others often come in numbers, so the tool stays.
      if (markKind === 'note') { setTool('select'); select({ type: 'mark', id }) }
    } else if (tool === 'measure') {
      const q = snapTape(project, p, tape, snapTol, free)
      if (!tape) { setTape(q); return }
      if (dist(q, tape) < 0.02) return
      update((pr) => ({ ...pr, measures: [...(pr.measures ?? []), { id: uid('tape'), a: tape, b: q }] }))
      setTape(null)
    } else if (tool === 'scale') {
      // First click starts the line, second click ends it; a third click starts over.
      const q = snapPoint(p, null, true)
      if (!scaleLine || scaleLine[1]) { setScaleLine([q, null]); setScaleInput('') }
      else if (dist(q, scaleLine[0]) > 0.05) setScaleLine([scaleLine[0], q])
    }
  }

  /** Ends the wall being drawn at the typed inside length, in the direction of the pointer or the arrow that was pressed. The walls at both ends take up the rest. */
  const drawTyped = (way?: Vec2) => {
    const a = draft[draft.length - 1], metres = fromCm(typed), aim = way && a ? ([a[0] + way[0], a[1] + way[1]] as Vec2) : cursor
    if (!a || !aim || metres == null) return
    const to = snapOrtho(a, aim, 8), far = dist(a, to)
    if (far < 0.05) { notify('Point the way the wall should go, then press Enter.'); return }
    const k = (metres + DEFAULT_WALL_THICKNESS) / far
    const b: Vec2 = [Math.round((a[0] + (to[0] - a[0]) * k) * 1000) / 1000, Math.round((a[1] + (to[1] - a[1]) * k) * 1000) / 1000]
    update((pr) => ({ ...pr, walls: [...pr.walls, { id: uid('wall'), a, b, thickness: DEFAULT_WALL_THICKNESS, height: pr.ceilingHeight }] }))
    setDraft([a, b])
    setTyped('')
  }

  /** Puts a door or window on a wall, at the point nearest to p. */
  const placeOpening = (w: Wall, p: Vec2) => {
    const pr = projectOnSegment(p, w.a, w.b)
    const o: Opening = tool === 'door'
      ? { id: uid('open'), wallId: w.id, kind: 'door', t: pr.t, width: Math.min(0.9, wallLength(w) - 0.1), height: 2.1, sill: 0 }
      : { id: uid('open'), wallId: w.id, kind: 'window', t: pr.t, width: Math.min(1.2, wallLength(w) - 0.1), height: 1.3, sill: 0.9 }
    update((pr) => (w.curve ? hangAt(pr, { ...o, width: tool === 'door' ? 0.9 : 1.2 }, p) : { ...pr, openings: [...pr.openings, o] }))
    select({ type: 'opening', id: o.id })
  }
  /** The wall a finger means, which hides it: the nearest one within reach. */
  const wallNear = (p: Vec2): Wall | undefined => {
    const [best] = project.walls.map((w) => ({ w, d: projectOnSegment(p, w.a, w.b).distance - w.thickness / 2 })).sort((a, b) => a.d - b.d)
    return best && best.d * cam.s < 28 ? best.w : undefined
  }

  const onWallDown = (e: React.PointerEvent, w: Wall) => {
    e.stopPropagation()
    if (tool === 'door' || tool === 'window') { placeOpening(w, toPlan(e)); return }
    if (tool !== 'select') { onBackgroundDown(e); return }
    if (byFinger(e)) { startPan(e, () => select({ type: 'wall', id: pickedWall(project.walls, w) })); return }
    select({ type: 'wall', id: pickedWall(project.walls, w) })
  }

  const onRoomDown = (e: React.PointerEvent, id: string) => {
    if (tool !== 'select' || e.button !== 0) return
    e.stopPropagation()
    const pick = () => select({ type: 'room', id })
    if (byFinger(e)) startPan(e, pick)
    else { pick(); startPan(e) }
  }

  const onOpeningDown = (e: React.PointerEvent, o: Opening) => {
    if (tool !== 'select') return
    e.stopPropagation()
    const pick = () => select({ type: 'opening', id: o.id })
    if (byFinger(e) && !(selection?.type === 'opening' && selection.id === o.id)) { startPan(e, pick); return }
    pick()
    setDrag({ kind: 'opening', id: o.id, wallId: o.wallId })
    svgRef.current!.setPointerCapture(e.pointerId)
  }

  const onItemDown = (e: React.PointerEvent, it: FurnitureItem) => {
    if (tool !== 'select') return
    e.stopPropagation()
    if (e.button !== 0) { onBackgroundDown(e); return }
    const more = several || e.shiftKey || e.ctrlKey || e.metaKey
    // A finger first picks a piece and then moves it. Otherwise moving the plan would drag the furniture along.
    if (byFinger(e) && !more && !picked.includes(it.id)) { startPan(e, () => pickPiece(it.id)); return }
    if (!more && !picked.includes(it.id)) pickPiece(it.id)
    setDrag({ kind: 'item', id: it.id, start: toPlan(e), was: project, items: [], moved: false, more, key: `move:${it.id}:${Date.now()}` })
    svgRef.current!.setPointerCapture(e.pointerId)
  }

  /** Shift and drag, or drag in "Select several", draws a box around pieces wherever it starts, except on a piece or a handle. */
  const onDownFirst = (e: React.PointerEvent) => {
    if (byFinger(e)) {
      if (e.isPrimary) fingers.current.clear()
      fingers.current.set(e.pointerId, onScreen(e))
      svgRef.current!.setPointerCapture(e.pointerId)
      if (fingers.current.size > 1) {
        e.stopPropagation()
        const [one, two] = [...fingers.current]
        if (fingers.current.size === 2) { setCursor(null); setGuides([]); setDrag({ kind: 'pinch', view: cam, from: [one[1], two[1]], ids: [one[0], two[0]] }) }
        return
      }
      // A second finger may still come, so a point is placed when the finger goes up.
      if (tool !== 'select' && tool !== 'move') { e.stopPropagation(); setCursor(toPlan(e)); setDrag({ kind: 'aim' }); return }
    }
    if (tool !== 'select' || e.button !== 0 || !showFurniture || !(several || e.shiftKey) || (e.target as Element).closest('[data-grab]')) return
    e.stopPropagation()
    setDrag({ kind: 'box', start: toPlan(e), base: e.shiftKey ? picked : [], moved: false })
    svgRef.current!.setPointerCapture(e.pointerId)
  }

  const onDoubleClick = (e: React.MouseEvent) => {
    // The plan holds on to the pointer while it is down, so it gets this instead of the piece.
    const id = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-item]')?.getAttribute('data-item')
    if (tool === 'select' && id && !several && !e.shiftKey) select({ type: 'furniture', id })
    else finishDraft()
  }

  const onEndDown = (e: React.PointerEvent, w: Wall, end: 'a' | 'b') => {
    e.stopPropagation()
    const origin = w[end]
    const movers = project.walls.flatMap((x) => (['a', 'b'] as const).filter((k) => dist(x[k], origin) < 0.002).map((k) => ({ id: x.id, end: k })))
    setDrag({ kind: 'end', wallId: w.id, end, origin, movers })
    svgRef.current!.setPointerCapture(e.pointerId)
  }

  const setStairPath = (id: string, path: Vec2[], key: string) => update((pr) => editStair(pr, id, (s) => ({ ...s, path })), key)

  const onMove = (e: React.PointerEvent) => {
    if (fingers.current.has(e.pointerId)) fingers.current.set(e.pointerId, onScreen(e))
    if (drag?.kind === 'pinch') {
      const [a, b] = drag.ids.map((id) => fingers.current.get(id))
      if (a && b) setCam(pinch(drag.view, drag.from, [a, b]))
      return
    }
    const p = toPlan(e)
    setCursor(p)
    setShift(e.shiftKey)
    if (!drag) return
    if (drag.kind === 'pan') {
      if (drag.tap && !drag.moved) {
        if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 8) return
        setDrag({ ...drag, moved: true })
      }
      setCam((c) => ({ ...c, ox: drag.ox + e.clientX - drag.sx, oy: drag.oy + e.clientY - drag.sy }))
    } else if (drag.kind === 'floor') {
      const goal: Vec2 = [Math.round((p[0] - drag.start[0]) * 100) / 100, Math.round((p[1] - drag.start[1]) * 100) / 100]
      const by: Vec2 = [goal[0] - drag.done[0], goal[1] - drag.done[1]]
      if (by[0] || by[1]) { update((pr) => shiftFloor(pr, by), drag.key); setDrag({ ...drag, done: goal }) }
    } else if (drag.kind === 'item') {
      let { items } = drag
      if (!drag.moved) {
        if (still(p, drag.start)) return
        // Dragging a piece that is not picked yet picks it.
        if (!picked.includes(drag.id)) pickPiece(drag.id)
        const ids = pickedIds(useStore.getState().selection)
        // The piece under the pointer comes first: the others keep their place next to it.
        items = drag.was.furniture.filter((f) => ids.includes(f.id)).sort((a, b) => Number(b.id === drag.id) - Number(a.id === drag.id))
        setDrag({ ...drag, items, moved: true })
      }
      const [lead] = items
      if (!lead) return
      const to = (k: 0 | 1, from: number) => Math.round((from + p[k] - drag.start[k]) * 100) / 100 - from
      const by: Vec2 = [to(0, lead.x), to(1, lead.y)]
      const snap = e.shiftKey ? { by, guides: [] } : snapMove(drag.was, items, by, pull)
      setGuides(snap.guides)
      update((pr) => moveItems(pr, items, snap.by), drag.key)
    } else if (drag.kind === 'box') {
      if (!drag.moved && still(p, drag.start)) return
      if (!drag.moved) setDrag({ ...drag, moved: true })
      select({ type: 'pieces', ids: [...new Set([...drag.base, ...inBox(project.furniture, drag.start, p)])] })
    } else if (drag.kind === 'room') {
      if (still(p, drag.start) && !drag.by[0] && !drag.by[1]) return
      const by: Vec2 = [Math.round((p[0] - drag.start[0]) * 100) / 100, Math.round((p[1] - drag.start[1]) * 100) / 100]
      const snap = e.shiftKey ? { by, guides: [] } : snapRoom(drag.rest, drag.part, by, Math.max(pull, 0.1))
      setGuides(snap.guides)
      setDrag({ ...drag, by: snap.by })
    } else if (drag.kind === 'rotate') {
      const it = project.furniture.find((f) => f.id === drag.id)
      if (!it) return
      let deg = (Math.atan2(-(p[0] - it.x), p[1] - it.y) * 180) / Math.PI
      if (!e.shiftKey) deg = Math.round(deg / 15) * 15
      deg = ((deg % 360) + 360) % 360
      update((pr) => ({ ...pr, furniture: pr.furniture.map((f) => (f.id === drag.id ? { ...f, rotation: deg } : f)) }), `rot:${drag.id}`)
    } else if (drag.kind === 'resize') {
      const box = resizeItem(drag.item, drag.handle, drag.start, p, e.shiftKey ? [] : drag.gaps)
      const now = project.furniture.find((f) => f.id === drag.item.id)
      if (now && (now.w !== box.w || now.d !== box.d)) update((pr) => ({ ...pr, furniture: pr.furniture.map((f) => (f.id === drag.item.id ? { ...f, ...box, sizeSource: 'manual' } : f)) }), drag.key)
    } else if (drag.kind === 'end') {
      const w = wallById.get(drag.wallId)!
      const own = wholeWall(project.walls, w.id), other = drag.end === 'a' ? own[own.length - 1].b : own[0].a
      let q: Vec2 | null = null, bd = snapTol
      for (const x of project.walls) for (const k of ['a', 'b'] as const) {
        if (drag.movers.some((m) => m.id === x.id && m.end === k) || (own.length > 1 && own.includes(x))) continue
        const d = dist(p, x[k]); if (d < bd) { bd = d; q = x[k] }
      }
      const np: Vec2 = q ? [...q] as Vec2 : e.shiftKey ? [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100] : snapOrtho(other, [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100], 8)
      update((pr) => keepRound(pr, { ...pr, walls: pr.walls.map((x) => { const m = drag.movers.filter((mm) => mm.id === x.id); return m.length ? { ...x, ...Object.fromEntries(m.map((mm) => [mm.end, np])) } : x }) }), `end:${drag.wallId}:${drag.end}`)
    } else if (drag.kind === 'bend') {
      const { a, b } = drag, long = dist(a, b), n: Vec2 = [(b[1] - a[1]) / long, -(b[0] - a[0]) / long]
      const out = (p[0] - (a[0] + b[0]) / 2) * n[0] + (p[1] - (a[1] + b[1]) / 2) * n[1]
      // Close to straight is straight, and close to half a circle is half a circle.
      const bow = Math.abs(out) < Math.max(pull, long * 0.01) ? 0 : !e.shiftKey && Math.abs(Math.abs(out) - long / 2) < pull ? (Math.sign(out) * long) / 2 : Math.round(out * 100) / 100
      update(() => bendWall(drag.was, drag.id, bow), drag.key)
    } else if (drag.kind === 'opening') {
      const w = wallById.get(drag.wallId)
      if (!w) return
      const t = projectOnSegment(p, w.a, w.b).t
      if (w.curve) update((pr) => { const o = pr.openings.find((x) => x.id === drag.id); return o ? hangAt(pr, o, p) : pr }, `open:${drag.id}`)
      else update((pr) => ({ ...pr, openings: pr.openings.map((o) => (o.id === drag.id ? { ...o, t } : o)) }), `open:${drag.id}`)
    } else if (drag.kind === 'stair') {
      const dx = Math.round((p[0] - drag.start[0]) * 100) / 100, dy = Math.round((p[1] - drag.start[1]) * 100) / 100
      if (dx || dy) setStairPath(drag.id, drag.path.map(([x, y]) => [x + dx, y + dy]), `stair:${drag.id}`)
    } else if (drag.kind === 'mark') {
      if (still(p, drag.start) && project.marks?.find((m) => m.id === drag.id)?.at === drag.at) return
      const to: Vec2 = [drag.at[0] + p[0] - drag.start[0], drag.at[1] + p[1] - drag.start[1]]
      update((pr) => ({ ...pr, marks: pr.marks?.map((m) => (m.id === drag.id ? { ...m, at: e.shiftKey ? to : snapMark(pr, m.kind, to, markTol, m.id) } : m)) }), `mark:${drag.id}`)
    } else if (drag.kind === 'tape') {
      const m = project.measures?.find((x) => x.id === drag.id)
      if (!m) return
      const q = snapTape(project, p, m[drag.end === 'a' ? 'b' : 'a'], snapTol, e.shiftKey)
      update((pr) => ({ ...pr, measures: pr.measures?.map((x) => (x.id === drag.id ? { ...x, [drag.end]: q } : x)) }), `tape:${drag.id}:${drag.end}`)
    } else if (drag.kind === 'stair-point') {
      const stair = project.stairs?.find((s) => s.id === drag.id), path = stair?.path
      if (!stair || !path) return
      let q = p
      if (!e.shiftKey) for (const k of [drag.i - 1, drag.i + 1]) if (path[k]) q = squarePoint(q, path[k], false)
      const next = path.map((v, i) => (i === drag.i ? squarePoint(q, null, true) : v))
      // An end that comes close to a wall meets it.
      const end = drag.i === 0 ? 1 : drag.i === path.length - 1 ? drag.i - 1 : -1
      if (end >= 0 && !e.shiftKey && validStairPath(next)) {
        const gap = endGap(project.walls, { ...stair, path: next }, drag.i), l = dist(next[drag.i], next[end])
        if (Math.abs(gap) <= Math.min(0.1, snapTol)) next[drag.i] = [0, 1].map((k) => next[drag.i][k] + ((next[drag.i][k] - next[end][k]) / l) * gap) as Vec2
      }
      if (validStairPath(next)) setStairPath(drag.id, next, `stair:${drag.id}:${drag.i}`)
    } else if (drag.kind === 'stair-side') {
      const by = (p[0] - drag.start[0]) * drag.out[0] + (p[1] - drag.start[1]) * drag.out[1]
      const to = !e.shiftKey && Math.abs(by - drag.gap) <= Math.max(0.05, Math.min(0.1, snapTol)) ? drag.gap : Math.round(by * 100) / 100
      const s = drag.was.stairs?.find((x) => x.id === drag.id), moved = s && moveSide(s, drag.at, to)
      if (moved) update(() => editStair(drag.was, drag.id, () => moved), drag.key)
    }
  }

  const onStairDown = (e: React.PointerEvent, s: Stair) => {
    if (tool !== 'select' || e.button !== 0) return
    e.stopPropagation()
    if (byFinger(e) && selStair?.id !== s.id) { startPan(e, () => select({ type: 'stair', id: s.id })); return }
    select({ type: 'stair', id: s.id })
    setDrag({ kind: 'stair', id: s.id, start: toPlan(e), path: s.path })
    svgRef.current!.setPointerCapture(e.pointerId)
  }

  const onUp = (e: React.PointerEvent) => {
    fingers.current.delete(e.pointerId)
    // The finger that is left does nothing until it goes up too.
    if (drag?.kind === 'pinch') { if (!fingers.current.size) setDrag(null); return }
    if (drag?.kind === 'pan' && !drag.moved && e.type === 'pointerup') drag.tap?.()
    if (drag?.kind === 'aim' && e.type === 'pointerup') {
      const p = toPlan(e)
      if (tool === 'door' || tool === 'window') { const w = wallNear(p); if (w) placeOpening(w, p); else notify(`Tap on a wall to add a ${tool} there.`) } else placePoint(p, false)
    }
    if (drag?.kind === 'item' && !drag.moved && e.type === 'pointerup') pickPiece(drag.id, drag.more)
    if (drag?.kind === 'box' && !drag.moved && !e.shiftKey) select(null)
    if (drag?.kind === 'room' && (drag.by[0] || drag.by[1]) && e.type === 'pointerup') {
      const { id } = drag.part.room, { by } = drag
      update((pr) => { const room = pr.rooms.find((r) => r.id === id); if (!room) return pr; const { rest, part } = liftRoom(pr, room); return placeRoom(rest, part, by) })
    }
    setDrag(null)
    setGuides([])
  }

  // ---------- keyboard ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea,select')) return
      const st = useStore.getState()
      if (e.key === 'Escape') { if (tape) { setTape(null); return } setSeveral(false); setTyped(''); setDraft([]); setScaleLine(null); setScaleInput(''); if (st.tool !== 'select') setTool('select'); else select(null); return }
      if (st.tool === 'wall' && draft.length && /^[0-9]$/.test(e.key) && !e.metaKey && !e.ctrlKey) { e.preventDefault(); setTyped((t) => t + e.key); return }
      if (e.key === 'Enter') { if (st.tool === 'wall' && typed) drawTyped(); else finishDraft(); return }
      if (st.tool === 'move' && e.key.startsWith('Arrow')) {
        e.preventDefault()
        const k = e.shiftKey ? 0.1 : 0.01
        st.update((p) => shiftFloor(p, { ArrowLeft: [-k, 0], ArrowRight: [k, 0], ArrowUp: [0, -k], ArrowDown: [0, k] }[e.key] as Vec2), 'floor-nudge')
        return
      }
      editKeys(e, [(size.w / 2 - cam.ox) / cam.s, (size.h / 2 - cam.oy) / cam.s])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const applyScale = () => {
    const real = parseLength(scaleInput)
    if (!scaleLine || !scaleLine[1] || !real) return
    const measured = dist(scaleLine[0], scaleLine[1])
    if (measured < 0.01) return
    const factor = real / measured
    // A new size moves everything, so the floors are put on top of each other again.
    let moved: Vec2 = [0, 0]
    update((p) => {
      const sized = rescaleProject(p, factor), lined = lineUp(sized)?.project ?? sized
      const a = sized.walls[0]?.a, b = lined.walls[0]?.a
      if (a && b) moved = [b[0] - a[0], b[1] - a[1]]
      return lined
    })
    setScaleLine(null); setScaleInput(''); setTool('select')
    notify(`Scale set: that line is now ${real.toFixed(2)} m, and every wall and room follows it.`)
    // Zoom by the same amount the other way, so the plan stays where it is on screen.
    setCam((c) => { const s = c.s / factor; return { s, ox: c.ox - moved[0] * s, oy: c.oy - moved[1] * s } })
  }

  // ---------- rendering ----------
  const sel = selection
  // While two fingers zoom, lines and letters grow with the plan and are set right only now and then: setting them all on every step is slow on a phone.
  const held = useRef(cam.s)
  if (drag?.kind !== 'pinch' || cam.s / held.current > 1.3 || held.current / cam.s > 1.3) held.current = cam.s
  const lw = 1 / held.current // one screen pixel in plan units
  const fs = 12 * lw
  const img = project.image

  const openingGlyph = (o: Opening) => {
    const w = wallById.get(o.wallId)
    if (!w) return null
    const [s0, s1] = openingSpan(w, o)
    const d = wallDir(w), n = wallNormal(w)
    const at = (s: number, off = 0): Vec2 => [w.a[0] + d[0] * s + n[0] * off, w.a[1] + d[1] * s + n[1] * off]
    const gap = wallFootprint(w, s0, s1).map((p) => p) as Vec2[]
    const isSel = sel?.type === 'opening' && sel.id === o.id
    const stroke = isSel ? ACCENT : '#2b2b2b'
    const side = o.flip ? -1 : 1
    const width = s1 - s0
    return (
      <g key={o.id} onPointerDown={(e) => act.current.onOpeningDown(e, o)} style={{ cursor: tool === 'select' ? 'ew-resize' : undefined }}>
        {touch && <polygon points={pts(gap)} fill="transparent" stroke="transparent" strokeWidth={24 * lw} />}
        <polygon points={pts(gap)} fill="#ffffff" stroke={isSel ? ACCENT : 'none'} strokeWidth={2 * lw} />
        {(o.kind === 'window' || o.kind === 'sliding-door') && (
          <>
            <line x1={at(s0, -w.thickness * 0.15)[0]} y1={at(s0, -w.thickness * 0.15)[1]} x2={at(s1, -w.thickness * 0.15)[0]} y2={at(s1, -w.thickness * 0.15)[1]} stroke="#4c7f9b" strokeWidth={1.5 * lw} />
            <line x1={at(s0, w.thickness * 0.15)[0]} y1={at(s0, w.thickness * 0.15)[1]} x2={at(s1, w.thickness * 0.15)[0]} y2={at(s1, w.thickness * 0.15)[1]} stroke="#4c7f9b" strokeWidth={1.5 * lw} />
          </>
        )}
        {(o.kind === 'door' || o.kind === 'double-door') && (() => {
          const leaves = o.kind === 'double-door' ? [[s0, width / 2, 1], [s1, width / 2, -1]] : [[s0, width, 1]]
          return leaves.map(([h, r, dir], i) => {
            const hinge = at(h, side * w.thickness / 2)
            const tip = at(h, side * (w.thickness / 2 + r))
            const end = at(h + dir * r, side * w.thickness / 2)
            // Sweep from the open leaf back to the closed position: clockwise on screen when the cross product is positive.
            const v1 = [tip[0] - hinge[0], tip[1] - hinge[1]], v2 = [end[0] - hinge[0], end[1] - hinge[1]]
            const sweep = v1[0] * v2[1] - v1[1] * v2[0] > 0 ? 1 : 0
            return (
              <g key={i}>
                <line x1={hinge[0]} y1={hinge[1]} x2={tip[0]} y2={tip[1]} stroke={stroke} strokeWidth={1.5 * lw} />
                <path d={`M ${tip[0]} ${tip[1]} A ${r} ${r} 0 0 ${sweep} ${end[0]} ${end[1]}`} fill="none" stroke={stroke} strokeWidth={lw} strokeDasharray={`${4 * lw} ${3 * lw}`} />
              </g>
            )
          })
        })()}
        {o.kind === 'folding-door' && foldingPanels(w, o, w.thickness / 2).map(([a, b], i) => <line key={i} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={stroke} strokeWidth={2 * lw} strokeLinecap="round" />)}
        {o.kind === 'opening' && <line x1={at(s0)[0]} y1={at(s0)[1]} x2={at(s1)[0]} y2={at(s1)[1]} stroke="#9a9a9a" strokeWidth={lw} strokeDasharray={`${3 * lw} ${3 * lw}`} />}
      </g>
    )
  }

  const sizes = useMemo(() => (showSizes ? planSizes(project) : []), [showSizes, project.walls, project.rooms]) // eslint-disable-line react-hooks/exhaustive-deps
  /** A length with a small tick at each end. Left out where it would crowd the plan, unless it was asked for. */
  const sizeLine = (key: string, a: Vec2, b: Vec2, color: string, px: number, always = false) => {
    const text = sizeText(dist(a, b)), w = (text.length * px * 0.58 + 6) * lw, long = dist(a, b)
    if (!always && long < w * 1.5) return null
    const d: Vec2 = [(b[0] - a[0]) / long, (b[1] - a[1]) / long], x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2
    // Too short to hold its text: the text goes beside it.
    const off = long < w + 6 * lw ? px * 1.2 : 0
    return (
      <g key={key} pointerEvents="none" stroke={color} strokeWidth={1.25 * lw}>
        <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />
        {[a, b].map((q, i) => <line key={i} x1={q[0] - d[1] * 4 * lw} y1={q[1] + d[0] * 4 * lw} x2={q[0] + d[1] * 4 * lw} y2={q[1] - d[0] * 4 * lw} />)}
        <g transform={`translate(${x} ${y}) rotate(${textTurn(a, b)}) translate(0 ${-off * lw})`} stroke="none">
          <rect x={-w / 2} y={-px * 0.65 * lw} width={w} height={px * 1.3 * lw} rx={2 * lw} fill="#fff" fillOpacity={0.9} />
          <text fontSize={px * lw} fontWeight={600} textAnchor="middle" dy="0.35em" fill={color}>{text}</text>
        </g>
      </g>
    )
  }

  const stairGlyph = (s: Stair, isSel: boolean) => {
    const [x, y] = stairLabelPoint(s)
    return (
      <>
        <polygon points={pts(stairOutline(s))} fill={s.color ?? '#ffffff'} fillOpacity={s.color ? 0.45 : img && showImage ? 0.6 : 0.9} />
        {stairSteps(s).map((q, i) => <polygon key={i} points={pts(q)} fill="none" stroke={isSel ? ACCENT : '#6b665e'} strokeWidth={lw} />)}
        {stairArrow(s).map(([a, b], i) => <line key={i} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={isSel ? ACCENT : '#2b2b2b'} strokeWidth={1.5 * lw} />)}
        <text x={x} y={y} fontSize={Math.min(fs * 0.85, s.width * 0.25)} fontWeight={600} textAnchor="middle" dy="0.35em" fill={isSel ? ACCENT : '#2b2b2b'} pointerEvents="none">{stairLabel(s)}</text>
      </>
    )
  }
  const selStair = sel?.type === 'stair' ? project.stairs?.find((s) => s.id === sel.id) : undefined
  const stairDraft: Vec2[] = tool === 'stairs' && draft.length ? [...draft, ...(cursor ? [squarePoint(cursor, draft[draft.length - 1], false)] : [])] : []

  const selWall = sel?.type === 'wall' ? wallById.get(sel.id) : undefined
  const selRow = selWall ? wholeWall(project.walls, selWall.id) : []
  const selItem = sel?.type === 'furniture' ? project.furniture.find((f) => f.id === sel.id) : undefined
  const gaps = useMemo(() => (selItem && showFurniture ? clearances(withAllStairs(project), selItem).filter((g) => g.distance >= 0.05) : []), [project.walls, project.openings, project.stairs, project.furniture, selItem, showFurniture]) // eslint-disable-line react-hooks/exhaustive-deps
  const lastDraft = draft[draft.length - 1]
  const typedHint = lastDraft && cursor ? String(Math.max(0, Math.round((dist(lastDraft, squarePoint(cursor, lastDraft, shift)) - DEFAULT_WALL_THICKNESS) * 100))) : ''
  const selRoom = sel?.type === 'room' && tool === 'select' ? project.rooms.find((r) => r.id === sel.id) : undefined
  const cursorClass = tool === 'move' ? 'cursor-move' : several ? 'cursor-crosshair' : tool === 'select' ? (drag?.kind === 'pan' ? 'cursor-grabbing' : 'cursor-default') : 'cursor-crosshair'
  /** Where a point would land if the finger went up now. */
  const aimAt = drag?.kind !== 'aim' || !cursor ? null
    : tool === 'measure' ? snapTape(project, cursor, tape, snapTol, false)
    : tool === 'mark' ? snapMark(project, markKind, cursor, markTol)
    : tool === 'stairs' ? squarePoint(cursor, lastDraft ?? null, false)
    : tool === 'door' || tool === 'window' ? (() => { const w = wallNear(cursor); return w ? projectOnSegment(cursor, w.a, w.b).point : cursor })()
    : snapPoint(cursor, tool === 'scale' ? null : lastDraft ?? null, tool === 'scale')
  const scaleEnd = scaleLine ? scaleLine[1] ?? cursor : null
  const unscaled = Boolean(img && scaleIsGuess(img))
  const real = parseLength(scaleInput)
  const scaleLen = scaleLine && scaleLine[1] ? dist(scaleLine[0], scaleLine[1]) : 0

  // Each layer is drawn again only when something in it changes, and not on every step of a drag: a big home has hundreds of shapes.
  const act = useRef({ onItemDown, onWallDown, onRoomDown, onOpeningDown })
  act.current = { onItemDown, onWallDown, onRoomDown, onOpeningDown }
  const overImage = Boolean(img && showImage)
  const roomPicked = sel?.type === 'room' ? sel.id : null, openingPicked = sel?.type === 'opening' ? sel.id : null, wallPicked = selRow.map((w) => w.id).join()
  const roomLayer = useMemo(() => project.rooms.map((r) => {
    const isSel = roomPicked === r.id
    return (
      <polygon key={r.id} points={pts(r.polygon)} fill={r.floorColor} fillOpacity={overImage ? 0.18 : 0.45} stroke={isSel ? ACCENT : 'none'} strokeWidth={3 * lw}
        onPointerDown={(e) => act.current.onRoomDown(e, r.id)} />
    )
  }), [project.rooms, roomPicked, overImage, lw])
  const wallLayer = useMemo(() => project.walls.map((w) => (
    <polygon key={w.id} points={pts(wallFootprint(w))} fill={wallPicked.split(',').includes(w.id) ? ACCENT : '#2b2b2b'} fillOpacity={overImage ? 0.75 : 1} stroke={touch ? 'transparent' : 'none'} strokeWidth={18 * lw} onPointerDown={(e) => act.current.onWallDown(e, w)} style={{ cursor: tool === 'door' || tool === 'window' ? 'copy' : undefined }} />
  )), [project.walls, wallPicked, overImage, touch, tool, lw])
  const openingLayer = useMemo(() => project.openings.map(openingGlyph), [project.openings, wallById, openingPicked, touch, tool, lw]) // eslint-disable-line react-hooks/exhaustive-deps
  const furnitureLayer = useMemo(() => showFurniture && [...project.furniture].sort((a, b) => (a.elevation ?? 0) - (b.elevation ?? 0)).map((f) => <Piece key={f.id} f={f} lw={lw} clash={clashIds.has(f.id)} isSel={picked.includes(f.id)} showLabels={showLabels} movable={tool === 'select'} act={act} />), [showFurniture, project.furniture, clashIds, picked, showLabels, tool, lw])
  const labelLayer = useMemo(() => showLabels && project.rooms.map((r) => {
    const [x, y] = labelPoint(r.polygon), area = `${roomAreaText(r)} m²`
    // A small room gets a smaller label, or none until you zoom in, so labels do not cover each other.
    const xs = r.polygon.map((q) => q[0]), ys = r.polygon.map((q) => q[1]), wide = (Math.max(...xs) - Math.min(...xs)) / lw, high = (Math.max(...ys) - Math.min(...ys)) / lw
    const px = high < 14 ? 0 : labelSize(r.name, wide * 1.15)
    if (!px) return null
    const both = high > px * 2.6 && labelSize(area, wide * 1.15, px * 0.85) > 0
    return (
      <g key={`l-${r.id}`} pointerEvents="none">
        <text x={x} y={y + (both ? -0.2 : 0.35) * px * lw} fontSize={px * lw} fontWeight={600} textAnchor="middle" fill="#2b2925" style={{ paintOrder: 'stroke', stroke: '#ffffffd9', strokeWidth: 3 * lw }}>{r.name}</text>
        {both && <text x={x} y={y + px * lw} fontSize={px * 0.85 * lw} textAnchor="middle" fill="#6b665e" style={{ paintOrder: 'stroke', stroke: '#ffffffd9', strokeWidth: 3 * lw }}>{area}</text>}
      </g>
    )
  }), [showLabels, project.rooms, lw])

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#f6f5f2]" onContextMenu={(e) => e.preventDefault()}>
      <svg ref={svgRef} width={size.w} height={size.h} className={`block touch-none select-none ${cursorClass}`} textRendering="geometricPrecision"
        onPointerDownCapture={onDownFirst} onPointerDown={onBackgroundDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={() => setCursor(null)} onWheel={onWheel}
        onDoubleClick={onDoubleClick} data-testid="plan-editor">
        <defs>
          <pattern id="grid" width={1} height={1} patternUnits="userSpaceOnUse">
            <path d="M 1 0 L 0 0 0 1" fill="none" stroke="#e4e1da" strokeWidth={lw} />
          </pattern>
        </defs>
        <g transform={`translate(${cam.ox} ${cam.oy}) scale(${cam.s})`}>
          <rect x={-200} y={-200} width={400} height={400} fill="url(#grid)" pointerEvents="none" />
          {img && showImage && img.visible && <image href={img.dataUrl} x={img.x} y={img.y} width={img.width * img.scale} height={img.height * img.scale} opacity={img.opacity} preserveAspectRatio="none" pointerEvents="none" />}
          {other && showOtherFloor && (
            <g pointerEvents="none" data-testid="other-floor">
              {other.walls.map((w) => <polygon key={w.id} points={pts(wallFootprint(w))} fill={OTHER} fillOpacity={0.3} />)}
              {other.stairs?.filter((s) => (s.direction === 'up') === (other.level < (project.floor?.level ?? 0))).map((s) => <polygon key={s.id} points={pts(stairOutline(s))} fill={OTHER} fillOpacity={0.12} stroke={OTHER} strokeWidth={lw} />)}
            </g>
          )}
          {roomLayer}
          {borrowed.map((s) => <g key={s.id} pointerEvents="none" opacity={0.6} data-testid="stairs-borrowed"><title>{`Drawn on ${other ? floorName(other) : 'another floor'}`}</title>{stairGlyph(s, false)}</g>)}
          {project.stairs?.map((s) => <g key={s.id} onPointerDown={(e) => onStairDown(e, s)} style={{ cursor: tool === 'select' ? 'move' : undefined }} data-testid="stairs">{stairGlyph(s, selStair?.id === s.id)}</g>)}
          {wallLayer}
          {openingLayer}
          {furnitureLayer}
          {labelLayer}
          {selWall && (['a', 'b'] as const).map((end) => {
            const w = end === 'a' ? selRow[0] : selRow[selRow.length - 1]
            return <Grip key={end} at={w[end]} lw={lw} touch={touch} testId={`wall-end-${end}`} onDown={(e) => onEndDown(e, w, end)} />
          })}
          {selWall && tool === 'select' && dist(selRow[0].a, selRow[selRow.length - 1].b) > 0.5 && (() => {
            const [x, y] = wallMiddle(selRow), a = selRow[0].a, b = selRow[selRow.length - 1].b, r = (touch ? 9 : 6.5) * lw
            return (
              <g data-grab style={{ cursor: 'grab' }} data-testid="wall-bend" onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); setDrag({ kind: 'bend', id: selWall.id, was: project, a, b, key: `bend:${selWall.id}:${Date.now()}` }); svgRef.current!.setPointerCapture(e.pointerId) }}>
                <title>Drag to bend the wall</title>
                {touch && <circle cx={x} cy={y} r={22 * lw} fill="transparent" />}
                <path d={`M${x - r * 1.3} ${y}L${x} ${y - r * 1.3}L${x + r * 1.3} ${y}L${x} ${y + r * 1.3}Z`} fill={ACCENT} stroke="#fff" strokeWidth={2 * lw} />
              </g>
            )
          })()}
          {selWall && (
            <text x={wallMiddle(selRow)[0]} y={wallMiddle(selRow)[1] - 18 * lw} fontSize={fs} textAnchor="middle" fill={ACCENT} fontWeight={600} pointerEvents="none" style={{ paintOrder: 'stroke', stroke: '#fff', strokeWidth: 3 * lw }}>{sizeText(selRow.length > 1 ? curveLength(selRow) : insideLength(project, selWall))}</text>
          )}
          {selStair?.path.map((p, i) => (
            <Grip key={i} at={p} lw={lw} touch={touch}
              onDown={(e) => { e.stopPropagation(); setDrag({ kind: 'stair-point', id: selStair.id, i }); svgRef.current!.setPointerCapture(e.pointerId) }} />
          ))}
          {selStair && tool === 'select' && stairSides(selStair).map((at) => {
            const { a, b, out } = sideLine(selStair, at)
            if (dist(a, b) / lw < (touch ? 44 : 28)) return null
            const [x, y] = lerp(a, b, 0.5)
            return (
              <g key={`${at.run}${at.side}`} data-grab style={{ cursor: handleCursor([1, 0], (Math.atan2(out[1], out[0]) * 180) / Math.PI) }} data-testid={`stair-side-${at.run}-${at.side > 0 ? 'right' : 'left'}`}
                onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); setDrag({ kind: 'stair-side', id: selStair.id, at, was: project, start: toPlan(e), out, gap: wallGap(project.walls, selStair, at), key: `stair-side:${selStair.id}:${Date.now()}` }); svgRef.current!.setPointerCapture(e.pointerId) }}>
                <circle cx={x} cy={y} r={(touch ? 16 : 9) * lw} fill="transparent" />
                <rect x={x - 4.5 * lw} y={y - 4.5 * lw} width={9 * lw} height={9 * lw} rx={2 * lw} fill="#fff" stroke={ACCENT} strokeWidth={1.75 * lw} />
              </g>
            )
          })}
          {selStair && drag?.kind === 'stair-side' && (() => {
            const [x, y] = lerp(selStair.path[drag.at.run], selStair.path[drag.at.run + 1], 0.5), text = `${toCm(runWidths(selStair)[drag.at.run])} cm`, w = (text.length * 7 + 14) * lw
            return (
              <g pointerEvents="none" data-testid="stair-width-label">
                <rect x={x - w / 2} y={y - 11 * lw} width={w} height={22 * lw} rx={5 * lw} fill={ACCENT} />
                <text x={x} y={y} fontSize={12.5 * lw} fontWeight={600} textAnchor="middle" dy="0.35em" fill="#fff">{text}</text>
              </g>
            )
          })()}
          {validStairPath(stairDraft) && <g pointerEvents="none" opacity={0.7}>{stairGlyph({ id: 'draft', path: stairDraft, width: DEFAULT_STAIR_WIDTH, direction: 'up' }, true)}</g>}
          {gaps.map((g) => {
            const text = gapText(g.distance), size = 11.5 * lw
            const dx = (g.end[0] - g.from[0]) / g.distance, dy = (g.end[1] - g.from[1]) / g.distance
            const w = (text.length * 6.6 + 8) * lw, h = 17 * lw
            // The label sits on its line, or beside it when the gap is too small to hold it.
            const need = Math.abs(dx) * w + Math.abs(dy) * h, half = (Math.abs(dy) * w + Math.abs(dx) * h) / 2
            // Always away from the middle of the piece, and at the front clear of the turning handle.
            const off = selItem ? (g.from[1] - selItem.y) * dx - (g.from[0] - selItem.x) * dy : 0
            const clear = g.side === 'front' && g.distance < 90 * lw ? half + 11 * lw - Math.abs(off) : 0
            const beside = Math.max(0, clear, g.distance < need + 8 * lw ? half + 5 * lw : 0) * (off < 0 ? -1 : 1)
            const x = (g.from[0] + g.end[0]) / 2 - dy * beside, y = (g.from[1] + g.end[1]) / 2 + dx * beside
            const tick = (q: Vec2) => <line x1={q[0] - dy * 4 * lw} y1={q[1] + dx * 4 * lw} x2={q[0] + dy * 4 * lw} y2={q[1] - dx * 4 * lw} />
            return (
              <g key={g.side} pointerEvents="none" data-testid={`gap-${g.side}`}>
                <g stroke={MEASURE} strokeWidth={1.5 * lw}><line x1={g.from[0]} y1={g.from[1]} x2={g.end[0]} y2={g.end[1]} />{tick(g.from)}{tick(g.end)}</g>
                <rect x={x - w / 2} y={y - h / 2} width={w} height={h} rx={4 * lw} fill="#fff" stroke={MEASURE} strokeWidth={lw} />
                <text x={x} y={y} fontSize={size} fontWeight={600} textAnchor="middle" dy="0.35em" fill={MEASURE}>{text}</text>
              </g>
            )
          })}
          {selItem && (() => {
            const r = (selItem.rotation * Math.PI) / 180
            // A thin piece, such as a TV, has its edge handles pushed outwards, so its middle still picks it up.
            const out = (side: number) => Math.max(0, (touch ? 20 : 12) * lw - side / 2)
            const off = selItem.d / 2 + out(selItem.d) + (touch ? 36 : 22) * lw
            const hx = selItem.x - Math.sin(r) * off, hy = selItem.y + Math.cos(r) * off
            return (
              <g data-grab>
                <line x1={selItem.x} y1={selItem.y} x2={hx} y2={hy} stroke={ACCENT} strokeWidth={lw} pointerEvents="none" />
                <Grip at={[hx, hy]} lw={lw} touch={touch} solid testId="turn-piece" onDown={(e) => { e.stopPropagation(); setDrag({ kind: 'rotate', id: selItem.id }); svgRef.current!.setPointerCapture(e.pointerId) }} />
                {/* Edges only where there is room for them, so a small piece can still be picked up in the middle. */}
                {[...EDGES.filter(([x]) => (x ? selItem.d : selItem.w) / lw >= (touch ? 40 : 24)), ...CORNERS].map((h) => {
                  const corner = h[0] !== 0 && h[1] !== 0
                  const [x, y] = handleAt(selItem, h, corner ? (touch ? 8 : 4) * lw : out(h[0] ? selItem.w : selItem.d))
                  return (
                    <g key={h.join()} style={{ cursor: handleCursor(h, selItem.rotation) }} data-testid={`resize-${h.join()}`}
                      onPointerDown={(e) => { if (tool !== 'select' || e.button !== 0) return; e.stopPropagation(); setDrag({ kind: 'resize', item: selItem, handle: h, start: toPlan(e), gaps: clearances(withAllStairs(project), selItem), key: `size:${selItem.id}:${Date.now()}` }); svgRef.current!.setPointerCapture(e.pointerId) }}>
                      <circle cx={x} cy={y} r={(touch ? 14 : 8) * lw} fill="transparent" />
                      <rect x={x - 4.5 * lw} y={y - 4.5 * lw} width={9 * lw} height={9 * lw} rx={2 * lw} fill="#fff" stroke={ACCENT} strokeWidth={1.75 * lw} />
                    </g>
                  )
                })}
                {drag?.kind === 'resize' && (() => {
                  const text = `${toCm(selItem.w)} × ${toCm(selItem.d)} cm`, w = (text.length * 7 + 14) * lw, h = 22 * lw
                  return (
                    <g pointerEvents="none" data-testid="resize-size">
                      <rect x={selItem.x - w / 2} y={selItem.y - h / 2} width={w} height={h} rx={5 * lw} fill={ACCENT} />
                      <text x={selItem.x} y={selItem.y} fontSize={12.5 * lw} fontWeight={600} textAnchor="middle" dy="0.35em" fill="#fff">{text}</text>
                    </g>
                  )
                })()}
              </g>
            )
          })()}
          {showSizes && sizes.map((s, i) => sizeLine(`size-${i}`, s.a, s.b, MEASURE, s.kind === 'outside' ? 12 : 10.5))}
          {project.measures?.map((m) => {
            const isSel = sel?.type === 'measure' && sel.id === m.id
            return (
              <g key={m.id} data-grab data-testid="tape" style={{ cursor: tool === 'select' ? 'pointer' : undefined }}
                onPointerDown={(e) => { if (tool !== 'select' || e.button !== 0) return; e.stopPropagation(); select({ type: 'measure', id: m.id }); useStore.getState().setPanel('plan') }}>
                <line x1={m.a[0]} y1={m.a[1]} x2={m.b[0]} y2={m.b[1]} stroke="transparent" strokeWidth={(touch ? 24 : 12) * lw} />
                {sizeLine('line', m.a, m.b, isSel ? ACCENT : TAPE, 12, true)}
                {isSel && (['a', 'b'] as const).map((end) => (
                  <Grip key={end} at={m[end]} lw={lw} touch={touch}
                    onDown={(e) => { e.stopPropagation(); setDrag({ kind: 'tape', id: m.id, end }); svgRef.current!.setPointerCapture(e.pointerId) }} />
                ))}
              </g>
            )
          })}
          {showMarks && project.marks?.map((m) => {
            const isSel = sel?.type === 'mark' && sel.id === m.id, r = Math.max(9 * lw, 0.07), px = 11
            const words = m.text ? wrapText(m.text, 24, 4) : m.kind === 'note' && !isSel ? ['Empty note'] : []
            const wide = Math.max(0, ...words.map((l) => l.length)) * px * 0.58 + 8
            return (
              <g key={m.id} data-grab data-testid="mark" data-kind={m.kind} style={{ cursor: tool === 'select' ? 'move' : undefined }}
                onPointerDown={(e) => {
                  if (tool !== 'select' || e.button !== 0) return
                  e.stopPropagation()
                  const pick = () => select({ type: 'mark', id: m.id })
                  if (byFinger(e) && !isSel) { startPan(e, pick); return }
                  pick()
                  setDrag({ kind: 'mark', id: m.id, start: toPlan(e), at: m.at })
                  svgRef.current!.setPointerCapture(e.pointerId)
                }}>
                <title>{[MARK_KINDS[m.kind].label, m.text].filter(Boolean).join(': ')}</title>
                {touch && <circle cx={m.at[0]} cy={m.at[1]} r={Math.max(r, 20 * lw)} fill="transparent" />}
                {markSymbol(m.kind, m.at, r).map((s, i) => <path key={i} d={`M${s.pts.map((q) => q.join(' ')).join('L')}${s.closed ? 'Z' : ''}`} fill={!i ? (isSel ? '#ead9f3' : '#fff') : 'none'} stroke={MARK_COLOR} strokeWidth={(!i && isSel ? 2.5 : 1.4) * lw} strokeLinecap="round" />)}
                {words.length > 0 && (
                  <g transform={`translate(${m.at[0]} ${m.at[1] + r + 3 * lw})`}>
                    <rect x={(-wide / 2) * lw} y={0} width={wide * lw} height={(words.length * px * 1.25 + 4) * lw} rx={3 * lw} fill="#fff" fillOpacity={0.92} stroke={MARK_COLOR} strokeWidth={(isSel ? 1.25 : 0.5) * lw} />
                    {words.map((l, i) => <text key={i} y={((i + 0.95) * px * 1.25 + 1) * lw} fontSize={px * lw} fontWeight={600} textAnchor="middle" fill="#4d2363">{l}</text>)}
                  </g>
                )}
              </g>
            )
          })}
          {tool === 'mark' && cursor && drag?.kind !== 'pinch' && markSymbol(markKind, shift ? cursor : snapMark(project, markKind, cursor, markTol), Math.max(9 * lw, 0.07)).map((s, i) => <path key={i} pointerEvents="none" d={`M${s.pts.map((q) => q.join(' ')).join('L')}${s.closed ? 'Z' : ''}`} fill={i ? 'none' : '#fff'} fillOpacity={0.7} stroke={MARK_COLOR} strokeWidth={1.4 * lw} />)}
          {tool === 'measure' && cursor && (() => {
            const q = snapTape(project, cursor, tape, snapTol, shift)
            return <g pointerEvents="none">{tape && dist(tape, q) > 0.02 && sizeLine('draft', tape, q, TAPE, 12, true)}{(tape ? [tape, q] : [q]).map((v, i) => <circle key={i} cx={v[0]} cy={v[1]} r={4 * lw} fill={TAPE} />)}</g>
          })()}
          {selRoom && drag?.kind !== 'room' && (() => {
            // Below the name and the area, so both can still be read.
            const [x, y0] = labelPoint(selRoom.polygon), y = y0 + 34 * lw, r = (touch ? 18 : 13) * lw
            return (
              <g data-grab style={{ cursor: 'move' }} data-testid="move-room" onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); setDrag({ kind: 'room', start: toPlan(e), ...liftRoom(project, selRoom), by: [0, 0] }); svgRef.current!.setPointerCapture(e.pointerId) }}>
                <title>Drag to move the room with its walls and furniture</title>
                <circle cx={x} cy={y} r={r} fill={ACCENT} stroke="#fff" strokeWidth={2 * lw} />
                <Move x={x - r * 0.6} y={y - r * 0.6} width={r * 1.2} height={r * 1.2} color="#fff" />
              </g>
            )
          })()}
          {drag?.kind === 'room' && (
            <g pointerEvents="none" transform={`translate(${drag.by[0]} ${drag.by[1]})`} opacity={0.85} data-testid="room-ghost">
              <polygon points={pts(drag.part.room.polygon)} fill={drag.part.room.floorColor} fillOpacity={0.7} stroke={ACCENT} strokeWidth={2 * lw} />
              {drag.part.walls.map((w) => <polygon key={w.id} points={pts(wallFootprint(w))} fill={ACCENT} />)}
              {drag.part.furniture.map((f) => <polygon key={f.id} points={pts(footprint(f))} fill={f.color} stroke="#3a3631" strokeWidth={lw} />)}
            </g>
          )}
          {drag?.kind === 'box' && drag.moved && cursor && (
            <rect x={Math.min(drag.start[0], cursor[0])} y={Math.min(drag.start[1], cursor[1])} width={Math.abs(cursor[0] - drag.start[0])} height={Math.abs(cursor[1] - drag.start[1])}
              fill={ACCENT} fillOpacity={0.1} stroke={ACCENT} strokeWidth={1.5 * lw} strokeDasharray={`${5 * lw} ${3 * lw}`} pointerEvents="none" data-testid="pick-box" />
          )}
          {guides.map(([a, b], i) => <line key={i} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={GUIDE} strokeWidth={2 * lw} pointerEvents="none" data-testid="guide" />)}
          {drag?.kind === 'aim' && aimAt && (
            // The finger covers the spot, so lines across the whole plan show where it is.
            <g pointerEvents="none" stroke={GUIDE} strokeWidth={1.25 * lw} data-testid="aim">
              <line x1={aimAt[0] - 200} y1={aimAt[1]} x2={aimAt[0] + 200} y2={aimAt[1]} /><line x1={aimAt[0]} y1={aimAt[1] - 200} x2={aimAt[0]} y2={aimAt[1] + 200} />
              <circle cx={aimAt[0]} cy={aimAt[1]} r={34 * lw} fill="none" />
            </g>
          )}
          {draft.length > 0 && (
            <g pointerEvents="none">
              <polyline points={pts([...draft, ...(cursor ? [(tool === 'stairs' ? squarePoint : snapPoint)(cursor, draft[draft.length - 1], false)] : [])])} fill={tool === 'room' ? `${ACCENT}22` : 'none'} stroke={ACCENT} strokeWidth={tool === 'wall' ? DEFAULT_WALL_THICKNESS : 2 * lw} strokeOpacity={0.7} />
              {draft.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={4 * lw} fill={ACCENT} />)}
            </g>
          )}
          {tool === 'scale' && scaleLine && (
            <g pointerEvents="none">
              {scaleEnd && <line x1={scaleLine[0][0]} y1={scaleLine[0][1]} x2={scaleEnd[0]} y2={scaleEnd[1]} stroke="#d2691e" strokeWidth={3 * lw} />}
              <circle cx={scaleLine[0][0]} cy={scaleLine[0][1]} r={5 * lw} fill="#d2691e" />
            </g>
          )}
        </g>
      </svg>
      {project.walls.length > 0 && <Mark className="absolute right-3 top-3" />}

      {tool === 'scale' && scaleLine && scaleLen > 0 && (
        <div className="absolute left-1/2 top-4 z-10 flex w-max -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-xl border border-black/10 bg-white px-3 py-2 text-sm shadow-lg">
          <span>This line is really</span>
          <input autoFocus value={scaleInput} onChange={(e) => setScaleInput(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && applyScale()} placeholder="12275" aria-label="Real length" className="w-24 rounded-md border border-black/15 px-2 py-1" inputMode="decimal" data-testid="scale-input" />
          <span className="min-w-[64px] text-[#6b665e]" data-testid="scale-reading">{real ? `= ${real.toFixed(2)} m` : 'm or mm'}</span>
          <button onClick={applyScale} disabled={!real} className="disabled:opacity-40 rounded-md bg-[#2f6f5e] px-3 py-1 font-medium text-white">Set scale</button>
        </div>
      )}

      {unscaled && !(tool === 'scale' && scaleLen > 0) && (
        <div className="pointer-events-none absolute left-1/2 top-4 z-10 flex w-max max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-3 rounded-xl border border-[#d2691e]/40 bg-[#fff6ee] px-3 py-2 text-sm shadow-lg" data-testid="scale-warning">
          <span><b className="font-semibold">Sizes are only a guess.</b> {tool === 'scale' ? `${touch ? 'Tap' : 'Click'} both ends of a length printed on the plan.` : 'Set the scale so rooms, doors and furniture fit.'}</span>
          {tool !== 'scale' && <button onClick={() => setTool('scale')} className="pointer-events-auto flex-none rounded-md bg-[#2f6f5e] px-3 py-1 font-medium text-white">Set scale</button>}
        </div>
      )}

      {selWall && selRow.length === 1 && (
        <div className="absolute bottom-3 left-3 z-10 hidden rounded-xl border border-black/10 bg-white px-2.5 py-1.5 shadow-lg md:block" role="group" aria-label="Length of the selected wall" data-testid="wall-bar">
          <WallLength key={selWall.id} wall={selWall} small />
        </div>
      )}

      {tool === 'wall' && draft.length > 0 && (
        <form className="absolute bottom-3 left-3 z-10 flex items-center gap-2 rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-sm shadow-lg" onSubmit={(e) => { e.preventDefault(); drawTyped() }}>
          <label className="flex items-center gap-1.5 text-xs text-[#4a463f]">{/* The arrows need its room on a phone. */}<span className={touch && fromCm(typed) != null ? 'sr-only' : ''}>Inside length</span>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} inputMode="decimal" placeholder={typedHint} className="w-20 rounded-md border border-black/15 px-2 py-1 text-sm tabular-nums" data-testid="draw-length" />cm
          </label>
          {touch && fromCm(typed) != null
            ? ([[<ArrowLeft key="l" size={16} />, 'left', [-1, 0]], [<ArrowUp key="u" size={16} />, 'up', [0, -1]], [<ArrowDown key="d" size={16} />, 'down', [0, 1]], [<ArrowRight key="r" size={16} />, 'right', [1, 0]]] as [React.ReactNode, string, Vec2][]).map(([icon, name, way]) => (
              <button key={name} type="button" title={`Draw to the ${name}`} aria-label={`Draw to the ${name}`} onClick={() => drawTyped(way)} className="rounded-md bg-[#2f6f5e] p-1.5 text-white" data-testid={`draw-${name}`}>{icon}</button>
            ))
            : !touch && <button disabled={fromCm(typed) == null} className="rounded-md bg-[#2f6f5e] px-3 py-1 font-medium text-white disabled:opacity-40">Draw</button>}
          {fromCm(typed) == null && <button type="button" onClick={finishDraft} className="flex items-center gap-1 rounded-md px-2 py-1 font-medium hover:bg-black/5" data-testid="draw-done"><Check size={15} /> Done</button>}
        </form>
      )}

      {(tool === 'room' || tool === 'stairs') && draft.length > 0 && (
        <div className="absolute bottom-3 left-3 z-10 flex items-center gap-1 rounded-xl border border-black/10 bg-white px-1.5 py-1.5 text-sm shadow-lg">
          <button disabled={draft.length < (tool === 'room' ? 3 : 2)} onClick={finishDraft} className="flex items-center gap-1 rounded-md bg-[#2f6f5e] px-3 py-1 font-medium text-white disabled:opacity-40" data-testid="draw-done"><Check size={15} /> Done</button>
          <button onClick={() => setDraft(draft.slice(0, -1))} className="rounded-md px-2 py-1 font-medium hover:bg-black/5" data-testid="draw-back">Remove last point</button>
        </div>
      )}

      {(several || picked.length > 1) && showFurniture && (
        <div className={`absolute left-3 right-16 z-10 flex w-fit flex-wrap items-center rounded-xl border border-black/10 bg-white px-2 py-1 shadow-lg ${picked.length === 1 ? 'bottom-3 md:bottom-16' : 'bottom-3'}`} role="group" aria-label="Picked pieces" data-testid="pieces-bar">
          <span className="px-2 text-sm font-semibold">{picked.length ? `${picked.length} picked` : touch ? 'Tap pieces, or draw a box around them' : 'Click pieces, or draw a box around them'}</span>
          {picked.length > 1 && <PiecesActions small />}
          <button className="rounded-lg p-2 hover:bg-black/5" title="Done" aria-label="Done" onClick={() => { setSeveral(false); select(null) }}><X size={15} /></button>
        </div>
      )}

      <div className="absolute bottom-32 right-3 z-10 flex flex-col items-end gap-2">
        {project.walls.length > 0 && (
          <button title="Show the size of every room" aria-pressed={showSizes} onClick={() => toggle('showSizes')} data-testid="show-sizes" className={sideButton(showSizes)}>
            <RulerDimensionLine size={16} /><span className="hidden md:inline">Sizes</span>
          </button>
        )}
        {Boolean(project.marks?.length) && (
          <button title="Show notes and markers" aria-label="Show notes and markers" aria-pressed={showMarks} onClick={() => toggle('showMarks')} data-testid="show-marks" className={sideButton(showMarks)}>
            <MapPin size={16} /><span className="hidden md:inline">Markers</span>
          </button>
        )}
        {showFurniture && project.furniture.length > 1 && tool === 'select' && (
          <button title="Select several pieces (or hold Shift and drag)" aria-pressed={several} onClick={() => setSeveral(!several)} data-testid="select-several" className={sideButton(several)}>
            <SquareDashedMousePointer size={16} /><span className="hidden md:inline">Select several</span>
          </button>
        )}
      </div>

      <div className="absolute bottom-3 right-3 z-10 flex flex-col overflow-hidden rounded-xl border border-black/10 bg-white shadow">
        <button title="Zoom in" className="p-2 hover:bg-black/5" onClick={() => setCam((c) => zoomAt(c, [size.w / 2, size.h / 2], 1.25))}><Plus size={16} /></button>
        <button title="Zoom out" className="p-2 hover:bg-black/5" onClick={() => setCam((c) => zoomAt(c, [size.w / 2, size.h / 2], 0.8))}><Minus size={16} /></button>
        <button title="Fit plan" className="p-2 hover:bg-black/5" onClick={fit}><Maximize size={16} /></button>
      </div>

      {clashes.length > 0 && showFurniture && (
        <div className="absolute left-3 top-3 z-10 mr-3 rounded-lg bg-[#d23c3c] px-2.5 py-1 text-xs font-medium text-white shadow" data-testid="clash-badge">
          {clashes.length} clash{clashes.length > 1 ? 'es' : ''}: furniture overlapping, in a wall, on stairs or blocking a door
        </div>
      )}
    </div>
  )
}
