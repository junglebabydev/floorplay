import { afterEach, describe, expect, it, vi } from 'vitest'
import { setFetch } from '../ai/client'
import { defaultAISettings } from '../ai/providers'
import { emptyProject, type Project } from '../core/types'
import { addDetails, placePieces, readPlan, withDetails, type DetailsInput, type PlanInput, type Report, type StepId, type StepStatus } from './pipeline'

// Decoding images needs a browser canvas; the steps only need something image-shaped.
vi.mock('../ai/image', () => {
  const image = { dataUrl: 'data:image/png;base64,AAAA', mediaType: 'image/png', base64: 'AAAA', width: 1000, height: 800 }
  return { prepareImage: async () => image, thumbnail: async () => image.dataUrl, cropImage: async () => 'data:crop' }
})
const extractFrames = vi.hoisted(() => vi.fn(async (_: Blob, count: number) => Array.from({ length: count }, () => ({ dataUrl: 'data:,', mediaType: 'image/jpeg', base64: 'STILL', width: 1024, height: 576 }))))
vi.mock('../ai/video', () => ({ extractFrames }))

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
const answer = (data: unknown) => json({ candidates: [{ content: { parts: [{ text: JSON.stringify(data) }] } }] })
const TRACE = {
  walls: [[100, 100, 900, 100], [900, 100, 900, 700], [900, 700, 100, 700], [100, 700, 100, 100]].map(([x1, y1, x2, y2]) => ({ x1, y1, x2, y2, exterior: true })),
  openings: [], dimensions: [], notes: '',
  rooms: [{ name: 'Living', polygon: [[100, 100], [900, 100], [900, 700], [100, 700]], area_m2: 48, floor: null }],
}

const ai = () => { const s = defaultAISettings(); s.providers.gemini.apiKey = 'k'; return s }
const file = (name: string) => new File(['x'], name, { type: 'image/png' })
const plan = (): PlanInput => ({ name: 'Home', plan: file('plan.png'), planNotes: '' })
const details = (): DetailsInput => ({ media: [file('room.png')], furniture: [{ file: file('sofa.png'), hint: '' }] })
const home = (): Project => ({ ...emptyProject('Home'), rooms: [{ id: 'r1', name: 'Living', polygon: [[0, 0], [8, 0], [8, 6], [0, 6]], floor: 'plain', floorColor: '#ffffff' }] })
const FINISHES = { rooms: [{ name: 'Living', floor: 'marble', floor_color: '#eeeeee', wall_color: '#fafafa' }], notes: '' }
const SOFA = { kind: 'sofa', name: 'Sofa', width_cm: 200, depth_cm: 90, height_cm: 80, color: '#888888', accent: '#777777', size_source: 'estimate', confidence: 'medium', notes: '', room: 'Living' }

/** A fake provider; `respond` gets the request number (from 0) and what was asked. */
function fake(respond: (i: number, body: string) => Response | Promise<Response>) {
  const steps: Partial<Record<StepId, StepStatus>> = {}
  let calls = 0
  setFetch((async (_: unknown, init?: RequestInit) => respond(calls++, String(init?.body))) as unknown as typeof fetch)
  return { report: ((s, status) => { steps[s] = status }) as Report, steps, calls: () => calls }
}
const read = (f: ReturnType<typeof fake>, signal?: AbortSignal) => readPlan(ai(), plan(), f.report, signal)
const add = (f: ReturnType<typeof fake>, p = home(), signal?: AbortSignal, input = details()) => addDetails(ai(), p, input, f.report, signal)
const isFurniture = (body: string) => body.includes('Identify this piece')
const aborted = () => { throw new DOMException('Aborted', 'AbortError') }
const quota = () => json({ error: { message: 'quota' } }, 429)

afterEach(() => setFetch((...a) => fetch(...a)))

describe('Reading the plan', () => {
  it('gives a home from the plan alone', async () => {
    const f = fake(() => answer(TRACE))
    const { project } = await read(f)
    expect(project.rooms).toHaveLength(1)
    expect(project.furniture).toHaveLength(0)
    expect(f.calls()).toBe(1)
    expect(f.steps).toEqual({ open: 'done', trace: 'done' })
  })

  it('stops without a project when cancelled', async () => {
    const c = new AbortController()
    const f = fake(() => { c.abort(); return aborted() })
    await expect(read(f, c.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(f.calls()).toBe(1)
  })

  it.each([
    ['a rejected key', () => json({ error: { message: 'API key not valid. Please pass a valid API key.' } }, 400), 'auth'],
    ['a rate limit', quota, 'rate'],
    ['no connection', () => { throw new TypeError('Failed to fetch') }, 'network'],
  ])('stops without a project on %s', async (_, respond, kind) => {
    const f = fake(respond)
    await expect(read(f)).rejects.toMatchObject({ kind })
    expect(f.steps.trace).toBe('error')
    expect(f.calls()).toBe(1)
  })

  it('still opens a project to finish by hand when the answer is unusable', async () => {
    const { project, warnings } = await read(fake(() => json({ candidates: [{ content: { parts: [{ text: 'no plan here' }] } }] })))
    expect(project.image).toBeDefined()
    expect(warnings[0]).toMatch(/could not be traced/)
  })
})

describe('Adding photos and furniture', () => {
  it('matches the floors and adds to the furniture already there', async () => {
    const p = home()
    p.furniture = [{ id: 'old', kind: 'bed', name: 'Bed', w: 1.6, d: 2, h: 1, color: '#ffffff', x: 2, y: 2, rotation: 0 }]
    const res = await add(fake((_, body) => answer(isFurniture(body) ? SOFA : FINISHES)), p)
    const after = withDetails(p, res.finishes, placePieces(p, res.pieces).items)
    expect(after.rooms[0]).toMatchObject({ id: 'r1', floor: 'marble', floorColor: '#eeeeee' })
    expect(after.furniture.map((f) => f.name)).toEqual(['Bed', 'Sofa'])
    expect(res.left).toEqual({ media: [], furniture: [] })
  })

  it('stops when cancelled', async () => {
    const c = new AbortController()
    await expect(add(fake(() => { c.abort(); return aborted() }), home(), c.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('stops when the provider answers nothing', async () => {
    await expect(add(fake(quota))).rejects.toMatchObject({ kind: 'rate' })
  })

  it('keeps what worked and hands back what did not', async () => {
    const res = await add(fake((_, body) => (isFurniture(body) ? quota() : answer(FINISHES))))
    expect(res.finishes).toHaveLength(1)
    expect(res.pieces).toHaveLength(0)
    expect(res.left.media).toHaveLength(0)
    expect(res.left.furniture.map((f) => f.file.name)).toEqual(['sofa.png'])
    expect(res.warnings).toHaveLength(1)
  })
})

describe('Matching the home to a video', () => {
  const video = () => new File(['x'], 'walk.mov', { type: 'video/quicktime' })
  const CHAIRS = { ...SOFA, kind: 'dining-chair', name: 'Oak chair', width_cm: 45, depth_cm: 50, count: 4, image: 2, x1: 100, y1: 100, x2: 400, y2: 600 }
  const HOME = { rooms: [{ ...FINISHES.rooms[0], image: 1 }], furniture: [{ ...SOFA, count: 1, image: 1, x1: 0, y1: 0, x2: 900, y2: 900 }, CHAIRS], notes: '' }

  it('reads floors and furniture from the stills in one request, with the room sizes from the plan', async () => {
    let asked = ''
    const f = fake((_, body) => { asked = body; return answer(HOME) })
    const res = await add(f, home(), undefined, { media: [video()], furniture: [] })
    expect(f.calls()).toBe(1)
    expect(asked.split('STILL')).toHaveLength(13)
    expect(asked).toContain('Living: 8.0 x 6.0 m')
    expect(res.finishes[0]).toMatchObject({ name: 'Living', floor: 'marble', photo: 'data:crop' })
    expect(res.seen.map((g) => [g.name, g.count, g.photo, g.have])).toEqual([['Sofa', 1, 'data:crop', false], ['Oak chair', 4, 'data:crop', false]])
    expect(placePieces(home(), res.seen).items).toHaveLength(5)
  })

  it('leaves room for photos next to a video', async () => {
    let asked = ''
    await add(fake((_, body) => { asked = body; return answer(HOME) }), home(), undefined, { media: [...Array.from({ length: 20 }, (_, i) => file(`${i}.png`)), video()], furniture: [] })
    expect(asked.split('STILL')).toHaveLength(7)
    expect(asked.split('AAAA')).toHaveLength(7)
  })

  it('points out a piece that also has its own photo', async () => {
    const res = await add(fake((_, body) => answer(isFurniture(body) ? SOFA : HOME)), home(), undefined, { ...details(), media: [video()] })
    expect(res.pieces).toHaveLength(1)
    expect(res.seen.map((g) => g.have)).toEqual([true, false])
  })

  it('does not send sizes while the scale is a guess', async () => {
    let asked = ''
    const p = { ...home(), image: { dataUrl: '', width: 1, height: 1, scale: 1, scaleGuess: true, x: 0, y: 0, opacity: 1, visible: true } }
    await add(fake((_, body) => { asked = body; return answer(HOME) }), p, undefined, { media: [video()], furniture: [] })
    expect(asked).not.toContain('Measured on the plan')
  })

  it('keeps the video when nothing in it could be recognised', async () => {
    const res = await add(fake(() => answer({ rooms: [], furniture: [], notes: '' })), home(), undefined, { media: [video()], furniture: [] })
    expect(res.left.media).toHaveLength(1)
    expect(res.warnings[0]).toMatch(/could be recognised/)
  })
})
