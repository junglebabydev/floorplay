import { afterEach, describe, expect, it, vi } from 'vitest'
import { setFetch } from '../ai/client'
import { defaultAISettings } from '../ai/providers'
import { runPipeline, type StepId, type StepStatus, type WizardInput } from './pipeline'

// Decoding images needs a browser canvas; the steps only need something image-shaped.
vi.mock('../ai/image', () => {
  const image = { dataUrl: 'data:image/png;base64,AAAA', mediaType: 'image/png', base64: 'AAAA', width: 1000, height: 800 }
  return { prepareImage: async () => image, thumbnail: async () => image.dataUrl }
})

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
const answer = (data: unknown) => json({ candidates: [{ content: { parts: [{ text: JSON.stringify(data) }] } }] })
const TRACE = {
  walls: [[100, 100, 900, 100], [900, 100, 900, 700], [900, 700, 100, 700], [100, 700, 100, 100]].map(([x1, y1, x2, y2]) => ({ x1, y1, x2, y2, exterior: true })),
  openings: [], dimensions: [], notes: '',
  rooms: [{ name: 'Living', polygon: [[100, 100], [900, 100], [900, 700], [100, 700]], area_m2: 48, floor: null }],
}

const ai = () => { const s = defaultAISettings(); s.providers.gemini.apiKey = 'k'; return s }
const file = (name: string) => new File(['x'], name, { type: 'image/png' })
const input = (): WizardInput => ({ name: 'Home', plan: file('plan.png'), planNotes: '', media: [file('room.png')], furniture: [{ file: file('sofa.png'), hint: '' }] })

/** Runs with a fake provider; `respond` gets the request number, from 0. */
function run(respond: (i: number) => Response | Promise<Response>, signal?: AbortSignal) {
  const steps: Partial<Record<StepId, StepStatus>> = {}
  let calls = 0
  setFetch((async () => respond(calls++)) as unknown as typeof fetch)
  const done = runPipeline(ai(), input(), (s, status) => { steps[s] = status }, signal)
  return { done, steps, calls: () => calls }
}
const aborted = () => { throw new DOMException('Aborted', 'AbortError') }

afterEach(() => setFetch((...a) => fetch(...a)))

describe('Process', () => {
  it('stops without a project when cancelled while the plan is being read', async () => {
    const c = new AbortController()
    const r = run(() => { c.abort(); return aborted() }, c.signal)
    await expect(r.done).rejects.toMatchObject({ name: 'AbortError' })
    expect(r.calls()).toBe(1)
  })

  it('stops without a project when cancelled during the photo and furniture steps', async () => {
    const c = new AbortController()
    const r = run((i) => { if (!i) return answer(TRACE); c.abort(); return aborted() }, c.signal)
    await expect(r.done).rejects.toMatchObject({ name: 'AbortError' })
    expect(r.steps.trace).toBe('done')
  })

  it.each([
    ['a rejected key', () => json({ error: { message: 'API key not valid. Please pass a valid API key.' } }, 400), 'auth'],
    ['a rate limit', () => json({ error: { message: 'quota' } }, 429), 'rate'],
    ['no connection', () => { throw new TypeError('Failed to fetch') }, 'network'],
  ])('stops without a project on %s', async (_, respond, kind) => {
    const r = run(respond)
    await expect(r.done).rejects.toMatchObject({ kind })
    expect(r.steps.trace).toBe('error')
    expect(r.calls()).toBe(1)
  })

  it('still opens a project to finish by hand when the plan answer is unusable', async () => {
    const { project, warnings } = await run(() => json({ candidates: [{ content: { parts: [{ text: 'no plan here' }] } }] })).done
    expect(project.image).toBeDefined()
    expect(warnings[0]).toMatch(/could not be traced/)
  })

  it('keeps the traced plan when only the photo steps fail', async () => {
    const { project, warnings } = await run((i) => (i ? json({ error: { message: 'quota' } }, 429) : answer(TRACE))).done
    expect(project.rooms).toHaveLength(1)
    expect(warnings.length).toBeGreaterThan(0)
  })
})
