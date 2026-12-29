// Near-photo homes: the light in a home is worked out once on our light server and kept in this browser, one file
// per home. VITE_NEAR_PHOTO=on switches it on, and VITE_NEAR_PHOTO=sample shows the sample home only. Without it, all is off. See "Near-photo walking" in the README.
import { del, get, keys, set } from 'idb-keyval'
import { create } from 'zustand'
import { checkLightJob, clearLightJob, modelsReady as signedIn, startLightJob } from '../ai/hosted'
import { floorsOf } from '../core/floors'
import type { TourOptions } from '../core/tour'
import { lookCode } from '../core/nearphoto'
import { allPieces } from '../core/pieces'
import type { Project } from '../core/types'
import { fromLibrary } from '../core/library'
import { getModel } from './models'
import { currentHome, useStore } from './store'

/** Whether people can have their own home made. */
export const ownHomesOn = import.meta.env.VITE_NEAR_PHOTO === 'on'
export const nearPhotoOn = ownHomesOn || import.meta.env.VITE_NEAR_PHOTO === 'sample'

const KEY = 'near:', JOBS = 'near-jobs', FILES = '../nearphoto/'
/** The sample home comes with its light, so anyone can try it. This is the look it was made for. */
export const SAMPLE_CODE = '14f77e9526d0321cea93813ef4b6'
/** Own 3D models are sent along up to this size together. Larger ones get a look-alike. */
const MODELS_MOST = 7_000_000

interface Kept { code: string; file: Blob }
interface Job { ref?: ReturnType<typeof currentHome>; id: string; owner?: string; home: string; code: string; began: number }

export const useNearPhoto = create<{
  /** The home that was looked up, and the look its saved light belongs to. */
  home: string | null; saved: string | null
  jobs: Job[]
  progress: Record<string, import('../ai/hosted').LightProgress>
}>(() => ({ home: null, saved: null, jobs: [], progress: {} }))

/** Stands in where the browser refuses to store files. */
const memory = new Map<string, Kept>()
export const kept = async (home: string) => memory.get(home) ?? (await get<Kept>(KEY + home).catch(() => undefined))

let remote: (Kept & { home: string }) | undefined

function matchingUpload(project: Project | null, home: string) {
  return remote?.home === home && project?.id === home && remote.code === lookCode(project) ? remote : undefined
}

function canUseLocalLight() {
  const { viewer, access, user } = useStore.getState()
  return !viewer && (!access || access.owner === user?.id)
}

/** Looks up what is saved for a home. */
async function lookUp(home: string) {
  if (!canUseLocalLight()) return
  const own = await kept(home)
  const { project } = useStore.getState()
  if (project?.id !== home || !canUseLocalLight() || matchingUpload(project, home)) return
  useNearPhoto.setState({ home, saved: own?.code ?? (lookCode(project) === SAMPLE_CODE ? SAMPLE_CODE : null) })
}

export function showLight(home: string, code: string, file: Blob) {
  remote = { home, code, file }
  useNearPhoto.setState({ home, saved: code })
}

async function download(name: string): Promise<Blob> {
  const res = await fetch(FILES + name)
  if (!res.ok) throw new Error('Could not load the near-photo view. Check your connection.')
  return res.blob()
}

/** Only use light that represents the rooms as shown in the tour. */
export function tourLightMatches(p: Project, options: TourOptions, saved: string | undefined) {
  if (options.showFurniture === false || (options.showRoof && p.roof)) return false
  if (floorsOf(p).some((f) => f.rooms.some((r) => r.ceiling))) return false
  return lookCode(p) === (saved ?? SAMPLE_CODE)
}

/** The saved light of a home, and the view outside its windows. */
export async function loadNearPhoto(home: string, tour?: { project: Project; options: TourOptions }): Promise<{ data: ArrayBuffer; outside: Blob }> {
  const uploaded = matchingUpload(useStore.getState().project, home)
  if (!uploaded && !canUseLocalLight()) throw new Error('No matching light for this shared home.')
  const own = uploaded ?? await kept(home)
  if (tour && !tourLightMatches(tour.project, tour.options, own?.code)) throw new Error('No matching light for this tour.')
  const [file, outside] = await Promise.all([own?.file ?? download('sample.bin'), download('outside.jpg')])
  return { data: await file.arrayBuffer(), outside }
}

const toBase64 = (b: Uint8Array) => {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}

/** Sends the home to have its light worked out. It carries on if the page is closed. */
export async function makeNearPhoto(p: Project) {
  if (useStore.getState().readOnly) throw new Error('Start editing first.')
  const ref = currentHome(), owner = useStore.getState().user?.id
  const { bakeScene } = await import('../three/bakescene')
  const code = lookCode(p), models: Record<string, string> = {}
  let room = MODELS_MOST
  for (const id of new Set(allPieces(p).flatMap((f) => (f.model ? [f.model.id] : [])))) {
    let file = await getModel(id)
    // The library's files are packed in a way the light server cannot open.
    if (file && fromLibrary(id)) file = (await (await import('../three/models')).cleanModel(await file.arrayBuffer())).file
    if (!file || file.size > room) continue
    room -= file.size
    models[id] = toBase64(new Uint8Array(await file.arrayBuffer()))
  }
  const zipped = new Blob([JSON.stringify({ ...bakeScene(p), models })]).stream().pipeThrough(new CompressionStream('gzip'))
  const scene = toBase64(new Uint8Array(await new Response(zipped).arrayBuffer()))
  if (useStore.getState().project?.id !== p.id || currentHome()?.owner !== ref?.owner || owner !== useStore.getState().user?.id || !signedIn()) throw new Error('Open this home again.')
  if (useStore.getState().readOnly) throw new Error('Start editing first.')
  const id = await startLightJob(scene, ref)
  await setJobs([...useNearPhoto.getState().jobs.filter((j) => j.home !== p.id || j.ref?.owner !== ref?.owner), { id, ref, owner, home: p.id, code, began: Date.now() }])
}

async function setJobs(jobs: Job[]) {
  useNearPhoto.setState({ jobs })
  await set(JOBS, jobs).catch(() => {})
}

let checking = false
async function checkJobs() {
  if (checking || !signedIn()) return
  checking = true
  try {
    for (const job of useNearPhoto.getState().jobs.filter((j) => j.owner === useStore.getState().user?.id)) {
      try {
        const state = await checkLightJob(job.id, job.ref)
        if (state.status === 'working') {
          const update = state.progress
          if (update) useNearPhoto.setState(({ progress }) => ({ progress: { ...progress, [job.id]: update } }))
          continue
        }
        if (state.status === 'done') {
          const res = await fetch(state.url)
          if (!res.ok) continue
          const file: Kept = { code: job.code, file: await res.blob() }
          if (!job.ref || job.ref.owner === job.owner) {
            try { await set(KEY + job.home, file); memory.delete(job.home) } catch { memory.set(job.home, file) }
          }
          const shared = await (await import('./cloud')).shareLight(job.ref ?? { owner: job.owner!, id: job.home }, file)
          await lookUp(job.home)
          if (!shared) continue
          void clearLightJob(job.id, job.ref).catch(() => {}) // if this fails, our server tidies up later
        }
        await setJobs(useNearPhoto.getState().jobs.filter((j) => j.id !== job.id))
        if (state.status === 'done') useStore.getState().notify('Your near-photo home is ready. Walk around and tap Near-photo.')
        else useStore.getState().notify('The near-photo view could not be made this time. Please try again.', 'error')
      } catch { /* no connection right now: asked again later */ }
    }
  } finally { checking = false }
}

/** Deletes the light of homes that are gone. */
async function tidy() {
  const all = (await keys()).filter((k): k is string => typeof k === 'string'), open = useStore.getState().project?.id
  await Promise.all(all.filter((k) => k.startsWith(KEY) && k !== KEY + open && !all.includes(`project:${k.slice(KEY.length)}`)).map((k) => del(k)))
}

export function startNearPhoto() {
  if (!nearPhotoOn) return
  useStore.subscribe((s, prev) => {
    // Cloud sign-in connects the hosted client just after it sets the user.
    if (ownHomesOn && !s.readOnly && s.user && s.user.id !== prev.user?.id && useNearPhoto.getState().jobs.length) setTimeout(checkJobs, 0)
    if (s.project?.id === prev.project?.id && s.access?.owner === prev.access?.owner && s.viewer === prev.viewer) return
    remote = undefined
    useNearPhoto.setState({ home: null, saved: null })
    if (s.project) void lookUp(s.project.id)
  })
  void (async () => {
    try {
      useNearPhoto.setState({ jobs: (await get<Job[]>(JOBS)) ?? [] })
      if (ownHomesOn && !useStore.getState().readOnly) void checkJobs()
      await tidy()
    } catch { /* no storage here */ }
    const open = useStore.getState().project
    if (open) void lookUp(open.id)
  })()
  if (ownHomesOn) setInterval(checkJobs, 15_000)
}
