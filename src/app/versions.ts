// Earlier versions of a home, kept in this browser: one now and then while it is being edited, one before a big change,
// and one whenever the person asks. Pictures are stored once, however many versions use them.
import { del, get, set } from 'idb-keyval'
import { create } from 'zustand'
import { allPieces } from '../core/pieces'
import { uid, type Project } from '../core/types'
import { mapPictures } from './homes'
import { useStore } from './store'

export interface Version {
  id: string
  /** When the home looked like this. */
  at: string
  /** Given by the person. A version without a name was kept automatically. */
  name?: string
  /** The home with each picture swapped for its place in `pictures`. */
  home: Project
}
export interface History { list: Version[]; pictures: string[] }

export const versionsKey = (homeId: string) => `versions:${homeId}`
/** How many are kept. Named ones have room of their own, so automatic ones never push them out. */
export const KEEP = { auto: 20, named: 30 }
/** How long editing goes on before another version is kept, in milliseconds. */
const EVERY = 10 * 60_000
const REF = 'picture:'

/** Adds a version, drops the oldest ones there is no room for, and the pictures nobody uses any more. */
export async function addVersion(h: History, p: Project, name?: string, id = uid('version')): Promise<History> {
  let auto = 0, named = 0
  const homes = await Promise.all(h.list.map((v) => openVersion(h, v)))
  const all = [{ id, at: p.updatedAt, name, home: p }, ...h.list.map((v, i) => ({ ...v, home: homes[i] }))]
    .filter((v) => (v.name ? ++named <= KEEP.named : ++auto <= KEEP.auto))
  const pictures: string[] = []
  const swap = async (s: string) => {
    let i = pictures.indexOf(s)
    if (i < 0) i = pictures.push(s) - 1
    return REF + i
  }
  const list: Version[] = []
  for (const v of all) list.push({ ...v, home: await mapPictures(v.home, swap) })
  return { list, pictures }
}

export const openVersion = (h: History, v: Version): Promise<Project> => mapPictures(v.home, async (s) => (s.startsWith(REF) ? h.pictures[+s.slice(REF.length)] ?? s : s))

/** Whether an edit takes away so much that the home before it is worth keeping: a new trace of the plan, or most of the furniture gone. */
export function bigChange(before: Project, after: Project): boolean {
  const walls = new Set(after.walls.map((w) => w.id)), pieces = new Set(allPieces(after).map((f) => f.id)), had = allPieces(before)
  const lost = had.filter((f) => !pieces.has(f.id)).length
  return (before.walls.length > 2 && before.walls.every((w) => !walls.has(w.id))) || (lost > 2 && lost > had.length / 2) || (before.otherFloors?.length ?? 0) > (after.otherFloors?.length ?? 0)
}

// ---------- in this browser ----------

export const useVersions = create<{ open: boolean }>(() => ({ open: false }))

let queue: Promise<unknown> = Promise.resolve()
/** One at a time, so two versions kept close together do not lose each other. */
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job)
  queue = run.catch(() => {})
  return run
}

export const loadVersions = (homeId: string): Promise<History> => inTurn(async () => (await get<History>(versionsKey(homeId))) ?? { list: [], pictures: [] })

export const keepVersion = (p: Project, name?: string): Promise<History> => inTurn(async () => {
  const h = (await get<History>(versionsKey(p.id))) ?? { list: [], pictures: [] }
  // The same home twice says nothing new, unless it now gets a name.
  if (!name && h.list[0]?.at === p.updatedAt) return h
  const next = await addVersion(h, p, name)
  await set(versionsKey(p.id), next)
  return next
})

export const forgetVersions = (homeId: string): Promise<void> => inTurn(() => del(versionsKey(homeId)))

/** Puts an earlier version back. The home as it is now is kept first, and Undo takes the step back as well. */
export async function goBack(h: History, v: Version) {
  const now = useStore.getState().project
  if (!now) return
  const home = await openVersion(h, v)
  // Going back must work even when this browser has no room left to keep more.
  await keepVersion(now).catch(() => {})
  if (useStore.getState().project?.id !== now.id) return
  useStore.getState().update(() => ({ ...home, id: now.id, createdAt: now.createdAt }))
  useStore.setState((s) => ({ selection: null, tool: 'select', planMoved: s.planMoved + 1 }))
  useStore.getState().notify('This is the earlier version. The one you had is in the list too.', 'info', true)
}

/** Starts keeping versions, and gives the way to stop. */
export function startVersions(): () => void {
  let home: string | undefined, last = 0
  return useStore.subscribe((s, prev) => {
    if (s.readOnly || (s.access && s.access.owner !== s.user?.id) || !s.project || s.project === prev.project) return
    if (s.project.id !== home) { home = s.project.id; last = 0 }
    // Only edits count: opening a home or looking at another floor changes nothing.
    if (s.project.id !== prev.project?.id || s.project.updatedAt === prev.project.updatedAt) return
    // Drawing a first plan has nothing before it to go back to.
    if (!prev.project.walls.length && !prev.project.otherFloors?.length) return
    if (Date.now() - last < EVERY && !bigChange(prev.project, s.project)) return
    last = Date.now()
    keepVersion(prev.project).catch(() => { /* no room left: editing goes on as before */ })
  })
}
