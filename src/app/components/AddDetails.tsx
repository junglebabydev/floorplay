// Adds home photos and furniture to a home that is already in 3D.
import { useMemo, useRef, useState } from 'react'
import { Film, ImagePlus, Sofa, Sparkles, X } from 'lucide-react'
import { aiReady } from '../../ai/hosted'
import { addDetails, placePieces, withDetails, type DetailsResult, type FoundFinish, type FoundPiece, type FurniturePhoto, type StepId } from '../pipeline'
import { laterOnThisFloor, useStore } from '../store'
import { CheckFound } from './CheckFound'
import { ConnectStep } from './ConnectStep'
import { ProgressSteps, useProgress } from './Progress'
import { Button, Callout, DropZone, inputCls } from './ui'

function Preview({ file, onRemove, children }: { file: File; onRemove: () => void; children?: React.ReactNode }) {
  const url = useMemo(() => URL.createObjectURL(file), [file])
  return (
    <div className="relative">
      {file.type.startsWith('video/')
        ? <div className="flex h-24 w-full items-center justify-center rounded-xl bg-[#1f1d1a] text-white"><Film size={22} /><span className="ml-1.5 max-w-[70%] truncate text-xs">{file.name}</span></div>
        : <img src={url} alt="" className="h-24 w-full rounded-xl object-cover" />}
      <button aria-label={`Remove ${file.name}`} onClick={onRemove} className="absolute -right-1.5 -top-1.5 rounded-full bg-black/75 p-1.5 text-white"><X size={12} /></button>
      {children}
    </div>
  )
}

export function AddDetails() {
  const { ai, project, notify } = useStore()
  const [media, setMedia] = useState<File[]>([])
  const [furniture, setFurniture] = useState<FurniturePhoto[]>([])
  const [busy, setBusy] = useState(false)
  const [found, setFound] = useState<DetailsResult | null>(null)
  const [problems, setProblems] = useState<string[]>([])
  const [progress, report, resetProgress] = useProgress()
  const abort = useRef<AbortController | null>(null)
  const any = media.length + furniture.length > 0
  const steps: StepId[] = [...(media.length ? ['finishes' as const] : []), ...(furniture.length ? ['furniture' as const] : [])]
  const close = () => useStore.setState({ addOpen: false })

  const put = (res: DetailsResult, finishes: FoundFinish[], pieces: FoundPiece[]) => {
    const { items, warnings: spots } = placePieces(project!, pieces)
    const warnings = [...res.warnings, ...spots]
    if (items.length || finishes.length) laterOnThisFloor()((pr) => withDetails(pr, finishes, items))
    if (items.length && !useStore.getState().showFurniture) useStore.getState().toggle('showFurniture')
    if (res.left.media.length || res.left.furniture.length) {
      // Keep only what was not used, so trying again does not add a piece twice.
      setMedia(res.left.media); setFurniture(res.left.furniture); setProblems(warnings); setFound(null)
      return
    }
    close()
    const done = !items.length ? 'The floors and walls now match your home.' : useStore.getState().viewOpen ? 'Your furniture is in.' : 'Your furniture is in. Drag any piece on the plan to move it.'
    notify(warnings[0] ?? done, warnings.length ? 'error' : 'info')
  }

  const add = async () => {
    resetProgress()
    setProblems([])
    setBusy(true)
    const run = new AbortController()
    abort.current = run
    try {
      const res = await addDetails(useStore.getState().ai, project!, { media, furniture }, (...r) => { if (!run.signal.aborted) report(...r) }, run.signal)
      if (run.signal.aborted) return
      setBusy(false)
      if (res.finishes.length || res.seen.length) setFound(res)
      else put(res, [], res.pieces)
    } catch (e) {
      if (run.signal.aborted) return
      setProblems([(e as Error).message || 'Something went wrong.'])
      setBusy(false)
    }
  }
  const cancel = () => { abort.current?.abort(); setBusy(false) }

  return (
    <div className="fixed inset-0 z-[45] flex items-center justify-center bg-black/35 p-3 sm:p-4">
      <div className="flex max-h-[94vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-[#fbfaf8] shadow-2xl" role="dialog" aria-modal="true" aria-label="Add furniture and photos" data-testid="add-details">
        <div className="flex items-center justify-between border-b border-black/8 px-5 py-3.5">
          <h2 className="flex items-center gap-2 text-base font-semibold"><Sofa size={17} /> {busy ? 'Looking at your pictures' : found ? 'Check what we found' : 'Add furniture and photos'}</h2>
          {!busy && <button onClick={close} aria-label="Close" className="rounded p-1 hover:bg-black/5"><X size={18} /></button>}
        </div>
        {busy ? (
          <div className="px-5 py-5" data-testid="processing">
            <p className="mb-5 text-sm text-[#6b665e]">This can take a minute or two. Keep this page open.</p>
            <ProgressSteps steps={steps} progress={progress} />
            <div className="mt-6 flex justify-end"><Button onClick={cancel}>Cancel</Button></div>
          </div>
        ) : found ? (
          <CheckFound finishes={found.finishes} seen={found.seen} rooms={[...new Set(project!.rooms.map((r) => r.name))]} onBack={() => setFound(null)} onAdd={(finishes, seen) => put(found, finishes, [...found.pieces, ...seen])} />
        ) : (
          <>
            <div className="space-y-6 overflow-y-auto px-5 py-4">
              {problems.length > 0 && <Callout tone="error"><div data-testid="add-error">{problems.map((x) => <div key={x}>{x}</div>)}</div><div className="mt-1">These pictures are still here, so you can try again.</div></Callout>}
              <section>
                <h3 className="font-semibold">Your furniture</h3>
                <p className="mb-3 mt-0.5 text-sm text-[#6b665e]">One photo for each piece. We work out its size and put it in a room.</p>
                <DropZone onFiles={(f) => setFurniture([...furniture, ...f.map((file) => ({ file, hint: '' }))])} multiple testId="furniture-files">
                  <ImagePlus size={22} className="text-[#2f6f5e]" /><span className="font-medium">Add furniture photos</span>
                </DropZone>
                {furniture.length > 0 && (
                  <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {furniture.map((f, i) => (
                      <Preview key={i} file={f.file} onRemove={() => setFurniture(furniture.filter((_, j) => j !== i))}>
                        <input className={`${inputCls} mt-1.5 !py-1 text-xs`} placeholder="Product name, if you know it" aria-label={`Product name for ${f.file.name}`} value={f.hint} onChange={(e) => setFurniture(furniture.map((x, j) => (j === i ? { ...x, hint: e.target.value } : x)))} />
                      </Preview>
                    ))}
                  </div>
                )}
              </section>
              <section>
                <h3 className="font-semibold">Photos or video of the home</h3>
                <p className="mb-3 mt-0.5 text-sm text-[#6b665e]">Optional. Walk slowly through your home and film each room with the lights on. We match the floors, wall colours and furniture, and you check them before they go in. Only up to 12 still pictures go to the AI, never the video.</p>
                <DropZone onFiles={(f) => setMedia([...media, ...f])} accept="image/*,video/*" multiple testId="media-files">
                  <Film size={22} className="text-[#2f6f5e]" /><span className="font-medium">Add a video or room photos</span>
                </DropZone>
                {media.length > 0 && (
                  <div className="mt-3 grid grid-cols-3 gap-3 sm:grid-cols-4">
                    {media.map((f, i) => <Preview key={i} file={f} onRemove={() => setMedia(media.filter((_, j) => j !== i))} />)}
                  </div>
                )}
              </section>
              {any && !aiReady(ai) && <ConnectStep action="Save and add to my home" onDone={add} />}
            </div>
            {(!any || aiReady(ai)) && (
              <div className="flex justify-end gap-2 border-t border-black/8 px-5 py-3">
                <Button onClick={close}>Not now</Button>
                <Button variant="primary" disabled={!any} onClick={add} data-testid="add-run"><Sparkles size={15} /> Add to my home</Button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
