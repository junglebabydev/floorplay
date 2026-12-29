// Share in View mode: pick what to share, then send it from the phone's own share menu, or save it.
import { useState } from 'react'
import { Box, Clapperboard, Download, FileText, Image as ImageIcon, Link as LinkIcon, Ruler, Send, X } from 'lucide-react'
import { makeFile, stopVideo, type Action } from '../actions'
import { download } from '../exports'
import { isPro, PRO } from '../pro'
import { shareUrl } from '../share'
import { useStore } from '../store'
import { Sharing } from './Sharing'
import { cloudOn } from '../cloud'
import { Spinner } from './ui'

const CHOICES: { id: Action; label: string; hint: string; icon: React.ReactNode; pro?: boolean }[] = [
  { id: 'image', label: 'Picture', hint: 'The 3D view as you left it', icon: <ImageIcon size={22} /> },
  { id: 'pdf', label: 'Plan to print', hint: 'PDF with a list of the furniture', icon: <FileText size={22} />, pro: true },
  { id: 'video', label: 'Video tour', hint: 'Allow time for lighting, then about 3 seconds per room plus overviews', icon: <Clapperboard size={22} />, pro: true },
  { id: 'model', label: '3D model', hint: 'GLB file for other 3D apps', icon: <Box size={22} /> },
  { id: 'dxf', label: 'CAD drawing', hint: 'DXF file for a contractor', icon: <Ruler size={22} />, pro: true },
]

const canSend = (f: File) => { try { return Boolean(navigator.canShare?.({ files: [f] })) } catch { return false } }

export function SharePanel({ onClose }: { onClose: () => void }) {
  const { recording, license, notify } = useStore()
  const [busy, setBusy] = useState<Action | null>(null)
  const [ready, setReady] = useState<File | null>(null)
  const locked = PRO.checkoutLive && !isPro(license)

  const save = (f: File) => { download(f, f.name); notify(`Saved ${f.name}`) }
  const make = async (a: Action) => {
    setBusy(a)
    const file = await makeFile(a)
    setBusy(null)
    if (!file) return
    // Browsers open the share menu only right after a tap, and a file can take longer than that to make.
    if (canSend(file)) setReady(file); else save(file)
  }
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(await shareUrl(useStore.getState().project!, location.origin + location.pathname))
      notify('Link copied. Paste it into a message. It opens a copy of this home.')
    } catch { notify('The link could not be copied here.', 'error') }
  }
  const send = async (f: File) => {
    try { await navigator.share({ files: [f] }) } catch (e) {
      if ((e as Error)?.name !== 'AbortError') notify('Sending did not work here. Use Save instead.', 'error')
    }
  }

  const big = 'flex min-h-[56px] w-full items-center justify-center gap-2 rounded-[13px] border-2 px-3 text-base font-semibold'
  return (
    <div className="fixed inset-0 z-[45] flex items-end justify-center bg-black/35 p-3 sm:items-center" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="max-h-[94vh] w-full max-w-md overflow-y-auto rounded-[20px] bg-white p-4 shadow-2xl" role="dialog" aria-modal="true" aria-label="Share this home" data-testid="share-panel">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-bold">{busy === 'video' ? ((recording ?? 0) < 0.2 ? 'Preparing lighting' : 'Recording the tour') : ready ? 'Ready to share' : 'Share this home'}</h2>
          {!busy && <button onClick={onClose} aria-label="Close" className="grid h-11 w-11 place-items-center rounded-xl hover:bg-black/5"><X size={22} /></button>}
        </div>
        {busy === 'video' ? (
          <div className="space-y-4">
            <div className="h-3 overflow-hidden rounded-full bg-[#ece8e0]" role="progressbar" aria-valuenow={Math.round((recording ?? 0) * 100)} aria-valuemin={0} aria-valuemax={100}><div className="h-full bg-[#234c41]" style={{ width: `${(recording ?? 0) * 100}%` }} /></div>
            <p className="text-base text-[#5d5850]">{Math.round((recording ?? 0) * 100)}% done. Keep this page open.</p>
            <button onClick={stopVideo} className={`${big} border-[#d6d1c7]`} data-testid="share-stop">Stop</button>
          </div>
        ) : ready ? (
          <div className="space-y-2">
            <p className="mb-3 break-words text-base text-[#5d5850]">{ready.name}</p>
            <button onClick={() => send(ready)} className={`${big} border-[#234c41] bg-[#234c41] text-white`} data-testid="share-send"><Send size={20} /> Send</button>
            <button onClick={() => save(ready)} className={`${big} border-[#d6d1c7]`} data-testid="share-save"><Download size={20} /> Save</button>
            <button onClick={() => setReady(null)} className="min-h-[48px] w-full text-base font-semibold text-[#5d5850] underline">Share something else</button>
          </div>
        ) : (
          <div className="grid gap-2">
            {cloudOn && <Sharing />}
            <button disabled={busy != null} onClick={copyLink} data-testid="share-link" className="flex min-h-[60px] items-center gap-3 rounded-[13px] border-2 border-[#d6d1c7] px-3.5 py-2 text-left hover:border-[#b9b2a5] disabled:opacity-60">
              <span className="flex-none text-[#234c41]"><LinkIcon size={22} /></span>
              <span><span className="block text-base font-semibold leading-tight">Send a copy</span><span className="text-sm text-[#5d5850]">Opens this home on any device, without your photos</span></span>
            </button>
            {CHOICES.map((c) => (
              <button key={c.id} disabled={busy != null} onClick={() => make(c.id)} data-testid={`share-${c.id}`} className="flex min-h-[60px] items-center gap-3 rounded-[13px] border-2 border-[#d6d1c7] px-3.5 py-2 text-left hover:border-[#b9b2a5] disabled:opacity-60">
                <span className="flex-none text-[#234c41]">{c.icon}</span>
                <span className="flex-1"><span className="block text-base font-semibold leading-tight">{c.label}</span><span className="text-sm text-[#5d5850]">{c.hint}</span></span>
                {busy === c.id && <Spinner />}
                {c.pro && locked && <span className="rounded-full bg-[#b8862b]/12 px-2 py-0.5 text-xs font-semibold text-[#8a6420]">Pro</span>}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
