// The first screen: a sample home to look at and one thing to do, upload the floor plan. The 3D home comes
// straight after, and home photos and furniture are added to it later (AddDetails).
import { useEffect, useMemo, useRef, useState } from 'react'
import { Eye, FolderOpen, ImagePlus, LayoutTemplate, Sparkles, X } from 'lucide-react'
import { isConfigured, PROVIDERS } from '../../ai/providers'
import { aiReady } from '../../ai/hosted'
import { sampleProject } from '../../core/sample'
import { emptyProject, uid } from '../../core/types'
import { BRAND } from '../brand'
import { readProjectFile } from '../files'
import { readPlan } from '../pipeline'
import { cloudOn, deleteHome, openHome, takePendingPlan } from '../cloud'
import { useStore } from '../store'
import { Account } from './Account'
import { ConnectStep } from './ConnectStep'
import { PlanDrop } from './PlanDrop'
import { ProgressSteps, useProgress } from './Progress'
import { SamplePreview } from './SamplePreview'
import { Button, Callout, inputCls } from './ui'

export function openSample(view = false) {
  const s = useStore.getState()
  s.setProject({ ...sampleProject(), id: uid('proj'), name: 'Sample: 3-bed condo' })
  s.setPanel('furniture')
  if (view) useStore.setState({ viewOpen: true })
}

export function Start() {
  const { ai, openSettings, recent, recentLoaded, cloudHomes, user, setProject, setPanel, notify } = useStore()
  const [plan, setPlan] = useState<File | null>(null)
  const [planNotes, setPlanNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [progress, report, resetProgress] = useProgress()
  const abort = useRef<AbortController | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const planUrl = useMemo(() => (plan ? URL.createObjectURL(plan) : ''), [plan])
  const connected = aiReady(ai)
  const homes = [...recent, ...cloudHomes.filter((c) => c.owner !== user?.id || !recent.some((r) => r.id === c.id))].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
  const firstVisit = recentLoaded && !homes.length
  // Back from signing in: the plan chosen before leaving.
  useEffect(() => { takePendingPlan().then((f) => { if (f) setPlan(f) }) }, [])

  const choose = (f: File | null) => { setPlan(f); setFailed(null) }

  const build = async () => {
    if (!plan) return
    resetProgress()
    setFailed(null)
    setBusy(true)
    const run = new AbortController()
    abort.current = run
    try {
      // The store has the key that was saved a moment ago; this render may not.
      const { project, warnings } = await readPlan(useStore.getState().ai, { name: 'My new home', plan, planNotes }, (...r) => { if (!run.signal.aborted) report(...r) }, run.signal)
      if (run.signal.aborted) return
      setProject(project)
      setPanel('plan')
      // On phones the result opens in the simple viewer; the editor is a tap away.
      if (innerWidth < 760 && project.rooms.length) useStore.setState({ viewOpen: true })
      notify(warnings[0] ?? 'Here is your home in 3D.', warnings.length ? 'error' : 'info')
    } catch (e) {
      if (run.signal.aborted) return // cancel() already went back to the upload
      setFailed((e as Error).message || 'Something went wrong.')
      setBusy(false)
    }
  }
  /** Back to the upload straight away, with the plan still there. Work in flight stops in the background. */
  const cancel = () => { abort.current?.abort(); setBusy(false) }

  const openFile = async (f: File) => { try { setProject(await readProjectFile(f)) } catch (e) { notify((e as Error).message, 'error') } }

  return (
    <div className="min-h-full overflow-y-auto bg-[#f6f5f2]" data-testid="start">
      <div className="mx-auto max-w-5xl px-5 py-6 sm:py-10">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#2f6f5e]"><span className="grid h-7 w-7 place-items-center rounded-lg bg-[#2f6f5e] text-white"><LayoutTemplate size={16} /></span> {BRAND.name}<span className="ml-auto"><Account /></span></div>
        <h1 className="mt-5 text-3xl font-semibold tracking-tight sm:text-4xl">See your floor plan in 3D</h1>
        <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-[#4a463f]">Add your floor plan, as a picture or a PDF, and look around your home. You can add your own furniture after that.</p>

        <div className={`mt-6 grid items-start gap-4 ${firstVisit ? 'md:grid-cols-2' : 'md:grid-cols-[3fr_2fr]'}`}>
          <section className="rounded-2xl border border-black/8 bg-white p-4 shadow-sm sm:p-5">
            {busy ? (
              <div data-testid="processing">
                <h2 className="text-lg font-semibold tracking-tight">Building your 3D home</h2>
                <p className="mb-5 mt-1 text-sm text-[#6b665e]">This usually takes a minute or two. Keep this page open.</p>
                <ProgressSteps steps={['open', 'trace']} progress={progress} />
                <div className="mt-6 flex justify-end"><Button onClick={cancel}>Cancel</Button></div>
              </div>
            ) : !plan ? (
              <PlanDrop onPlan={choose} testId="plan-file" className="min-h-[240px] md:min-h-[300px]">
                <ImagePlus size={30} className="mb-1 text-[#2f6f5e]" />
                <span className="rounded-lg bg-[#2f6f5e] px-5 py-2.5 text-base font-semibold text-white">Add your floor plan</span>
                <span className="mt-2 max-w-[260px] text-[13px] text-[#6b665e]">A brochure page, a photo of a printed plan, or a screenshot. PDF, PNG or JPG.</span>
              </PlanDrop>
            ) : (
              <div className="space-y-4">
                <div className="relative">
                  <img src={planUrl} alt="Your floor plan" className="max-h-72 w-full rounded-xl border border-black/8 bg-white object-contain" />
                  <button aria-label="Remove plan" onClick={() => choose(null)} className="absolute right-2 top-2 rounded-full bg-black/75 p-2 text-white"><X size={16} /></button>
                </div>
                {failed && <Callout tone="error"><span data-testid="start-error">{failed}</span> Your plan is still here, so you can try again.</Callout>}
                <details className="text-sm">
                  <summary className="cursor-pointer text-[#4a463f]">Add a note about the plan (optional)</summary>
                  <input className={`${inputCls} mt-2`} value={planNotes} onChange={(e) => setPlanNotes(e.target.value)} placeholder="e.g. it shows two homes, use the left one" aria-label="Note about the plan" />
                </details>
                {connected ? (
                  <>
                    <Button variant="primary" className="w-full !py-3 !text-base" onClick={build} data-testid="build"><Sparkles size={17} /> {failed ? 'Try again' : 'Show it in 3D'}</Button>
                    <p className="text-center text-xs text-[#6b665e]">{isConfigured(ai) ? `Read by ${PROVIDERS[ai.active].label.split(' (')[0]}.` : 'Read by the Floorimate AI.'} <button className="underline" onClick={() => openSettings(true)} data-testid="change-ai">Change AI or key</button></p>
                  </>
                ) : <ConnectStep action="Save and show it in 3D" onDone={build} plan={plan} />}
              </div>
            )}
          </section>

          <div className="space-y-4">
            {homes.length > 0 && (
              <section className="overflow-hidden rounded-2xl border border-black/8 bg-white">
                <h2 className="px-4 pb-1 pt-3 text-sm font-semibold">{user ? 'Your homes' : 'Your homes in this browser'}</h2>
                <ul className="divide-y divide-black/6">
                  {homes.map((r) => (
                    <li key={(r.owner ?? user?.id) + '/' + r.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                      <button className="min-w-0 flex-1 truncate text-left font-medium hover:text-[#2f6f5e]" onClick={() => openHome(r.id, r.owner)}>{r.name}{r.owner && r.owner !== user?.id && <span className="block text-xs text-[#2f6f5e]">Shared with you</span>}</button>
                      <span className="text-xs text-[#6b665e]">{new Date(r.updatedAt).toLocaleDateString()}</span>
                      {(!r.owner || r.owner === user?.id) && <button className="text-xs text-[#b42f2f] hover:underline" onClick={() => confirm(`Delete "${r.name}" from ${user ? 'your account and ' : ''}this browser?`) && deleteHome(r.id)}>Delete</button>}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {firstVisit ? (
              <button onClick={() => openSample(true)} className="group block w-full overflow-hidden rounded-2xl border border-black/8 bg-white text-left shadow-sm hover:shadow-md" data-testid="start-sample">
                <span className="block h-[220px] bg-gradient-to-b from-[#eef0ef] to-[#e4e1da] md:h-[270px]"><SamplePreview /></span>
                <span className="flex items-center gap-3 px-4 py-3">
                  <span className="flex-1 text-sm"><b className="block font-semibold">A sample home</b><span className="text-[#6b665e]">Nothing to set up.</span></span>
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-black/12 px-3 py-2 text-sm font-medium group-hover:bg-black/5"><Eye size={15} /> Look around</span>
                </span>
              </button>
            ) : recentLoaded && <Button className="w-full !py-2.5" onClick={() => openSample(true)} data-testid="start-sample"><Eye size={15} /> Look around the sample home</Button>}
          </div>
        </div>

        <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-sm text-[#4a463f]">
          <button className="inline-flex items-center gap-1.5 underline" onClick={() => fileRef.current?.click()}><FolderOpen size={14} /> Open a saved project file</button>
          <button className="underline" onClick={() => { setProject(emptyProject()); setPanel('plan') }} data-testid="start-new">Draw a plan by hand</button>
        </div>
        <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) openFile(f); e.target.value = '' }} />
        <p className="mt-8 text-xs text-[#6b665e]">{user ? 'Your homes are saved in this browser and in your account.' : 'Your homes are saved in this browser.'} {cloudOn ? 'With your own AI key, pictures go straight to that AI. Without one, they go through Floorimate to its AI.' : 'Pictures go only to the AI you connect.'} Free and <a className="underline" href={BRAND.repo} target="_blank" rel="noreferrer">open source</a>.{cloudOn && <> <a className="underline" href="../privacy/" target="_blank" rel="noreferrer">Privacy</a></>}</p>
      </div>
    </div>
  )
}
