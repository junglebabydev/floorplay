// The walls of one room as flat drawings, to plan sockets, pictures and cupboards, or to give to a builder.
import { useEffect, useMemo, useState } from 'react'
import { FileDown, X } from 'lucide-react'
import { wallDrawing, wallViews } from '../../core/elevation'
import { drawPlan, download, wallsFile } from '../exports'
import { watermarked } from '../pro'
import { useStore } from '../store'
import { Button, inputCls } from './ui'

export function WallViews() {
  const { project, wallsOf, notify, license } = useStore()
  const room = project?.rooms.find((r) => r.id === wallsOf)
  const [busy, setBusy] = useState(false)
  const close = () => useStore.setState({ wallsOf: null })
  useEffect(() => {
    if (!room) { close(); return }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [room])
  const views = useMemo(() => (project && room ? wallViews(project, room).map((v) => ({ name: v.name, wide: v.width > 4.5, picture: drawPlan(wallDrawing(v), 1600, true).toDataURL('image/png') })) : []), [project, room])
  if (!project || !room) return null
  const save = async () => {
    setBusy(true)
    try { const f = await wallsFile(project, room, watermarked(license)); download(f, f.name) } catch { notify('The PDF could not be made. Please try again.', 'error') } finally { setBusy(false) }
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-2 sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-[#fbfaf8] shadow-2xl" role="dialog" aria-label="Walls of a room" data-testid="wall-views">
        <div className="flex flex-wrap items-center gap-2 border-b border-black/8 px-4 py-3 sm:px-5">
          <h2 className="text-base font-semibold">Walls of</h2>
          <select className={`${inputCls} !w-auto min-w-0 flex-1 sm:flex-none`} value={room.id} onChange={(e) => useStore.setState({ wallsOf: e.target.value })} aria-label="Room" data-testid="walls-room">
            {project.rooms.filter((r) => r.polygon.length > 2).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          <span className="hidden flex-1 sm:block" />
          <Button onClick={save} disabled={busy || !views.length} data-testid="walls-pdf"><FileDown size={15} /> {busy ? 'Making…' : 'PDF'}</Button>
          <button onClick={close} aria-label="Close" className="rounded p-1 hover:bg-black/5"><X size={18} /></button>
        </div>
        <div className="overflow-y-auto p-3 sm:p-5">
          <p className="mb-3 text-xs text-[#6b665e]">Each wall as you see it from inside the room. Furniture close to the wall is drawn on it, and so are sockets, switches and pipes from the Markers tool.</p>
          {!views.length && <p className="text-sm text-[#6b665e]">There are no walls around this room yet.</p>}
          <div className="grid items-start gap-3 md:grid-cols-2">
            {views.map((v) => (
              <figure key={v.name} className={`rounded-xl border border-black/10 bg-white p-2.5 ${v.wide ? 'md:col-span-2' : ''}`} data-testid="wall-view">
                <figcaption className="mb-1 text-sm font-semibold">{v.name}</figcaption>
                <img src={v.picture} alt={v.name} className="max-h-[42vh] w-full object-contain" />
              </figure>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
