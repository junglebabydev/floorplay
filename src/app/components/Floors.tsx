// Floors of a home in the editor: the bar to switch and add them, and the settings of the open one.
import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Layers, Move, Plus, Redo2, Trash2, Undo2 } from 'lucide-react'
import { addFloor, copyLayout, floorName, floorsOf, lineUp, MAX_FLOORS, neighbours, openFloorId, removeFloor, renameFloor, stairsMiss, type NewFloor } from '../../core/floors'
import { useStore } from '../store'
import { Button, Callout, Field, inputCls, Section } from './ui'

/** Adds an empty floor and gets the plan panel ready for it. */
export function startFloor(where: NewFloor) {
  const s = useStore.getState()
  s.update((p) => addFloor(p, where))
  s.select(null)
  s.setTool('select')
  s.setPanel('plan')
}

export function FloorBar() {
  const project = useStore((s) => s.project)!
  const showFloor = useStore((s) => s.showFloor)
  const [menu, setMenu] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menu) return
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setMenu(false) }
    addEventListener('pointerdown', away)
    return () => removeEventListener('pointerdown', away)
  }, [menu])
  const floors = floorsOf(project), open = openFloorId(project), basement = floors[0].level < 0
  const choices: [NewFloor, string, string][] = [
    ['upstairs', floors.length > 1 ? 'A floor on top' : 'Upstairs', 'A floor above this home'],
    ...(basement ? [] : [['downstairs', 'Downstairs', floors.length > 1 ? 'A new ground floor. The others move up' : 'This plan is the upstairs'] as [NewFloor, string, string]]),
    ['basement', basement ? 'Another basement' : 'Basement', 'A floor below the ground'],
  ]
  return (
    <div className="flex flex-none items-center gap-1.5 border-b border-black/8 bg-white px-3 py-1.5" data-testid="floor-bar">
      <Layers size={15} className="flex-none text-[#6b665e]" />
      {floors.length > 1 && (
        <div className="flex min-w-0 gap-1 overflow-x-auto" role="tablist" aria-label="Floors">
          {floors.map((f) => (
            <button key={f.id} role="tab" aria-selected={f.id === open} onClick={() => showFloor(f.id)} data-testid={`floor-${f.level}`}
              className={`max-w-[160px] flex-none truncate rounded-lg px-2.5 py-1 text-xs font-medium ${f.id === open ? 'bg-[#2f6f5e] text-white' : 'text-[#4a463f] hover:bg-black/5'}`}>{floorName(f)}</button>
          ))}
        </div>
      )}
      {floors.length < MAX_FLOORS && (
        <div ref={root} className="relative flex-none">
          <button onClick={() => setMenu(!menu)} aria-expanded={menu} data-testid="floor-add" className="flex items-center gap-1 rounded-lg border border-black/12 px-2 py-1 text-xs font-medium hover:bg-black/5"><Plus size={13} /> Add a floor</button>
          {menu && (
            <div className="absolute left-0 top-8 z-40 w-64 overflow-hidden rounded-xl border border-black/10 bg-white py-1 text-sm shadow-xl">
              {choices.map(([where, label, hint]) => (
                <button key={where} data-testid={`floor-add-${where}`} onClick={() => { setMenu(false); startFloor(where) }} className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-black/5">
                  {where === 'upstairs' ? <ArrowUp size={15} className="mt-0.5 flex-none" /> : <ArrowDown size={15} className="mt-0.5 flex-none" />}
                  <span><span className="block font-medium">{label}</span><span className="block text-xs text-[#6b665e]">{hint}</span></span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <PhoneUndo />
    </div>
  )
}

/** On a phone the top bar has no room for these. */
function PhoneUndo() {
  const { undo, redo, past, future } = useStore()
  const cls = 'rounded-md p-2 active:bg-black/5 disabled:opacity-30'
  return (
    <div className="-my-1 ml-auto flex flex-none sm:hidden">
      <button aria-label="Undo" disabled={!past.length} onClick={undo} className={cls} data-testid="phone-undo"><Undo2 size={17} /></button>
      <button aria-label="Redo" disabled={!future.length} onClick={redo} className={cls} data-testid="phone-redo"><Redo2 size={17} /></button>
    </div>
  )
}

/** Lines the open floor up with the one next to it, and says how it went. */
export function lineUpNow() {
  const s = useStore.getState(), r = s.project && lineUp(s.project)
  if (!r) { s.notify('There is nothing to go by yet. Draw or trace the walls of both floors first.', 'error'); return }
  s.update(() => r.project)
  useStore.setState({ planMoved: s.planMoved + 1 })
  s.notify(r.by === 'stairs' ? 'Lined up by the stairs.' : 'Lined up by the walls. Check it, and use Move by hand if it is off.')
}

export function FloorSection() {
  const { project, update, tool, setTool, showOtherFloor, toggle, select } = useStore()
  const p = project!
  if (!p.otherFloors?.length) return null
  const { below, above } = neighbours(p), next = (below ?? above)!, other = floorName(next)
  const empty = !p.walls.length && !p.rooms.length, miss = stairsMiss(p)
  return (
    <Section title="This floor" aside={<button title="Delete this floor" aria-label="Delete this floor" data-testid="floor-delete" className="text-[#b42f2f]" onClick={() => { if (confirm(`Delete "${floorName(p.floor!)}" with its walls and furniture? You can undo this.`)) { select(null); setTool('select'); update((pr) => removeFloor(pr, openFloorId(pr))) } }}><Trash2 size={15} /></button>}>
      <Field label="Name"><input className={inputCls} value={p.floor!.name ?? ''} placeholder={floorName({ level: p.floor!.level })} onChange={(e) => update((pr) => renameFloor(pr, e.target.value), 'floor-name')} data-testid="floor-name" /></Field>
      {empty ? (
        next.walls.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm text-[#4a463f]">Upload the plan of this floor below. No plan? Start with the same walls and rooms as {other}, then change them.</p>
            <Button className="w-full" onClick={() => update((pr) => copyLayout(pr, next))} data-testid="floor-copy">Copy the walls of {other}</Button>
          </div>
        )
      ) : (
        <div className="space-y-2">
          {miss && <Callout tone="warn"><span data-testid="floor-miss">The stairs here and on {floorName(miss)} are not in the same place yet. Line the floors up so you can walk between them.</span></Callout>}
          <div className="grid grid-cols-2 gap-2">
            <Button onClick={lineUpNow} data-testid="floor-line-up"><Layers size={14} /> Line up</Button>
            <Button variant={tool === 'move' ? 'primary' : 'secondary'} aria-pressed={tool === 'move'} onClick={() => setTool(tool === 'move' ? 'select' : 'move')} data-testid="floor-move"><Move size={14} /> Move by hand</Button>
          </div>
          <p className="text-xs leading-snug text-[#6b665e]">{tool === 'move' ? `Drag the plan until it sits on the blue lines of ${other}. The arrow keys move it by 1 cm.` : `Line up puts this floor on ${other}, by the stairs or the walls.`}</p>
          <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={showOtherFloor} onChange={() => toggle('showOtherFloor')} /> Show {other} in blue on the plan</label>
        </div>
      )}
    </Section>
  )
}
