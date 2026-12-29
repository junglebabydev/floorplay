import { useEffect, useState } from 'react'
import { sharing, signIn, type ShareChange } from '../cloud'
import { newToken, tokenHash } from '../share'
import { useStore } from '../store'
import { Button, inputCls } from './ui'

export function Sharing() {
  const { user, project, notify } = useStore()
  const [info, setInfo] = useState<Awaited<ReturnType<typeof sharing>>>()
  const [email, setEmail] = useState('')
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const owner = user?.id, id = project!.id
  async function run(change?: ShareChange, token?: string) {
    if (!owner) return
    setBusy(true)
    try {
      const next = await sharing({ owner, id }, change)
      const key = 'view-link:' + owner + '/' + id
      setInfo(next)
      setEmail('')
      try {
        if (token) localStorage.setItem(key, token)
        if (!next.hash) localStorage.removeItem(key)
        token ??= localStorage.getItem(key) ?? undefined
      } catch { /* A new link still works until the panel closes. */ }
      setLink(token && await tokenHash(token) === next.hash ? location.origin + location.pathname + '#v=' + token : '')
    } catch (e) { notify((e as Error).message, 'error') }
    finally { setBusy(false) }
  }
  useEffect(() => { void run() }, [owner, id])
  if (!user) return <Button onClick={() => signIn()}>Sign in for View only and Co-design</Button>
  const create = async () => {
    const token = newToken()
    await run({ hash: await tokenHash(token) }, token)
  }
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-2 rounded-[13px] border-2 border-[#d6d1c7] p-3 text-sm">
      <h3 className="text-base font-semibold">View only</h3>
      <p>Anyone with the link can look around. A new link stops the old one.</p>
      {link && <input className={inputCls} readOnly value={link} onFocus={e => e.target.select()} />}
      <div className="flex flex-wrap gap-2">
        {link && <Button onClick={() => navigator.clipboard.writeText(link).then(() => notify('Link copied.'), () => notify('Select and copy the link above.'))}>Copy link</Button>}
        {info && <Button onClick={create}>{info.hash ? 'New link' : 'Create link'}</Button>}
        {info?.hash && <Button onClick={() => run({ hash: null })}>Turn off</Button>}
      </div>
      <h3 className="pt-1 text-base font-semibold">Co-design</h3>
      <p>Send them the app address. They must sign in with this Google email. Paid features use your allowance.</p>
      <Button onClick={() => navigator.clipboard.writeText(location.origin + location.pathname).then(() => notify('App address copied.'), () => notify('Copy the app address from your browser.'))}>Copy app address</Button>
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void run({ email: email.trim().toLowerCase(), action: 'add' }) }}>
        <input className={inputCls} type="email" required placeholder="Google email" value={email} onChange={e => setEmail(e.target.value)} />
        <button className="font-semibold text-[#234c41]" disabled={!info || info.people.length >= 5}>Add</button>
      </form>
      {info?.people.map(({ email, can_spend }) => <div key={email} className="border-t border-black/10 pt-2">
        <button className="float-right underline" onClick={() => run({ email, action: 'remove' })}>Remove</button>
        <p className="break-all">{email}</p>
        <label><input type="checkbox" checked={can_spend} onChange={() => run({ email, action: !can_spend })} /> Can use paid features</label>
      </div>)}
    </fieldset>
  )
}
