import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { PROVIDERS } from '../../ai/providers'
import { cloudOn, signIn } from '../cloud'
import { useStore } from '../store'
import { Button, inputCls } from './ui'

/** The one-time AI setup, in place: get Google's free key, paste it, carry on. Other providers are in the full dialog. */
export function ConnectStep({ action, onDone, plan }: { action: string; onDone: () => void; plan?: File }) {
  const { ai, access, setAI, openSettings } = useStore()
  const [key, setKey] = useState('')
  const save = (e: React.FormEvent) => {
    e.preventDefault()
    if (!key.trim()) return
    setAI({ active: 'gemini', providers: { ...ai.providers, gemini: { ...ai.providers.gemini, apiKey: key.trim() } } })
    onDone()
  }
  const [ownKey, setOwnKey] = useState(false)
  if (cloudOn && access?.canSpend !== false && !ownKey) {
    return (
      <div className="rounded-xl border border-[#2f6f5e]/25 bg-[#2f6f5e]/6 p-4 text-sm" data-testid="connect-sign-in">
        <h3 className="font-semibold">Sign in to carry on</h3>
        <p className="mt-1 text-[#4a463f]">Your homes are then saved to your account, and you need no AI key.{plan ? '' : ' You will have to add these pictures again after signing in.'}</p>
        <Button variant="primary" className="mt-3 w-full !py-2.5" onClick={() => signIn(plan)} data-testid="connect-google">Continue with Google</Button>
        <p className="mt-2 text-xs text-[#6b665e]">See <a className="underline" href="../privacy/" target="_blank" rel="noreferrer">how your data is handled</a>.</p>
        <button type="button" className="mt-3 text-xs font-medium text-[#2f6f5e] underline" onClick={() => setOwnKey(true)} data-testid="connect-own-key">Use my own AI key instead</button>
      </div>
    )
  }
  return (
    <form onSubmit={save} className="rounded-xl border border-[#2f6f5e]/25 bg-[#2f6f5e]/6 p-4 text-sm" data-testid="connect-step">
      <h3 className="font-semibold">One quick setup, only the first time</h3>
      <p className="mt-1 text-[#4a463f]">Google's AI reads your pictures. It needs a key: a free code from your Google account.</p>
      <ol className="mt-3 space-y-3">
        <li>
          <span className="mb-1 block font-medium">1. Get the code</span>
          <a href={PROVIDERS.gemini.keyUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-black/12 bg-white px-3 py-2 font-medium hover:bg-black/5">Open Google's key page <ExternalLink size={14} /></a>
        </li>
        <li>
          <label className="block">
            <span className="mb-1 block font-medium">2. Paste it here</span>
            <input type="password" autoComplete="off" className={`${inputCls} !py-2`} value={key} onChange={(e) => setKey(e.target.value)} placeholder={PROVIDERS.gemini.keyHint} data-testid="connect-key" />
          </label>
        </li>
      </ol>
      <Button type="submit" variant="primary" className="mt-3 w-full !py-2.5" disabled={!key.trim()} data-testid="connect-save">{action}</Button>
      <p className="mt-3 text-xs leading-snug text-[#6b665e]">The key stays in this browser and is sent only to Google. With a free key, Google may use what you send to improve its products, and people may review it. <button type="button" className="font-medium text-[#2f6f5e] underline" onClick={() => openSettings(true)} data-testid="connect-other">Use a different AI</button></p>
    </form>
  )
}
