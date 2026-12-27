// Uploads in, 3D home out, in two parts. readPlan turns the floor plan into a home to look at. addDetails
// then reads the real floors, walls and furniture from photos and videos of a home that is already open.
// The person checks what was seen in their home, and placePieces and withDetails put it in.
// A step that gets a poor answer is tolerated, so the person lands on something they can finish by hand.
// Cancelling, or a request the provider never answered (bad key, rate limit, no connection), rejects
// when there is nothing to show for it. The screen that asked still holds the uploads.
import { AIError } from '../ai/client'
import { cropImage, prepareImage, thumbnail, type PreparedImage } from '../ai/image'
import { extractFrames } from '../ai/video'
import { identifyFurniture, readFinishes, tracePlan, type FurnitureGuess, type RoomFinishes } from '../ai/tasks'
import type { AISettings } from '../ai/providers'
import { withAllStairs } from '../core/floors'
import { FURNITURE_KINDS } from '../core/catalog'
import { furnish, withinRoom } from '../core/furnish'
import { pointInPolygon } from '../core/geometry'
import { guessScale } from '../core/ops'
import { normalizeTrace } from '../core/trace'
import { emptyProject, uid, type FurnitureItem, type Project } from '../core/types'

export type StepId = 'open' | 'trace' | 'finishes' | 'furniture'
export type StepStatus = 'waiting' | 'running' | 'done' | 'skipped' | 'error'
export type Report = (step: StepId, status: StepStatus, detail?: string) => void

export interface PlanInput { name: string; plan: File; planNotes: string }
export interface PlanResult { project: Project; warnings: string[] }

export interface FurniturePhoto { file: File; hint: string }
export interface DetailsInput { media: File[]; furniture: FurniturePhoto[] }
export interface FoundPiece extends FurnitureGuess { count: number; photo?: string }
export interface SeenInHome extends FoundPiece { /** The home already has a piece of this kind in that room. */ have: boolean }
export interface FoundFinish extends RoomFinishes { photo?: string }
export interface DetailsResult {
  /** Seen in photos and videos of the home, for the person to check. */
  finishes: FoundFinish[]
  seen: SeenInHome[]
  /** From the photos of single pieces. */
  pieces: FoundPiece[]
  warnings: string[]
  /** Uploads that were not used, so the person can try them again. */
  left: DetailsInput
}

/** All of them go in one request, so a video costs one photo of the free allowance. */
const MAX_FINISH_IMAGES = 12
/** Stills kept for videos when there are many photos too. */
const MIN_VIDEO_STILLS = 6

/** Photos and stills to send, at most 12. */
async function pictures(media: File[], signal: AbortSignal | undefined, say: (detail: string) => void): Promise<PreparedImage[]> {
  const isVideo = (f: File) => f.type.startsWith('video/')
  const videos = evenly(media.filter(isVideo), MAX_FINISH_IMAGES), photos = media.filter((f) => !isVideo(f))
  let room = videos.length ? Math.max(MIN_VIDEO_STILLS, MAX_FINISH_IMAGES - photos.length) : 0
  const stills: PreparedImage[] = []
  for (const [i, f] of videos.entries()) {
    signal?.throwIfAborted()
    if (room < 1) break
    say(videos.length > 1 ? `Choosing clear pictures from video ${i + 1} of ${videos.length}` : 'Choosing clear pictures from your video')
    const got = await extractFrames(f, Math.ceil(room / (videos.length - i)), signal)
    room -= got.length
    stills.push(...got)
  }
  const shots: PreparedImage[] = []
  for (const f of evenly(photos, MAX_FINISH_IMAGES - stills.length)) {
    signal?.throwIfAborted()
    shots.push(await prepareImage(f, { maxSide: 1024 }))
  }
  return [...shots, ...stills]
}

/** The measured size of each room, for the AI to judge furniture by. Nothing while the scale is a guess. */
function roomSizes(p: Project): string[] {
  if (p.image?.scaleGuess) return []
  return p.rooms.filter((r) => r.polygon.length >= 3).map((r) => {
    const [w, h] = [0, 1].map((k) => { const v = r.polygon.map((q) => q[k]); return (Math.max(...v) - Math.min(...v)).toFixed(1) })
    return `${r.name}: ${w} x ${h} m`
  })
}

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
  const roomNames = [...new Set(project.rooms.map((r) => r.name))]

  // Finishes from the home's photos and videos, and furniture identification, run side by side.
  let finishes: FoundFinish[] = []
  let seen: FoundPiece[] = []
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
      const images = await pictures(input.media, signal, (detail) => report('finishes', 'running', detail))
      report('finishes', 'running', `Looking at ${images.length} ${images.length === 1 ? 'picture' : 'pictures'}`)
      const res = await readFinishes(ai, images, roomNames, signal, roomSizes(project))
      const shot = async (x: { image?: number }, box = { x: 0, y: 0, w: 1, h: 1 }) => (x.image == null || !images[x.image] ? undefined : cropImage(images[x.image], box).catch(() => undefined))
      finishes = await Promise.all(res.rooms.map(async (f) => ({ ...f, photo: await shot(f) })))
      seen = await Promise.all(res.furniture.map(async ({ image, box, ...g }) => ({ ...g, photo: box && (await shot({ image }, box)) })))
      if (!finishes.length && !seen.length) {
        left.media = input.media
        report('finishes', 'error', 'No room could be recognised')
        warnings.push('No room of your plan could be recognised in these pictures. Try a slow video with the lights on, or a clear photo of each room.')
        return
      }
      const pieces = seen.reduce((sum, g) => sum + g.count, 0)
      report('finishes', 'done', `Recognised ${finishes.length} of ${roomNames.length} rooms and ${pieces} ${pieces === 1 ? 'piece' : 'pieces'} of furniture`)
    } catch (e) {
      signal?.throwIfAborted()
      errors.push(e)
      left.media = input.media
      report('finishes', 'error', (e as Error).message)
      warnings.push(`Your photos and videos could not be read: ${(e as Error).message}`)
    }
  })()

  const pieces: FoundPiece[] = []
  const readFurniture = (async () => {
    const n = input.furniture.length
    if (!n) { report('furniture', 'skipped'); return }
    let done = 0
    report('furniture', 'running', `0 of ${n}`)
    const results = await pool(input.furniture, 3, async ({ file, hint }) => {
      signal?.throwIfAborted()
      const img = await prepareImage(file, { maxSide: 1024 })
      const g = await identifyFurniture(ai, [img], hint, signal, roomNames)
      report('furniture', 'running', `${++done} of ${n}: ${g.name}`)
      return { ...g, count: 1, photo: await thumbnail(file) }
    })
    signal?.throwIfAborted()
    const failed: unknown[] = []
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') pieces.push(r.value)
      else { failed.push(r.reason); left.furniture.push(input.furniture[i]) }
    })
    errors.push(...failed)
    if (failed.length) warnings.push(`${failed.length} furniture photo${failed.length > 1 ? 's' : ''} could not be read: ${(failed[0] as Error)?.message ?? 'unknown error'}`)
    report('furniture', pieces.length ? 'done' : 'error', pieces.length ? `${pieces.length} ${pieces.length === 1 ? 'piece' : 'pieces'} found` : 'None could be read')
  })()

  await Promise.all([readMedia, readFurniture])
  if (!finishes.length && !seen.length && !pieces.length && errors.length && errors.every(unanswered)) throw errors[0]

  // A piece already in the home, or just read from its own photo, is likely the same one.
  const has = new Set([
    ...project.furniture.flatMap((f) => project.rooms.filter((r) => pointInPolygon([f.x, f.y], r.polygon)).map((r) => `${f.kind} in ${r.name}`)),
    ...pieces.map((g) => `${g.kind} in ${g.room}`),
  ])
  return { finishes, seen: seen.map((g) => ({ ...g, have: has.has(`${g.kind} in ${g.room}`) })), pieces, warnings, left }
}

/** Finds a spot for each piece. The rooms come from the plan, so an estimated size never outgrows its room. */
export function placePieces(project: Project, pieces: FoundPiece[]): { items: FurnitureItem[]; warnings: string[] } {
  const { items, unplaced } = furnish(withAllStairs(project), pieces.flatMap((g) => {
    const size = g.sizeSource === 'catalog' ? g : withinRoom(g, project.rooms.find((r) => r.name === g.room))
    return Array.from({ length: g.count }, () => ({
      room: g.room || undefined,
      item: { id: uid('item'), kind: g.kind, name: g.name, w: size.w, d: size.d, h: g.h, color: g.color, accent: g.accent, elevation: FURNITURE_KINDS[g.kind].elevation, photo: g.photo, notes: g.notes, sizeSource: g.sizeSource },
    }))
  }))
  const n = unplaced.length
  return { items, warnings: n ? [`No clear spot for: ${unplaced.join(', ')}. ${n === 1 ? 'It is' : 'They are'} in the middle of the room. Drag ${n === 1 ? 'it' : 'them'} where you want.`] : [] }
}

/** The home with the new floors, wall colours and furniture in it. */
export function withDetails(p: Project, finishes: RoomFinishes[], items: FurnitureItem[]): Project {
  const byName = new Map(finishes.map((f) => [f.name, f]))
  const rooms = p.rooms.map((r) => { const f = byName.get(r.name); return f ? { ...r, floor: f.floor, floorColor: f.floorColor, wallColor: f.wallColor } : r })
  return { ...p, rooms, furniture: [...p.furniture, ...items] }
}
