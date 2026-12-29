import { afterEach, expect, it, vi } from 'vitest'
import { aiReady, callHosted, checkLightJob, checkModelJob, clearLightJob, setHosted, startLightJob, startModelJob } from './hosted'
import { defaultAISettings } from './providers'

const home = { owner: 'a', id: 'p' }
const connection = { url: 'https://example.org', headers: async () => ({}), current: () => home }
afterEach(() => { setHosted(null); vi.unstubAllGlobals() })

it('sends the original home on each job, check and cleanup after switching homes', async () => {
  const bodies: unknown[] = []
  vi.stubGlobal('fetch', async (_url: string, options: RequestInit) => {
    bodies.push(JSON.parse(String(options.body)))
    return Response.json({ result: { job: 'j' } })
  })
  setHosted(connection)
  const photo = { mediaType: 'image/png' as const, base64: 'a' }
  await callHosted({ job: 'trace', image: photo, hint: '' })
  await startModelJob(photo)
  await startLightJob('gzip')
  setHosted({ ...connection, current: () => ({ owner: 'other', id: 'p' }) })
  await checkModelJob('j', home)
  await checkLightJob('j', home)
  await clearLightJob('j', home)
  await checkModelJob('old')
  expect(bodies).toEqual([
    { job: 'trace', image: photo, hint: '', home }, { job: 'model', photo, home },
    { job: 'light', scene: 'gzip', home }, { job: 'model-check', id: 'j', home },
    { job: 'light-check', id: 'j', home }, { job: 'light-done', id: 'j', home },
    { job: 'model-check', id: 'old' },
  ])
})

it('keeps personal keys available and reports permission loss', async () => {
  setHosted({ ...connection, allowed: () => false })
  const ai = defaultAISettings()
  expect(aiReady(ai)).toBe(false)
  ai.providers[ai.active].apiKey = 'personal'
  expect(aiReady(ai)).toBe(true)
  vi.stubGlobal('fetch', async () => new Response(null, { status: 403 }))
  await expect(checkLightJob('j', home)).rejects.toThrow(/allowance/)
})
