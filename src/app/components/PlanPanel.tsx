import { useEffect, useRef, useState } from 'react'
import { DoorOpen, MapPin, MousePointer2, PenLine, Ruler, RulerDimensionLine, Shapes, Sparkles, SquareDashed, TrendingUp, Trash2 } from 'lucide-react'
import { prepareImage } from '../../ai/image'
import { tracePlan } from '../../ai/tasks'
import { isConfigured, PROVIDERS } from '../../ai/providers'
import { aiReady } from '../../ai/hosted'
import { normalizeTrace } from '../../core/trace'
import { guessScale } from '../../core/ops'
import { editStair } from '../../core/floors'
import { fitToWalls, runWidths, STAIR_COLOR, stairSteps, widthTo } from '../../core/stairs'
import { isHinged } from '../../core/geometry'
import type { MarkKind, OpeningKind, PlanMark, Project, Stair, Wall } from '../../core/types'
import { doorColor, WALL_COLOR, WALL_SIDES, wallPaint, wallSideNames, type WallSide } from '../../core/paint'
import { MARK_KINDS, markKinds, markSymbol, NOTE_LENGTH } from '../../core/marks'
import { bendWall, bowOf, curveLength, refit, wholeWall } from '../../core/curve'
import { measureLength, sizeText } from '../../core/measure'
import { SizeInput } from './SizeFields'
import { toCm } from '../../core/resize'
import { WallLength } from './WallLength'
import { PlanDrop } from './PlanDrop'
import { lineUp, openFloorId } from '../../core/floors'
import { FloorSection, startFloor } from './Floors'
import { laterOnThisFloor, useStore, type Tool } from '../store'
import { deleteSelected } from '../arrange'
import { onTouch } from '../device'
import { PicturePick } from './SurfacePicture'
import { Button, Callout, Field, inputCls, Section, Spinner } from './ui'

const TOOLS: { id: Tool; label: string; icon: React.ReactNode; hint: string }[] = [
  { id: 'select', label: 'Select', icon: <MousePointer2 size={15} />, hint: 'Click to select. Drag furniture, wall ends or windows. Drag empty space to pan, scroll to zoom.' },
  { id: 'wall', label: 'Walls', icon: <PenLine size={15} />, hint: 'Click to start, click for each corner. Double-click or Enter to stop. Type a length and press Enter for an exact wall. Hold Shift for angled walls.' },
  { id: 'door', label: 'Door', icon: <DoorOpen size={15} />, hint: 'Click on a wall to add a door there. Then pick its type below, such as a folding door for a bathroom, and its colour.' },
  { id: 'window', label: 'Window', icon: <SquareDashed size={15} />, hint: 'Click on a wall to add a window there.' },
  { id: 'stairs', label: 'Stairs', icon: <TrendingUp size={15} />, hint: 'Click the middle of the first step on this floor. Click the middle of each corner where the stairs turn. Double-click the last step to finish.' },
  { id: 'room', label: 'Room', icon: <Shapes size={15} />, hint: 'Click each corner of the room. Click the first corner or press Enter to finish.' },
  { id: 'scale', label: 'Set scale', icon: <Ruler size={15} />, hint: 'Click both ends of a wall or dimension you know, then type its real length in metres or millimetres. No sizes printed? Most bedroom doors are about 0.9 m wide.' },
  { id: 'mark', label: 'Markers', icon: <MapPin size={15} />, hint: 'Pick what to mark, then click on the plan. Sockets, switches and pipes go to the nearest wall. Hold Shift to put one anywhere.' },
  { id: 'measure', label: 'Measure', icon: <RulerDimensionLine size={15} />, hint: 'Click two points to measure between them. It holds on to walls, corners and furniture, and stays on the plan. Hold Shift for any angle. To remove one, select it and press Delete.' },
]

const TOUCH_HINTS: Partial<Record<Tool, string>> = {
  select: 'Tap something to pick it, then drag to move it. Drag anywhere else to move the plan. Two fingers zoom.',
  wall: 'Touch where the wall starts and lift your finger, then do the same at each corner. While you hold, slide to get it exactly right. For an exact wall, type its length and press an arrow.',
  door: 'Tap a wall to add a door there. Then pick its type below.',
  window: 'Tap a wall to add a window there.',
  stairs: 'Tap the middle of the first step on this floor, then each corner where the stairs turn, then the last step. Press Done.',
  room: 'Tap each corner of the room, then press Done.',
  scale: 'Tap both ends of a wall or size you know, then type its real length in metres or millimetres. Most bedroom doors are about 0.9 m wide.',
  mark: 'Pick what to mark, then tap the plan. Sockets, switches and pipes go to the nearest wall.',
  measure: 'Tap two points to measure between them. It holds on to walls, corners and furniture. To remove one, tap it and press Remove it.',
}

const MarkIcon = ({ kind }: { kind: MarkKind }) => (
  <svg viewBox="-1.15 -1.15 2.3 2.3" width={16} height={16} aria-hidden fill="none" stroke="currentColor" strokeWidth={0.17} strokeLinecap="round">
    {markSymbol(kind, [0, 0], 1).map((s, i) => <path key={i} d={`M${s.pts.map((q) => q.join(' ')).join('L')}${s.closed ? 'Z' : ''}`} />)}
  </svg>
)

/** Takes the number when typing is done, because half of it is another curve. */
function BowInput({ bow, onDone }: { bow: number; onDone: (metres: number) => void }) {
  const [text, setText] = useState<string | null>(null)
  const apply = () => {
    const cm = text == null || !text.trim() ? NaN : Number(text)
    setText(null)
    if (cm >= 0 && Math.abs(cm / 100 - bow) > 0.0005) onDone(cm / 100)
  }
  return (
    <input type="number" inputMode="decimal" min={0} step="any" className={inputCls} value={text ?? Math.round(bow * 100)} onChange={(e) => setText(e.target.value)} onBlur={apply}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setText(null) }} data-testid="wall-bow" />
  )
}

const colorCls = 'h-[34px] w-12 cursor-pointer rounded-lg border border-black/12'

/** One box for the width, or one for each straight run when they differ. */
function StairWidths({ stair }: { stair: Stair }) {
  // Typing 120 passes through 1 and 12. Each is worked out from the stairs as they were.
  const start = useRef<Stair | null>(null)
  // Shown while typing, also when it is still too narrow to build.
  const [typed, setTyped] = useState<{ run?: number; metres: number } | null>(null)
  const widths = runWidths(stair), same = widths.every((w) => Math.abs(w - widths[0]) < 0.0005)
  const change = (metres: number, run?: number) => {
    const from = (start.current ??= stair)
    setTyped({ run, metres })
    if (metres < 0.3) return
    useStore.getState().update((p) => editStair(p, stair.id, () => widthTo(p.walls, from, Math.min(metres, 10), run)), `stair-w:${stair.id}:${run ?? 'all'}`)
  }
  const done = () => {
    const got = widths[typed?.run ?? 0]
    if (typed && Math.abs(got - typed.metres) > 0.004) useStore.getState().notify(`These stairs can't be ${toCm(typed.metres)} cm wide here. They are ${toCm(got)} cm.`)
    start.current = null
    setTyped(null)
  }
  return (
    <div className="flex-1">
      <Field label={same ? 'Width (cm)' : 'Width of each part (cm)'}>
        <div className="flex gap-1.5">
          {(same ? widths.slice(0, 1) : widths).map((w, i) => <SizeInput key={same ? 'all' : i} value={typed && (typed.run ?? 0) === i ? typed.metres : w} onChange={(v) => change(v, same ? undefined : i)} onDone={done} aria-label={same ? 'Width' : `Width of part ${i + 1}`} data-testid={same ? 'stairs-width' : `stairs-width-${i + 1}`} />)}
        </div>
      </Field>
    </div>
  )
}

export function PlanPanel() {
  const { project, readOnly, tool, setTool, update, ai, openSettings, notify, selection, showImage, toggle, select } = useStore()
  const [busy, setBusy] = useState(false)
  const [hint, setHint] = useState('')
  const [report, setReport] = useState<{ lines: string[]; warnings: string[] } | null>(null)
  const p = project!
  const img = p.image
  const floor = openFloorId(p)
  // What the AI said about one floor says nothing about another.
  useEffect(() => { setReport(null); setHint('') }, [floor])

  const onPlan = async (file: File) => {
    const edit = laterOnThisFloor()
    try {
      const im = await prepareImage(file, { maxSide: 2400, keepPng: true })
      edit((pr) => ({ ...pr, image: { dataUrl: im.dataUrl, width: im.width, height: im.height, scale: guessScale(im.width, im.height), scaleGuess: true, x: 0, y: 0, opacity: 0.6, visible: true } }))
      setReport(null)
      setTool('scale')
    } catch {
      notify('That image could not be read. Try a PDF, PNG or JPG.', 'error')
    }
  }

  const trace = async () => {
    if (!img) return
    if (!aiReady(ai)) { openSettings(true); notify('Connect an AI provider first, or trace by hand with the tools below.'); return }
    if (p.walls.length && !confirm('Replace the walls, doors and rooms already on this plan with the AI trace?')) return
    setBusy(true)
    setReport(null)
    const edit = laterOnThisFloor()
    const here = () => { const now = useStore.getState().project; return now?.id === p.id && openFloorId(now) === floor }
    try {
      const blob = await (await fetch(img.dataUrl)).blob()
      const send = await prepareImage(blob, { maxSide: 1568, keepPng: true })
      if (useStore.getState().readOnly) return
      const t = await tracePlan(ai, send, hint)
      const n = normalizeTrace(t, img.width, img.height, { ceiling: p.ceilingHeight })
      edit((pr) => {
        const read = { ...pr, walls: n.walls, openings: n.openings, stairs: n.stairs, rooms: n.rooms, image: pr.image ? { ...pr.image, scale: n.scale, scaleGuess: n.scaleSource === 'guess', x: 0, y: 0 } : pr.image }
        return lineUp(read)?.project ?? read
      })
      if (useStore.getState().readOnly) return
      if (!here()) { notify('The plan of the other floor is traced.'); return }
      setTool('select')
      select(null)
      setReport({
        lines: [
          `${n.walls.length} walls, ${n.openings.length} doors and windows, ${n.rooms.length} rooms${n.stairs.length ? `, ${n.stairs.length} stairs` : ''}.`,
          n.scaleSource === 'dimensions' ? 'Scale taken from the dimensions printed on the plan.' : n.scaleSource === 'room-areas' ? 'Scale taken from the room areas printed on the plan.' : 'Scale is a guess: use Set scale.',
          ...(t.notes ? [`Model notes: ${t.notes}`] : []),
        ],
        warnings: n.warnings,
      })
    } catch (e) {
      notify((e as Error).message || 'Tracing failed.', 'error')
    } finally {
      setBusy(false)
    }
  }

  const selWall = selection?.type === 'wall' ? p.walls.find((w) => w.id === selection.id) : undefined
  const selRow = selWall ? wholeWall(p.walls, selWall.id) : [], row = new Set(selRow.map((w) => w.id))
  const sideNames = selWall && wallSideNames(selWall, p.rooms)
  const setWallColor = (patch: Partial<Pick<Wall, `${WallSide}Color` | `${WallSide}Picture`>>, key?: string) => update((pr) => ({ ...pr, walls: pr.walls.map((w) => (row.has(w.id) ? { ...w, ...patch } : w)) }), key)
  const selOpening = selection?.type === 'opening' ? p.openings.find((o) => o.id === selection.id) : undefined
  /** In a curve, a door or window has a straight piece of its own width. */
  const sized = (pr: Project, wider: boolean) => (wider && selOpening ? refit(pr, selOpening.wallId) : pr)
  const bend = (bow: number) => selWall && update((pr) => bendWall(pr, selWall.id, bow))
  const selStair = selection?.type === 'stair' ? p.stairs?.find((s) => s.id === selection.id) : undefined
  const selMeasure = selection?.type === 'measure' ? p.measures?.find((m) => m.id === selection.id) : undefined
  const markKind = useStore((s) => s.markKind)
  const selMark = selection?.type === 'mark' ? p.marks?.find((m) => m.id === selection.id) : undefined
  const setMark = (patch: Partial<PlanMark>, key?: string) => update((pr) => ({ ...pr, marks: pr.marks?.map((m) => (m.id === selMark?.id ? { ...m, ...patch } : m)) }), key)
  const setStair = (patch: Partial<Stair>, key?: string) => selStair && update((pr) => editStair(pr, selStair.id, (s) => ({ ...s, ...patch })), key)
  const turnStair = (direction: Stair['direction']) => {
    setStair({ direction })
    const now = useStore.getState().project?.stairs?.find((s) => s.id === selStair?.id)
    if (now && now.direction !== direction) notify(`There is no floor ${direction === 'down' ? 'below' : 'above'} this one yet, so these stairs go ${now.direction}.`)
  }
  const fitStair = () => {
    if (!selStair) return
    const to = fitToWalls(p.walls, selStair)
    if (to === selStair) notify('No wall within 75 cm that these stairs do not already touch. Drag a side to the wall instead.')
    else update((pr) => editStair(pr, selStair.id, () => to))
  }
  const toolHint = onTouch() ? TOUCH_HINTS[tool] : TOOLS.find((t) => t.id === tool)?.hint

  return (
    <div>
      <FloorSection />
      <Section title="Floor plan">
        {!img ? (
          <PlanDrop onPlan={onPlan} testId="plan-upload">
            <span className="font-medium">Upload a floor plan</span>
            <span className="text-xs text-[#8a847a]">A PDF, a brochure image, a photo of a printed plan, or a screenshot</span>
          </PlanDrop>
        ) : (
          <div className="space-y-2.5">
            <Field label="Help the AI (optional)" hint="For example: the area table is in square feet, or ignore the second unit on the right.">
              <textarea value={hint} onChange={(e) => setHint(e.target.value)} rows={2} className={inputCls} />
            </Field>
            <Button variant="primary" className="w-full" onClick={trace} disabled={readOnly || busy} data-testid="trace-button">
              {busy ? <Spinner label="Tracing walls, doors and rooms…" /> : <><Sparkles size={15} /> Trace with {isConfigured(ai) ? PROVIDERS[ai.active].label.split(' ')[0] : 'AI'}</>}
            </Button>
            {busy && <p className="text-xs text-[#8a847a]">This can take up to a minute or two with the strongest models.</p>}
            {report && (
              <Callout tone={report.warnings.length ? 'warn' : 'info'}>
                {report.lines.map((l) => <div key={l}>{l}</div>)}
                {report.warnings.map((w) => <div key={w} className="mt-1">{w}</div>)}
                <div className="mt-1">Check it against the plan, fix anything with the tools below, then confirm the scale.</div>
              </Callout>
            )}
            <div className="flex items-center gap-2 text-xs">
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={showImage} onChange={() => toggle('showImage')} /> Show plan image</label>
              <input type="range" min={0.1} max={1} step={0.05} value={img.opacity} onChange={(e) => update((pr) => ({ ...pr, image: pr.image && { ...pr.image, opacity: +e.target.value } }), 'opacity')} className="flex-1 accent-[#2f6f5e]" title="Image opacity" />
            </div>
            <PlanDrop onPlan={onPlan}><span className="text-xs">Replace the plan (picture or PDF)</span></PlanDrop>
          </div>
        )}
      </Section>

      <Section title="Tools">
        <div className="grid grid-cols-3 gap-1.5">
          {TOOLS.map((t) => (
            <button key={t.id} onClick={() => setTool(t.id)} data-testid={`tool-${t.id}`}
              className={`flex flex-col items-center gap-1 rounded-lg border px-1 py-2 text-xs font-medium transition ${tool === t.id ? 'border-[#2f6f5e] bg-[#2f6f5e] text-white' : 'border-black/10 bg-white hover:bg-black/5'}`}>
              {t.icon}{t.label}
            </button>
          ))}
        </div>
        {tool === 'mark' && (
          <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="What to mark">
            {markKinds.map((k) => (
              <button key={k} aria-pressed={markKind === k} onClick={() => useStore.setState({ markKind: k })} data-testid={`mark-${k}`}
                className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${markKind === k ? 'border-[#7a3b9a] bg-[#7a3b9a]/10 text-[#4d2363]' : 'border-black/10 bg-white hover:bg-black/5'}`}><MarkIcon kind={k} />{MARK_KINDS[k].label}</button>
            ))}
          </div>
        )}
        {toolHint && <p className="mt-2 text-xs leading-snug text-[#6b665e]">{toolHint}</p>}
      </Section>

      {selWall && (
        <Section title="Selected wall" reveal={selWall.id} aside={<button title="Delete wall" aria-label="Delete wall" className="text-[#b42f2f]" onClick={deleteSelected} data-testid="delete-selected"><Trash2 size={15} /></button>}>
          {selRow.length > 1 ? <p className="mb-2.5 text-sm">{sizeText(curveLength(selRow))} long, measured along the curve.</p> : <>
            <WallLength key={selWall.id} wall={selWall} />
            <p className="mb-2.5 mt-1 text-xs text-[#8a847a]">From wall face to wall face, as a tape measure shows it. Press Enter. The walls and rooms joined to it follow.</p>
          </>}
          <div className="mb-2.5 rounded-lg border border-black/10 p-2" data-testid="wall-curve">
            <Field label="Curve: how far the middle stands out (cm)"><BowInput key={selWall.id} bow={Math.abs(bowOf(selRow))} onDone={(v) => bend(v * (bowOf(selRow) < 0 ? -1 : 1))} /></Field>
            {selRow.length > 1
              ? <div className="grid grid-cols-2 gap-2"><Button onClick={() => bend(-bowOf(selRow))} data-testid="wall-bow-flip">Other side</Button><Button onClick={() => bend(0)} data-testid="wall-straight">Make straight</Button></div>
              : <p className="text-xs text-[#8a847a]">Or drag the diamond in the middle of the wall on the plan.</p>}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Thickness (cm)"><input type="number" className={inputCls} value={Math.round(selWall.thickness * 100)} onChange={(e) => update((pr) => ({ ...pr, walls: pr.walls.map((w) => (row.has(w.id) ? { ...w, thickness: Math.max(0.03, +e.target.value / 100) } : w)) }), 'wall-th')} /></Field>
            <Field label="Height (cm)"><input type="number" className={inputCls} value={Math.round(selWall.height * 100)} onChange={(e) => update((pr) => ({ ...pr, walls: pr.walls.map((w) => (row.has(w.id) ? { ...w, height: Math.max(0.3, +e.target.value / 100) } : w)) }), 'wall-h')} /></Field>
          </div>
          <div className={`grid gap-2 ${selWall.leftPicture || selWall.rightPicture ? '' : 'grid-cols-2'}`}>
            {WALL_SIDES.map((side) => (
              <div key={side}><Field label={`Colour: ${sideNames![side]}`}>
                <input type="color" className={colorCls} value={wallPaint(selWall, side, p.rooms)[0]?.color ?? WALL_COLOR} onChange={(e) => setWallColor({ [`${side}Color`]: e.target.value, [`${side}Picture`]: undefined }, `wcol:${selWall.id}:${side}`)} data-testid={`wall-color-${side}`} />
              </Field>
              <PicturePick key={`${selWall.id}${side}`} testId={`wall-picture-${side}`} what="Your picture" width={0.53} picture={selWall[`${side}Picture`]}
                onChange={(picture, color) => setWallColor({ [`${side}Picture`]: picture, ...(color ? { [`${side}Color`]: color } : !picture && { [`${side}Color`]: undefined }) }, color || !picture ? undefined : `wpic:${selWall.id}:${side}`)} /></div>
            ))}
          </div>
          {(selWall.leftColor || selWall.rightColor) && <Button className="mb-2.5" onClick={() => setWallColor({ leftColor: undefined, rightColor: undefined, leftPicture: undefined, rightPicture: undefined })} data-testid="wall-color-reset">Use the room's walls</Button>}
          <p className="mb-2 text-xs text-[#8a847a]">To paint a whole room at once, click the room and pick its wall colour or picture.</p>
          <p className="text-xs text-[#8a847a]">Drag the round handles to move its ends.{!onTouch() && ' Press Delete to remove it.'}</p>
        </Section>
      )}

      {selMeasure && (
        <Section title="Selected measurement" reveal={selMeasure.id}>
          <p className="mb-2 text-sm">{sizeText(measureLength(selMeasure))}</p>
          <Button variant="danger" onClick={() => { update((pr) => ({ ...pr, measures: pr.measures?.filter((m) => m.id !== selMeasure.id) })); select(null) }} data-testid="delete-measure">Remove it</Button>
          <p className="mt-2 text-xs text-[#8a847a]">Drag a round handle to move one end.</p>
        </Section>
      )}

      {selMark && (
        <Section key={selMark.id} title={selMark.kind === 'note' ? 'Selected note' : 'Selected marker'} reveal={selMark.id} aside={<button title="Delete it" aria-label="Delete it" className="text-[#b42f2f]" onClick={deleteSelected} data-testid="delete-selected"><Trash2 size={15} /></button>}>
          <Field label={selMark.kind === 'note' ? 'Your note' : 'Note (optional)'}>
            <textarea autoFocus={selMark.kind === 'note' && !selMark.text} rows={selMark.kind === 'note' ? 3 : 2} maxLength={NOTE_LENGTH} className={inputCls} placeholder={MARK_KINDS[selMark.kind].hint} value={selMark.text ?? ''} onChange={(e) => setMark({ text: e.target.value || undefined }, `mtext:${selMark.id}`)} data-testid="mark-text" />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Type">
              <select className={inputCls} value={selMark.kind} onChange={(e) => { const kind = e.target.value as MarkKind; setMark({ kind, height: MARK_KINDS[kind].height }) }} data-testid="mark-kind">
                {markKinds.map((k) => <option key={k} value={k}>{MARK_KINDS[k].label}</option>)}
              </select>
            </Field>
            {MARK_KINDS[selMark.kind].height != null && <Field label="Height (cm)"><SizeInput value={selMark.height ?? 0} onChange={(height) => setMark({ height }, `mheight:${selMark.id}`)} data-testid="mark-height" /></Field>}
          </div>
          <p className="text-xs text-[#8a847a]">Drag it on the plan to move it.{!onTouch() && ' Press Delete to remove it.'}</p>
        </Section>
      )}

      {selOpening && (
        <Section title="Selected opening" reveal={selOpening.id} aside={<button title="Delete it" aria-label="Delete it" className="text-[#b42f2f]" onClick={deleteSelected} data-testid="delete-selected"><Trash2 size={15} /></button>}>
          <Field label="Type">
            <select className={inputCls} data-testid="opening-kind" value={selOpening.kind} onChange={(e) => update((pr) => ({ ...pr, openings: pr.openings.map((o) => (o.id === selOpening.id ? { ...o, kind: e.target.value as OpeningKind, sill: e.target.value === 'window' ? (o.sill || 0.9) : 0 } : o)) }))}>
              <option value="door">Door</option><option value="double-door">Double door</option><option value="sliding-door">Sliding door</option><option value="folding-door">Folding door</option><option value="window">Window</option><option value="opening">Open doorway</option>
            </select>
          </Field>
          <div className="grid grid-cols-3 gap-2">
            {(['width', 'height', 'sill'] as const).map((k) => (
              <Field key={k} label={`${k[0].toUpperCase()}${k.slice(1)} (cm)`}>
                <input type="number" className={inputCls} value={Math.round(selOpening[k] * 100)} onChange={(e) => update((pr) => sized({ ...pr, openings: pr.openings.map((o) => (o.id === selOpening.id ? { ...o, [k]: Math.max(0, +e.target.value / 100) } : o)) }, k === 'width'), `op-${k}`)} />
              </Field>
            ))}
          </div>
          {selOpening.kind.endsWith('door') && (
            <Field label={selOpening.kind === 'sliding-door' ? 'Frame colour' : 'Colour'}>
              <input type="color" className={colorCls} value={doorColor(selOpening)} onChange={(e) => update((pr) => ({ ...pr, openings: pr.openings.map((o) => (o.id === selOpening.id ? { ...o, color: e.target.value } : o)) }), `ocol:${selOpening.id}`)} data-testid="door-color" />
            </Field>
          )}
          {isHinged(selOpening.kind) && (
            <Button onClick={() => update((pr) => ({ ...pr, openings: pr.openings.map((o) => (o.id === selOpening.id ? { ...o, flip: !o.flip } : o)) }))}>{selOpening.kind === 'folding-door' ? 'Fold' : 'Swing'} the other way</Button>
          )}
        </Section>
      )}

      {selStair && (
        <Section title="Selected stairs" reveal={selStair.id} aside={<button title="Delete stairs" aria-label="Delete stairs" className="text-[#b42f2f]" onClick={deleteSelected} data-testid="delete-selected"><Trash2 size={15} /></button>}>
          <p className="mb-2 text-sm">{stairSteps(selStair).length} steps. From this floor they go:</p>
          <div className="mb-2 grid grid-cols-2 gap-2">
            {(['up', 'down'] as const).map((d) => <Button key={d} variant={selStair.direction === d ? 'primary' : 'secondary'} aria-pressed={selStair.direction === d} onClick={() => turnStair(d)} data-testid={`stairs-${d}`}>{d === 'up' ? 'Up' : 'Down'}</Button>)}
          </div>
          <div className="flex gap-2">
            <StairWidths key={selStair.id} stair={selStair} />
            <Field label="Colour"><input type="color" className={colorCls} value={selStair.color ?? STAIR_COLOR} onChange={(e) => setStair({ color: e.target.value }, `scol:${selStair.id}`)} data-testid="stairs-color" /></Field>
          </div>
          <Button className="mb-2.5 w-full" onClick={fitStair} data-testid="stairs-fit">Fit to the walls</Button>
          {!p.otherFloors?.length && (
            <div className="mb-2.5" data-testid="stairs-add-floor">
              <Button className="w-full" onClick={() => startFloor(selStair.direction === 'up' ? 'upstairs' : 'downstairs')}>Add the floor {selStair.direction === 'up' ? 'upstairs' : 'downstairs'}</Button>
              <p className="mt-1 text-xs text-[#6b665e]">With both floors in, you can take these stairs in Walk inside.</p>
            </div>
          )}
          <p className="text-xs text-[#8a847a]">Drag a square handle to move one side to the wall. Drag a round handle to move an end or corner, or the stairs to move them.{!onTouch() && ' Press Delete to remove them.'}</p>
        </Section>
      )}

      <Section title="Home">
        <Field label="Ceiling height (cm)" hint="Applies to walls you draw from now on.">
          <input type="number" className={inputCls} value={Math.round(p.ceilingHeight * 100)} onChange={(e) => update((pr) => ({ ...pr, ceilingHeight: Math.max(2, +e.target.value / 100) }), 'ceiling')} />
        </Field>
        <Button onClick={() => update((pr) => ({ ...pr, walls: pr.walls.map((w) => ({ ...w, height: pr.ceilingHeight })) }))}>Apply to all walls</Button>
      </Section>
    </div>
  )
}
