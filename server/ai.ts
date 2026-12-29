// AI without a key: runs one of Floorimate's own AI jobs with our key, for a signed-in person.
// Only the fixed jobs below can be asked for, never a free prompt, and each is booked against the
// person's allowance and the monthly budget before it runs.
import { AIError, type ImageInput } from '../src/ai/client'
import type { HostedRequest } from '../src/ai/hosted'
import type { AISettings } from '../src/ai/providers'
import { renderLifelike } from '../src/ai/render'
import { identifyFurniture, readFinishes, readRoomFinish, tracePlan } from '../src/ai/tasks'
import { checkLight, clearLight, readHome, startLight, type LightDeps } from './light'
import { handleCheck, handleStart, type ModelDeps } from './model'
import { bearer, fail, preflight, reply } from './reply'

export type Payer = string | { caller: string; owner: string; id: string }
export class PermissionDenied extends Error {}
export type Refusal = 'off' | 'allowance' | 'budget'
export interface AIDeps extends ModelDeps, LightDeps {
  /** The id of the person this token belongs to, or null. */
  userOf: (token: string) => Promise<string | null>
  reserve: (user: Payer, job: 'home' | 'photo' | 'render', model: string, cost: number) => Promise<{ id: number } | { refused: Refusal; limit?: number }>
  release: (id: number) => Promise<void>
  /** Our provider and key, or null when none is set. */
  ai: AISettings | null
}

/** Rounded up from the prices in the README, so the budget stops early rather than late. US dollars. */
const COST = { home: 0.06, photo: 0.01, render: 0.08 }
const JOBS = { home: ['floor plan', 'floor plans'], photo: ['photo reading', 'photo readings'], render: ['lifelike picture', 'lifelike pictures'] }
const REFUSED: Record<Refusal, string> = {
  off: 'AI without a key is not switched on yet. Connect your own AI key to carry on.',
  allowance: 'You have used your free AI allowance. Connect your own AI key to carry on.',
  budget: 'Floorimate has reached its AI budget for this month. Connect your own AI key to carry on.',
}
/** Says which allowance ran out. A limit of 0 was never an allowance, so it must not read as used up. */
function refusal(why: Refusal, job: keyof typeof JOBS, limit?: number): string {
  if (why !== 'allowance' || limit == null) return REFUSED[why]
  const [one, many] = JOBS[job]
  return limit === 0
    ? `Free accounts do not include ${many}. Connect your own AI key to make them.`
    : `You have used your ${limit} ${limit === 1 ? one : many}. Connect your own AI key to carry on.`
}
const MAX_BODY = 16_000_000

class BadRequest extends Error {}
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
const names = (v: unknown) => (Array.isArray(v) ? v.slice(0, 60).map((x) => text(x, 80)).filter(Boolean) : [])
function image(v: unknown): ImageInput {
  const im = v as ImageInput | null
  if (!im || !['image/jpeg', 'image/png', 'image/webp'].includes(im.mediaType) || typeof im.base64 !== 'string' || !/^[A-Za-z0-9+/]+=*$/.test(im.base64)) throw new BadRequest()
  return { mediaType: im.mediaType, base64: im.base64 }
}
function images(v: unknown, max: number): ImageInput[] {
  if (!Array.isArray(v) || !v.length || v.length > max) throw new BadRequest()
  return v.map(image)
}

type Prepared = { kind: 'home' | 'photo' | 'render'; run: (ai: AISettings, signal: AbortSignal) => Promise<unknown> }
function prepare(b: Partial<Record<string, unknown>> & { job?: HostedRequest['job'] }): Prepared {
  const hint = text(b.hint, 500)
  switch (b.job) {
    case 'trace': { const im = image(b.image); return { kind: 'home', run: (ai, s) => tracePlan(ai, im, hint, s) } }
    case 'furniture': { const ims = images(b.images, 6), rooms = names(b.rooms); return { kind: 'photo', run: (ai, s) => identifyFurniture(ai, ims, hint, s, rooms) } }
    case 'finishes': { const ims = images(b.images, 12), rooms = names(b.rooms); return { kind: 'photo', run: (ai, s) => readFinishes(ai, ims, rooms, s) } }
    case 'room': { const im = image(b.image), room = text(b.room, 80); return { kind: 'photo', run: (ai, s) => readRoomFinish(ai, im, room, s) } }
    case 'render': {
      const view = image(b.view)
      const refs = (Array.isArray(b.refs) ? b.refs.slice(0, 4) : []).map((r: { image?: unknown; name?: unknown }) => ({ image: image(r?.image), name: text(r?.name, 80) }))
      const floor = text(b.floor, 80) || undefined
      return { kind: 'render', run: (ai, signal) => renderLifelike(ai, { view, refs, floor, signal }) }
    }
    default: throw new BadRequest()
  }
}

type Job = Prepared | { photo: ImageInput } | { check: unknown } | { home: Uint8Array<ArrayBuffer> } | { light: unknown } | { lit: unknown }

export async function handleAI(req: Request, deps: AIDeps): Promise<Response> {
  if (req.method === 'OPTIONS') return preflight()
  if (req.method !== 'POST') return fail(405, 'Use POST.')
  const token = bearer(req)
  const user = token ? await deps.userOf(token) : null
  if (!user) return fail(401, 'Sign in again to carry on.', 'auth')

  let payer: Payer = user
  let job: Job
  try {
    if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) throw new BadRequest()
    const raw = await req.text()
    if (raw.length > MAX_BODY) throw new BadRequest()
    const body = JSON.parse(raw)
    // Older light requests put the compressed scene in home.
    const legacy = body.job === 'light' && typeof body.home === 'string' && body.scene === undefined
    if (!legacy && body.home !== undefined) {
      const { owner, id } = body.home
      if (typeof owner !== 'string' || typeof id !== 'string' || !id || id.length > 64) throw new BadRequest()
      if (owner !== user) {
        if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(owner)) throw new BadRequest()
        payer = { caller: user, owner, id }
      }
    }
    const home = body.job === 'light' ? readHome(legacy ? body.home : body.scene) : null
    if (body.job === 'light' && !home) throw new BadRequest()
    job = home ? { home } : body.job === 'light-check' ? { light: body.id } : body.job === 'light-done' ? { lit: body.id } : body.job === 'model' ? { photo: image(body.photo) } : body.job === 'model-check' ? { check: body.id } : prepare(body)
  } catch { return fail(400, 'This request could not be read. Try a smaller picture.') }

  try {
    return await run(job, payer, deps, req.signal)
  } catch (e) {
    if (e instanceof PermissionDenied) return fail(403, 'You cannot use this home’s allowance.')
    throw e
  }
}

async function run(job: Job, user: Payer, deps: AIDeps, signal: AbortSignal) {
  if ('home' in job) return startLight(user, job.home, deps, signal)
  if ('light' in job) return checkLight(user, job.light, deps)
  if ('lit' in job) return clearLight(user, job.lit, deps)
  if ('photo' in job) return handleStart(user, job.photo, deps, signal)
  if ('check' in job) return handleCheck(user, job.check, deps, signal)
  if (!deps.ai) return fail(503, REFUSED.off)

  const p = deps.ai.providers[deps.ai.active]
  const model = (job.kind === 'render' ? p.imageModel : job.kind === 'photo' ? p.photoModel : undefined) ?? p.model
  const booking = await deps.reserve(user, job.kind, model, COST[job.kind])
  if ('refused' in booking) return fail(booking.refused === 'off' ? 503 : 429, refusal(booking.refused, job.kind, booking.limit), 'rate')

  try {
    return reply(200, { result: await job.run(deps.ai, signal) })
  } catch (e) {
    const err = e instanceof AIError ? e : null
    // A provider that turned the request away did not charge for it. Anything else may have cost money, so it stays booked.
    if (err?.kind === 'auth' || err?.kind === 'rate') await deps.release(booking.id)
    console.error('[ai]', job.kind, err?.kind ?? 'unexpected', (e as Error)?.message)
    // Trouble with our own key is not something the person can fix, so do not show the provider's words.
    if (err?.kind === 'auth') {
      console.error('[ai] OUR KEY WAS REFUSED. Check GEMINI_API_KEY and the billing on its Google project.')
      return fail(503, 'The Floorimate AI is not working right now, and the problem is on our side. Try again later, or connect your own AI key.', 'rate')
    }
    if (!err || err.kind === 'rate') return fail(503, 'The AI is busy right now. Try again in a few minutes.', 'rate')
    return fail(502, err.message, err.kind)
  }
}
