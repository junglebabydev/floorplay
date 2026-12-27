// Offers furnished layouts for the empty rooms of the open home. Worked out on the device, no AI.
import { useEffect, useMemo, useState } from 'react'
import { Check, Droplet, WandSparkles, X } from 'lucide-react'
import { withAllStairs } from '../../core/floors'
import { pointInPolygon, roomAreaText } from '../../core/geometry'
import { scaleIsGuess } from '../../core/ops'
import { onNearestWall } from '../../core/kitchen'
import { RoomSpace, WIDE_WALKWAY } from '../../core/roomspace'
import { layoutText, ROOM_USES, roomsToFurnish, guessUse, suggestLayouts, type Layout, type RoomUse } from '../../core/suggest'
import type { Project, Room, Vec2 } from '../../core/types'
import { useStore } from '../store'
import { RoomSketch } from './RoomSketch'
import { Button, Callout, inputCls, Spinner } from './ui'

const walkText = (m: number) => (m >= WIDE_WALKWAY ? 'Paths 1 m wide or more' : `Paths at least ${Math.round(m * 100)} cm wide`)

/** The home without what stands in some of its rooms. */
function cleared<T extends Pick<Project, 'rooms' | 'furniture'>>(home: T, ids: string[]): T {
  const rooms = home.rooms.filter((r) => ids.includes(r.id))
  return rooms.length ? { ...home, furniture: home.furniture.filter((f) => !rooms.some((r) => pointInPolygon([f.x, f.y], r.polygon))) } : home
}

export function SuggestLayouts() {
  const { project, update, select, notify, setTool } = useStore()
  // The home as it was when this opened: nothing changes behind the dialog.
  // With the stairs of the floors above and below, so nothing is put where they come through.
  const [before] = useState(() => withAllStairs(project!))
  const [kitchenOnly] = useState(() => useStore.getState().suggestOpen === 'kitchen')
  /** Kitchens to do again: what is in them makes way for the new one. */
  const [redo, setRedo] = useState<string[]>([])
  const home = useMemo(() => cleared(before, redo), [before, redo])
  const { empty, furnished } = useMemo(() => roomsToFurnish(home), [home])
  const [uses, setUses] = useState<Record<string, RoomUse | ''>>(() => Object.fromEntries(empty.map(({ room, use }) => [room.id, use && (!kitchenOnly || use === 'kitchen') ? use : ''])))
  /** Where the water comes out of the wall, by room, and the room it is being marked in. */
  const [pipes, setPipes] = useState<Record<string, Vec2>>({})
  const [marking, setMarking] = useState<string | null>(null)
  /** Layouts by room and use, so changing a use back and forth is instant. */
  const [layouts, setLayouts] = useState<Record<string, Layout[]>>({})
  /** The chosen layout of each room, or -1 to leave it empty. The first one until somebody chooses. */
  const [chosen, setChosen] = useState<Record<string, number>>({})
  const close = () => useStore.setState({ suggestOpen: false })
  const keyOf = (id: string) => `${id}|${uses[id]}|${uses[id] === 'kitchen' ? pipes[id] ?? '' : ''}`

  // One room at a time, so the page keeps responding.
  const next = empty.find(({ room }) => uses[room.id] && !layouts[keyOf(room.id)])?.room
  useEffect(() => {
    if (!next) return
    const key = keyOf(next.id), use = uses[next.id] as RoomUse
    const t = setTimeout(() => { const found = suggestLayouts(home, next, use, pipes[next.id]); setLayouts((l) => ({ ...l, [key]: found })) }, 20)
    return () => clearTimeout(t)
  }, [next, uses, pipes]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  const shown = empty.filter(({ room }) => uses[room.id]), left = empty.filter(({ room }) => !uses[room.id])
  const picks = shown.flatMap(({ room }) => layouts[keyOf(room.id)]?.[chosen[keyOf(room.id)] ?? 0] ?? [])
  const setUse = (id: string, use: RoomUse | '') => setUses({ ...uses, [id]: use })

  const add = () => {
    const items = picks.flatMap((l) => l.items), again = redo.filter((id) => uses[id] && layouts[keyOf(id)]?.[chosen[keyOf(id)] ?? 0])
    update((pr) => ({ ...pr, furniture: [...cleared(pr, again).furniture, ...items] }))
    select(null)
    if (!useStore.getState().showFurniture) useStore.getState().toggle('showFurniture')
    close()
    notify(`${items.length} pieces added to ${picks.length} room${picks.length > 1 ? 's' : ''}. Drag any piece on the plan to move it.`, 'info', true)
  }

  const again = (room: Room) => { setUses({ ...uses, [room.id]: 'kitchen' }); setRedo([...redo, room.id]) }
  const mark = (room: Room, at: Vec2) => { const spot = onNearestWall(new RoomSpace(home, room), at); if (spot) setPipes({ ...pipes, [room.id]: spot }); setMarking(null) }

  const useSelect = (id: string, name: string) => (
    <select className={`${inputCls} !w-auto !py-1`} value={uses[id]} aria-label={`What ${name} is used for`} onChange={(e) => setUse(id, e.target.value as RoomUse | '')} data-testid={`use-${id}`}>
      <option value="">Leave empty</option>
      {(Object.keys(ROOM_USES) as RoomUse[]).map((u) => <option key={u} value={u}>{ROOM_USES[u]}</option>)}
    </select>
  )

  return (
    <div className="fixed inset-0 z-[45] flex items-center justify-center bg-black/35 p-3 sm:p-4">
      <div className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-[#fbfaf8] shadow-2xl" role="dialog" aria-modal="true" aria-label="Suggested layouts" data-testid="suggest-layouts">
        <div className="flex items-center justify-between border-b border-black/8 px-5 py-3.5">
          <h2 className="flex items-center gap-2 text-base font-semibold"><WandSparkles size={17} /> Suggested layouts</h2>
          <button onClick={close} aria-label="Close" className="rounded p-1 hover:bg-black/5"><X size={18} /></button>
        </div>
        <div className="space-y-7 overflow-y-auto px-5 py-4">
          <p className="text-sm text-[#6b665e]">Pick one for each room. Every piece has a common real size and fits, with doors kept clear and room to walk. You can move, resize or swap anything afterwards.</p>
          {home.image && scaleIsGuess(home.image) && (
            <Callout tone="warn">
              The size of this plan is only a guess, so these may not fit your real rooms. <button className="font-semibold underline" onClick={() => { close(); useStore.setState({ view: 'split' }); setTool('scale') }}>Set the scale first</button>
            </Callout>
          )}
          {!empty.length && <Callout>{home.rooms.length ? 'Every room already has furniture. Layouts are only suggested for empty rooms, so yours stays as it is.' : 'There are no rooms on this plan yet. Draw them with the Room tool first.'}</Callout>}
          {shown.map(({ room }) => {
            const key = keyOf(room.id), options = layouts[key], pickAt = chosen[key] ?? 0
            return (
              <section key={room.id} data-testid={`suggest-${room.id}`}>
                <div className="mb-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <h3 className="font-semibold">{room.name}</h3>
                  <span className="text-sm tabular-nums text-[#8a847a]">{roomAreaText(room)} m²</span>
                  <span className="ml-auto">{useSelect(room.id, room.name)}</span>
                </div>
                {uses[room.id] === 'kitchen' && (
                  <div className="mb-3 rounded-xl border border-[#1f6fb8]/25 bg-[#f1f6fb] px-3 py-2.5 text-sm" data-testid="pipe">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                      <Droplet size={16} className="flex-none text-[#1f6fb8]" />
                      <span className="min-w-[180px] flex-1">{marking === room.id ? 'Tap the wall where the water pipe comes out.' : pipes[room.id] ? 'The sink stays within 60 cm of the water pipe you marked.' : 'Do you know where the water pipe is? Mark it and the sink goes there.'}</span>
                      {marking === room.id ? <Button onClick={() => setMarking(null)}>Cancel</Button> : <Button onClick={() => setMarking(room.id)} data-testid="mark-pipe">{pipes[room.id] ? 'Move it' : 'Mark the pipe'}</Button>}
                      {pipes[room.id] && marking !== room.id && <Button variant="ghost" onClick={() => { const { [room.id]: _gone, ...rest } = pipes; setPipes(rest) }}>Forget it</Button>}
                    </div>
                    {marking === room.id && <div className="mt-2 h-72 rounded-lg bg-white p-2" data-testid="pipe-plan"><RoomSketch home={home} room={room} items={[]} pipe={pipes[room.id]} onPick={(at) => mark(room, at)} /></div>}
                  </div>
                )}
                {!options ? <div className="py-6"><Spinner label="Trying layouts…" /></div> : !options.length ? (
                  <Callout>{pipes[room.id] && uses[room.id] === 'kitchen' ? 'No kitchen fits with the sink at that pipe and room to walk. Move the mark, or forget it to see kitchens with the sink elsewhere.' : 'No layout fits here with room to walk. Try another use for the room, or add single pieces yourself.'}</Callout>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label={`Layouts for ${room.name}`}>
                    {options.map((l, i) => (
                      <button key={i} role="radio" aria-checked={pickAt === i} onClick={() => setChosen({ ...chosen, [key]: pickAt === i ? -1 : i })} data-testid="layout-option"
                        className={`relative flex flex-col rounded-xl border-2 bg-white p-2.5 text-left transition ${pickAt === i ? 'border-[#2f6f5e]' : 'border-black/10 hover:border-[#2f6f5e]/40'}`}>
                        <div className="h-44 w-full"><RoomSketch home={home} room={room} items={l.items} pipe={uses[room.id] === 'kitchen' ? pipes[room.id] : undefined} /></div>
                        {pickAt === i && <span className="absolute right-2 top-2 grid h-6 w-6 place-items-center rounded-full bg-[#2f6f5e] text-white"><Check size={14} /></span>}
                        <span className="mt-2 text-sm font-semibold">{l.title}</span>
                        <span className="mt-0.5 text-xs leading-snug text-[#4a463f]">{layoutText(l.items)}</span>
                        <span className="mt-1.5 text-xs font-medium text-[#24453c]">{walkText(l.walkway)}</span>
                        {l.notes.map((n) => <span key={n} className="mt-1 text-xs leading-snug text-[#6b4a10]">{n}</span>)}
                      </button>
                    ))}
                  </div>
                )}
              </section>
            )
          })}
          {left.length > 0 && (
            <section>
              <h3 className="font-semibold">Left empty</h3>
              <p className="mb-2.5 mt-0.5 text-sm text-[#6b665e]">Add bathroom pieces under Furniture. If we got a room wrong, say what it is for.</p>
              <ul className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
                {left.map(({ room }) => <li key={room.id} className="flex items-center justify-between gap-3 text-sm"><span className="truncate">{room.name}</span>{useSelect(room.id, room.name)}</li>)}
              </ul>
            </section>
          )}
          {empty.length > 0 && furnished.length > 0 && <p className="text-sm text-[#6b665e]">Already furnished, so not changed: {furnished.map((r) => r.name).join(', ')}.</p>}
          {furnished.filter((r) => guessUse(r, home.rooms) === 'kitchen').map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm"><span className="min-w-[180px] flex-1">{r.name} already has pieces in it. A new layout takes their place.</span><Button onClick={() => again(r)} data-testid="redo-kitchen">Suggest a new layout for {r.name}</Button></div>
          ))}
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-black/8 px-5 py-3">
          <Button onClick={close}>Not now</Button>
          <Button variant="primary" disabled={!picks.length || Boolean(next)} onClick={add} data-testid="suggest-add">{picks.length ? `Add to ${picks.length} room${picks.length > 1 ? 's' : ''}` : 'Add to my home'}</Button>
        </div>
      </div>
    </div>
  )
}
