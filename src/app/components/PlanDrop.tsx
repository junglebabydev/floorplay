// The place to add a floor plan: a picture, or a PDF. A PDF with several pages asks which one is the plan.
import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { isPdf, openPdf, pdfProblem, type PlanPdf } from '../pdf'
import { Callout, DropZone, Spinner } from './ui'

function Page({ n, src, onPick }: { n: number; src?: string; onPick: () => void }) {
  return (
    <button onClick={onPick} aria-label={`Use page ${n}`} data-testid={`pdf-page-${n}`} className="overflow-hidden rounded-xl border-2 border-black/10 bg-white text-left hover:border-[#2f6f5e] focus-visible:border-[#2f6f5e] focus-visible:outline-none">
      <span className="flex h-40 items-center justify-center bg-white p-1.5">{src ? <img src={src} alt="" className="max-h-full max-w-full object-contain" /> : <span className="h-full w-full animate-pulse rounded-lg bg-black/5" />}</span>
      <span className="block border-t border-black/8 bg-[#fbfaf8] px-3 py-1.5 text-sm font-medium">Page {n}</span>
    </button>
  )
}

function PagePicker({ pdf, busy, error, onPick, onClose }: { pdf: PlanPdf; busy: boolean; error: string | null; onPick: (n: number) => void; onClose: () => void }) {
  const [previews, setPreviews] = useState<Record<number, string>>({})
  useEffect(() => {
    let on = true
    const run = async () => {
      // One at a time, from the front, so a long brochure shows its first pages quickly.
      for (let n = 1; on && n <= pdf.pages; n++) {
        const src = await pdf.preview(n, 420).catch(() => '')
        if (on && src) setPreviews((p) => ({ ...p, [n]: src }))
      }
    }
    if (!busy) void run()
    return () => { on = false }
  }, [pdf, busy])
  return (
    <div className="fixed inset-0 z-[45] flex items-center justify-center bg-black/35 p-3 sm:p-4">
      <div className="flex max-h-[94vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-[#fbfaf8] shadow-2xl" role="dialog" aria-modal="true" aria-label="Choose the floor plan page" data-testid="pdf-pages">
        <div className="flex items-center justify-between border-b border-black/8 px-5 py-3.5">
          <h2 className="text-base font-semibold">Which page is your floor plan?</h2>
          <button onClick={onClose} aria-label="Close" className="rounded p-1 hover:bg-black/5"><X size={18} /></button>
        </div>
        <div className="overflow-y-auto px-5 py-4">
          {error && <div className="mb-3"><Callout tone="error">{error}</Callout></div>}
          {busy ? <div className="py-10 text-center"><Spinner label="Opening the page" /></div> : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {Array.from({ length: pdf.pages }, (_, i) => <Page key={i} n={i + 1} src={previews[i + 1]} onPick={() => onPick(i + 1)} />)}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/** Hands back the plan as a picture file, whatever was chosen. */
export function PlanDrop({ onPlan, children, testId, className }: { onPlan: (f: File) => void; children: React.ReactNode; testId?: string; className?: string }) {
  const [pdf, setPdf] = useState<PlanPdf | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** The PDF being worked on. Closing it, or leaving the screen, drops what is still in flight. */
  const open = useRef<PlanPdf | null>(null)
  const turn = useRef(0)
  const close = () => { turn.current++; open.current?.close(); open.current = null; setPdf(null); setBusy(false) }
  useEffect(() => () => { turn.current++; open.current?.close() }, [])

  const use = async (doc: PlanPdf, page: number) => {
    const mine = turn.current
    setBusy(true); setError(null)
    try {
      const picture = await doc.picture(page)
      if (mine !== turn.current) return
      close()
      onPlan(picture)
    } catch {
      if (mine !== turn.current) return
      setBusy(false)
      setError('This page could not be opened. Try another page, or a screenshot of the plan.')
    }
  }

  const take = async (file: File) => {
    setError(null)
    if (!isPdf(file)) { onPlan(file); return }
    const mine = ++turn.current
    setBusy(true)
    try {
      const doc = await openPdf(file)
      if (mine !== turn.current) { doc.close(); return }
      open.current = doc
      if (doc.pages === 1) await use(doc, 1)
      else { setPdf(doc); setBusy(false) }
    } catch (e) {
      if (mine !== turn.current) return
      setBusy(false)
      setError(pdfProblem(e))
    }
  }

  return (
    <>
      {busy && !pdf
        ? <div className={`flex items-center justify-center rounded-xl border-2 border-dashed border-black/15 px-3 py-5 ${className ?? ''}`} data-testid="pdf-opening"><Spinner label="Opening your PDF" /></div>
        : <DropZone onFiles={(f) => take(f[0])} accept="image/*,application/pdf,.pdf" testId={testId} className={className}>{children}</DropZone>}
      {error && !pdf && <div className="mt-3" data-testid="pdf-error"><Callout tone="error">{error}</Callout></div>}
      {pdf && <PagePicker pdf={pdf} busy={busy} error={error} onPick={(n) => use(pdf, n)} onClose={close} />}
    </>
  )
}
