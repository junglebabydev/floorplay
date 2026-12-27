// The list of earlier versions of the open home, with a picture of each, and the button to go back to one.
import { useEffect, useMemo, useState } from 'react'
import { History as HistoryIcon, X } from 'lucide-react'
import { floorsOf } from '../../core/floors'
import { allPieces } from '../../core/pieces'
import { planSvg } from '../../core/plansvg'
import { useStore } from '../store'
import { goBack, keepVersion, loadVersions, useVersions, type History, type Version } from '../versions'
import { Button, Callout, inputCls } from './ui'

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const when = (at: string) => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function Versions() {
  const { project, notify } = useStore()
  const [history, setHistory] = useState<History | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [name, setName] = useState('')
  const close = () => useVersions.setState({ open: false })
  const id = project!.id
  useEffect(() => { loadVersions(id).then(setHistory, () => setHistory({ list: [], pictures: [] })) }, [id])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  const version = history?.list.find((v) => v.id === picked) ?? history?.list[0]
  // The drawing leaves out photos, so it needs no pictures from the store.
  const picture = useMemo(() => (version ? `data:image/svg+xml,${encodeURIComponent(planSvg(version.home).svg)}` : ''), [version])
  const about = (v: Version) => {
    const floors = floorsOf(v.home)
    return [floors.length > 1 && count(floors.length, 'floor'), count(floors.reduce((n, f) => n + f.rooms.length, 0), 'room'), count(allPieces(v.home).length, 'piece')].filter(Boolean).join(', ')
  }
  const save = async () => {
    try {
      const h = await keepVersion(project!, name.trim() || `Saved ${when(new Date().toISOString())}`)
      setHistory(h); setPicked(h.list[0].id); setName('')
    } catch { notify('This version could not be saved. This browser may be out of space.', 'error') }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-[#fbfaf8] shadow-2xl" role="dialog" aria-label="Earlier versions" data-testid="versions-dialog">
        <div className="flex items-center justify-between border-b border-black/8 px-5 py-3.5">
          <h2 className="flex items-center gap-2 text-base font-semibold"><HistoryIcon size={17} /> Earlier versions</h2>
          <button onClick={close} aria-label="Close" className="rounded p-1 hover:bg-black/5"><X size={18} /></button>
        </div>
        <div className="overflow-y-auto px-5 py-4 text-sm">
          <form className="mb-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); void save() }}>
            <input className={inputCls} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Name the home as it is now, e.g. With the big sofa" aria-label="Name for this version" data-testid="version-name" />
            <Button type="submit" className="flex-none" data-testid="version-save">Save this version</Button>
          </form>
          {history && !history.list.length && <Callout>No earlier versions yet. Floorimate keeps one when you start changing a home, and then about every 10 minutes while you work on it.</Callout>}
          {version && (
            <div className="grid gap-4 sm:grid-cols-[240px_1fr]">
              <ul className="max-h-36 space-y-1 overflow-y-auto sm:max-h-[50vh]" data-testid="version-list">
                {history!.list.map((v) => (
                  <li key={v.id}>
                    <button onClick={() => setPicked(v.id)} aria-pressed={v === version} className={`w-full rounded-lg px-2.5 py-2 text-left ${v === version ? 'bg-[#2f6f5e]/10 ring-1 ring-[#2f6f5e]/30' : 'hover:bg-black/5'}`}>
                      <span className="block truncate font-medium">{v.name ?? when(v.at)}</span>
                      <span className="block text-xs text-[#6b665e]">{v.name ? `${when(v.at)} · ` : ''}{about(v)}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <div>
                <img src={picture} alt="The floor plan of this version" className="max-h-[32vh] w-full sm:max-h-[46vh] rounded-xl border border-black/8 bg-white object-contain" />
                <Button variant="primary" className="mt-3 w-full" onClick={() => { close(); void goBack(history!, version) }} data-testid="version-back">Go back to this version</Button>
              </div>
            </div>
          )}
          <p className="mt-4 text-xs text-[#6b665e]">Earlier versions are kept in this browser only, not in your account. The home you have now is kept too when you go back.</p>
        </div>
      </div>
    </div>
  )
}
