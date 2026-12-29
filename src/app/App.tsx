import { useEffect, useRef, useState } from 'react'
import { Box, Clapperboard, Eye, ChevronDown, Columns2, Crown, Download, FileText, FolderOpen, HelpCircle, History, Home, Image as ImageIcon, KeyRound, LayoutTemplate, Map as MapIcon, Plus, Redo2, Ruler, Save, Sofa, Undo2, WandSparkles } from 'lucide-react'
import { isConfigured, PROVIDERS } from '../ai/providers'
import { floorsOf } from '../core/floors'
import { emptyProject, uid } from '../core/types'
import { readProjectFile, saveProjectFile } from './files'
import { narrow } from './device'
import { decodeProject } from './share'
import { useStore, type Panel } from './store'
import { PlanEditor } from './components/PlanEditor'
import { Viewer3D } from './components/Viewer3D'
import { PlanPanel } from './components/PlanPanel'
import { RoomsPanel } from './components/RoomsPanel'
import { FurniturePanel } from './components/FurniturePanel'
import { SettingsDialog } from './components/SettingsDialog'
import { Account } from './components/Account'
import { openHome, refresh, startCloud } from './cloud'
import { Button } from './components/ui'
import { AddDetails } from './components/AddDetails'
import { WallViews } from './components/WallViews'
import { SuggestLayouts } from './components/SuggestLayouts'
import { openSample, Start } from './components/Start'
import { ProDialog } from './components/ProDialog'
import { RenderDialog } from './components/RenderDialog'
import { FloorBar } from './components/Floors'
import { SizeBar } from './components/SizeFields'
import { ViewMode } from './components/ViewMode'
import { WalkMode } from './components/WalkMode'
import { Library, useLibrary } from './components/Library'
import { Versions } from './components/Versions'
import { Guide, startGuide, useFirstGuide } from './components/Guide'
import { startVersions, useVersions } from './versions'
import { runAction, stopVideo } from './actions'
import { PRO, isPro } from './pro'

/** Follows the width of the screen, which changes when a phone is turned. */
function useNarrow() {
  const [is, set] = useState(narrow)
  useEffect(() => {
    const on = () => set(narrow())
    addEventListener('resize', on)
    return () => removeEventListener('resize', on)
  }, [])
  return is
}

function useOpenFile() {
  const { setProject, notify } = useStore()
  return async (file: File) => {
    try { setProject(await readProjectFile(file)) } catch (e) { notify((e as Error).message, 'error') }
  }
}

function TopBar({ view }: { view: string }) {
  const { project, update, undo, redo, past, future, setView, ai, openSettings, recent, readOnly, access, user, setProject, license, openPro } = useStore()
  const [menu, setMenu] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const openFile = useOpenFile()
  const p = project!
  const hosted = user != null && access?.canSpend !== false && !isConfigured(ai)
  const connected = isConfigured(ai) || hosted
  return (
    <header className="flex h-12 flex-none items-center gap-2 border-b border-black/8 bg-white px-3">
      <button className="flex items-center gap-1.5 pr-1 font-semibold tracking-tight text-[#1f1d1a]" onClick={() => setProject(null)} title="Home">
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-[#2f6f5e] text-white"><LayoutTemplate size={16} /></span>
        <span className="hidden sm:inline">Floorimate</span>
      </button>
      <input value={p.name} onChange={(e) => update((pr) => ({ ...pr, name: e.target.value }), 'name')} className="w-36 min-w-0 rounded-md border border-transparent px-2 py-1 text-sm font-medium hover:border-black/10 focus:border-[#2f6f5e] focus:outline-none sm:w-56" aria-label="Project name" />
      <div className="relative">
        <Button variant="ghost" className="!px-2" onClick={() => setMenu(!menu)} data-testid="file-menu">File <ChevronDown size={14} /></Button>
        {menu && (
          <div className="absolute left-0 top-9 z-40 w-60 overflow-hidden rounded-xl border border-black/10 bg-white py-1 text-sm shadow-xl" onMouseLeave={() => setMenu(false)}>
            <MenuItem icon={<Plus size={15} />} onClick={() => { setProject(emptyProject()); setMenu(false) }}>New project</MenuItem>
            <MenuItem icon={<FolderOpen size={15} />} onClick={() => { fileRef.current?.click(); setMenu(false) }}>Open project file…</MenuItem>
            <MenuItem icon={<Save size={15} />} onClick={() => { saveProjectFile(p); setMenu(false) }}>Save project file</MenuItem>
            {(!access || access.owner === user?.id) && <MenuItem icon={<History size={15} />} onClick={() => { setMenu(false); useVersions.setState({ open: true }) }} testId="menu-versions">Earlier versions…</MenuItem>}
            {!readOnly && <MenuItem icon={<Sofa size={15} />} onClick={() => { setMenu(false); useStore.setState({ addOpen: true }) }} testId="menu-add">Add furniture and photos…</MenuItem>}
            <MenuItem icon={<WandSparkles size={15} />} onClick={() => { setMenu(false); useStore.setState({ suggestOpen: true }) }} testId="menu-suggest">Suggest a layout…</MenuItem>
            <div className="mt-1 border-t border-black/8 px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-[#8a847a]">Export</div>
            <MenuItem icon={<ImageIcon size={15} />} onClick={() => { setMenu(false); runAction('image') }} testId="export-image">Image of the 3D view (.png)</MenuItem>
            <MenuItem icon={<FileText size={15} />} onClick={() => { setMenu(false); runAction('pdf') }} pro={!isPro(license)} testId="export-pdf">Plan for movers (.pdf)</MenuItem>
            <MenuItem icon={<Ruler size={15} />} onClick={() => { setMenu(false); runAction('dxf') }} pro={!isPro(license)} testId="export-dxf">CAD drawing (.dxf)</MenuItem>
            <MenuItem icon={<Clapperboard size={15} />} onClick={() => { setMenu(false); runAction('video') }} pro={!isPro(license)} testId="export-video">Walkthrough video</MenuItem>
            <MenuItem icon={<Download size={15} />} onClick={() => { setMenu(false); runAction('model') }}>3D model (.glb)</MenuItem>
            <div className="mt-1 border-t border-black/8" />
            <MenuItem icon={<Home size={15} />} onClick={() => { openSample(); setMenu(false) }}>Open the sample home</MenuItem>
            <MenuItem icon={<HelpCircle size={15} />} onClick={() => { setMenu(false); startGuide() }} testId="menu-guide">Show the short guide</MenuItem>
            {recent.filter((r) => r.id !== p.id).length > 0 && <div className="mt-1 border-t border-black/8 px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-[#8a847a]">Recent</div>}
            {recent.filter((r) => r.id !== p.id).slice(0, 6).map((r) => <MenuItem key={r.id} onClick={() => { openHome(r.id); setMenu(false) }}>{r.name}</MenuItem>)}
          </div>
        )}
        <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) openFile(f); e.target.value = '' }} />
      </div>
      <div className="ml-1 hidden items-center sm:flex">
        <button title="Undo (Ctrl+Z)" disabled={!past.length} onClick={undo} className="rounded-md p-1.5 hover:bg-black/5 disabled:opacity-30"><Undo2 size={16} /></button>
        <button title="Redo (Ctrl+Shift+Z)" disabled={!future.length} onClick={redo} className="rounded-md p-1.5 hover:bg-black/5 disabled:opacity-30"><Redo2 size={16} /></button>
      </div>
      <div className="ml-auto flex items-center gap-2">
        <button onClick={() => useStore.setState({ viewOpen: true })} data-testid="open-view" className="flex items-center gap-1.5 rounded-lg bg-[#234c41] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1c3d34]" title="A simple full-screen view to show the home">
          <Eye size={14} /><span className="hidden sm:inline">View</span>
        </button>
        <button onClick={() => openPro({})} data-testid="open-pro" className={`hidden items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold sm:flex ${isPro(license) ? 'text-[#b8862b]' : 'border border-[#b8862b]/40 text-[#8a6420] hover:bg-[#b8862b]/8'}`}>
          <Crown size={13} />{isPro(license) ? 'Pro' : PRO.checkoutLive ? 'Get Pro' : 'Pro'}
        </button>
        <div className="flex rounded-lg border border-black/10 bg-[#f4f3ef] p-0.5" role="tablist">
          {([['2d', <MapIcon key="a" size={14} />, '2D'], ['split', <Columns2 key="b" size={14} />, 'Both'], ['3d', <Box key="c" size={14} />, '3D']] as const).map(([v, icon, label]) => (
            <button key={v} onClick={() => setView(v)} data-testid={`view-${v}`} className={`${v === 'split' ? 'hidden md:flex' : 'flex'} items-center gap-1 rounded-md px-2 py-1 text-xs font-medium ${view === v ? 'bg-white shadow-sm' : 'text-[#6b665e]'}`}>{icon}<span className="hidden md:inline">{label}</span></button>
          ))}
        </div>
        <Button variant={connected ? 'secondary' : 'primary'} onClick={() => openSettings(true)} data-testid="open-settings">
          <KeyRound size={14} /><span className="hidden md:inline">{hosted ? 'Floorimate AI' : connected ? PROVIDERS[ai.active].label.split(' (')[0] : 'Connect AI'}</span>
          <span className={`h-2 w-2 rounded-full ${connected ? 'bg-[#3aa679]' : 'bg-white/80'}`} />
        </Button>
        <Account />
      </div>
    </header>
  )
}

function MenuItem({ icon, children, onClick, pro, testId }: { icon?: React.ReactNode; children: React.ReactNode; onClick: () => void; pro?: boolean; testId?: string }) {
  return (
    <button onClick={onClick} data-testid={testId} className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-black/5">
      {icon ?? <span className="w-[15px]" />}<span className="truncate">{children}</span>
      {pro && <span className="ml-auto rounded-full bg-[#b8862b]/12 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-[#8a6420]">Pro</span>}
    </button>
  )
}

function Sidebar() {
  const { panel, setPanel, selection } = useStore()
  // On a phone, tapping the open tab folds the panel away, which leaves more room for the plan.
  const [shut, setShut] = useState(false)
  useEffect(() => setShut(false), [panel, selection])
  const tabs: [Panel, string, React.ReactNode][] = [['plan', 'Plan', <MapIcon key="p" size={15} />], ['rooms', 'Rooms', <LayoutTemplate key="r" size={15} />], ['furniture', 'Furniture', <Sofa key="f" size={15} />]]
  return (
    <aside className="flex min-h-0 w-full flex-1 flex-col border-black/8 bg-[#fbfaf8] md:w-[320px] md:border-r">
      <div className="flex border-b border-black/8">
        {tabs.map(([id, label, icon]) => (
          <button key={id} onClick={() => { setShut(panel === id && !shut); setPanel(id) }} data-testid={`tab-${id}`} aria-expanded={panel === id && !shut} className={`flex flex-1 items-center justify-center gap-1.5 border-b-2 py-2.5 text-sm font-medium ${panel === id ? 'border-[#2f6f5e] text-[#1f1d1a]' : 'border-transparent text-[#8a847a] hover:text-[#1f1d1a]'}`}>{icon}{label}{panel === id && <ChevronDown size={14} className={`md:hidden ${shut ? 'rotate-180' : ''}`} />}</button>
        ))}
      </div>
      <div className={`min-h-0 flex-1 overflow-y-auto ${shut ? 'hidden md:block' : ''}`}>
        {panel === 'plan' && <PlanPanel />}
        {panel === 'rooms' && <RoomsPanel />}
        {panel === 'furniture' && <FurniturePanel />}
      </div>
    </aside>
  )
}

/** The next thing to do once a plan is a home, until there is furniture in it. */
function NextStep() {
  const project = useStore((s) => s.project)!
  const [hiddenFor, setHiddenFor] = useState<string | null>(null)
  if (!project.rooms.length || [project, ...(project.otherFloors ?? [])].some((f) => f.furniture.length) || hiddenFor === project.id) return null
  return (
    <div className="flex flex-none flex-wrap items-center gap-x-3 gap-y-2 border-b border-[#2f6f5e]/20 bg-[#eaf1ee] px-4 py-2.5 text-sm" data-testid="next-step">
      <Sofa size={17} className="flex-none text-[#2f6f5e]" />
      <span className="min-w-[180px] flex-1"><b className="font-semibold">Next: add your furniture.</b> Take a photo of each piece and see if it fits, or start from a layout that does.</span>
      <Button variant="primary" onClick={() => useStore.setState({ addOpen: true })} data-testid="next-add">Add furniture and photos</Button>
      <Button onClick={() => useStore.setState({ suggestOpen: true })} data-testid="next-suggest"><WandSparkles size={15} /> Suggest a layout</Button>
      <Button variant="ghost" onClick={() => setHiddenFor(project.id)}>Not now</Button>
    </div>
  )
}

function Toast() {
  const toast = useStore((s) => s.toast)
  if (!toast) return null
  return (
    <div className={`fixed bottom-5 left-1/2 z-[60] max-w-[90vw] -translate-x-1/2 rounded-xl px-4 py-2.5 text-sm font-medium text-white shadow-xl ${toast.tone === 'error' ? 'bg-[#b42f2f]' : 'bg-[#1f1d1a]'}`} role="status" data-testid="toast">
      {toast.text}
      {toast.undo && <button className="ml-3 font-semibold underline underline-offset-2" onClick={() => { useStore.getState().undo(); useStore.setState({ toast: null }) }} data-testid="toast-undo">Undo</button>}
    </div>
  )
}

export function App() {
  const { project, readOnly, pendingEdits, update, access, view: wanted, settingsOpen, addOpen, suggestOpen, wallsOf, renderOpen, viewOpen, walkOpen, loadRecent } = useStore()
  const small = useNarrow(), view = small && wanted === 'split' ? '2d' : wanted
  const libraryOpen = useLibrary((s) => s.open)
  const versionsOpen = useVersions((s) => s.open)
  useFirstGuide()
  useEffect(() => startVersions(), [])
  useEffect(() => {
    loadRecent()
    startCloud().catch(() => useStore.getState().notify('Sign-in is not available right now.', 'error'))
    // Links from the landing page can open the sample straight away.
    const params = new URLSearchParams(location.search)
    if (params.has('sample') && !useStore.getState().project) openSample()
    // ?view=1 opens the simple full-screen viewer straight away (handy for sharing the sample).
    if (params.has('view') && useStore.getState().project) useStore.setState({ viewOpen: true })
    // Share links, and "Open in Floorimate" from ChatGPT or Claude, carry the whole project in the URL fragment.
    if (location.hash.startsWith('#p=')) {
      const data = location.hash.slice(3)
      history.replaceState(null, '', location.pathname + location.search)
      decodeProject(data)
        .then((p) => { useStore.getState().setProject({ ...p, id: uid('proj') }); useStore.getState().setPanel(p.furniture.length ? 'furniture' : 'plan'); useStore.getState().notify(`Opened "${p.name}". This copy is saved in this browser.`) })
        .catch((e) => useStore.getState().notify((e as Error).message, 'error'))
    }
  }, [loadRecent])
  return (
    <div className="flex h-full flex-col text-[#1f1d1a]">
      {project && walkOpen ? <WalkMode key={JSON.stringify(floorsOf(project).map(f => f.id))} /> : project && viewOpen ? <ViewMode /> : project ? (
        <>
          <TopBar view={view} />
          {!readOnly && pendingEdits.length > 0 && (
            <div className="flex items-center justify-center gap-3 p-2 text-sm">
              A result arrived while this home was read-only.
              <Button onClick={() => { update(pendingEdits[0]); useStore.setState({ pendingEdits: pendingEdits.slice(1) }) }}>Apply result</Button>
              <Button onClick={() => useStore.setState({ pendingEdits: pendingEdits.slice(1) })}>Discard</Button>
            </div>
          )}
          {!readOnly && <NextStep />}
          <div className="flex min-h-0 flex-1 flex-col-reverse md:flex-row">
            <div className="flex max-h-[42dvh] min-h-0 flex-none flex-col overflow-hidden md:max-h-none"><Sidebar /></div>
            <main className="flex min-h-0 min-w-0 flex-1 flex-col">
              <FloorBar />
              <div className="relative flex min-h-0 flex-1 flex-col lg:flex-row">
              {view !== '3d' && <div className="min-h-[280px] min-w-0 flex-1 border-black/8 lg:border-r"><PlanEditor /></div>}
              {view !== '2d' && <div className="min-h-[280px] min-w-0 flex-1"><Viewer3D onWalk={() => useStore.setState({ walkOpen: {} })} onRender={readOnly ? undefined : () => useStore.setState({ renderOpen: true })} onVideo={() => runAction('video')} onStopVideo={stopVideo} /></div>}
              <SizeBar />
              </div>
            </main>
          </div>
        </>
      ) : <Start />}
      {addOpen && project && <AddDetails />}
      {suggestOpen && project && <SuggestLayouts />}
      {wallsOf && project && <WallViews />}
      {settingsOpen && <SettingsDialog />}
      {renderOpen && project && <RenderDialog />}
      {libraryOpen && project && <Library />}
      {versionsOpen && project && <Versions />}
      {project && !viewOpen && !walkOpen && <Guide />}
      <ProDialog />
      {project && access && !access.editing && !walkOpen && (
        <div className="fixed bottom-4 left-1/2 z-[44] flex max-w-[96vw] -translate-x-1/2 flex-wrap items-center gap-3 rounded-xl bg-[#234c41] px-4 py-3 text-sm text-white shadow-lg">
          <span>{access.editor ? access.editor + ' is editing' : 'Read only'}</span>
          <button className="underline" onClick={() => refresh({ owner: access.owner, id: project.id })}>Refresh</button>
          {!access.editor && <button className="font-semibold" onClick={() => refresh({ owner: access.owner, id: project.id }, 'start')}>Start editing</button>}
        </div>
      )}
      <Toast />
    </div>
  )
}
