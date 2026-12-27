import { afterEach, describe, expect, it, vi } from 'vitest'
import { setFetch } from '../src/ai/client'
import { setModelFetch } from '../src/ai/model3d'
import { defaultAISettings } from '../src/ai/providers'
import { handleDeleteAccount } from './account'
import { handleAI, type AIDeps } from './ai'

const IMAGE = { mediaType: 'image/png', base64: 'AAAA' }
const TRACE = { job: 'trace', image: IMAGE, hint: 'left unit' }
const PLAN = { walls: [{ x1: 0, y1: 0, x2: 900, y2: 0, exterior: true }], openings: [], rooms: [], dimensions: [], notes: '' }
const answer = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
const gemini = (data: unknown) => answer({ candidates: [{ content: { parts: [{ text: JSON.stringify(data) }] } }] })
const post = (body: unknown, token = 'good') => new Request('https://x.test', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: typeof body === 'string' ? body : JSON.stringify(body) })
const userOf = async (t: string) => (t === 'good' ? 'ann' : null)

function deps(over: Partial<AIDeps> = {}) {
  const ai = defaultAISettings()
  ai.providers.gemini.apiKey = 'OUR-KEY'
  return {
    userOf, ai, reserve: vi.fn(async () => ({ id: 7 })), release: vi.fn(async () => {}),
    modelKey: 'OUR-3D-KEY', reserveModel: vi.fn(async () => ({ id: 9 })), releaseModel: vi.fn(async () => {}), linkModel: vi.fn(async () => {}),
    modelOf: vi.fn(async (user: string, ref: string) => (user === 'ann' && ref === '3d-1' ? 9 : null)), ...over,
  }
}
function provider(respond: () => Response) {
  const f = vi.fn(async (_url: unknown, _init?: RequestInit) => respond())
  setFetch(f as unknown as typeof fetch)
  return f
}
afterEach(() => { setFetch((...a) => fetch(...a)); vi.restoreAllMocks() })

describe('AI without a key', () => {
  it('runs a job with our key and books it first', async () => {
    const f = provider(() => gemini(PLAN)), d = deps()
    const res = await handleAI(post(TRACE), d)
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(JSON.parse(text).result.walls).toHaveLength(1)
    expect(text).not.toContain('OUR-KEY')
    expect(d.reserve).toHaveBeenCalledWith('ann', 'home', 'gemini-3.8-flash', 0.06)
    expect(JSON.stringify(f.mock.calls[0][1])).toContain('left unit')
    expect(d.release).not.toHaveBeenCalled()
  })

  it.each([
    ['nobody signed in', post(TRACE, ''), {}, 401],
    ['a bad token', post(TRACE, 'bad'), {}, 401],
    ['no key set', post(TRACE), { ai: null }, 503],
    ['the allowance used up', post(TRACE), { reserve: async () => ({ refused: 'allowance' as const }) }, 429],
    ['the budget reached', post(TRACE), { reserve: async () => ({ refused: 'budget' as const }) }, 429],
    ['a job that does not exist', post({ job: 'chat', prompt: 'write a poem' }), {}, 400],
    ['too many pictures', post({ job: 'finishes', images: Array(13).fill(IMAGE), rooms: [] }), {}, 400],
    ['something that is not a picture', post({ job: 'trace', image: { mediaType: 'text/html', base64: 'AAAA' } }), {}, 400],
    ['broken JSON', post('{'), {}, 400],
  ])('never reaches the provider with %s', async (_, req, over, status) => {
    const f = provider(() => gemini(PLAN))
    expect((await handleAI(req, deps(over))).status).toBe(status)
    expect(f).not.toHaveBeenCalled()
  })

  it.each([
    [TRACE, 1, 'You have used your 1 floor plan.'],
    [{ job: 'render', view: IMAGE, refs: [] }, 0, 'Free accounts do not include lifelike pictures.'],
  ])('says which allowance ran out', async (body, limit, says) => {
    const res = await handleAI(post(body), deps({ reserve: async () => ({ refused: 'allowance' as const, limit }) }))
    expect((await res.json()).error.message).toContain(says)
  })

  it('says the problem is ours when our key is refused, and points to the fix in the log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    provider(() => answer({ error: { message: 'billing for project 123' } }, 403))
    const d = deps()
    const res = await handleAI(post(TRACE), d)
    const { message } = (await res.json()).error
    expect(message).toContain('on our side')
    expect(message).not.toContain('123')
    expect(JSON.stringify(log.mock.calls)).toContain('GEMINI_API_KEY')
    expect(d.release).toHaveBeenCalledWith(7)
  })

  it('gives the allowance back when the provider turned us away, without showing why', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    provider(() => answer({ error: { message: 'quota for project 123' } }, 429))
    const d = deps()
    const res = await handleAI(post(TRACE), d)
    expect(res.status).toBe(503)
    expect(await res.text()).not.toContain('123')
    expect(d.release).toHaveBeenCalledWith(7)
  })

  it('keeps the booking when the answer was unusable, because it still cost money', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    provider(() => answer({ candidates: [{ content: { parts: [{ text: 'no plan' }] } }] }))
    const d = deps()
    expect((await handleAI(post(TRACE), d)).status).toBe(502)
    expect(d.release).not.toHaveBeenCalled()
  })
})

describe('Furniture models from a photo', () => {
  afterEach(() => setModelFetch((...a) => fetch(...a)))
  const maker = (respond: (url: string) => Response) => {
    const f = vi.fn(async (url: unknown, _init?: RequestInit) => respond(String(url)))
    setModelFetch(f as unknown as typeof fetch)
    return f
  }
  const START = { job: 'model', photo: { mediaType: 'image/jpeg', base64: 'AAAA' } }, CHECK = { job: 'model-check', id: '3d-1' }

  it('books one, starts it, and remembers whose it is', async () => {
    const f = maker(() => answer({ id: '3d-1' }, 202)), d = deps()
    expect(await (await handleAI(post(START), d)).json()).toEqual({ result: { job: '3d-1' } })
    expect(d.reserveModel).toHaveBeenCalledWith('ann', 1.4)
    expect(d.linkModel).toHaveBeenCalledWith(9, '3d-1')
    expect(JSON.parse(String(f.mock.calls[0][1]?.body))).toMatchObject({ model: 'tencent/hy-3d-3.6', image_url: 'data:image/jpeg;base64,AAAA' })
  })

  it('starts nothing without room in the allowance or the budget, or without a key', async () => {
    const f = maker(() => answer({ id: '3d-1' }))
    for (const refused of ['off', 'allowance', 'budget'] as const) expect((await handleAI(post(START), deps({ reserveModel: async () => ({ refused }) }))).ok).toBe(false)
    expect((await handleAI(post(START), deps({ modelKey: null }))).status).toBe(503)
    expect(f).not.toHaveBeenCalled()
  })

  it('gives the booking back only when nothing was charged', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const d = deps()
    maker(() => answer({ detail: 'credits of org 55' }, 402))
    const res = await handleAI(post(START), d)
    expect(await res.text()).not.toContain('55')
    expect(d.releaseModel).toHaveBeenCalledTimes(1)
    maker(() => { throw new TypeError('connection lost') })
    await handleAI(post(START), d)
    expect(d.releaseModel).toHaveBeenCalledTimes(1)
    maker(() => answer({ status: 'failed' }))
    expect(await (await handleAI(post(CHECK), d)).json()).toEqual({ result: { status: 'failed' } })
    expect(d.releaseModel).toHaveBeenCalledTimes(2)
  })

  it('hands over the file, and never sends our key to where the file is kept', async () => {
    const f = maker((url) => url.endsWith('/content') ? new Response(null, { status: 302, headers: { location: 'https://files.test/a.glb' } }) : url.startsWith('https://files') ? new Response('GLB') : answer({ status: 'completed' }))
    const res = await handleAI(post(CHECK), deps())
    expect(res.headers.get('content-type')).toBe('model/gltf-binary')
    expect(await res.text()).toBe('GLB')
    const [, init] = f.mock.calls.find(([u]) => String(u).startsWith('https://files'))!
    expect(JSON.stringify(init)).not.toContain('OUR-3D-KEY')
  })

  it("does not hand over someone else's model", async () => {
    const f = maker(() => answer({ status: 'completed' }))
    for (const id of ['3d-2', '../models', 5]) expect(await (await handleAI(post({ job: 'model-check', id }), deps())).json()).toEqual({ result: { status: 'gone' } })
    expect(f).not.toHaveBeenCalled()
  })
})

describe('Delete my data', () => {
  function account(count: number, broken = false) {
    const files = Array.from({ length: count }, (_, i) => `ann/${i}`), log: string[] = []
    return {
      files, log, userOf,
      listFiles: async () => files.slice(0, 100),
      removeFiles: async (p: string[]) => { log.push(`files ${p.length}`); if (!broken) files.splice(0, p.length) },
      removeUser: async () => { log.push('user') },
    }
  }
  it('removes every picture, then the account', async () => {
    const d = account(150)
    expect((await handleDeleteAccount(post(''), d)).status).toBe(200)
    expect(d.log).toEqual(['files 100', 'files 50', 'user'])
  })
  it('keeps the account when pictures could not be removed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const d = account(2, true)
    expect((await handleDeleteAccount(post(''), d)).status).toBe(500)
    expect(d.log).not.toContain('user')
  })
  it('needs a signed-in person', async () => {
    const d = account(1)
    expect((await handleDeleteAccount(post('', 'bad'), d)).status).toBe(401)
    expect(d.log).toEqual([])
  })
})
