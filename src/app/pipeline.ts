// Uploads in, 3D home out, in two parts. readPlan turns the floor plan into a home to look at. addDetails
// then adds the real floors (from photos and videos) and the furniture to a home that is already open.
// A step that gets a poor answer is tolerated, so the person lands on something they can finish by hand.
// Cancelling, or a request the provider never answered (bad key, rate limit, no connection), rejects
// when there is nothing to show for it. The screen that asked still holds the uploads.
import { useStore } from './store'
import { AIError } from '../ai/client'
import { prepareImage, thumbnail, type PreparedImage } from '../ai/image'
import { extractFrames } from '../ai/video'
import { identifyFurniture, readFinishes, tracePlan, type FurnitureGuess, type RoomFinishes } from '../ai/tasks'
import type { AISettings } from '../ai/providers'
import { arrangeFurniture } from '../core/arrange'
import { withAllStairs } from '../core/floors'
import { FURNITURE_KINDS } from '../core/catalog'
import { guessScale } from '../core/ops'
import { normalizeTrace } from '../core/trace'
import { emptyProject, uid, type FurnitureItem, type Project } from '../core/types'

export type StepId = 'open' | 'trace' | 'finishes' | 'furniture' | 'arrange'
export type StepStatus = 'waiting' | 'running' | 'done' | 'skipped' | 'error'
export type Report = (step: StepId, status: StepStatus, detail?: string) => void

export interface PlanInput { name: string; plan: File; planNotes: string }
export interface PlanResult { project: Project; warnings: string[] }

export interface FurniturePhoto { file: File; hint: string }
export interface DetailsInput { media: File[]; furniture: FurniturePhoto[] }
export interface DetailsResult {
  finishes: RoomFinishes[]
  items: FurnitureItem[]
  warnings: string[]
  /** Uploads that were not used, so the person can try them again. */
  left: DetailsInput
}

const MAX_FINISH_IMAGES = 12

/** Runs tasks with at most `limit` in flight, keeping results in order. */
async function pool<T, R>(items: T[], limit: number, fn: (t: T, i: number) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      try { out[i] = { status: 'fulfilled', value: await fn(items[i], i) } } catch (reason) { out[i] = { status: 'rejected', reason } }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

/** The provider never read the images, as opposed to reading them and giving an unusable answer. */
const unanswered = (e: unknown) => e instanceof AIError && e.kind !== 'refusal' && e.kind !== 'format'

const evenly = <T,>(xs: T[], n: number): T[] => (xs.length <= n ? xs : Array.from({ length: n }, (_, i) => xs[Math.floor((i * xs.length) / n)]))

export async function readPlan(ai: AISettings, input: PlanInput, report: Report, signal?: AbortSignal): Promise<PlanResult> {
  const warnings: string[] = []
  const project: Project = { ...emptyProject(input.name.trim() || 'My home') }

  report('open', 'running')
  let stored: PreparedImage, send: PreparedImage
  try {
    stored = await prepareImage(input.plan, { maxSide: 2400, keepPng: true })
    send = await prepareImage(input.plan, { maxSide: 1568, keepPng: true })
  } catch {
    report('open', 'error')
    throw new Error('This file could not be opened as a picture. Use a PDF, PNG or JPG of your plan.')
  }
  signal?.throwIfAborted()
  project.image = { dataUrl: stored.dataUrl, width: stored.width, height: stored.height, scale: guessScale(stored.width, stored.height), scaleGuess: true, x: 0, y: 0, opacity: 0.45, visible: true }
  report('open', 'done')

  report('trace', 'running')
  try {
    const t = await tracePlan(ai, send, input.planNotes, signal)
    const n = normalizeTrace(t, stored.width, stored.height, { ceiling: project.ceilingHeight })
    Object.assign(project, { walls: n.walls, openings: n.openings, stairs: n.stairs, rooms: n.rooms })
    project.image = { ...project.image, scale: n.scale, scaleGuess: n.scaleSource === 'guess' }
    warnings.push(...n.warnings)
    report('trace', 'done', `${n.rooms.length} rooms, ${n.walls.length} walls, ${n.openings.length} doors and windows`)
  } catch (e) {
    signal?.throwIfAborted()
    if (unanswered(e)) { report('trace', 'error'); throw e }
    report('trace', 'error', (e as Error).message)
    warnings.push(`The plan could not be traced: ${(e as Error).message} You can trace it by hand with the Walls and Room tools.`)
  }
  return { project: { ...project, updatedAt: new Date().toISOString() }, warnings }
}

export async function addDetails(ai: AISettings, project: Project, input: DetailsInput, report: Report, signal?: AbortSignal): Promise<DetailsResult> {
  const warnings: string[] = []
  const errors: unknown[] = []
  const left: DetailsInput = { media: [], furniture: [] }
  const roomNames = project.rooms.map((r) => r.name)

  // Finishes from the home's photos and videos, and furniture identification, run side by side.
  let finishes: RoomFinishes[] = []
  const readMedia = (async () => {
    if (!input.media.length) { report('finishes', 'skipped'); return }
    if (!roomNames.length) {
      report('finishes', 'skipped', 'No rooms to match photos to')
      left.media = input.media
      warnings.push('Draw the rooms first, so the photos have rooms to match.')
      return
    }
    report('finishes', 'running', 'Opening your photos and videos')
    try {
      const images: PreparedImage[] = []
      for (const f of input.media) {
        signal?.throwIfAborted()
        if (f.type.startsWith('video/')) images.push(...(await extractFrames(f)))
        else images.push(await prepareImage(f, { maxSide: 1024 }))
      }
      const picked = evenly(images, MAX_FINISH_IMAGES)
      report('finishes', 'running', `Looking at ${picked.length} ${picked.length === 1 ? 'picture' : 'pictures'}`)
      if (useStore.getState().readOnly) throw new AIError('Start editing first.', 'auth')
      const res = await readFinishes(ai, picked, roomNames, signal)
      finishes = res.rooms
      const matched = project.rooms.filter((r) => finishes.some((f) => f.name === r.name)).length
      report('finishes', 'done', `Matched ${matched} of ${roomNames.length} rooms${res.notes ? `. ${res.notes}` : ''}`)
    } catch (e) {
      signal?.throwIfAborted()
      errors.push(e)
      left.media = input.media
      report('finishes', 'error', (e as Error).message)
      warnings.push(`The floors could not be matched: ${(e as Error).message}`)
    }
  })()

  const guesses: (FurnitureGuess & { photo: string })[] = []
  const readFurniture = (async () => {
    const n = input.furniture.length
    if (!n) { report('furniture', 'skipped'); return }
    let done = 0
    report('furniture', 'running', `0 of ${n}`)
    const results = await pool(input.furniture, 3, async ({ file, hint }) => {
      signal?.throwIfAborted()
      const img = await prepareImage(file, { maxSide: 1024 })
      if (useStore.getState().readOnly) throw new AIError('Start editing first.', 'auth')
      const g = await identifyFurniture(ai, [img], hint, signal, roomNames)
      report('furniture', 'running', `${++done} of ${n}: ${g.name}`)
      return { ...g, photo: await thumbnail(file, 1024) }
    })
    signal?.throwIfAborted()
    const failed: unknown[] = []
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') guesses.push(r.value)
      else { failed.push(r.reason); left.furniture.push(input.furniture[i]) }
    })
    errors.push(...failed)
    if (failed.length) warnings.push(`${failed.length} furniture photo${failed.length > 1 ? 's' : ''} could not be read: ${(failed[0] as Error)?.message ?? 'unknown error'}`)
    report('furniture', guesses.length ? 'done' : 'error', guesses.length ? `${guesses.length} ${guesses.length === 1 ? 'piece' : 'pieces'} found` : 'None could be read')
  })()

  await Promise.all([readMedia, readFurniture])
  if (!finishes.length && !guesses.length && errors.length && errors.every(unanswered)) throw errors[0]

  let items: FurnitureItem[] = []
  if (!guesses.length) report('arrange', 'skipped')
  else {
    report('arrange', 'running')
    const res = arrangeFurniture(withAllStairs(project), guesses.map((g) => ({
      room: g.room || undefined,
      item: { id: uid('item'), kind: g.kind, name: g.name, w: g.w, d: g.d, h: g.h, color: g.color, accent: g.accent, elevation: FURNITURE_KINDS[g.kind].elevation, photo: g.photo, notes: g.notes, sizeSource: g.sizeSource },
    })), project.furniture)
    items = res.items
    const n = res.unplaced.length
    if (n) warnings.push(`No clear spot for: ${res.unplaced.join(', ')}. ${n === 1 ? 'It is' : 'They are'} in the middle of the room. Drag ${n === 1 ? 'it' : 'them'} where you want.`)
    report('arrange', 'done', n ? `${items.length - n} placed, ${n} need a spot` : `${items.length} placed`)
  }
  return { finishes, items, warnings, left }
}

/** The home with the new floors, wall colours and furniture in it. */
export function withDetails(p: Project, { finishes, items }: Pick<DetailsResult, 'finishes' | 'items'>): Project {
  const byName = new Map(finishes.map((f) => [f.name, f]))
  const rooms = p.rooms.map((r) => { const f = byName.get(r.name); return f ? { ...r, floor: f.floor, floorColor: f.floorColor, wallColor: f.wallColor, floorPicture: undefined, wallPicture: undefined } : r })
  return { ...p, rooms, furniture: [...p.furniture, ...items] }
}
