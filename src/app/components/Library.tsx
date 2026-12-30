// The furniture library: pictures of real furniture to add to the home, or to use as the look of a piece that is there.
import { useEffect, useMemo, useState } from 'react'
import { Search, Sofa, X } from 'lucide-react'
import { create } from 'zustand'
import { LIBRARY_CREDIT, libraryColors, libraryItem, libraryModel, loadLibrary, lookAlike, searchLibrary, type LibraryPiece } from '../../core/library'
import type { FurnitureItem } from '../../core/types'
import { FURNITURE_KINDS } from '../../core/catalog'
import { editPiece } from '../../core/pieces'
import { uid } from '../../core/types'
import { dropPoint } from '../arrange'
import { useStore } from '../store'
import { Button, inputCls, Spinner } from './ui'

/** `piece` is the piece that gets a new look. Without it, picking adds a new one. */
export const useLibrary = create<{ open: { piece?: string } | null }>(() => ({ open: null }))
export const openLibrary = (piece?: string) => useLibrary.setState({ open: { piece } })

const cm = (v: number) => Math.round(v * 100)

export function CreditLine({ className = '' }: { className?: string }) {
  return <p className={`text-xs text-[#8a847a] ${className}`}>3D models: Japanese screen and massage table by Floorimate. The others: <a className="underline" href="https://amazon-berkeley-objects.s3.amazonaws.com/index.html" target="_blank" rel="noreferrer">{LIBRARY_CREDIT}</a>, <a className="underline" href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>, made lighter.</p>
}

export function Library() {
  const { project, selection, update, select, notify } = useStore()
  const [all, setAll] = useState<LibraryPiece[] | null>(null)
  const [failed, setFailed] = useState(false)
  const swap = project!.furniture.find((f) => f.id === useLibrary.getState().open?.piece)
  const [text, setText] = useState('')
  const [section, setSection] = useState('')
  const close = () => useLibrary.setState({ open: null })
  useEffect(() => { loadLibrary().then((l) => { setAll(l); setSection(swap ? l.find((x) => x.kind === swap.kind)?.section ?? '' : '') }, () => setFailed(true)) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  const sections = useMemo(() => [...new Set(all?.map((l) => l.section))], [all])
  // Typing looks through everything, so nobody misses a piece in another section.
  const shown = useMemo(() => (all ? searchLibrary(all, text, text.trim() ? undefined : section || undefined) : []), [all, text, section])

  const pick = (l: LibraryPiece) => {
    if (swap) {
      const plain = swap.name === FURNITURE_KINDS[swap.kind].label || all!.some((x) => x.name === swap.name)
      update((p) => editPiece(p, swap.id, { model: libraryModel(l), ...libraryColors(l), name: plain ? l.name : swap.name }))
    } else {
      const [x, y] = dropPoint(project!, selection?.type === 'room' ? selection.id : undefined), id = uid('item')
      update((p) => ({ ...p, furniture: [...p.furniture, { ...libraryItem(l), id, x, y, rotation: 0 }] }))
      select({ type: 'furniture', id })
      if (!useStore.getState().showFurniture) useStore.getState().toggle('showFurniture')
      notify(`${l.name} added. Drag it into place.`)
    }
    close()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-2 sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="flex h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-[#fbfaf8] shadow-2xl" role="dialog" aria-label="Furniture library" data-testid="library">
        <div className="flex items-center justify-between px-4 pt-3.5 sm:px-5">
          <h2 className="flex items-center gap-2 text-base font-semibold"><Sofa size={17} /> {swap ? `A new look for ${swap.name}` : 'Furniture library'}</h2>
          <button onClick={close} aria-label="Close" className="rounded p-1 hover:bg-black/5"><X size={18} /></button>
        </div>
        <div className="border-b border-black/8 px-4 pb-3 pt-2.5 sm:px-5">
          <label className="relative block">
            <Search size={15} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#8a847a]" />
            <input className={`${inputCls} pl-8`} value={text} onChange={(e) => setText(e.target.value)} placeholder="Search, e.g. green sofa or round table" aria-label="Search furniture" data-testid="library-search" />
          </label>
          <div className="-mx-1 mt-2.5 flex gap-1.5 overflow-x-auto px-1 pb-1 sm:flex-wrap">
            {['', ...sections].map((s) => {
              const on = !text.trim() && s === section
              return <button key={s} aria-pressed={on} onClick={() => { setText(''); setSection(s) }} className={`flex-none rounded-full border px-3 py-1 text-xs font-medium ${on ? 'border-transparent bg-[#2f6f5e] text-white' : 'border-black/12 bg-white hover:bg-black/5'}`}>{s || 'All'}</button>
            })}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5" key={text.trim() ? 'search' : section}>
          {failed ? <p className="text-sm">The library could not be loaded. Check your connection and open it again.</p> : !all ? <Spinner label="Opening the library…" /> : !shown.length ? <p className="text-sm text-[#6b665e]">Nothing found. Try one word, such as sofa, or a color.</p> : (
            <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5" data-testid="library-list">
              {shown.map((l) => (
                <li key={l.id}>
                  <button onClick={() => pick(l)} className="h-full w-full rounded-xl border border-black/8 bg-white p-2 text-left transition hover:border-[#2f6f5e]/60 hover:shadow-md">
                    <img src={`../furniture/${l.id}.webp`} alt="" loading="lazy" width={240} height={200} className="h-auto w-full" />
                    <span className="mt-1 block text-[13px] font-medium leading-snug">{l.name}</span>
                    <span className="block text-xs tabular-nums text-[#6b665e]">{cm(l.size[0])} × {cm(l.size[1])}{l.kind === 'rug' ? '' : ` × ${cm(l.size[2])}`} cm</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="border-t border-black/8 px-4 py-2.5 sm:px-5">
          <p className="text-xs text-[#6b665e]">{swap ? 'The piece keeps the size you gave it.' : 'Pieces come in their real size. You can change the size after you add one.'}</p>
          <CreditLine />
        </div>
      </div>
    </div>
  )
}

/** The closest real piece only depends on the piece itself, so moving another one does not search again. */
const closest = new WeakMap<FurnitureItem, LibraryPiece | null>()
const closestTo = (f: FurnitureItem, all: LibraryPiece[]) => {
  if (!closest.has(f)) closest.set(f, lookAlike(f, all) ?? null)
  return closest.get(f)
}

/** Gives every simple shape on this floor the look of the closest real piece. Sizes and places stay. */
export function LookReal() {
  const { project, update, notify } = useStore()
  const [all, setAll] = useState<LibraryPiece[] | null>(null)
  useEffect(() => { loadLibrary().then(setAll, () => {}) }, [])
  const found = useMemo(() => (all ? project!.furniture.flatMap((f) => { const l = f.model ? null : closestTo(f, all); return l ? [{ id: f.id, l }] : [] }) : []), [project, all])
  if (!found.length) return null
  const run = () => {
    const looks = new Map(found.map(({ id, l }) => [id, libraryModel(l)]))
    update((p) => ({ ...p, furniture: p.furniture.map((f) => (looks.has(f.id) && !f.model ? { ...f, model: looks.get(f.id) } : f)) }))
    notify(`${found.length === 1 ? 'One piece looks' : `${found.length} pieces look`} real now. Sizes and places are the same.`, 'info', true)
  }
  return <Button className="w-full" onClick={run} data-testid="look-real">Make {found.length === 1 ? '1 simple piece' : `${found.length} simple pieces`} look real</Button>
}
