// Floorimate accounts, on Supabase: Google sign-in, homes saved to the account, AI without a key, and
// deleting it all. Everything here is off unless the build has VITE_SUPABASE_URL and VITE_SUPABASE_KEY.
import type { SupabaseClient } from '@supabase/supabase-js'
import { del, get, set } from 'idb-keyval'
import { checkedProject } from '../core/floors'
import { lookCode } from '../core/nearphoto'
import { kept, showLight, useNearPhoto } from './nearphoto'
import { setHosted, type HomeRef } from '../ai/hosted'
import type { Project } from '../core/types'
import { getModel, keepFile, ownModels } from './models'
import { packHome, unpackHome, type Picture } from './homes'
import { accountLicense, loadLicense } from './pro'
import { currentHome, useStore, type Access, type ProjectMeta } from './store'
import { forgetVersions } from './versions'

const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined
const KEY = import.meta.env.VITE_SUPABASE_KEY as string | undefined
export const cloudOn = Boolean(URL_ && KEY)

const tab = cloudOn ? crypto.randomUUID() : ''
let clientPromise: Promise<SupabaseClient> | undefined
const tabFetch: typeof fetch = (url, options) => {
  if (!/\/(rest|storage)\/v1\//.test(String(url))) return fetch(url, options)
  const headers = new Headers(options?.headers)
  headers.set('x-edit-tab', tab)
  return fetch(url, { ...options, headers, keepalive: String(url).endsWith('/rpc/edit_home') })
}
const client = () => (clientPromise ??= import('@supabase/supabase-js').then(({ createClient }) =>
  createClient(URL_!, KEY!, { global: { fetch: tabFetch }, auth: { flowType: 'pkce' } })))
const must = <T extends { error: { message: string } | null }>(r: T): T => { if (r.error) throw new Error(r.error.message); return r }
const notify = (text: string, tone?: 'info' | 'error') => useStore.getState().notify(text, tone)
const userId = () => useStore.getState().user?.id

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await (await client()).auth.getSession()
  return { apikey: KEY!, authorization: `Bearer ${data.session?.access_token ?? ''}` }
}

// ---------- Sign in ----------

export async function startCloud() {
  if (!cloudOn) return
  const c = await client()
  c.auth.onAuthStateChange((_event, session) => {
    const user = session?.user ? { id: session.user.id, email: session.user.email ?? '' } : null
    if (user?.id === userId()) return
    if (currentHome()) useStore.getState().setProject(null)
    useStore.setState({ user, cloudHomes: [], license: loadLicense() })
    shared.clear()
    conflicts.clear()
    known.clear()
    setHosted(user ? { url: `${URL_}/functions/v1/ai`, headers: authHeaders, current: currentHome, allowed: () => useStore.getState().access?.canSpend ?? true } : null)
    // Supabase asks for no other calls from inside this callback.
    if (user) setTimeout(() => { loadPro(user.id).catch(() => {}); loadCloudHomes().catch(() => notify('Your saved homes could not be loaded.', 'error')); queueSave() }, 0)
  })
}

/** Turns Pro on when the account has it. The server checks its own limits, so this only decides what the app shows. */
async function loadPro(id: string) {
  const { data } = must(await (await client()).from('subscriptions').select('status, renews_at').maybeSingle())
  const license = accountLicense(data)
  if (license && userId() === id) useStore.setState({ license })
}

const PENDING = 'pending-plan'
/** Leaves for Google's sign-in page and comes back here. A chosen plan is kept in this browser meanwhile. */
export async function signIn(plan?: File | null) {
  try {
    if (plan) await set(PENDING, plan)
    must(await (await client()).auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } }))
  } catch { notify('Sign-in could not start. Try again.', 'error') }
}
export async function takePendingPlan(): Promise<File | undefined> {
  if (!cloudOn) return undefined
  const f = await get<File>(PENDING).catch(() => undefined)
  if (f) await del(PENDING)
  return f
}

export async function signOut() {
  await leave()
  await (await client()).auth.signOut({ scope: 'local' })
}

/** Removes the account with its homes and pictures. Homes in this browser stay until they are deleted here. */
export async function deleteAccount() {
  await leave()
  const res = await fetch(`${URL_}/functions/v1/delete-account`, { method: 'POST', headers: await authHeaders() })
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error?.message ?? 'Your account could not be deleted. Try again.')
  await (await client()).auth.signOut({ scope: 'local' })
}

// ---------- Homes ----------

/** The version of each home in the account, as this browser last saw it. */
const shared = new Set<string>()
const conflicts = new Set<string>()
const known = new Map<string, number>()
const key = ({ owner, id }: HomeRef) => owner + '/' + id
const filter = ({ owner, id }: HomeRef) => ({ owner, project_id: id })

async function loadCloudHomes() {
  const account = userId()
  const c = await client()
  const rows = must(await c.from('projects').select('owner,id,name,updated_at')).data!
  const cloudHomes = rows.map((r): ProjectMeta =>
    ({ owner: r.owner, id: r.id, name: r.name, updatedAt: r.updated_at }))
  if (account === userId()) useStore.setState({ cloudHomes })
}

async function lock(ref: HomeRef, release_lock = false) {
  return must(await (await client()).rpc('edit_home', { o: ref.owner, p: ref.id, t: tab, release_lock })).data === true
}

async function leave(ref = currentHome()) {
  await flushSave()
  if (ref) await lock(ref, true).catch(() => {})
}

async function accessFor(ref: HomeRef, editing: boolean): Promise<Access | null> {
  const c = await client()
  const people = must(await c.from('designers').select('can_spend').match(filter(ref))).data!
  if (!people.length && ref.owner === userId()) return null
  shared.add(key(ref))
  const active = must(await c.from('edit_locks').select('email,expires_at').match(filter(ref)).maybeSingle()).data
  const editor = active && Date.parse(active.expires_at) > Date.now() ? active.email : undefined
  return { owner: ref.owner, editing, editor, canSpend: ref.owner === userId() || !!people[0]?.can_spend }
}

export async function openHome(id: string, owner = userId()) {
  const s = useStore.getState()
  const theirs = s.cloudHomes.find(h => h.id === id && h.owner === owner)
  if (!owner) return s.openRecent(id)
  if (!theirs && !shared.has(key({ owner, id }))) {
    if (owner === userId()) await s.openRecent(id)
    return
  }
  await refresh({ owner, id }, 'open')
}

type Mode = 'open' | 'start' | 'poll' | 'refresh'
let checking = false
export async function refresh(ref: HomeRef, mode: Mode = 'refresh') {
  if (checking) return
  checking = true
  const s = useStore.getState(), account = userId()
  const here = () => account === userId() && useStore.getState().access === s.access && useStore.getState().project?.id === s.project?.id
  const { owner, id } = ref
  let acquired = false
  try {
    const c = await client()
    const editing = mode === 'poll' && !!s.access?.editing
    const before = known.get(key(ref))
    if (editing || mode === 'start') acquired = await lock(ref)
    const access = await accessFor(ref, acquired)
    if (!here()) return
    const projects = c.from('projects')
    const query = editing && access ? projects.select('revision') : projects.select('home,revision,updated_at')
    const row = must(await query.match({ owner, id }).maybeSingle()).data
    if (!here()) return
    if (!row) {
      if (waiting && key(waiting.ref) === key(ref)) waiting = null
      known.delete(key(ref))
      conflicts.delete(key(ref))
      if (mode !== 'open') s.setProject(null)
      useStore.setState({ cloudHomes: s.cloudHomes.filter(h => h.id !== id || h.owner !== owner) })
      notify('This home is no longer available.', 'error')
      return
    }
    // If sharing ended while the owner was editing, keep any edits made since the last save.
    if (!access && s.access?.editing && mode !== 'open' && row.revision === known.get(key(ref))) {
      shared.delete(key(ref))
      useStore.setState({ access: null, readOnly: false })
      return
    }
    if (editing && access) {
      // A concurrent save may have advanced our revision during this request.
      if (acquired && (row.revision === known.get(key(ref)) || row.revision === before)) {
        useStore.setState({ access })
        return
      }
      if (waiting && key(waiting.ref) === key(ref)) waiting = null
      useStore.setState({ readOnly: true, access: { ...access, editing: false, editor: acquired ? undefined : access.editor } })
      conflicts.add(key(ref))
      notify('Editing stopped. Save a project file to keep your changes. Select Start editing to load the latest version.', 'error')
      return
    }
    const conflictPending = conflicts.has(key(ref))
    if (mode === 'poll' && access && (conflictPending || known.get(key(ref)) === row.revision)) {
      useStore.setState({ access, readOnly: true })
      if (!conflictPending) await loadLight(ref, s.project!)
      return
    }
    const ours = s.recent.find(h => h.id === id)
    if (!access && mode === 'open' && ours && Date.parse(ours.updatedAt) >= Date.parse(row.updated_at)) {
      shared.delete(key(ref))
      known.set(key(ref), row.revision)
      return await s.openRecent(id)
    }
    const unpacked = await unpackHome(row.home, async path => {
      if (!path.startsWith(owner + '/')) throw new Error('Invalid picture')
      return must(await c.storage.from('homes').download(path)).data!
    })
    const home = access ? checkedProject(unpacked, 'Invalid shared home') : unpacked
    if (home.id !== id) throw new Error('Invalid home')
    await loadModels(c, home, owner)
    if (!here()) return
    known.set(key(ref), row.revision)
    conflicts.delete(key(ref))
    if (!access) shared.delete(key(ref))
    s.setProject(home, access, mode !== 'open')
    if (access) await loadLight(ref, home).catch(() => {})
  } catch {
    if (!here()) return
    if (mode === 'open' && owner === account && !shared.has(key(ref)) && s.recent.some(h => h.id === id)) {
      await s.openRecent(id)
      notify('Cloud unavailable. Opened the copy in this browser.')
      return
    }
    if (mode === 'poll') return // Retry on the next heartbeat. A network error says nothing about the lock.
    notify('Could not refresh this home. Check your connection.', 'error')
  } finally {
    checking = false
    if (acquired && (!useStore.getState().access?.editing || currentHome()?.id !== id)) void lock(ref, true).catch(() => {})
  }
}

export async function deleteHome(id: string) {
  const s = useStore.getState()
  const owner = userId()
  if (owner && s.cloudHomes.some((h) => h.id === id && h.owner === owner)) {
    try {
      if (waiting?.p.id === id) await stopSaving(); else await saving
      const c = await client()
      const { data } = must(await c.from('files').select('path').match({ owner, project_id: id }))
      if (data!.length) must(await c.storage.from('homes').remove(data!.map((f) => f.path)))
      must(await c.from('projects').delete().match({ owner, id }))
      useStore.setState({ cloudHomes: s.cloudHomes.filter((h) => h.id !== id || h.owner !== owner) })
    } catch { notify('This home could not be deleted from your account. Try again.', 'error'); return }
  }
  if (owner) {
    const k = key({ owner, id })
    known.delete(k)
    conflicts.delete(k)
    shared.delete(k)
  }
  await s.deleteRecent(id)
  await forgetVersions(id)
}

const modelPath = (owner: string, home: string, id: string) => `${owner}/${home}__model-${id}`
/** Brings the furniture's 3D models from the account. A missing one leaves the simple shape. */
async function loadModels(c: SupabaseClient, home: Project, owner: string) {
  await Promise.all([...new Set(ownModels(home))].map(async (id) => {
    if (await getModel(id)) return
    const { data } = await c.storage.from('homes').download(modelPath(owner, home.id, id))
    if (data) await keepFile(data, owner !== userId())
  }))
}

export const conflict = 'Another editor saved this home. Save a project file to keep your changes. Then reopen the home.'
export async function writeProject(c: SupabaseClient, ref: HomeRef, home: Project, last?: number) {
  const values = { name: home.name.slice(0, 200), home, updated_at: home.updatedAt }
  const result = last !== undefined
    ? await c.from('projects').update({ ...values, revision: last + 1 }).match(ref).eq('revision', last).select('revision').maybeSingle()
    : await c.from('projects').insert({ ...ref, ...values, created_at: home.createdAt }).select('revision').single()
  if (result.error?.code === '23505') throw new Error(conflict)
  const saved = must(result).data
  if (!saved) throw new Error(conflict)
  return saved.revision
}

interface Save { p: Project; ref: HomeRef; account: string; shared: boolean; force?: boolean }
async function saveHome({ p, ref, account, force }: Save) {
  const { owner } = ref
  if (account !== userId() || (!force && p.updatedAt === p.createdAt)) return
  const c = await client()
  const row = must(await c.from('projects').select('revision,updated_at').match(ref).maybeSingle()).data
  const last = known.get(key(ref))
  if (last !== undefined && row?.revision !== last) throw new Error(conflict)
  if (row && Date.parse(row.updated_at) === Date.parse(p.updatedAt)) {
    known.set(key(ref), row.revision)
    return
  }
  if ((!row && owner !== account) || (row && last === undefined && Date.parse(row.updated_at) > Date.parse(p.updatedAt))) throw new Error(conflict)
  const { home, pictures } = await packHome(p, owner)
  const before = must(await c.from('files').select('path').match(filter(ref)).neq('kind', 'light')).data!.map((f) => f.path as string)
  // The 3D models of the furniture go beside the pictures. One this browser could not open stays as it is.
  const models = [...new Set(ownModels(p))]
  const kept = models.map((id) => modelPath(owner, p.id, id))
  for (const [i, path] of kept.entries()) {
    const blob = before.includes(path) ? undefined : await getModel(models[i])
    if (blob) pictures.push({ path, kind: 'furniture', blob })
  }
  // Pictures first, so a saved home never points at a missing one.
  const added = pictures.filter((x) => !before.includes(x.path))
  for (const x of added) {
    const { error } = await c.storage.from('homes').upload(x.path, x.blob, { contentType: x.blob.type, upsert: true })
    // The database's own words for "no room left" (supabase/migrations) mean nothing to a person.
    if (error) throw new Error(/row-level security/i.test(error.message) ? 'Your account is full: it holds up to 100 MB of pictures. Delete a home to make room.' : error.message)
  }
  const revision = await writeProject(c, ref, home, row?.revision)
  known.set(key(ref), revision)
  if (added.length) must(await c.from('files').upsert(added.map((x: Picture) => ({ path: x.path, owner, project_id: p.id, kind: x.kind, size: x.blob.size }))))
  const gone = before.filter((path) => !kept.includes(path) && !pictures.some((x) => x.path === path))
  if (gone.length) {
    must(await c.storage.from('homes').remove(gone))
    must(await c.from('files').delete().match(filter(ref)).in('path', gone))
  }
  if (account !== userId()) return
  conflicts.delete(key(ref))
  const meta = { owner, id: p.id, name: p.name, updatedAt: p.updatedAt }
  useStore.setState({ cloudHomes: [meta, ...useStore.getState().cloudHomes.filter((h) => h.id !== p.id || h.owner !== owner)] })
}

let timer: ReturnType<typeof setTimeout> | undefined
let waiting: Save | null = null
let saving: Promise<void> = Promise.resolve()
let lastProblem = ''
function flushSave(): Promise<void> {
  clearTimeout(timer)
  const p = waiting
  waiting = null
  if (p) {
    saving = saving.then(() => saveHome(p)).then(() => { lastProblem = '' }, (e) => {
      if (p.shared && e?.message === conflict) conflicts.add(key(p.ref))
      const text = `Not saved to your account. ${(e as Error).message}`
      if (text !== lastProblem) notify(text, 'error') // once, not after every edit
      lastProblem = text
    })
  }
  return saving
}
/** Drops the save that is waiting and lets a running one finish, so nothing is written back after a delete. */
function stopSaving() { waiting = null; return flushSave() }
function queueSave(force = false) {
  const { project: p, readOnly, user, access } = useStore.getState()
  if (!user || !p || readOnly || !cloudOn) return
  const ref = currentHome() ?? { owner: user.id, id: p.id }
  if (waiting && key(waiting.ref) !== key(ref)) void flushSave()
  waiting = { p, ref, account: user.id, shared: !!access, force }
  clearTimeout(timer)
  timer = setTimeout(flushSave, 3000)
}

if (cloudOn) {
  useStore.subscribe((s, prev) => {
    if (prev.project && prev.access && (prev.project.id !== s.project?.id || prev.access.owner !== s.access?.owner)) {
      void leave({ owner: prev.access.owner, id: prev.project.id })
    }
    // Taking a lock loads a clean snapshot. Only subsequent edits need saving.
    if (s.project && s.project !== prev.project && !s.viewer && (!s.access || prev.access?.editing)) queueSave()
  })
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => { if (currentHome()) void leave() })
    setInterval(() => {
      const ref = currentHome()
      if (ref) void refresh(ref, 'poll')
      else if (userId() && !useStore.getState().project) void loadCloudHomes().catch(() => {})
    }, 20_000)
  }
}

async function loadLight(ref: HomeRef, p: Project) {
  const code = lookCode(p)
  const saved = useNearPhoto.getState()
  if (saved.home === p.id && saved.saved === code) return
  const c = await client()
  const { data } = await c.from('files').select('path').match(filter(ref)).eq('kind', 'light').maybeSingle()
  if (data?.path !== key(ref) + '__light-' + code) return
  const result = await c.storage.from('homes').download(data.path)
  if (result.data && currentHome()?.owner === ref.owner && currentHome()?.id === p.id) showLight(p.id, code, result.data)
}

export async function shareLight(ref: HomeRef, light: { code: string; file: Blob }) {
  const { code, file } = light
  const active = currentHome()
  let temporary = false
  try {
    if (active && key(active) === key(ref) && useStore.getState().readOnly) {
      notify('This home is read-only. The near-photo result is ready. We will retry sharing it.')
      return false
    }
    const c = await client()
    const where = filter(ref)
    const people = must(await c.from('designers').select('email').match(where)).data!
    if (!people.length && ref.owner !== userId()) throw new Error()
    if (!people.length && !must(await c.from('view_links').select('owner').match(where)).data!.length) return true
    const path = key(ref) + '__light-' + code
    const old = must(await c.from('files').select('path').match(where).eq('kind', 'light').maybeSingle()).data
    if (old?.path === path) {
      const current = currentHome()
      if (current && key(current) === key(ref)) await loadLight(ref, useStore.getState().project!)
      return true
    }
    if (people.length && (!active || key(active) !== key(ref) || !useStore.getState().access?.editing)) {
      temporary = await lock(ref)
      if (!temporary) throw new Error()
    }
    const bucket = c.storage.from('homes')
    must(await bucket.upload(path, file, { upsert: true }))
    const values = { ...where, kind: 'light', path, size: file.size }
    if (old) {
      must(await c.from('files').update(values).match(where).eq('path', old.path).select('path').single())
      must(await bucket.remove([old.path]))
    } else must(await c.from('files').insert(values))
    const current = currentHome()
    if (current && key(current) === key(ref) && lookCode(useStore.getState().project!) === code) showLight(ref.id, code, file)
    return true
  } catch {
    notify('Could not share the near-photo view. Check the edit lock and storage limit.', 'error')
    return false
  } finally { if (temporary) await lock(ref, true).catch(() => {}) }
}

export type ShareChange = { hash: string | null } | { email: string; action: 'add' | 'remove' | boolean }
export async function sharing(ref: HomeRef, change?: ShareChange) {
  if (ref.owner !== userId()) throw new Error('Only the owner can share this home.')
  const c = await client(), where = filter(ref)
  if (change) {
    if (('hash' in change && change.hash) || ('action' in change && change.action === 'add')) {
      queueSave(true)
      await flushSave()
      if (lastProblem) throw new Error(lastProblem)
    }
    if ('hash' in change) {
      if (change.hash) must(await c.from('view_links').upsert({ ...where, token_hash: change.hash }))
      else must(await c.from('view_links').delete().match(where))
    } else {
      const who = { ...where, email: change.email }
      if (change.action === 'add') must(await c.from('designers').insert(who))
      else if (change.action === 'remove') must(await c.from('designers').delete().match(who))
      else must(await c.from('designers').update({ can_spend: change.action }).match(who))
    }
  }
  const people = must(await c.from('designers').select('email,can_spend').match(where)).data!
  const hash = must(await c.from('view_links').select('token_hash').match(where).maybeSingle()).data?.token_hash as string | undefined
  const s = useStore.getState()
  if (change && s.project?.id === ref.id && userId() === ref.owner) {
    if (people.length && !s.access) {
      const access = await accessFor(ref, await lock(ref))
      if (useStore.getState().project?.id !== ref.id || userId() !== ref.owner) {
        if (access?.editing) await lock(ref, true)
        return { people, hash }
      }
      useStore.setState({ access, readOnly: !!access && !access.editing })
    } else if (!people.length && s.access) {
      if (s.access.editing) {
        await flushSave()
        if (lastProblem) throw new Error(lastProblem)
      }
      if (useStore.getState().access === s.access && currentHome()?.id === ref.id) await refresh(ref)
    }
    if (people.length || hash) {
      const light = await kept(ref.id)
      const project = useStore.getState().project
      if (light && project?.id === ref.id && light.code === lookCode(project)) await shareLight(ref, light)
    }
  }
  return { people, hash }
}
