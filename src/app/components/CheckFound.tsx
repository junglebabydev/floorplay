// What the AI saw in photos and videos of the home, to check before any of it goes in.
import { useState } from 'react'
import { FLOOR_FINISHES, FURNITURE_KINDS } from '../../core/catalog'
import type { FoundFinish, FoundPiece, SeenInHome } from '../pipeline'
import { Button, inputCls } from './ui'

const cm = (v: number) => Math.round(v * 100)
const photoCls = 'h-14 w-16 flex-none rounded-lg bg-black/5 object-cover'

export function CheckFound({ finishes, seen, rooms, onBack, onAdd }: {
  finishes: FoundFinish[]; seen: SeenInHome[]; rooms: string[]; onBack: () => void; onAdd: (finishes: FoundFinish[], pieces: FoundPiece[]) => void
}) {
  const [floors, setFloors] = useState(() => finishes.map((f) => ({ ...f, on: true })))
  const [pieces, setPieces] = useState(() => seen.map((g) => ({ ...g, on: !g.have })))
  const change = <T,>(list: T[], i: number, patch: Partial<T>) => list.map((x, j) => (j === i ? { ...x, ...patch } : x))
  const chosen = pieces.filter((g) => g.on)
  const nothing = !chosen.length && !floors.some((f) => f.on)
  const roomSelect = (label: string, value: string, onChange: (room: string) => void, any: boolean) => (
    <select aria-label={`Room for ${label}`} className={`${inputCls} !w-32 flex-none sm:!w-40`} value={value} onChange={(e) => onChange(e.target.value)}>
      {any && <option value="">Best room</option>}
      {rooms.map((r) => <option key={r}>{r}</option>)}
    </select>
  )

  return (
    <>
      <div className="space-y-6 overflow-y-auto px-5 py-4" data-testid="check-found">
        <p className="text-sm text-[#6b665e]">This is what we saw in your home. Untick anything that is wrong, or change its room.</p>
        {floors.length > 0 && (
          <section>
            <h3 className="mb-2 font-semibold">Floors and walls</h3>
            <ul className="space-y-2">
              {floors.map((f, i) => (
                <li key={i} className={`flex items-center gap-3 ${f.on ? '' : 'opacity-55'}`}>
                  <input type="checkbox" className="h-4 w-4 flex-none accent-[#2f6f5e]" aria-label={`Use the floor and walls of ${f.name}`} checked={f.on} onChange={(e) => setFloors(change(floors, i, { on: e.target.checked }))} />
                  {f.photo ? <img src={f.photo} alt="" className={photoCls} /> : <span className={photoCls} />}
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="flex items-center gap-1.5"><span className="h-4 w-4 flex-none rounded border border-black/15" style={{ background: f.floorColor }} />Floor: {FLOOR_FINISHES[f.floor].label}</span>
                    <span className="mt-1 flex items-center gap-1.5"><span className="h-4 w-4 flex-none rounded border border-black/15" style={{ background: f.wallColor }} />Walls</span>
                  </span>
                  {roomSelect('this floor', f.name, (name) => setFloors(change(floors, i, { name })), false)}
                </li>
              ))}
            </ul>
          </section>
        )}
        {pieces.length > 0 && (
          <section>
            <h3 className="font-semibold">Furniture</h3>
            <p className="mb-2 mt-0.5 text-sm text-[#6b665e]">Sizes are estimates. You can change them, and where each piece stands, once it is in.</p>
            <ul className="space-y-2">
              {pieces.map((g, i) => (
                <li key={i} className={`flex items-center gap-3 ${g.on ? '' : 'opacity-55'}`}>
                  <input type="checkbox" className="h-4 w-4 flex-none accent-[#2f6f5e]" aria-label={`Add ${g.name}`} checked={g.on} onChange={(e) => setPieces(change(pieces, i, { on: e.target.checked }))} />
                  {g.photo ? <img src={g.photo} alt="" className={photoCls} /> : <span className={photoCls} style={{ background: g.color }} />}
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="block break-words font-medium">{g.name}{g.count > 1 ? ` × ${g.count}` : ''}</span>
                    <span className="block text-xs text-[#6b665e]">{g.have ? `You already have a ${FURNITURE_KINDS[g.kind].label.toLowerCase()} in this room` : `${cm(g.w)} × ${cm(g.d)} cm, ${cm(g.h)} cm high`}</span>
                  </span>
                  {roomSelect(g.name, g.room, (room) => setPieces(change(pieces, i, { room })), true)}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t border-black/8 px-5 py-3">
        <Button onClick={onBack}>Back</Button>
        <Button variant="primary" disabled={nothing} onClick={() => onAdd(floors.filter((f) => f.on), chosen)} data-testid="add-found">Add to my home</Button>
      </div>
    </>
  )
}
