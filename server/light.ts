// Near-photo homes: has the light in a home worked out by our light server (render/worker.py) for a signed-in person,
// and hands over the finished file. Each is booked against its own allowance and budget first (light_limits,
// light_budget). The home and the result pass through a private folder, so the light server only gets signed addresses.
import type { Payer, Refusal } from './ai'
import { fail, reply } from './reply'

/** Any server that can run the job. */
export interface LightServer {
  /** Starts the job. False when it was turned away, so nothing ran. Throws when that is not known. */
  start: (homeUrl: string, resultUrl: string, progressUrl: string, signal: AbortSignal) => Promise<boolean>
}
export interface LightDeps {
  /** Null when there is none, so near-photo homes are off. */
  lightServer: LightServer | null
  reserveLight: (user: Payer, cost: number) => Promise<{ id: number; ref: string } | { refused: Refusal }>
  /** Takes a booking back, for when nothing ran. */
  releaseLight: (id: number) => Promise<void>
  /** The job failed. Its cost stays booked, because the server ran, but the person may try again. */
  failLight: (id: number) => Promise<void>
  lightOf: (user: Payer, ref: string) => Promise<{ id: number; began: number } | null>
  /** Stores a home, and gives an address to read it and addresses for the result and progress. */
  storeHome: (ref: string, home: Uint8Array<ArrayBuffer>) => Promise<{ home: string; result: string; progress: string }>
  progressOf: (ref: string) => Promise<unknown>
  /** What the light server has put there so far. */
  resultOf: (ref: string) => Promise<{ url: string } | 'failed' | null>
  removeLight: (refs: string[]) => Promise<void>
  /** Jobs that began before `date` and still have files. */
  oldLight: (date: Date) => Promise<string[]>
}

/**
 * Booked per home, in US dollars. This is the most one job can cost: 40 minutes on 8 processors and 16 GB at Google's
 * price is $0.42. So the real bill stays under light_budget. Change it together with the job's size or time limit.
 */
export const LIGHT_COST = 0.45
/** After this long without a result, the job is not coming back. */
const GIVE_UP = 60 * 60_000
/** Files nobody has picked up are deleted after this. */
const KEEP = 48 * 3600_000
const REFUSED: Record<Refusal, string> = {
  off: 'Near-photo homes are not switched on yet.',
  allowance: 'You have used all your near-photo homes.',
  budget: 'Floorimate has reached its limit for near-photo homes this month.',
}
const BUSY = 'The near-photo service is busy right now. Try again in a few minutes.'

/** A home as gzip in base64, as the app sends it. Null when it is something else. */
export function readHome(v: unknown): Uint8Array<ArrayBuffer> | null {
  if (typeof v !== 'string' || !v.startsWith('H4sI') || !/^[A-Za-z0-9+/]+=*$/.test(v)) return null
  try { return Uint8Array.from(atob(v), (c) => c.charCodeAt(0)) } catch { return null }
}

const quietly = (what: string, work: Promise<unknown>) => work.catch((e: Error) => console.error('[light]', what, e?.message))

export async function startLight(user: Payer, home: Uint8Array<ArrayBuffer>, deps: LightDeps, signal: AbortSignal): Promise<Response> {
  if (!deps.lightServer) return fail(503, REFUSED.off)
  const booking = await deps.reserveLight(user, LIGHT_COST)
  if ('refused' in booking) return fail(booking.refused === 'off' ? 503 : 429, REFUSED[booking.refused], 'rate')
  await quietly('tidy', deps.oldLight(new Date(Date.now() - KEEP)).then((refs) => deps.removeLight(refs)))
  let asked = false
  try {
    const at = await deps.storeHome(booking.ref, home)
    asked = true
    if (await deps.lightServer.start(at.home, at.result, at.progress, signal)) return reply(200, { result: { job: booking.ref } })
    asked = false
  } catch (e) { console.error('[light] start', (e as Error)?.message) }
  // When the answer got lost, a job may be running, so it stays booked.
  if (!asked) {
    await quietly('remove', deps.removeLight([booking.ref]))
    await quietly('release', deps.releaseLight(booking.id))
  }
  return fail(503, BUSY, 'rate')
}

const jobOf = async (user: Payer, ref: unknown, deps: LightDeps) => (typeof ref === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(ref) ? deps.lightOf(user, ref) : null)

function checkedProgress(value: unknown) {
  if (!value || typeof value !== 'object') return
  const { step, done, total, share } = value as Record<string, unknown>
  if (typeof step !== 'string' || !['build', 'walls', 'furniture', 'rooms', 'save'].includes(step)) return
  if (typeof done !== 'number' || typeof total !== 'number' || !Number.isSafeInteger(done) || !Number.isSafeInteger(total)) return
  if (done < 0 || total < 1 || done > total || typeof share !== 'number' || !Number.isFinite(share)) return
  return { step, done, total, share: Math.max(0, Math.min(1, share)) }
}

export async function checkLight(user: Payer, ref: unknown, deps: LightDeps): Promise<Response> {
  const answer = (status: string, url?: string) => reply(200, { result: { status, url } })
  const job = await jobOf(user, ref, deps)
  if (!job || typeof ref !== 'string') return answer('gone')
  try {
    const result = await deps.resultOf(ref)
    if (result && result !== 'failed') return answer('done', result.url)
    if (!result && Date.now() - job.began < GIVE_UP) {
      // Older jobs have no progress file.
      const progress = await deps.progressOf(ref).then(checkedProgress, () => undefined)
      return reply(200, { result: { status: 'working', progress } })
    }
    await deps.failLight(job.id)
    await quietly('remove', deps.removeLight([ref]))
    return answer('failed')
  } catch (e) {
    console.error('[light] check', (e as Error)?.message)
    return fail(503, BUSY, 'network')
  }
}

/** The app has saved the file, so ours can go. */
export async function clearLight(user: Payer, ref: unknown, deps: LightDeps): Promise<Response> {
  if (await jobOf(user, ref, deps)) await quietly('remove', deps.removeLight([ref as string]))
  return reply(200, { result: true })
}
