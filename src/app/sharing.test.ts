import { afterEach, expect, it, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { emptyProject } from '../core/types'
import { currentHome, useStore } from './store'
import { newToken, tokenHash } from './share'
import { viewLink } from './viewLink'
import { writeProject } from './cloud'

const ref = { owner: 'owner', id: 'same' }
const p = { ...emptyProject(), id: ref.id }
const initial = useStore.getState()
afterEach(() => {
  useStore.setState(initial, true)
  vi.unstubAllGlobals()
})

it('keeps the owner through edits, undo and redo, separate from a local home with the same id', () => {
  const recent = [{ id: p.id, name: 'Mine', updatedAt: p.updatedAt }]
  useStore.setState({ recent, user: { id: 'guest', email: 'guest@example.org' } })
  initial.setProject(p, { owner: ref.owner, canSpend: false, editing: true })
  initial.update(home => ({ ...home, name: 'Changed' }))
  initial.undo()
  initial.redo()
  expect(currentHome()).toEqual(ref)
  expect(useStore.getState().project?.name).toBe('Changed')
  initial.setProject(null)
  expect(currentHome()).toBeUndefined()
  expect(useStore.getState().recent).toEqual(recent)
  expect(useStore.getState().past).toEqual([])
})

it('blocks changes with no lock, including undo and redo', () => {
  initial.setProject(p, { owner: ref.owner, canSpend: false, editing: false })
  useStore.setState({ past: [emptyProject()], future: [emptyProject()] })
  const before = useStore.getState()
  initial.update(() => { throw new Error('Edit ran') })
  initial.undo()
  initial.redo()
  expect(useStore.getState()).toBe(before)
})

it('opens a viewer with only a token and rejects replacement and edits', async () => {
  const request = vi.fn(async (_url: string, _options: RequestInit) => Response.json({ home: p, urls: {} }))
  vi.stubGlobal('fetch', request)
  await viewLink('abc')
  const [, options] = request.mock.calls[0]
  expect(options.method).toBe('POST')
  expect(options.headers).not.toHaveProperty('authorization')
  expect(options.body).toBe('{"token":"abc"}')
  initial.setProject(emptyProject())
  initial.update(() => emptyProject())
  expect(useStore.getState()).toMatchObject({ viewer: true, readOnly: true, project: p, recent: [] })
})

it('uses a fresh 32-byte link secret and hashes the token text', async () => {
  const token = newToken()
  expect(token).toMatch(/^[\w-]{43}$/)
  expect(newToken()).not.toEqual(token)
  expect(await tokenHash('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})

it('filters updates by owner, id and revision and treats zero rows as a conflict', async () => {
  const requests: Request[] = []
  const client = createClient('https://example.org', 'test', { global: { fetch: async (url, opts) => {
    requests.push(new Request(url, opts))
    return Response.json(opts?.method === 'POST' ? { revision: 0 } : [])
  } } })
  await expect(writeProject(client, ref, p, 7)).rejects.toThrow(/Another editor/)
  expect(requests[0].method).toBe('PATCH')
  expect(Object.fromEntries(new URL(requests[0].url).searchParams)).toMatchObject({ owner: 'eq.owner', id: 'eq.same', revision: 'eq.7', select: 'revision' })
  expect(await requests[0].json()).toMatchObject({ revision: 8 })
  expect(await writeProject(client, ref, p)).toBe(0)
  expect(requests[1].method).toBe('POST')
  expect(await requests[1].json()).toMatchObject(ref)
})

it('opens read-only, reloads after taking the lock, renews and drops a revoked home', async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://example.org')
  vi.stubEnv('VITE_SUPABASE_KEY', 'test')
  vi.resetModules()
  let revision = 1, invited = true
  const tabs = new Set<string>()
  const calls: string[] = []
  vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
    const request = new Request(url, options)
    const target = new URL(request.url)
    const table = target.pathname.split('/').pop()!
    calls.push(table)
    const tab = request.headers.get('x-edit-tab')
    expect(tab).toBeTruthy()
    tabs.add(tab!)
    if (table === 'edit_home') {
      expect(await request.json()).toMatchObject({ o: ref.owner, p: ref.id, t: tab })
      return Response.json(invited)
    }
    expect(target.searchParams.get('owner')).toBe('eq.owner')
    expect(target.searchParams.get(table === 'projects' ? 'id' : 'project_id')).toBe('eq.same')
    if (table === 'designers') return Response.json(invited ? [{ can_spend: false }] : [])
    if (table === 'projects' && invited) return Response.json([{ home: { ...p, name: 'Save ' + revision }, revision }])
    return Response.json([])
  })
  try {
    const { useStore: store } = await import('./store')
    const { openHome, refresh } = await import('./cloud')
    store.setState({ user: { id: 'guest', email: 'guest@example.org' }, cloudHomes: [{ ...ref, name: 'Shared', updatedAt: p.updatedAt }] })
    await openHome(ref.id, ref.owner)
    expect(store.getState()).toMatchObject({ readOnly: true, project: { name: 'Save 1' } })
    revision++
    await refresh(ref, 'poll')
    expect(store.getState().project?.name).toBe('Save 2')
    revision++
    calls.length = 0
    await refresh(ref, 'start')
    expect(calls[0]).toBe('edit_home')
    expect(store.getState()).toMatchObject({ readOnly: false, access: { owner: ref.owner, canSpend: false }, project: { name: 'Save 3' } })
    await refresh(ref, 'poll')
    expect(calls.filter(c => c === 'edit_home')).toHaveLength(2)
    expect(tabs.size).toBe(1)
    invited = false
    await refresh(ref, 'poll')
    expect(store.getState()).toMatchObject({ project: null, access: null, cloudHomes: [], recent: [] })
  } finally { vi.unstubAllEnvs() }
})
