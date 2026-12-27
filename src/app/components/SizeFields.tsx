// The size of a piece in centimetres: boxes to type in, and the bar that shows them over the plan and the 3D view.
import { useRef, useState } from 'react'
import { withAllStairs } from '../../core/floors'
import { fromCm, sizeTo, toCm } from '../../core/resize'
import type { FurnitureItem } from '../../core/types'
import { useStore } from '../store'
import { inputCls } from './ui'

export const SIZES = [['w', 'Width'], ['d', 'Depth'], ['h', 'Height']] as const

/** A box for one length. It can be emptied while typing: the piece keeps its size until there is a new one. */
export function SizeInput({ value, onChange, onDone, className = '', ...rest }: { value: number; onChange: (metres: number) => void; onDone?: () => void; className?: string; 'aria-label'?: string; 'data-testid'?: string }) {
  const [text, setText] = useState<string | null>(null)
  // What was typed gives way when the size changes some other way, such as a drag or undo.
  const typed = text != null && (fromCm(text) ?? value) === value ? text : toCm(value)
  return (
    <input type="number" inputMode="decimal" min={0.1} step="any" className={`${inputCls} ${className}`} value={typed} {...rest}
      onChange={(e) => { setText(e.target.value); const v = fromCm(e.target.value); if (v != null) onChange(v) }}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
      onBlur={() => { setText(null); onDone?.() }} />
  )
}

/** The box for one size of a piece on the plan. */
export function ItemSize({ item, side, ...rest }: { item: FurnitureItem; side: 'w' | 'd' | 'h'; className?: string; 'data-testid'?: string }) {
  // Typing 180 passes through 1 and 18. Each is worked out from the piece as it was, so it ends up in the right place.
  const start = useRef<FurnitureItem | null>(null)
  const change = (metres: number) => {
    const from = (start.current ??= item)
    useStore.getState().update((p) => {
      const box = side === 'h' ? { h: metres } : sizeTo(withAllStairs(p), from, side, metres)
      return { ...p, furniture: p.furniture.map((f) => (f.id === item.id ? { ...f, ...box, sizeSource: 'manual' as const } : f)) }
    }, `isize:${item.id}:${side}`)
  }
  return <SizeInput value={item[side]} onChange={change} onDone={() => { start.current = null }} {...rest} />
}

/** Shown over the plan and the 3D view while a piece is selected. Phones have the same boxes right below, in the panel. */
export function SizeBar() {
  const item = useStore((s) => {
    const sel = s.selection
    return sel?.type === 'furniture' && s.showFurniture ? s.project?.furniture.find((f) => f.id === sel.id) : undefined
  })
  if (!item) return null
  return (
    <div key={item.id} className="absolute bottom-3 left-3 z-10 hidden items-center gap-3 rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs shadow-lg md:flex" role="group" aria-label={`Size of ${item.name}`} data-testid="size-bar">
      <span className="max-w-32 truncate text-sm font-semibold">{item.name}</span>
      {SIZES.map(([k, label]) => (
        <label key={k} className="flex items-center gap-1 text-[#4a463f]">{label}<ItemSize item={item} side={k} className="!w-14 !px-1.5 !py-1 tabular-nums" data-testid={`bar-${k}`} /></label>
      ))}
      <span className="text-[#6b665e]">cm</span>
    </div>
  )
}
