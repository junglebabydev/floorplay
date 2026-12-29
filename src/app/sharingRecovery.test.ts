import { afterEach, expect, it, vi } from 'vitest'
import { addFloor, openFloorId } from '../core/floors'
import { emptyProject } from '../core/types'
import { lookCode } from '../core/nearphoto'

const ref = { owner: 'owner', id: 'same' }
const home = addFloor({ ...emptyProject(), id: ref.id }, 'upstairs')
const sofa = { id: 'sofa', kind: 'sofa' as const, name: 'Sofa', w: 2, d: 1, h: 1, color: '#ffffff', x: 0, y: 0, rotation: 0 }
home.furniture.push(sofa)
const disk = new Map<string, unknown>()
vi.mock('idb-keyval', () => ({
  get: async (k: string) => disk.get(k), set: async (k: string, v: unknown) => disk.set(k, v),
  del: async (k: string) => disk.delete(k), keys: async () => [...disk.keys()],
}))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  disk.clear()
})

async function setup(shared = true) {
  vi.resetModules()
  vi.useFakeTimers()
  vi.stubEnv('VITE_SUPABASE_URL', 'https://example.org')
  vi.stubEnv('VITE_SUPABASE_KEY', 'test')
  vi.stubEnv('VITE_NEAR_PHOTO', 'on')
  const db = { shared, revision: 1, offline: false, full: false, writes: 0, clears: 0, uploads: 0 }
  vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
    const req = new Request(url, options)
    const path = new URL(req.url).pathname
    const table = path.split('/').pop()
    if (db.offline) return Response.json({ message: 'offline' }, { status: 400 })
    if (table === 'ai') {
      if ((await req.json()).job === 'light-done') db.clears++
      return Response.json({ result: { status: 'done', url: 'https://example.org/light' } })
    }
    if (table === 'light') return new Response('light')
    if (path.includes('/storage/')) {
      db.uploads++
      return db.full ? Response.json({ message: 'full' }, { status: 400 }) : Response.json({})
    }
    if (table === 'edit_home') return Response.json(true)
    if (table === 'designers') {
      if (req.method === 'DELETE') db.shared = false
      return Response.json(db.shared ? [{ can_spend: true }] : [])
    }
    if (table === 'projects') {
      if (req.method === 'DELETE') { db.revision = 0; return Response.json([]) }
      if (req.method !== 'GET') {
        if (db.full) return Response.json({ message: 'full' }, { status: 400 })
        db.writes++
        return Response.json({ revision: ++db.revision })
      }
      return Response.json(db.revision ? [{ revision: db.revision, updated_at: home.updatedAt, home: { ...home, name: 'Cloud ' + db.revision } }] : [])
    }
    return Response.json([])
  })
  const { useStore: store } = await import('./store')
  const cloud = await import('./cloud')
  store.setState({ user: { id: ref.owner, email: 'me@example.org' }, cloudHomes: [{ ...ref, name: 'Home', updatedAt: home.updatedAt }] })
  await cloud.openHome(ref.id)
  const edit = () => store.getState().update(p => ({ ...p, name: 'Local' }))
  return { db, store, cloud, edit }
}

it('keeps the newer local copy after a failed save and opens it offline', async () => {
  const { db, store, cloud, edit } = await setup(false)
  db.full = true
  edit()
  await vi.advanceTimersByTimeAsync(3100)
  expect(store.getState().toast?.text).toContain('full')
  store.getState().setProject(null)
  await cloud.openHome(ref.id)
  expect(store.getState().project?.name).toBe('Local')
  db.offline = true
  store.getState().setProject(null)
  await cloud.openHome(ref.id)
  expect(store.getState().project?.name).toBe('Local')
})

it('retries a heartbeat without dropping the pending edit', async () => {
  const { db, store, cloud, edit } = await setup()
  await cloud.refresh(ref, 'start')
  edit()
  db.offline = true
  await cloud.refresh(ref, 'poll')
  expect(store.getState().readOnly).toBe(false)
  db.offline = false
  await cloud.refresh(ref, 'poll')
  await vi.advanceTimersByTimeAsync(3100)
  expect(db.writes).toBe(1)
})

it('holds local edits after a lock gap until Start editing loads the latest save', async () => {
  const { db, store, cloud, edit } = await setup()
  await cloud.refresh(ref, 'start')
  edit()
  store.setState({ addOpen: true })
  db.revision++
  await cloud.refresh(ref, 'poll')
  await cloud.refresh(ref, 'poll')
  expect(store.getState()).toMatchObject({ readOnly: true, project: { name: 'Local' } })
  expect(store.getState().toast?.text).toContain('Save a project file')
  await cloud.refresh(ref, 'start')
  expect(store.getState()).toMatchObject({ readOnly: false, addOpen: true, project: { name: 'Cloud 2' } })
  await vi.advanceTimersByTimeAsync(3100)
  expect(db.writes).toBe(0)
})

it('keeps walk mode and the reader’s floor on refresh', async () => {
  const { db, store, cloud } = await setup()
  store.getState().showFloor('floor_1')
  store.setState({ walkOpen: { room: 'living' } })
  db.revision++
  await cloud.refresh(ref, 'poll')
  expect(store.getState()).toMatchObject({ walkOpen: { room: 'living' }, project: { name: 'Cloud 2' } })
  expect(openFloorId(store.getState().project!)).toBe('floor_1')
})

it('loads the final co-designer save before the owner can edit alone', async () => {
  const { db, store, cloud } = await setup()
  db.revision++
  await cloud.sharing(ref, { action: 'remove', email: 'guest@example.org' })
  expect(store.getState()).toMatchObject({ access: null, readOnly: false, project: { name: 'Cloud 2' } })
})

it('can save a new home with a deleted id', async () => {
  const { db, store, cloud, edit } = await setup(false)
  store.getState().setProject(null)
  await cloud.deleteHome(ref.id)
  store.getState().setProject(home)
  edit()
  await vi.advanceTimersByTimeAsync(3100)
  expect(db.writes).toBe(1)
})

it('keeps a paid light job through read-only and full storage, then clears it after upload', async () => {
  const { db, cloud } = await setup()
  const { setHosted } = await import('../ai/hosted')
  setHosted({ url: 'https://example.org/ai', headers: async () => ({}) })
  const near = await import('./nearphoto')
  disk.set('near:' + ref.id, { code: 'old', file: new Blob() })
  disk.set('near-jobs', [{ id: 'job', ref, owner: ref.owner, home: ref.id, code: lookCode(home) }])
  near.startNearPhoto()
  await vi.advanceTimersByTimeAsync(1)
  expect(near.useNearPhoto.getState().saved).toBe('old')
  await vi.advanceTimersByTimeAsync(15000)
  expect(db).toMatchObject({ clears: 0, uploads: 0 })
  await cloud.refresh(ref, 'start')
  db.full = true
  await vi.advanceTimersByTimeAsync(15000)
  expect(db).toMatchObject({ clears: 0, uploads: 1 })
  expect(near.useNearPhoto.getState().saved).toBe(lookCode(home))
  expect(disk.get('near-jobs')).toHaveLength(1)
  db.full = false
  await vi.advanceTimersByTimeAsync(15000)
  expect(db).toMatchObject({ clears: 1, uploads: 2 })
  expect(near.useNearPhoto.getState().saved).toBe(lookCode(home))
  expect(disk.get('near-jobs')).toEqual([])
})

it('rejects model and light orders before spending on a read-only home', async () => {
  await setup()
  const { makeModel } = await import('./models')
  const { makeNearPhoto } = await import('./nearphoto')
  await expect(makeModel(sofa, { base64: '', mediaType: 'image/png' })).rejects.toThrow('Start editing')
  await expect(makeNearPhoto(home)).rejects.toThrow('Start editing')
})

it('keeps a late floor result for explicit application after reloading the latest home', async () => {
  const { db, store, cloud } = await setup()
  await cloud.refresh(ref, 'start')
  const { laterOnThisFloor } = await import('./store')
  const apply = laterOnThisFloor()
  db.revision++
  await cloud.refresh(ref, 'poll')
  apply(p => ({ ...p, name: p.name + ' with result' }))
  expect(store.getState().project?.name).toBe('Cloud 1')
  await cloud.refresh(ref, 'start')
  const { pendingEdits, update } = store.getState()
  expect(pendingEdits).toHaveLength(1)
  update(pendingEdits[0])
  expect(store.getState().project?.name).toBe('Cloud 2 with result')
})

it('holds a finished model until the home is writable', async () => {
  const { cloud, store } = await setup()
  const { startModels } = await import('./models')
  const ready = { id: 'model', size: [2, 1, 1], turn: 0 }
  disk.set('model-jobs', [{ ref, owner: ref.owner, home: ref.id, piece: sofa.id, ready }])
  startModels()
  await vi.advanceTimersByTimeAsync(1)
  expect(store.getState().project?.furniture[0].model).toBeUndefined()
  expect(disk.get('model-jobs')).toHaveLength(1)
  await cloud.refresh(ref, 'start')
  expect(store.getState().project?.furniture[0].model).toEqual(ready)
  expect(disk.get('model-jobs')).toEqual([])
})

it('uses local light for the owner until a matching upload is available', async () => {
  const { store } = await setup()
  const { loadNearPhoto, showLight } = await import('./nearphoto')
  const project = store.getState().project!, code = lookCode(project)
  expect(store.getState().access?.owner).toBe(ref.owner)
  disk.set('near:' + ref.id, { code, file: new Blob(['local']) })
  vi.stubGlobal('fetch', async () => new Response('outside'))
  const checkLight = async (expected: string) => {
    for (const options of [undefined, { project, options: {} }]) {
      expect(new TextDecoder().decode((await loadNearPhoto(ref.id, options)).data)).toBe(expected)
    }
  }
  await checkLight('local')
  showLight(ref.id, 'old', new Blob())
  await checkLight('local')
  showLight(ref.id, code, new Blob(['uploaded']))
  await checkLight('uploaded')
})

it.each(['designer', 'viewer'])('uses only matching uploaded light for a shared %s walk and tour', async role => {
  const { store } = await setup()
  if (role === 'viewer') store.setState({ viewer: true, access: null })
  if (role === 'designer') store.setState({ user: { id: 'other', email: 'other@example.org' } })
  const { loadNearPhoto, showLight, startNearPhoto, useNearPhoto } = await import('./nearphoto')
  const project = store.getState().project!, code = lookCode(project)
  disk.set('near:' + ref.id, { code, file: new Blob(['local']) })
  startNearPhoto()
  await vi.advanceTimersByTimeAsync(1)
  expect(useNearPhoto.getState().saved).toBeNull()
  vi.stubGlobal('fetch', async () => new Response('outside'))
  const tour = { project, options: {} }
  for (const options of [undefined, tour]) {
    await expect(loadNearPhoto(ref.id, options)).rejects.toThrow('No matching light')
  }
  showLight(ref.id, 'old', new Blob())
  await expect(loadNearPhoto(ref.id)).rejects.toThrow('No matching light')
  showLight(ref.id, code, new Blob(['uploaded']))
  for (const options of [undefined, tour]) {
    expect(new TextDecoder().decode((await loadNearPhoto(ref.id, options)).data)).toBe('uploaded')
  }
  await expect(loadNearPhoto(ref.id, { project, options: { showFurniture: false } })).rejects.toThrow('No matching light')
})
