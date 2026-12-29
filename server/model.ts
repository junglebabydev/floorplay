// Furniture models: starts one from a photo with our key, for a signed-in person, and hands over the file when
// it is ready. Each is booked against its own allowance and budget first (model_limits, model_budget).
import { AIError, type ImageInput } from '../src/ai/client'
import { checkModel, isJobId, startModel } from '../src/ai/model3d'
import type { Payer, Refusal } from './ai'
import { CORS, fail, reply } from './reply'

export interface ModelDeps {
  /** Our OpenRouter key, or null when none is set. */
  modelKey: string | null
  reserveModel: (user: Payer, cost: number) => Promise<{ id: number } | { refused: Refusal }>
  releaseModel: (id: number) => Promise<void>
  /** Remembers which provider job a booking became. */
  linkModel: (id: number, ref: string) => Promise<void>
  /** The booking behind a provider job, if it is this person's. */
  modelOf: (user: Payer, ref: string) => Promise<number | null>
}

/** OpenRouter's price for one text job, the higher of its two. US dollars. */
export const MODEL_COST = 1.4
const REFUSED: Record<Refusal, string> = {
  off: 'Making 3D models from photos is not switched on yet. You can add a 3D file (.glb) instead.',
  allowance: 'You have used all your 3D models from photos. You can still add a 3D file (.glb).',
  budget: 'Floorimate has reached its limit for 3D models this month. You can still add a 3D file (.glb).',
}
const BUSY = 'The 3D model maker is busy right now. Try again in a few minutes.'
const ours = (e: unknown) => e instanceof AIError && (e.kind === 'auth' || e.kind === 'rate')
const log = (what: string, e: unknown) => console.error('[ai]', what, e instanceof AIError ? e.kind : 'unexpected', (e as Error)?.message)

export async function handleStart(user: Payer, photo: ImageInput, deps: ModelDeps, signal: AbortSignal): Promise<Response> {
  if (!deps.modelKey) return fail(503, REFUSED.off)
  const booking = await deps.reserveModel(user, MODEL_COST)
  if ('refused' in booking) return fail(booking.refused === 'off' ? 503 : 429, REFUSED[booking.refused], 'rate')
  try {
    const job = await startModel(deps.modelKey, photo, signal)
    await deps.linkModel(booking.id, job)
    return reply(200, { result: { job } })
  } catch (e) {
    log('model', e)
    // Turned away means not charged. After anything else a job may be running, so it stays booked.
    if (ours(e)) await deps.releaseModel(booking.id)
    return fail(503, BUSY, 'rate')
  }
}

export async function handleCheck(user: Payer, job: unknown, deps: ModelDeps, signal: AbortSignal): Promise<Response> {
  const booking = isJobId(job) ? await deps.modelOf(user, job) : null
  if (booking === null || !deps.modelKey) return reply(200, { result: { status: 'gone' } })
  try {
    const state = await checkModel(deps.modelKey, job as string, signal)
    if (state.status === 'done') return new Response(state.file.body, { headers: { ...CORS, 'content-type': 'model/gltf-binary' } })
    if (state.status === 'failed') await deps.releaseModel(booking) // OpenRouter does not charge for these
    return reply(200, { result: { status: state.status } })
  } catch (e) {
    log('model-check', e)
    return fail(503, BUSY, 'network')
  }
}
