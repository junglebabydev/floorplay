// Floorimate accounts, on Supabase: Google sign-in, homes saved to the account, AI without a key, and
// deleting it all. Everything here is off unless the build has VITE_SUPABASE_URL and VITE_SUPABASE_KEY.
import type { SupabaseClient } from '@supabase/supabase-js'
import { del, get, set } from 'idb-keyval'
import { setHosted } from '../ai/hosted'
import type { Project } from '../core/types'
import { getModel, keepFile, ownModels } from './models'
import { packHome, unpackHome, type Picture } from './homes'
import { accountLicense, loadLicense } from './pro'
import { useStore, type ProjectMeta } from './store'
import { forgetVersions } from './versions'

const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined
const KEY = import.meta.env.VITE_SUPABASE_KEY as string | undefined
export const cloudOn = Boolean(URL_ && KEY)

let clientPromise: Promise<SupabaseClient> | undefined
const client = () => (clientPromise ??= import('@supabase/supabase-js').then(({ createClient }) => createClient(URL_!, KEY!, { auth: { flowType: 'pkce' } })))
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
    useStore.setState({ user, cloudHomes: [], license: loadLicense() })
    known.clear()
    setHosted(user ? { url: `${URL_}/functions/v1/ai`, headers: authHeaders } : null)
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
  await flushSave()
  await (await client()).auth.signOut({ scope: 'local' })
}

/** Removes the account with its homes and pictures. Homes in this browser stay until they are deleted here. */
export async function deleteAccount() {
  await stopSaving()
  const res = await fetch(`${URL_}/functions/v1/delete-account`, { method: 'POST', headers: await authHeaders() })
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error?.message ?? 'Your account could not be deleted. Try again.')
  await (await client()).auth.signOut({ scope: 'local' })
}

// ---------- Homes ----------

/** The version of each home in the account, as this browser last saw it. */
const known = new Map<string, string>()

async function loadCloudHomes() {
  const { data } = must(await (await client()).from('projects').select('id, name, updated_at').order('updated_at', { ascending: false }))
  useStore.setState({ cloudHomes: data!.map((r): ProjectMeta => ({ id: r.id, name: r.name, updatedAt: r.updated_at })) })
}

/** Opens the newer of the account's copy and this browser's copy. */
export async function openHome(id: string) {
  const s = useStore.getState()
  const theirs = s.cloudHomes.find((h) => h.id === id), ours = s.recent.find((h) => h.id === id)
  if (!theirs || (ours && Date.parse(ours.updatedAt) >= Date.parse(theirs.updatedAt))) {
    if (theirs) known.set(id, theirs.updatedAt)
    return s.openRecent(id)
  }
  try {
    const c = await client()
    const { data } = must(await c.from('projects').select('home, updated_at').eq('id', id).single())
    const home = await unpackHome(data!.home as Project, async (path) => must(await c.storage.from('homes').download(path)).data!)
    await loadModels(c, home)
    known.set(id, data!.updated_at)
    useStore.getState().setProject(home)
  } catch { notify('This home could not be opened. Check your connection.', 'error') }
}

export async function deleteHome(id: string) {
  const s = useStore.getState()
  if (userId() && s.cloudHomes.some((h) => h.id === id)) {
    try {
      if (waiting?.id === id) await stopSaving(); else await saving
      const c = await client()
      const { data } = must(await c.from('files').select('path').eq('project_id', id))
      if (data!.length) must(await c.storage.from('homes').remove(data!.map((f) => f.path)))
      must(await c.from('projects').delete().eq('id', id))
      useStore.setState({ cloudHomes: s.cloudHomes.filter((h) => h.id !== id) })
    } catch { notify('This home could not be deleted from your account. Try again.', 'error'); return }
  }
  await s.deleteRecent(id)
  await forgetVersions(id)
}

const modelPath = (owner: string, home: string, id: string) => `${owner}/${home}__model-${id}`
/** Brings the furniture's 3D models from the account. A missing one leaves the simple shape. */
async function loadModels(c: SupabaseClient, home: Project) {
  await Promise.all([...new Set(ownModels(home))].map(async (id) => {
    if (await getModel(id)) return
    const { data } = await c.storage.from('homes').download(modelPath(userId()!, home.id, id))
    if (data) await keepFile(data)
  }))
}

async function saveHome(p: Project) {
  const owner = userId()
  if (!owner || p.updatedAt === p.createdAt) return // signed out, or an untouched sample
  const c = await client()
  const row = must(await c.from('projects').select('updated_at').eq('id', p.id).maybeSingle()).data
  const same = (a: string, b?: string) => b != null && Date.parse(a) === Date.parse(b)
  if (row && same(row.updated_at, p.updatedAt)) { known.set(p.id, row.updated_at); return }
  if (row && Date.parse(row.updated_at) > Date.parse(p.updatedAt) || (row && known.has(p.id) && !same(row.updated_at, known.get(p.id)))) {
    throw new Error('This home was changed on another device. Open it again from the start page to get that version.')
  }
  const { home, pictures } = await packHome(p, owner)
  const before = must(await c.from('files').select('path').eq('project_id', p.id)).data!.map((f) => f.path as string)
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
  must(await c.from('projects').upsert({ id: p.id, owner, name: p.name.slice(0, 200), home, created_at: p.createdAt, updated_at: p.updatedAt }))
  known.set(p.id, p.updatedAt)
  if (added.length) must(await c.from('files').upsert(added.map((x: Picture) => ({ path: x.path, owner, project_id: p.id, kind: x.kind, size: x.blob.size }))))
  const gone = before.filter((path) => !kept.includes(path) && !pictures.some((x) => x.path === path))
  if (gone.length) {
    must(await c.storage.from('homes').remove(gone))
    must(await c.from('files').delete().in('path', gone))
  }
  const meta = { id: p.id, name: p.name, updatedAt: p.updatedAt }
  useStore.setState({ cloudHomes: [meta, ...useStore.getState().cloudHomes.filter((h) => h.id !== p.id)] })
}

let timer: ReturnType<typeof setTimeout> | undefined
let waiting: Project | null = null
let saving: Promise<void> = Promise.resolve()
let lastProblem = ''
function flushSave(): Promise<void> {
  clearTimeout(timer)
  const p = waiting
  waiting = null
  if (p) {
    saving = saving.then(() => saveHome(p)).then(() => { lastProblem = '' }, (e) => {
      const text = `Not saved to your account. ${(e as Error).message}`
      if (text !== lastProblem) notify(text, 'error') // once, not after every edit
      lastProblem = text
    })
  }
  return saving
}
/** Drops the save that is waiting and lets a running one finish, so nothing is written back after a delete. */
function stopSaving() { waiting = null; return flushSave() }
function queueSave() {
  const p = useStore.getState().project
  if (!userId() || !p) return
  // Switching homes must not drop the last edit of the one being left.
  if (waiting && waiting.id !== p.id) void flushSave()
  waiting = p
  clearTimeout(timer)
  timer = setTimeout(flushSave, 3000)
}
if (cloudOn) useStore.subscribe((s, prev) => { if (s.project && s.project !== prev.project) queueSave() })
