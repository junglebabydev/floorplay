// The Near-photo button in walk mode, and what it says when there is nothing to show yet.
import { useEffect, useMemo, useState } from 'react'
import { useThree } from '@react-three/fiber'
import { Sparkles } from 'lucide-react'
import { modelsReady as signedIn } from '../../ai/hosted'
import { lookCode } from '../../core/nearphoto'
import type { NearPhoto } from '../../three/nearphoto'
import { cloudOn, signIn } from '../cloud'
import { loadNearPhoto, makeNearPhoto, ownHomesOn, useNearPhoto } from '../nearphoto'
import { useStore } from '../store'
import { Button, Spinner } from './ui'

/** Opens the saved near-photo view while `on`, and gives it to the walk. Sits inside the canvas. */
export function NearPhotoLoader({ phone, saved, onLoad, onFail }: { phone: boolean; saved: string; onLoad: (n: NearPhoto | null) => void; onFail: () => void }) {
  const gl = useThree((s) => s.gl), home = useStore((s) => s.project!.id)
  useEffect(() => {
    let gone = false, near: NearPhoto | null = null
    void (async () => {
      try {
        const [{ data, outside }, { openNearPhoto }] = await Promise.all([loadNearPhoto(home), import('../../three/nearphoto')])
        if (gone) return
        near = await openNearPhoto(gl, data, outside, phone ? 2048 : 4096)
        if (gone) near.dispose()
        else onLoad(near)
      } catch (e) {
        if (gone) return
        console.error('[near-photo]', e)
        useStore.getState().notify((e as Error).message, 'error')
        onFail()
      }
    })()
    return () => { gone = true; onLoad(null); near?.dispose() }
  }, [gl, home, phone, saved]) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

const steps = {
  build: 'Building your home',
  walls: 'Lighting the walls and floors',
  furniture: 'Lighting the furniture',
  rooms: 'Making room reflections',
  save: 'Saving',
}

export function NearPhotoPanel({ on, setOn, open, setOpen }: { on: boolean; setOn: (v: boolean) => void; open: boolean; setOpen: (v: boolean) => void }) {
  const project = useStore((s) => s.project)!, notify = useStore((s) => s.notify)
  const { user, access, readOnly } = useStore()
  const { home, saved, jobs, progress } = useNearPhoto()
  const [busy, setBusy] = useState(false)
  const code = useMemo(() => lookCode(project), [project])
  const has = home === project.id && saved !== null, old = has && saved !== code
  const job = jobs.find((j) => j.home === project.id && (j.ref?.owner ?? j.owner) === (access?.owner ?? user?.id))
  const current = job && progress[job.id]
  const label = current && steps[current.step] + (current.total > 1 ? `, part ${current.done} of ${current.total}` : '')
  const make = async () => {
    setBusy(true)
    try { await makeNearPhoto(project) } catch (e) { notify((e as Error).message, 'error') } finally { setBusy(false) }
  }
  const limited = readOnly || access?.canSpend === false
  const owner = access?.owner === user?.id && !!user
  if (limited && (!has || (old && !owner))) return null
  const order = limited ? null : busy ? <Spinner label="Sending your home…" />
    : job ? (
      <div data-testid="near-making">
        {current ? (
          <>
            <p className="text-sm font-semibold text-[#234c41]">{label}</p>
            <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(current.share * 100)}
              data-testid="near-progress" className="mt-2 h-2 overflow-hidden rounded-full bg-[#d6d1c7]">
              <div className="h-full bg-[#234c41]" style={{ width: `${current.share * 100}%` }} />
            </div>
          </>
        ) : <Spinner label="Working out the light" />}
        <p className="mt-1.5 text-[13px] text-[#5d5850]">You can carry on, or close the page and come back.</p>
      </div>
    )
    : user && signedIn() ? <Button variant="primary" className="w-full !py-2.5" onClick={make} data-testid="near-make">{has ? 'Update it' : 'Make it for this home'}</Button>
    : cloudOn ? <Button variant="primary" className="w-full !py-2.5" onClick={() => signIn()}>Sign in to make it</Button> : null
  // Nothing to show, and no server to ask. With the sample only, the button goes once someone changes the sample home.
  if (ownHomesOn ? !has && !cloudOn && !signedIn() : !has || old) return null
  const press = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur()
    if (has && (!access || owner || !old)) setOn(!on)
    setOpen(has ? !on && old : !open)
  }
  return (
    <>
      <button onClick={press} aria-pressed={has ? on : undefined} aria-expanded={open} data-testid="near-button"
        className={`flex min-h-[48px] items-center gap-1.5 rounded-[13px] border-2 px-3.5 text-base font-semibold ${on ? 'border-[#234c41] bg-[#234c41] text-white' : 'border-[#d6d1c7] bg-white'}`}><Sparkles size={18} /> Near-photo</button>
      {open && (
        <div className="w-full rounded-[13px] border-2 border-[#d6d1c7] bg-white p-3.5 sm:absolute sm:right-0 sm:top-[56px] sm:w-[340px]" data-testid="near-panel">
          <p className="text-base font-semibold">{old ? 'Your home has changed' : 'Walk around in near-photo quality'}</p>
          <p className="mb-3 mt-1 text-[13px] text-[#5d5850]">{old ? (readOnly ? 'This view shows an earlier version. Start editing to update it.' : 'This view shows the home as it was before. Update it to see your changes.')
            : 'Our server works out how light falls in your home. Furniture is shown as detailed pieces of the same size and color, not your exact ones, unless you added a 3D model.'}</p>
          {order}
        </div>
      )}
    </>
  )
}

/** The makers of the furniture ask to be named wherever it shows. */
export const NearPhotoCredit = () => (
  <p className="pointer-events-auto whitespace-nowrap rounded-full bg-black/45 px-2.5 py-0.5 text-[11px] text-white" data-testid="near-credit">
    Furniture: <a className="underline" href="https://amazon-berkeley-objects.s3.amazonaws.com/index.html" target="_blank" rel="noreferrer">Amazon Berkeley Objects</a>, <a className="underline" href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>, changed
  </p>
)
