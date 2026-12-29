// Real 3D models of the furniture. Each is kept in this browser once, named after its content, and a piece
// points at it by that name. Models come from a .glb file, or from a photo through our server (hosted.ts).
import { del, get, keys, set } from 'idb-keyval'
import { FURNITURE_KINDS } from '../core/catalog'
import { checkModelJob, modelsReady as canMake, startModelJob } from '../ai/hosted'
import type { ImageInput } from '../ai/client'
import { fromLibrary, libraryFile } from '../core/library'
import { guessTurn } from '../core/modelfit'
import { allPieces, editPiece } from '../core/pieces'
import type { Floor, FurnitureItem, ModelRef, Project } from '../core/types'
import { dropModels, keepModel, modelLoaded } from '../three/modelstore'
import { dropPictures, loadPicture, pictureLoaded } from '../three/textures'
import type { History } from './versions'
import { currentHome, useStore } from './store'

const KEY = 'model:'
/** Stands in where the browser refuses to store files. */
const memory = new Map<string, Blob>()

export async function getModel(id: string): Promise<Blob | undefined> {
  if (fromLibrary(id)) {
    const r = await fetch(`../furniture/${libraryFile(id)}`).catch(() => null)
    return r?.ok ? r.blob() : undefined
  }
  if (useStore.getState().viewer) return memory.get(id)
  return memory.get(id) ?? (await get<Blob>(KEY + id).catch(() => undefined))
}

/** Keeps a model file and returns its name. */
export async function keepFile(file: Blob, temporary = false): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))
  const id = Array.from(hash.slice(0, 12), (x) => x.toString(16).padStart(2, '0')).join('')
  if (temporary) memory.set(id, file)
  else try { await set(KEY + id, file) } catch { memory.set(id, file) }
  return id
}

const modelIds = (p: Project) => allPieces(p).flatMap((f) => (f.model ? [f.model.id] : []))
/** The models that have to travel with a home. The library's are the same everywhere. */
export const ownModels = (p: Project) => modelIds(p).filter((id) => !fromLibrary(id))

// ---------- Drawing ----------

const loading = new Set<string>()
/** Opens the models of a home that are not open yet. Until then, and if one is missing, the simple shape shows. */
async function openModels(p: Project) {
  await Promise.all([...new Set(modelIds(p))].filter((id) => !modelLoaded(id) && !loading.has(id)).map(async (id) => {
    loading.add(id)
    try {
      const file = await getModel(id)
      if (!file) return
      const { readModel } = await import('../three/models')
      keepModel(id, await readModel(file))
      useStore.setState((s) => ({ modelsReady: s.modelsReady + 1 }))
    } catch (e) { console.error('[models]', (e as Error).message) } finally { loading.delete(id) }
  }))
}

const surfacePictures = (p: Project) => [p, ...(p.otherFloors ?? [])].flatMap((f: Pick<Floor, 'rooms' | 'walls'>) => [...f.rooms.flatMap((r) => [r.floorPicture, r.wallPicture]), ...f.walls.flatMap((w) => [w.leftPicture, w.rightPicture])])
  .flatMap((x) => (x ? [x.dataUrl] : []))

/** Opens the person's own pictures on floors and walls. Until then their average colour shows. */
async function openPictures(p: Project) {
  const wanted = [...new Set(surfacePictures(p))].filter((s) => !pictureLoaded(s))
  if (!wanted.length) return
  await Promise.all(wanted.map((s) => loadPicture(s).catch((e) => console.error('[pictures]', (e as Error).message))))
  useStore.setState((s) => ({ modelsReady: s.modelsReady + 1 }))
}

// ---------- Adding ----------

async function refFor(item: Pick<FurnitureItem, 'kind' | 'w' | 'd'>, data: ArrayBuffer): Promise<ModelRef> {
  const { cleanModel } = await import('../three/models')
  const { file, size, points } = await cleanModel(data)
  return { id: await keepFile(file), size, turn: guessTurn(item, size, points) }
}

/** Gives a piece the model in a .glb file. */
export async function modelFromFile(item: FurnitureItem, file: File) {
  const model = await refFor(item, await file.arrayBuffer())
  useStore.getState().update((p) => editPiece(p, item.id, { model }))
}

/** A model being made. `ready` is set when it arrived while another home was open. */
interface Job { ref?: ReturnType<typeof currentHome>; id: string; owner?: string; home: string; piece: string; kind: FurnitureItem['kind']; w: number; d: number; ready?: ModelRef }
const JOBS = 'model-jobs'
let jobs: Job[] = []
async function setJobs(next: Job[]) {
  jobs = next
  useStore.setState({ making: jobs.filter((j) => !j.ready).map((j) => j.piece) })
  await set(JOBS, jobs).catch(() => {})
}

/** Starts making a model from a photo. It carries on if the page is closed, and arrives when it is opened again. */
export async function makeModel(item: FurnitureItem, photo: ImageInput) {
  if (useStore.getState().readOnly) throw new Error('Start editing first.')
  const home = useStore.getState().project!.id, owner = useStore.getState().user?.id
  const ref = currentHome()
  const id = await startModelJob(photo)
  await setJobs([...jobs.filter((j) => j.piece !== item.id || j.home !== home || j.ref?.owner !== ref?.owner), { id, ref, owner, home, piece: item.id, kind: item.kind, w: item.w, d: item.d }])
}

/** Puts finished models on their pieces, once their home is open. */
function deliver() {
  const { project, update, notify, user, access, readOnly } = useStore.getState()
  if (readOnly || !project) return
  const owner = access?.owner ?? user?.id
  const here = jobs.filter((j) => (j.ref?.owner ?? j.owner) === owner && j.ready && j.home === project.id &&
    allPieces(project).some((f) => f.id === j.piece))
  if (!here.length) return
  void setJobs(jobs.filter((j) => !here.includes(j)))
  update((p) => here.reduce((q, j) => editPiece(q, j.piece, { model: j.ready }), p))
  notify(here.length === 1 ? 'The 3D model is ready. Check that it faces the right way.' : `${here.length} 3D models are ready. Check that they face the right way.`)
}

let checking = false
async function checkJobs() {
  if (checking || !canMake()) return
  checking = true
  try {
    for (const job of jobs.filter((j) => !j.ready && j.owner === useStore.getState().user?.id)) {
      try {
        const state = await checkModelJob(job.id, job.ref)
        if (state.status === 'working') continue
        // A file that cannot be used will not get better by asking again.
        const ready = state.status === 'done' ? await refFor(job, state.file).catch(() => null) : null
        if (ready) {
          await setJobs(jobs.map((j) => (j.id === job.id ? { ...j, ready } : j)))
          const s = useStore.getState()
          if (s.readOnly && job.home === s.project?.id && (job.ref?.owner ?? job.owner) === s.access?.owner) {
            s.notify('The 3D model is ready. Start editing to apply it.')
          }
        } else {
          await setJobs(jobs.filter((j) => j.id !== job.id))
          useStore.getState().notify(`The 3D model of the ${FURNITURE_KINDS[job.kind].label.toLowerCase()} could not be made.${state.status === 'failed' ? ' It does not count towards your allowance. Try another photo.' : ''}`, 'error')
        }
      } catch (e) { console.error('[models]', (e as Error).message) } // asked again next time
    }
  } finally { checking = false }
  deliver()
}

// ---------- Project files ----------

export async function packModels(p: Project): Promise<Record<string, string> | undefined> {
  const out: Record<string, string> = {}
  for (const id of new Set(ownModels(p))) {
    const file = await getModel(id)
    if (!file) continue
    const bytes = new Uint8Array(await file.arrayBuffer())
    let s = ''
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    out[id] = btoa(s)
  }
  return Object.keys(out).length ? out : undefined
}

export async function unpackModels(models: unknown) {
  if (!models || typeof models !== 'object') return
  for (const data of Object.values(models)) {
    if (typeof data !== 'string') continue
    try { await keepFile(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: 'model/gltf-binary' })) } catch { /* the simple shape shows instead */ }
  }
}

// ---------- Start ----------

/** Deletes the models that no saved home uses any more. */
async function tidy() {
  const all = (await keys()).filter((k): k is string => typeof k === 'string')
  const models = all.filter((k) => k.startsWith(KEY))
  if (!models.length) return
  const used = new Set(jobs.flatMap((j) => (j.ready ? [j.ready.id] : [])))
  for (const k of all.filter((x) => x.startsWith('project:'))) modelIds((await get<Project>(k))!).forEach((id) => used.add(id))
  // An earlier version that is put back needs its models too.
  for (const k of all.filter((x) => x.startsWith('versions:'))) for (const v of (await get<History>(k))!.list) modelIds(v.home).forEach((id) => used.add(id))
  const { project, past, future } = useStore.getState()
  for (const p of [project, ...past, ...future]) if (p) modelIds(p).forEach((id) => used.add(id))
  await Promise.all(models.filter((k) => !used.has(k.slice(KEY.length))).map((k) => del(k)))
}

export function startModels() {
  useStore.subscribe((s, prev) => {
    if (!s.project || s.project === prev.project) return
    if (s.project.id !== prev.project?.id || s.access?.owner !== prev.access?.owner || prev.readOnly && !s.readOnly) { dropModels(new Set(modelIds(s.project))); dropPictures(new Set(surfacePictures(s.project))); deliver() }
    void openPictures(s.project)
    void openModels(s.project)
  })
  if (useStore.getState().viewer) return
  void (async () => {
    try {
      jobs = (await get<Job[]>(JOBS)) ?? []
      await tidy()
    } catch { /* no storage here */ }
    await setJobs(jobs)
    deliver()
  })()
  setInterval(checkJobs, 10_000)
}
