// The inside length of the selected wall: a box to type in, and which end moves.
import { useState } from 'react'
import { endNames, insideLength, setInsideLength } from '../../core/measure'
import { fromCm, toCm } from '../../core/resize'
import type { Wall } from '../../core/types'
import { useStore } from '../store'
import { inputCls } from './ui'

/** Takes the length when typing is done: half a number must not fold the plan up. Give it the wall's id as key. */
export function WallLength({ wall, small = false }: { wall: Wall; small?: boolean }) {
  const project = useStore((s) => s.project)!
  const [text, setText] = useState<string | null>(null)
  const names = endNames(wall), now = insideLength(project, wall)
  const [end, setEnd] = useState<'a' | 'b'>(names.a === 'Right' || names.a === 'Bottom' ? 'a' : 'b')
  const apply = () => {
    const metres = text == null ? null : fromCm(text)
    setText(null)
    if (metres == null || Math.abs(metres - now) < 0.0005) return
    const next = setInsideLength(project, wall.id, metres, end)
    if (next === project) useStore.getState().notify('That length does not fit: another wall would turn around. Try moving the other end.', 'error')
    else useStore.getState().update((p) => setInsideLength(p, wall.id, metres, end))
  }
  const box = small ? '!w-20 !px-1.5 !py-1 tabular-nums' : ''
  return (
    <div className={small ? 'flex items-center gap-3 text-xs text-[#4a463f]' : 'grid grid-cols-2 gap-2 text-xs font-medium text-[#4a463f]'}>
      <label className={small ? 'flex items-center gap-1' : 'block'}>
        <span className={small ? '' : 'mb-1 block'}>Inside length{small ? '' : ' (cm)'}</span>
        <input type="number" inputMode="decimal" min={1} step="any" className={`${inputCls} ${box}`} value={text ?? toCm(now)} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setText(null) }} onBlur={apply} data-testid={small ? 'bar-wall-length' : 'wall-length'} />
        {small && 'cm'}
      </label>
      <label className={small ? 'flex items-center gap-1' : 'block'}>
        <span className={small ? '' : 'mb-1 block'}>End that moves</span>
        <select className={`${inputCls} ${small ? '!w-24 !px-1.5 !py-1' : ''}`} value={end} onChange={(e) => setEnd(e.target.value as 'a' | 'b')}>
          <option value="a">{names.a}</option><option value="b">{names.b}</option>
        </select>
      </label>
    </div>
  )
}
