import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Copy, ImagePlus, RotateCw, Sofa, Trash2, WandSparkles, X } from 'lucide-react'
import { prepareImage, thumbnail } from '../../ai/image'
import { identifyFurniture, type FurnitureGuess } from '../../ai/tasks'
import { aiReady } from '../../ai/hosted'
import { FURNITURE_KINDS, FURNITURE_KIND_LIST, GARDEN_KINDS } from '../../core/catalog'
import { BATHROOM_KINDS, fixtureRooms, KITCHEN_KINDS, LAUNDRY_KINDS, placeFixture } from '../../core/fixtures'
import { clearances, gapText, SIDES } from '../../core/clearance'
import { findClashes } from '../../core/geometry'
import { uid, type FurnitureItem, type FurnitureKind } from '../../core/types'
import { toCm } from '../../core/resize'
import { withAllStairs } from '../../core/floors'
import { deletePicked, dropPoint, gardenPoint, duplicatePicked, pickedIds, pickPiece, turnPicked } from '../arrange'
import { onTouch } from '../device'
import { useStore } from '../store'
import { LookReal, openLibrary } from './Library'
import { PiecesActions } from './PiecesActions'
import { RealLook } from './RealLook'
import { ItemSize, SizeInput, SIZES } from './SizeFields'
import { Button, Callout, DropZone, Field, inputCls, Section, Spinner } from './ui'

const cmInput = (v: number) => Math.round(v * 100)
const addKinds = [...FURNITURE_KIND_LIST].sort((a, b) =>
  Number(a === 'other') - Number(b === 'other') || FURNITURE_KINDS[a].label.localeCompare(FURNITURE_KINDS[b].label)
)

export function FurniturePanel() {
  const { project, selection, select, update, readOnly, ai, openSettings, notify } = useStore()
  const p = project!
  const [photos, setPhotos] = useState<File[]>([])
  const [hint, setHint] = useState('')
  const [busy, setBusy] = useState(false)
  const [guess, setGuess] = useState<(FurnitureGuess & { photo?: string }) | null>(null)
  const [addKind, setAddKind] = useState<FurnitureKind>('sofa')
  const lastRoom = useStore((s) => (s.selection?.type === 'room' ? s.selection.id : undefined))

  // Stairs drawn on the next floor come out on this one too.
  const here = useMemo(() => withAllStairs(p), [p.walls, p.openings, p.stairs, p.rooms, p.furniture, p.floor, p.otherFloors]) // eslint-disable-line react-hooks/exhaustive-deps
  const clashes = useMemo(() => findClashes(here), [here]) // eslint-disable-line react-hooks/exhaustive-deps
  const clashIds = useMemo(() => new Set(clashes.flatMap((c) => (c.kind === 'furniture' ? [c.a, c.b] : [c.item]))), [clashes])
  const item = selection?.type === 'furniture' ? p.furniture.find((f) => f.id === selection.id) : undefined
  const picked = pickedIds(selection)

  const gaps = useMemo(() => (item ? clearances(here, item) : []), [p.walls, p.openings, p.stairs, p.furniture, item]) // eslint-disable-line react-hooks/exhaustive-deps

  // Picking a piece on the plan, in 3D or in the list brings its settings into view. Adding one leaves the Add buttons in place.
  const details = useRef<HTMLDivElement>(null), added = useRef<string | null>(null)
  useEffect(() => { if (item && item.id !== added.current) details.current?.scrollIntoView({ block: 'start' }) }, [item?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const identify = async () => {
    if (!photos.length) return
    if (!aiReady(ai)) { openSettings(true); notify('Connect an AI provider to identify furniture from photos, or add pieces by type below.'); return }
    setBusy(true)
    setGuess(null)
    try {
      const imgs = await Promise.all(photos.slice(0, 3).map((f) => prepareImage(f, { maxSide: 1024 })))
      if (useStore.getState().readOnly) return
      const g = await identifyFurniture(ai, imgs, hint)
      setGuess({ ...g, photo: await thumbnail(photos[0], 1024) })
      if (useStore.getState().readOnly) notify('Your result is here. Start editing to place it.')
    } catch (e) {
      notify((e as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const show = (it: FurnitureItem) => {
    update((pr) => ({ ...pr, furniture: [...pr.furniture, it] }))
    added.current = it.id
    select({ type: 'furniture', id: it.id })
    useStore.getState().showFurniture || useStore.getState().toggle('showFurniture')
  }

  const addFixture = (kind: FurnitureKind) => {
    const { label, w, d, h, color, accent, elevation } = FURNITURE_KINDS[kind]
    const base = { id: uid('item'), kind, name: label, w, d, h, color, accent, elevation, sizeSource: 'manual' as const }
    const placed = placeFixture(here, base, fixtureRooms(p, kind, { roomId: lastRoom, itemId: item?.id }))
    if (!placed) { const [x, y] = dropPoint(p); show({ ...base, x, y, rotation: 0 }); return }
    show(placed.item)
    if (!placed.fits) notify(`No clear wall space for the ${label.toLowerCase()} in ${placed.room.name}. Make it smaller or move it.`)
  }

  const place = (base: Omit<FurnitureItem, 'id' | 'x' | 'y' | 'rotation'>) => {
    const [x, y] = dropPoint(p, lastRoom)
    const it: FurnitureItem = { ...base, id: uid('item'), x, y, rotation: 0 }
    show(it)
    return it
  }

  const addGarden = (kind: FurnitureKind) => {
    const { label, ...size } = FURNITURE_KINDS[kind], [x, y] = gardenPoint(p, size, lastRoom)
    show({ ...size, kind, name: label, id: uid('item'), x, y, rotation: 0, sizeSource: 'manual' })
  }

  const addGuess = () => {
    if (!guess) return
    place({ kind: guess.kind, name: guess.name, w: guess.w, d: guess.d, h: guess.h, color: guess.color, accent: guess.accent, elevation: FURNITURE_KINDS[guess.kind].elevation, photo: guess.photo, notes: guess.notes, sizeSource: guess.sizeSource })
    setGuess(null); setPhotos([]); setHint('')
  }

  const setItem = (patch: Partial<FurnitureItem>, key?: string) => item && update((pr) => ({ ...pr, furniture: pr.furniture.map((f) => (f.id === item.id ? { ...f, ...patch } : f)) }), key)

  return (
    <div>
      <div className="space-y-2 px-4 pt-4"><Button variant="primary" className="w-full" onClick={() => openLibrary()} data-testid="panel-library"><Sofa size={15} /> Choose from the furniture library</Button>
        {!readOnly && <LookReal />}
        <Button disabled={readOnly} className="w-full" onClick={() => useStore.setState({ addOpen: true })} data-testid="panel-add"><ImagePlus size={15} /> Add several pieces at once</Button>
        {p.rooms.length > 0 && <Button className="w-full" onClick={() => useStore.setState({ suggestOpen: true })} data-testid="panel-suggest"><WandSparkles size={15} /> Suggest a layout for empty rooms</Button>}
      </div>
      <Section title="Add from photos">
        {!guess ? (
          <div className="space-y-2">
            <DropZone onFiles={(f) => setPhotos([...photos, ...f].slice(0, 3))} multiple testId="furniture-upload">
              <span className="flex items-center gap-1.5 font-medium"><ImagePlus size={15} /> Photos of one piece</span>
              <span className="text-xs text-[#8a847a]">Up to 3 angles. Clutter on it is ignored.</span>
            </DropZone>
            {photos.length > 0 && (
              <div className="flex gap-1.5">
                {photos.map((f, i) => (
                  <div key={i} className="relative">
                    <img src={URL.createObjectURL(f)} className="h-14 w-14 rounded-lg object-cover" alt="" />
                    <button className="absolute -right-1 -top-1 rounded-full bg-black/70 p-0.5 text-white" onClick={() => setPhotos(photos.filter((_, j) => j !== i))}><X size={11} /></button>
                  </div>
                ))}
              </div>
            )}
            <Field label="Product name or link (optional)" hint="Helps the AI use the real size, e.g. IKEA MALM queen or a store link.">
              <input className={inputCls} value={hint} onChange={(e) => setHint(e.target.value)} />
            </Field>
            <Button variant="primary" className="w-full" disabled={readOnly || !photos.length || busy} onClick={identify} data-testid="identify-button">
              {busy ? <Spinner label="Identifying…" /> : 'Identify and size it'}
            </Button>
          </div>
        ) : (
          <div className="space-y-2" data-testid="furniture-guess">
            <div className="flex gap-2.5">
              {guess.photo && <img src={guess.photo} className="h-16 w-16 rounded-lg object-cover" alt="" />}
              <div className="min-w-0 flex-1 text-sm">
                <input className={`${inputCls} mb-1 font-medium`} value={guess.name} onChange={(e) => setGuess({ ...guess, name: e.target.value })} />
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${guess.sizeSource === 'catalog' ? 'bg-[#2f6f5e]/12 text-[#24453c]' : 'bg-[#c98a1e]/15 text-[#6b4a10]'}`}>{guess.sizeSource === 'catalog' ? 'Published size' : `Estimated · ${guess.confidence} confidence`}</span>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {SIZES.map(([k, label]) => (
                <Field key={k} label={`${label} cm`}><SizeInput value={guess[k]} onChange={(v) => setGuess({ ...guess, [k]: v })} /></Field>
              ))}
            </div>
            {guess.notes && <p className="text-xs text-[#6b665e]">{guess.notes}</p>}
            <div className="flex gap-2">
              <Button variant="primary" className="flex-1" disabled={readOnly} onClick={addGuess} data-testid="place-guess">Place on the plan</Button>
              <Button onClick={() => setGuess(null)}>Cancel</Button>
            </div>
          </div>
        )}
      </Section>

      <Section title="Add by type">
        <div className="flex gap-2">
          <select className={inputCls} value={addKind} onChange={(e) => setAddKind(e.target.value as FurnitureKind)}>
            {addKinds.map((k) => <option key={k} value={k}>{FURNITURE_KINDS[k].label}</option>)}
          </select>
          <Button onClick={() => { const d = FURNITURE_KINDS[addKind]; place({ kind: addKind, name: d.label, w: d.w, d: d.d, h: d.h, color: d.color, accent: d.accent, elevation: d.elevation, sizeSource: 'manual' }) }}>Add</Button>
        </div>
      </Section>

      <Section title="Bathroom fixtures">
        <div className="grid grid-cols-2 gap-2">
          {BATHROOM_KINDS.map((k) => <Button key={k} onClick={() => addFixture(k)} data-testid={`add-${k}`}>{FURNITURE_KINDS[k].label}</Button>)}
        </div>
        <p className="mt-2 text-xs text-[#8a847a]">Goes against a wall in the selected room, or in the next bathroom with space for it.</p>
      </Section>

      <Section title="Kitchen and laundry">
        {p.rooms.length > 0 && <Button className="mb-2 w-full" onClick={() => useStore.setState({ suggestOpen: 'kitchen' })} data-testid="panel-suggest-kitchen"><WandSparkles size={15} /> Suggest a kitchen layout</Button>}
        <div className="grid grid-cols-2 gap-2">
          {[...KITCHEN_KINDS, ...LAUNDRY_KINDS].map((k) => <Button key={k} onClick={() => addFixture(k)} data-testid={`add-${k}`}>{FURNITURE_KINDS[k].label}</Button>)}
        </div>
        <p className="mt-2 text-xs text-[#8a847a]">Pieces line up side by side along the wall. Wall cabinets hang above the counter. Pick a room first to choose where they go.</p>
      </Section>

      <Section title="Garden and outside">
        <div className="grid grid-cols-2 gap-2">
          {GARDEN_KINDS.map((k) => <Button key={k} onClick={() => addGarden(k)} data-testid={`add-${k}`}>{FURNITURE_KINDS[k].label}</Button>)}
        </div>
        <p className="mt-2 text-xs text-[#8a847a]">Goes in your garden or balcony, or next to the home when there is none. For a lawn, draw a room outside with the Room tool and pick Grass as its floor.</p>
      </Section>

      {picked.length > 1 && (
        <Section title={`${picked.length} pieces picked`}>
          <div className="-mx-2 flex flex-wrap" data-testid="panel-pieces"><PiecesActions /></div>
          <p className="mt-1.5 text-xs text-[#8a847a]">Drag one of them on the plan to move them all. A group is picked with one click. Double-click a piece on the plan to pick only that one.</p>
        </Section>
      )}

      {item && (
        <div ref={details}><Section title="Selected piece" aside={
          <div className="flex gap-1">
            <button title="Rotate 90°" className="rounded p-1 hover:bg-black/5" onClick={() => turnPicked(90)}><RotateCw size={15} /></button>
            <button title="Duplicate" className="rounded p-1 hover:bg-black/5" onClick={duplicatePicked}><Copy size={15} /></button>
            <button title="Delete" className="rounded p-1 text-[#b42f2f] hover:bg-black/5" onClick={deletePicked}><Trash2 size={15} /></button>
          </div>
        }>
          {clashIds.has(item.id) && <div className="mb-2"><Callout tone="error">This piece overlaps something, sits in a wall, or blocks a door.</Callout></div>}
          <div className="grid grid-cols-3 gap-2" key={`size:${item.id}`}>
            {SIZES.map(([k, label]) => <Field key={k} label={`${label} cm`}><ItemSize item={item} side={k} data-testid={`size-${k}`} /></Field>)}
          </div>
          {gaps.length > 0 && (
            <div className="mb-3 rounded-lg border border-black/10 bg-white px-3 py-2 text-sm" data-testid="space-around">
              <h4 className="mb-1 text-xs font-medium text-[#4a463f]">Space around it</h4>
              <dl className="grid grid-cols-[auto_auto_1fr] gap-x-3 gap-y-0.5">
                {SIDES.map((side) => {
                  const g = gaps.find((x) => x.side === side)
                  return (
                    <div key={side} className="contents">
                      <dt className="capitalize text-[#6b665e]">{side}</dt>
                      <dd className="font-medium tabular-nums">{!g ? 'Open' : g.distance < 0.01 ? 'Touching' : gapText(g.distance)}</dd>
                      <dd className="truncate text-[#6b665e]">{g && (g.distance < 0.01 ? g.to : `to ${g.to}`)}</dd>
                    </div>
                  )
                })}
              </dl>
              <p className="mt-1.5 text-xs text-[#8a847a]">Allow about 60 cm to walk past. Left and right are as you face its front.</p>
            </div>
          )}
          <RealLook key={item.id} item={item} onChange={setItem} />
          <Field label="Name"><input className={inputCls} value={item.name} onChange={(e) => setItem({ name: e.target.value }, `iname:${item.id}`)} /></Field>
          <Field label="Type">
            <select className={inputCls} value={item.kind} onChange={(e) => setItem({ kind: e.target.value as FurnitureKind })}>
              {FURNITURE_KIND_LIST.map((k) => <option key={k} value={k}>{FURNITURE_KINDS[k].label}</option>)}
            </select>
          </Field>
          <div className={`grid ${item.model ? '' : 'grid-cols-[auto_auto_1fr]'} items-end gap-2`}>
            {!item.model && <><Field label="Colour"><input type="color" className="h-[34px] w-12 cursor-pointer rounded-lg border border-black/12" value={item.color} onChange={(e) => setItem({ color: e.target.value }, `icol:${item.id}`)} /></Field>
            <Field label="Accent"><input type="color" className="h-[34px] w-12 cursor-pointer rounded-lg border border-black/12" value={item.accent ?? item.color} onChange={(e) => setItem({ accent: e.target.value }, `iacc:${item.id}`)} /></Field></>}
            <Field label={`Rotation ${Math.round(item.rotation)}°`}><input type="range" min={0} max={359} step={1} value={item.rotation} onChange={(e) => setItem({ rotation: +e.target.value }, `irot:${item.id}`)} className="w-full accent-[#2f6f5e]" /></Field>
          </div>
          <Field label="Raised off the floor (cm)" hint="For pieces that hang on the wall or sit on something. A TV dragged onto a cabinet is raised for you.">
            <input type="number" className={inputCls} value={cmInput(item.elevation ?? 0)} onChange={(e) => setItem({ elevation: Math.max(0, +e.target.value) / 100 || undefined }, `ielev:${item.id}`)} />
          </Field>
          <p className="text-xs text-[#8a847a]">Drag it on the plan to move it, or drag its edges and corners to resize it. It meets walls and lines up with pieces nearby. Hold Shift to move it freely. R rotates 90°, Shift+R 15°, arrow keys nudge.</p>
        </Section></div>
      )}

      <Section title={`Your furniture (${p.furniture.length})`}>
        {!p.furniture.length && <p className="text-sm text-[#6b665e]">Nothing yet. Add pieces from photos or by type.</p>}
        {p.furniture.length > 1 && <p className="mb-2 text-xs text-[#8a847a]">{onTouch() ? 'To pick several, use the Select several button on the plan.' : 'Hold Shift and click to pick several.'}</p>}
        <ul className="space-y-1">
          {p.furniture.map((f) => <Row key={f.id} f={f} isPicked={picked.includes(f.id)} clash={clashIds.has(f.id)} />)}
        </ul>
      </Section>
    </div>
  )
}

/** A piece in the list. It is drawn again only when it changes, and not when another one moves. */
const Row = memo(function Row({ f, isPicked, clash }: { f: FurnitureItem; isPicked: boolean; clash: boolean }) {
  return (
    <li>
      <button onClick={(e) => (e.shiftKey || e.ctrlKey || e.metaKey ? pickPiece(f.id, true) : useStore.getState().select({ type: 'furniture', id: f.id }))} className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm ${isPicked ? 'bg-[#2f6f5e]/10 ring-1 ring-[#2f6f5e]/30' : 'hover:bg-black/5'}`}>
        {f.photo ? <img src={f.photo} className="h-6 w-6 flex-none rounded object-cover" alt="" /> : <span className="h-6 w-6 flex-none rounded border border-black/15" style={{ background: f.color }} />}
        <span className="flex-1 truncate">{f.name}</span>
        {clash && <AlertTriangle size={14} className="flex-none text-[#d23c3c]" />}
        <span className="text-[11px] tabular-nums text-[#8a847a]">{toCm(f.w)}×{toCm(f.d)}</span>
      </button>
    </li>
  )
})
