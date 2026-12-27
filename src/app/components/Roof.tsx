// The roof in the 3D view, and its settings.
import { useEffect, useMemo, useState } from 'react'
import { X } from 'lucide-react'
import { openFloorId, storeysOf } from '../../core/floors'
import { newRoof, ROOF_COLOR, ROOF_KINDS } from '../../core/roof'
import type { Roof as RoofType } from '../../core/types'
import { buildRoof } from '../../three/roof'
import { disposeObject } from '../../three/scene'
import { narrow } from '../device'
import { useStore } from '../store'
import { inputCls } from './ui'

/** Stands on the whole home, which is drawn with the open floor at height 0. */
export function Roof() {
  const project = useStore((s) => s.project)!
  const show = useStore((s) => s.showRoof)
  const { walls, rooms, ceilingHeight, floor, otherFloors, roof } = project
  const group = useMemo(() => {
    const g = show ? buildRoof(project) : null
    if (g) g.position.y -= (storeysOf(project).find((s) => s.floor.id === openFloorId(project))?.elevation ?? 0)
    return g
  }, [show, walls, rooms, ceilingHeight, floor, otherFloors, roof]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (group) disposeObject(group) }, [group])
  // What is under the roof cannot be clicked through it.
  return group && <primitive object={group} onClick={(e: { stopPropagation: () => void }) => e.stopPropagation()} onPointerDown={(e: { stopPropagation: () => void }) => e.stopPropagation()} />
}

const LOWEST = ['bottom', 'left', 'top', 'right']

/** Shape, slope and colour of the roof, under the 3D view. */
export function RoofPanel() {
  const roof = useStore((s) => s.project!.roof), show = useStore((s) => s.showRoof && s.roofPanel), update = useStore((s) => s.update)
  // A phone has little room, so there the rest opens on a tap.
  const [more, setMore] = useState(!narrow())
  if (!show) return null
  const set = (next: RoofType | undefined, key?: string) => update((p) => { const { roof: _, ...rest } = p; return next ? { ...rest, roof: next } : rest }, key)
  const kind = roof?.kind, turn = roof?.turn ?? 0
  return (
    <div className="absolute bottom-12 left-3 right-3 z-10 max-w-[420px] rounded-xl border border-black/10 bg-white p-3 text-xs shadow-lg sm:bottom-14 sm:right-auto sm:w-[340px]" role="group" aria-label="Roof" data-testid="roof-panel">
      <div className="flex items-end gap-2">
        <label className="min-w-0 flex-1 font-medium">Roof
          <select className={`${inputCls} mt-1 !py-1.5`} value={kind ?? ''} data-testid="roof-kind"
            onChange={(e) => { const k = e.target.value as RoofType['kind'] | ''; set(k ? { ...newRoof(k), ...(roof?.color && { color: roof.color }) } : undefined) }}>
            <option value="">No roof</option>
            {Object.entries(ROOF_KINDS).map(([k, r]) => <option key={k} value={k}>{r.label}</option>)}
          </select>
        </label>
        {roof && <label className="font-medium">Color<input type="color" className="mt-1 block h-[31px] w-11 cursor-pointer rounded-lg border border-black/12" value={roof.color ?? ROOF_COLOR} onChange={(e) => set({ ...roof, color: e.target.value }, 'roof-color')} data-testid="roof-color" /></label>}
        <button onClick={() => useStore.setState({ roofPanel: false, ...(!roof && { showRoof: false }) })} title="Close" aria-label="Close" className="flex-none self-start rounded p-1 hover:bg-black/5" data-testid="roof-close"><X size={15} /></button>
      </div>
      {!roof && <p className="mt-2 text-[#6b665e]">Pick a shape to put a roof on your home. The Roof button hides it again, so you can work inside.</p>}
      {roof && <button aria-expanded={more} onClick={() => setMore(!more)} className="mt-2 font-semibold underline sm:hidden" data-testid="roof-more">{more ? 'Show less' : 'Steepness and size'}</button>}
      {more && roof && kind !== 'flat' && <Slide label="Steepness" value={roof.pitch} min={5} max={60} step={1} text={`${roof.pitch}°`} onChange={(pitch) => set({ ...roof, pitch }, 'roof-pitch')} testId="roof-pitch" />}
      {more && roof && <Slide label="Past the walls" value={roof.overhang} min={0} max={1.5} step={0.05} text={`${Math.round(roof.overhang * 100)} cm`} onChange={(overhang) => set({ ...roof, overhang }, 'roof-over')} testId="roof-overhang" />}
      {more && roof && (kind === 'gable' || kind === 'shed') && (
        <button className="mt-2 font-semibold underline" onClick={() => { const { turn: _, ...rest } = roof, next = (turn + 1) % (kind === 'gable' ? 2 : 4); set({ ...rest, ...(next && { turn: next as 1 | 2 | 3 }) }) }} data-testid="roof-turn">
          {kind === 'gable' ? 'Turn the ridge' : `Turn it (lowest at the ${LOWEST[turn]} of the plan)`}
        </button>
      )}
    </div>
  )
}

function Slide({ label, value, min, max, step, text, onChange, testId }: { label: string; value: number; min: number; max: number; step: number; text: string; onChange: (v: number) => void; testId: string }) {
  return (
    <label className="mt-2 flex items-center gap-2 font-medium"><span className="w-24 flex-none">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} aria-valuetext={text} onChange={(e) => onChange(+e.target.value)} className="min-w-0 flex-1 accent-[#2f6f5e]" data-testid={testId} />
      <span className="w-12 flex-none text-right tabular-nums">{text}</span>
    </label>
  )
}
