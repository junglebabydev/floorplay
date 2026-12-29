import { afterEach, describe, expect, it, vi } from 'vitest'
import { setFetch } from '../src/ai/client'
import { setModelFetch } from '../src/ai/model3d'
import { defaultAISettings } from '../src/ai/providers'
import { handleDeleteAccount } from './account'
import { handleAI, PermissionDenied, type AIDeps, type Payer } from './ai'
import { cloudRun } from './cloudrun'

const IMAGE = { mediaType: 'image/png', base64: 'AAAA' }
const TRACE = { job: 'trace', image: IMAGE, hint: 'left unit' }
const PLAN = { walls: [{ x1: 0, y1: 0, x2: 900, y2: 0, exterior: true }], openings: [], rooms: [], dimensions: [], notes: '' }
const answer = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
const gemini = (data: unknown) => answer({ candidates: [{ content: { parts: [{ text: JSON.stringify(data) }] } }] })
const post = (body: unknown, token = 'good') => new Request('https://x.test', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: typeof body === 'string' ? body : JSON.stringify(body) })
const REF = '11111111-2222-4333-8444-555555555555'
const userOf = async (t: string) => (t === 'good' ? 'ann' : null)

function deps(over: Partial<AIDeps> = {}) {
  const ai = defaultAISettings()
  ai.providers.gemini.apiKey = 'OUR-KEY'
  return {
    userOf, ai, reserve: vi.fn(async () => ({ id: 7 })), release: vi.fn(async () => {}),
    modelKey: 'OUR-3D-KEY', reserveModel: vi.fn(async () => ({ id: 9 })), releaseModel: vi.fn(async () => {}), linkModel: vi.fn(async () => {}),
    modelOf: vi.fn(async (user: Payer, ref: string) => (user === 'ann' && ref === '3d-1' ? 9 : null)),
    lightServer: { start: vi.fn(async (_home: string, _result: string) => true) }, reserveLight: vi.fn(async () => ({ id: 5, ref: REF })), releaseLight: vi.fn(async () => {}), failLight: vi.fn(async () => {}),
    lightOf: vi.fn(async (user: Payer, ref: string) => (user === 'ann' && ref === REF ? { id: 5, began: Date.now() - 60_000 } : null)), storeHome: vi.fn(async () => ({ home: 'https://files.test/home', result: 'https://files.test/result', progress: 'https://files.test/progress' })),
    progressOf: async () => null, resultOf: vi.fn(async () => null as Awaited<ReturnType<AIDeps['resultOf']>>), removeLight: vi.fn(async () => {}), oldLight: vi.fn(async () => [] as string[]), ...over,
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

describe('Near-photo homes', () => {
  const START = { job: 'light', home: 'H4sIAAAA' }, CHECK = { job: 'light-check', id: REF }
  const status = async (res: Response) => (await res.json()).result?.status

  it('books the home, stores it and starts the job with the three addresses', async () => {
    const d = deps()
    expect(await (await handleAI(post(START), d)).json()).toEqual({ result: { job: REF } })
    expect(d.reserveLight).toHaveBeenCalledWith('ann', 0.45)
    expect(d.lightServer!.start).toHaveBeenCalledWith('https://files.test/home', 'https://files.test/result', 'https://files.test/progress', expect.anything())
    expect(d.releaseLight).not.toHaveBeenCalled()
  })

  it('starts nothing when it is off, used up, over budget, or not a home', async () => {
    const start = vi.fn(async () => true), lightServer = { start }
    for (const refused of ['off', 'allowance', 'budget'] as const) expect((await handleAI(post(START), deps({ lightServer, reserveLight: async () => ({ refused }) }))).ok).toBe(false)
    expect((await handleAI(post(START), deps({ lightServer: null }))).status).toBe(503)
    for (const home of [undefined, 'AAAA', 'H4sI..']) expect((await handleAI(post({ job: 'light', home }), deps({ lightServer }))).status).toBe(400)
    expect(start).not.toHaveBeenCalled()
  })

  it('takes the booking back only when nothing can be running', async () => {
    const away = deps({ lightServer: { start: async () => false } })
    expect((await handleAI(post(START), away)).status).toBe(503)
    expect(away.releaseLight).toHaveBeenCalledTimes(1)
    expect(away.removeLight).toHaveBeenCalledWith([REF])
    const lost = deps({ lightServer: { start: async () => { throw new Error('cut off') } } })
    expect((await handleAI(post(START), lost)).status).toBe(503)
    expect(lost.releaseLight).not.toHaveBeenCalled()
  })

  it('reports job progress and limits the share to the range 0 to 1', async () => {
    for (const [share, expected] of [[0.3, 0.3], [-1, 0], [2, 1]]) {
      const progress = { step: 'walls', done: 3, total: 8, share }
      const res = await handleAI(post(CHECK), deps({ progressOf: async () => progress }))
      expect((await res.json()).result).toEqual({ status: 'working', progress: { ...progress, share: expected } })
    }
  })

  it('keeps working without readable, valid progress', async () => {
    const progress = { step: 'rooms', done: 1, total: 2, share: 0.9 }
    for (const invalid of [{ step: 'other' }, { done: -1 }, { done: 3 }, { done: 0.5 }, { total: 2.5 }, { total: 0 }, { share: '1' }, { share: Infinity }]) {
      const res = await handleAI(post(CHECK), deps({ progressOf: async () => ({ ...progress, ...invalid }) }))
      expect((await res.json()).result).toEqual({ status: 'working' })
    }
    const res = await handleAI(post(CHECK), deps({ progressOf: async () => { throw new Error('missing') } }))
    expect((await res.json()).result).toEqual({ status: 'working' })
  })

  it('says it is still working, then gives the address of the file, and only to its owner', async () => {
    expect(await status(await handleAI(post(CHECK), deps()))).toBe('working')
    const d = deps({ resultOf: vi.fn(async () => ({ url: 'https://files.test/done' })) })
    expect(await (await handleAI(post(CHECK), d)).json()).toEqual({ result: { status: 'done', url: 'https://files.test/done' } })
    for (const id of [REF.replace('1', '2'), '../start', 7]) {
      expect(await status(await handleAI(post({ job: 'light-check', id }), d))).toBe('gone')
      await handleAI(post({ job: 'light-done', id }), d)
    }
    expect(d.removeLight).not.toHaveBeenCalled()
    await handleAI(post({ job: 'light-done', id: REF }), d)
    expect(d.removeLight).toHaveBeenCalledWith([REF])
  })

  it('keeps the cost of a failed job, and gives up on one that never answers', async () => {
    for (const over of [{ resultOf: async () => 'failed' as const }, { lightOf: async () => ({ id: 5, began: Date.now() - 61 * 60_000 }) }]) {
      const d = deps(over)
      expect(await status(await handleAI(post(CHECK), d))).toBe('failed')
      expect(d.failLight).toHaveBeenCalledWith(5)
      expect(d.releaseLight).not.toHaveBeenCalled()
    }
  })
})

describe('Google Cloud Run', () => {
  afterEach(() => vi.unstubAllGlobals())
  const SIGNAL = new AbortController().signal
  async function server() {
    const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])
    const pem = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).toString('base64')}\n-----END PRIVATE KEY-----\n`
    return { pair, run: cloudRun('projects/p/locations/us-central1/jobs/light', JSON.stringify({ client_email: 'starter@p.test', private_key: pem })) }
  }

  it('signs in with the key file and starts one task with the three addresses', async () => {
    const { pair, run } = await server()
    const f = vi.fn(async (url: string, _init: RequestInit) => (url.includes('oauth2') ? answer({ access_token: 'T' }) : answer({ name: 'x' })))
    vi.stubGlobal('fetch', f)
    expect(await run.start('https://a.test', 'https://b.test', 'https://c.test', SIGNAL)).toBe(true)
    const [head, claims, sig] = (f.mock.calls[0][1].body as URLSearchParams).get('assertion')!.split('.')
    expect(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', pair.publicKey, Buffer.from(sig, 'base64url'), new TextEncoder().encode(`${head}.${claims}`))).toBe(true)
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toMatchObject({ iss: 'starter@p.test', aud: 'https://oauth2.googleapis.com/token' })
    expect(f.mock.calls[1][0]).toBe('https://run.googleapis.com/v2/projects/p/locations/us-central1/jobs/light:run')
    expect(JSON.parse(f.mock.calls[1][1].body as string).overrides).toEqual({ taskCount: 1, containerOverrides: [{ env: [{ name: 'HOME_URL', value: 'https://a.test' }, { name: 'RESULT_URL', value: 'https://b.test' }, { name: 'PROGRESS_URL', value: 'https://c.test' }] }] })
  })

  it('says no when Google turns it away, and throws when the answer is lost', async () => {
    const { run } = await server(), first = { answers: [401] }
    vi.stubGlobal('fetch', async () => answer({}, first.answers.shift()!))
    expect(await run.start('a', 'b', 'c', SIGNAL)).toBe(false)
    first.answers = [200, 429]
    expect(await run.start('a', 'b', 'c', SIGNAL)).toBe(false)
    let calls = 0
    vi.stubGlobal('fetch', async () => { if (calls++) throw new Error('cut off'); return answer({ access_token: 'T' }) })
    await expect(run.start('a', 'b', 'c', SIGNAL)).rejects.toThrow('cut off')
  })
})

describe('Jobs in shared homes', () => {
  const home = { owner: REF, id: 'one__two' }
  const payer = { ...home, caller: 'ann' }
  it('passes the authenticated caller and home on every booking, check and cleanup', async () => {
    const deny = vi.fn(async () => { throw new PermissionDenied() })
    const d = deps({ reserve: deny, reserveModel: deny, reserveLight: deny, modelOf: deny, lightOf: deny })
    for (const job of [TRACE, { job: 'model', photo: IMAGE }, { job: 'model-check', id: '3d-1' },
      { job: 'light', scene: 'H4sIAAAA' }, { job: 'light-check', id: REF }, { job: 'light-done', id: REF }]) {
      deny.mockClear()
      expect((await handleAI(post({ ...job, home, caller: REF }), d)).status).toBe(403)
      expect(deny).toHaveBeenCalledTimes(1)
      expect(deny.mock.calls[0]).toContainEqual(payer)
    }
    expect(d.removeLight).not.toHaveBeenCalled()
    expect(d.storeHome).not.toHaveBeenCalled()
  })

  it('rejects malformed home references and keeps personal bookings unchanged', async () => {
    const d = deps()
    for (const bad of [null, {}, 'x', { owner: REF, id: '' }, { owner: 'bad', id: 'id' }]) {
      expect((await handleAI(post({ ...TRACE, home: bad }), d)).status).toBe(400)
    }
    expect(d.reserve).not.toHaveBeenCalled()
    expect((await handleAI(post({ job: 'light', scene: 'H4sIAAAA', home: { owner: 'ann', id: 'x' } }), d)).ok).toBe(true)
    expect(d.reserveLight).toHaveBeenCalledWith('ann', 0.45)
  })
})
