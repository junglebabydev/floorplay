// The ceiling of a room: flat, one slope, or a peak, with its lowest and highest height.
import { useState } from 'react'
import { CEILING_LOW, CEILING_SIDES, CEILING_TOP } from '../../core/ceiling'
import { neighbours } from '../../core/floors'
import type { CeilingShape, Room } from '../../core/types'
import { ceilingY, isOutdoor } from '../../core/walk'
import { useStore } from '../store'
import { Field, inputCls } from './ui'

const SIDE_NAMES = { top: 'Top of the plan', right: 'Right', bottom: 'Bottom', left: 'Left' }

/** Used once it is typed in full, because the other height moves along with it. */
function HeightInput({ value, onChange, testId }: { value: number; onChange: (metres: number) => void; testId: string }) {
  const [text, setText] = useState<string | null>(null)
  return (
    <input type="number" inputMode="decimal" className={inputCls} value={text ?? Math.round(value * 100)} data-testid={testId}
      onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
      onBlur={() => { const v = Number(text); if (text?.trim() && v > 0) onChange(v / 100); setText(null) }} />
  )
}

export function CeilingFields({ room, setRoom }: { room: Room; setRoom: (patch: Partial<Room>) => void }) {
  const p = useStore((s) => s.project)!
  if (isOutdoor(room) || room.polygon.length < 3) return null
  const c = room.ceiling, H = ceilingY(p), under = Boolean(neighbours(p).above)
  const pick = (shape: string) => {
    if (shape === 'flat') { setRoom({ ceiling: undefined }); return }
    // A room under another floor can only come down from there.
    const heights = c ? { low: c.low, high: c.high } : under ? { low: Math.max(CEILING_LOW, H - 1), high: H } : { low: H, high: Math.round((H + 1.2) * 100) / 100 }
    setRoom({ ceiling: { shape: shape as CeilingShape['shape'], side: c?.side ?? 'top', ...heights } })
  }
  const size = (k: 'low' | 'high', v: number) => {
    const m = Math.max(CEILING_LOW, Math.min(under ? H : CEILING_TOP, v))
    setRoom({ ceiling: { ...c!, [k]: m, ...(k === 'low' ? { high: Math.max(m, c!.high) } : { low: Math.min(m, c!.low) }) } })
  }
  return (
    <div className="mb-2.5" data-testid="ceiling-fields">
      <Field label="Ceiling">
        <select className={inputCls} value={c?.shape ?? 'flat'} onChange={(e) => pick(e.target.value)} data-testid="ceiling-shape">
          <option value="flat">Flat, {Math.round(H * 100)} cm high</option>
          <option value="slope">One slope</option>
          <option value="peak">Two slopes that meet in the middle</option>
        </select>
      </Field>
      {c && <>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Lowest cm"><HeightInput value={c.low} onChange={(v) => size('low', v)} testId="ceiling-low" /></Field>
          <Field label="Highest cm"><HeightInput value={c.high} onChange={(v) => size('high', v)} testId="ceiling-high" /></Field>
        </div>
        <Field label="Lowest side">
          <select className={inputCls} value={c.shape === 'peak' ? (c.side === 'left' || c.side === 'right' ? 'left' : 'top') : c.side} onChange={(e) => setRoom({ ceiling: { ...c, side: e.target.value as CeilingShape['side'] } })} data-testid="ceiling-side">
            {c.shape === 'peak' ? <><option value="top">Top and bottom of the plan</option><option value="left">Left and right</option></> : CEILING_SIDES.map((s) => <option key={s} value={s}>{SIDE_NAMES[s]}</option>)}
          </select>
        </Field>
        <p className="-mt-1 text-[11px] leading-snug text-[#8a847a]">You see it with Walk inside, and in the flat wall drawings.{under ? ' There is a floor above, so it cannot go higher than the walls.' : ''}</p>
      </>}
    </div>
  )
}
