import { narrow } from './device'
import { create } from 'zustand'
import { del, get, set } from 'idb-keyval'
import { defaultAISettings, type AISettings } from '../ai/providers'
import type { MarkKind } from '../core/types'
import { emptyProject, type Project } from '../core/types'
import { onFloor, openFloor, openFloorId, settleStairs } from '../core/floors'
import { touch } from '../core/ops'
import { settleTVs } from '../core/stack'
import { loadLicense, saveLicense, type License, type ProFeature } from './pro'

export type Tool = 'select' | 'wall' | 'door' | 'window' | 'stairs' | 'room' | 'scale' | 'measure' | 'mark' | 'move'
export type ViewMode = '2d' | '3d' | 'split'
export type Panel = 'plan' | 'rooms' | 'furniture'
export type Selection = { type: 'wall' | 'opening' | 'stair' | 'room' | 'furniture' | 'measure' | 'mark'; id: string } | { type: 'pieces'; ids: string[] } | null

export interface ProjectMeta { owner?: string; id: string; name: string; updatedAt: string }

export interface Access { owner: string; canSpend: boolean; editing: boolean; editor?: string }
interface State {
  viewer: boolean
  access: Access | null
  readOnly: boolean
  pendingEdits: ((p: Project) => Project)[]
  project: Project | null
  recent: ProjectMeta[]
  /** False until this browser's saved projects have been looked up. */
  recentLoaded: boolean
  /** Signed in to a Floorimate account, and the homes saved in it (cloud.ts). */
  user: { id: string; email: string } | null
  cloudHomes: ProjectMeta[]
  selection: Selection
  tool: Tool
  view: ViewMode
  panel: Panel
  showFurniture: boolean
  cutWalls: boolean
  showLabels: boolean
  showImage: boolean
  /** Every floor of the house in 3D, instead of the open one. */
  allFloors: boolean
  /** The whole home from outside, under its roof. */
  showRoof: boolean
  /** Its settings are open. */
  roofPanel: boolean
  /** The floor below (or above) shown faintly on the plan. */
  showOtherFloor: boolean
  /** Every size written on the plan. */
  showSizes: boolean
  /** The real sun in 3D, for a day (2026-06-21) and a time in minutes after midnight. Null is the plain light. */
  sun: { day: string; minutes: number } | null
  /** Notes and markers on the plan. */
  showMarks: boolean
  /** What the marker tool puts down. */
  markKind: MarkKind
  /** Goes up when the plan should be shown whole again. */
  planMoved: number
  ai: AISettings
  settingsOpen: boolean
  /** Adding home photos and furniture to the open home. */
  addOpen: boolean
  /** Choosing suggested furniture for the empty rooms of the open home. */
  suggestOpen: boolean | 'kitchen'
  /** The room whose walls are shown as flat drawings. */
  wallsOf: string | null
  license: License | null
  /** Open Pro dialog, with the feature that sent the person there (if any). */
  proOpen: { feature?: ProFeature } | null
  renderOpen: boolean
  /** View mode: the full-screen, senior-friendly viewer. */
  viewOpen: boolean
  /** Walk mode: inside the home at eye level, starting in this room if given. `floor` is where the person is now. */
  walkOpen: { room?: string; floor?: string } | null
  /** Walk mode: whether you pass through walls and furniture instead of being stopped by them. */
  throughWalls: boolean
  /** Walk mode: whether the outside walls of the home are drawn. */
  outsideWalls: boolean
  /** Walk mode: whether the view steps back in small rooms, so you see more of them. */
  stepBack: boolean
  /** Walkthrough video being recorded: progress 0..1. */
  recording: number | null
  toast: { text: string; tone: 'info' | 'error'; /** Offers to take back the edit this is about. */ undo?: boolean } | null
  /** Goes up when a real furniture model is ready to draw (models.ts), so the 3D views draw it. */
  modelsReady: number
  /** Pieces whose 3D model is being made from a photo. */
  making: string[]
  past: Project[]
  future: Project[]
  lastEditKey: string | null
  lastEditAt: number

  setProject: (p: Project | null, access?: Access | null, refresh?: boolean) => void
  /** Applies an edit. Edits with the same key within a second merge into one undo step (for drags). */
  update: (fn: (p: Project) => Project, key?: string) => void
  /** Opens another floor of the home. Looking at a floor is not an edit. */
  showFloor: (id: string) => void
  undo: () => void
  redo: () => void
  select: (s: Selection) => void
  setTool: (t: Tool) => void
  setView: (v: ViewMode) => void
  setPanel: (p: Panel) => void
  toggle: (k: 'showFurniture' | 'cutWalls' | 'showLabels' | 'showImage' | 'throughWalls' | 'outsideWalls' | 'stepBack' | 'allFloors' | 'showRoof' | 'showOtherFloor' | 'showSizes' | 'showMarks') => void
  setAI: (ai: AISettings) => void
  openSettings: (open: boolean) => void
  setLicense: (l: License | null) => void
  openPro: (o: { feature?: ProFeature } | null) => void
  notify: (text: string, tone?: 'info' | 'error', undo?: boolean) => void
  loadRecent: () => Promise<void>
  openRecent: (id: string) => Promise<void>
  deleteRecent: (id: string) => Promise<void>
}

const AI_KEY = 'floorplay.ai.v1'

function loadAI(): AISettings {
  try {
    if (typeof window === 'undefined') return defaultAISettings()
    const raw = localStorage.getItem(AI_KEY)
    if (!raw) return defaultAISettings()
    const parsed = JSON.parse(raw) as AISettings
    const base = defaultAISettings()
    return { active: parsed.active ?? base.active, providers: { ...base.providers, ...parsed.providers } }
  } catch {
    return defaultAISettings()
  }
}

export const useStore = create<State>((setState, getState) => ({
  viewer: false, access: null, readOnly: false, pendingEdits: [],
  project: null,
  recent: [],
  recentLoaded: false,
  user: null,
  cloudHomes: [],
  selection: null,
  tool: 'select',
  // A phone has no room for the plan, the 3D view and the tools together.
  view: narrow() ? '2d' : 'split',
  panel: 'plan',
  showFurniture: true,
  cutWalls: true,
  showLabels: true,
  showImage: true,
  allFloors: false,
  showRoof: false,
  roofPanel: false,
  showOtherFloor: true,
  showSizes: false,
  sun: null,
  showMarks: true,
  markKind: 'note',
  planMoved: 0,
  ai: loadAI(),
  settingsOpen: false,
  addOpen: false,
  suggestOpen: false,
  wallsOf: null,
  license: typeof window === 'undefined' ? null : loadLicense(),
  proOpen: null,
  renderOpen: false,
  viewOpen: false,
  walkOpen: null,
  throughWalls: true,
  outsideWalls: true,
  stepBack: true,
  recording: null,
  toast: null,
  modelsReady: 0,
  making: [],
  past: [],
  future: [],
  lastEditKey: null,
  lastEditAt: 0,

  setProject: (p, access = null, refresh = false) => {
    const s = getState()
    if (s.viewer) return
    const same = refresh && !!p && s.project?.id === p.id && s.access?.owner === (access?.owner ?? s.user?.id)
    if (same && p && s.project) p = openFloor(p, s.walkOpen?.floor ?? openFloorId(s.project))
    setState({ pendingEdits: same ? s.pendingEdits : [], access, readOnly: !!access && !access.editing, project: p && settleStairs(settleTVs(p, p)), toast: s.toast?.undo ? null : s.toast, selection: null, past: [], future: [], tool: 'select', addOpen: same && s.addOpen, suggestOpen: false, wallsOf: null, walkOpen: same ? s.walkOpen : null, viewOpen: p ? s.viewOpen : false })
  },
  update: (fn, key) => {
    const s = getState()
    if (s.readOnly || !s.project) return
    const now = Date.now()
    const merge = key != null && key === s.lastEditKey && now - s.lastEditAt < 1000
    const next = touch(settleStairs(settleTVs(s.project, fn(s.project))))
    if (s.access && next.id !== s.project.id) return
    setState({
      project: next,
      past: merge ? s.past : [...s.past.slice(-60), s.project],
      future: [],
      lastEditKey: key ?? null,
      lastEditAt: now,
      // Its Undo button would now take back this edit instead.
      toast: s.toast?.undo ? null : s.toast,
    })
  },
  showFloor: (id) => {
    const p = getState().project
    if (!p || id === openFloorId(p)) return
    setState({ project: openFloor(p, id), selection: null, tool: 'select', lastEditKey: null })
  },
  undo: () => {
    const s = getState()
    if (s.readOnly || !s.project || !s.past.length) return
    setState({ project: s.past[s.past.length - 1], past: s.past.slice(0, -1), future: [s.project, ...s.future], selection: null, lastEditKey: null, toast: s.toast?.undo ? null : s.toast })
  },
  redo: () => {
    const s = getState()
    if (s.readOnly || !s.project || !s.future.length) return
    setState({ project: s.future[0], future: s.future.slice(1), past: [...s.past, s.project], selection: null, lastEditKey: null, toast: s.toast?.undo ? null : s.toast })
  },
  // What is picked shows its settings, wherever it was picked.
  select: (s) => {
    // Several pieces that turn out to be one piece, or none, are picked as such.
    const selection: Selection = s?.type !== 'pieces' || s.ids.length > 1 ? s : s.ids.length ? { type: 'furniture', id: s.ids[0] } : null
    setState(selection ? { selection, panel: selection.type === 'furniture' || selection.type === 'pieces' ? 'furniture' : selection.type === 'room' ? 'rooms' : 'plan' } : { selection })
  },
  setTool: (tool) => setState({ tool, selection: tool === 'select' ? getState().selection : null }),
  setView: (view) => setState({ view }),
  setPanel: (panel) => setState({ panel }),
  toggle: (k) => setState({ [k]: !getState()[k] } as Partial<State>),
  setAI: (ai) => {
    try { localStorage.setItem(AI_KEY, JSON.stringify(ai)) } catch { /* storage blocked (e.g. sandboxed frame) */ }
    setState({ ai })
  },
  openSettings: (settingsOpen) => setState({ settingsOpen }),
  setLicense: (license) => { saveLicense(license); setState({ license }) },
  openPro: (proOpen) => setState({ proOpen }),
  notify: (text, tone = 'info', undo) => {
    setState({ toast: { text, tone, undo } })
    setTimeout(() => { if (getState().toast?.text === text) setState({ toast: null }) }, undo ? 12000 : tone === 'error' ? 8000 : 4000)
  },
  loadRecent: async () => {
    try { setState({ recent: ((await get('projects')) as ProjectMeta[] | undefined) ?? [] }) } catch { /* no IndexedDB here */ }
    setState({ recentLoaded: true })
  },
  openRecent: async (id) => {
    const p = (await get(`project:${id}`)) as Project | undefined
    if (p) getState().setProject(p)
    else getState().notify('That project could not be found.', 'error')
  },
  deleteRecent: async (id) => {
    await del(`project:${id}`)
    const recent = getState().recent.filter((r) => r.id !== id)
    await set('projects', recent)
    setState({ recent })
  },
}))

// Autosave the open project to this browser (IndexedDB), a moment after the last edit.
let autosave = true
export function currentHome() {
  const { project, access } = useStore.getState()
  return project && access ? { owner: access.owner, id: project.id } : undefined
}
/** The in-chat widget keeps projects in memory only. */
export function disableAutosave() { autosave = false }
let saveTimer: ReturnType<typeof setTimeout> | undefined
useStore.subscribe((s, prev) => {
  if (s.readOnly || (s.access && s.access.owner !== s.user?.id) || !s.project || s.project === prev.project) return
  const p = s.project
  clearTimeout(saveTimer)
  saveTimer = setTimeout(async () => {
    if (!autosave || (p.id === 'sample-maplewoods' && p.updatedAt === p.createdAt)) return
    try {
      await set(`project:${p.id}`, p)
      const recent = [{ id: p.id, name: p.name, updatedAt: p.updatedAt }, ...useStore.getState().recent.filter((r) => r.id !== p.id)].slice(0, 20)
      await set('projects', recent)
      useStore.setState({ recent })
    } catch { /* storage unavailable: keep working in memory */ }
  }, 600)
})

export function newProject(name?: string) {
  useStore.getState().setProject(emptyProject(name))
}

export const project = () => useStore.getState().project

/** An edit for the floor that is open now, to make later: the person may have opened another one while the AI was working. */
export function laterOnThisFloor(): (edit: (p: Project) => Project) => void {
  const s = useStore.getState(), owner = s.access?.owner, home = s.project?.id, floor = s.project ? openFloorId(s.project) : ''
  return (edit) => {
    const now = useStore.getState()
    if (now.access?.owner !== owner || now.project?.id !== home) return
    const apply = (p: Project) => onFloor(p, floor, edit)
    if (!now.readOnly) return now.update(apply)
    useStore.setState({ pendingEdits: [...now.pendingEdits, apply] })
    now.notify('Your result is ready. Start editing to review and apply it.')
  }
}
