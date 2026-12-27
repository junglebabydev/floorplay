// Sign in with Google, and the account menu. Shows nothing until accounts are switched on (cloud.ts).
import { useState } from 'react'
import { CircleUser, LogIn } from 'lucide-react'
import { cloudOn, deleteAccount, signIn, signOut } from '../cloud'
import { useStore } from '../store'
import { Button, Spinner } from './ui'

export function Account() {
  const { user, notify } = useStore()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!cloudOn) return null
  if (!user) return <Button onClick={() => signIn()} data-testid="sign-in"><LogIn size={14} /> <span className="hidden sm:inline">Sign in</span></Button>
  const run = async (fn: () => Promise<void>, done: string) => {
    setBusy(true)
    try { await fn(); setOpen(false); notify(done) } catch (e) { notify((e as Error).message, 'error') } finally { setBusy(false) }
  }
  const remove = () => {
    if (confirm('Delete your account, with every home and picture saved in it? This cannot be undone. Homes saved in this browser stay here until you delete them.')) run(deleteAccount, 'Your account and its data are deleted.')
  }
  return (
    <div className="relative">
      <Button onClick={() => setOpen(!open)} aria-label="Your account" aria-expanded={open} data-testid="account"><CircleUser size={15} /></Button>
      {open && (
        <div className="absolute right-0 top-10 z-40 w-64 rounded-xl border border-black/10 bg-white p-3 text-left text-sm font-normal text-[#1f1d1a] shadow-xl">
          <p className="truncate font-medium">{user.email}</p>
          <p className="mt-1 text-xs text-[#6b665e]">Homes you open or change here are saved to your account. <a className="underline" href="../privacy/" target="_blank" rel="noreferrer">Privacy</a></p>
          {busy ? <div className="mt-3"><Spinner label="One moment…" /></div> : (
            <div className="mt-3 grid gap-2">
              <Button onClick={() => run(signOut, 'Signed out. Homes saved in this browser are still here.')} data-testid="sign-out">Sign out</Button>
              <Button variant="danger" onClick={remove} data-testid="delete-account">Delete my account and data</Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
