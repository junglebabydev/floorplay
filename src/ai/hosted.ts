// AI without a key: when the app is signed in to a Floorimate account, jobs go to our own server (server/ai.ts).
// A key the person connected themselves always wins. Off unless the app calls setHosted.
import { AIError, type AIErrorKind, type ImageInput } from './client'
import { canRender, isConfigured, type AISettings } from './providers'

export interface HomeRef { owner: string; id: string }
export type HostedRequest = { home?: HomeRef } & (
  | { job: 'trace'; image: ImageInput; hint: string }
  | { job: 'furniture'; images: ImageInput[]; hint: string; rooms: string[] }
  | { job: 'finishes'; images: ImageInput[]; rooms: string[] }
  | { job: 'room'; image: ImageInput; room: string }
  | { job: 'model'; photo: ImageInput }
  | { job: 'model-check'; id: string }
  | { job: 'light'; scene: string }
  | { job: 'light-check' | 'light-done'; id: string }
  | { job: 'render'; view: ImageInput; refs: { image: ImageInput; name: string }[]; floor?: string })

export interface HostedConnection { current?: () => HomeRef | undefined; allowed?: () => boolean; url: string; headers: () => Promise<Record<string, string>> }

let connection: HostedConnection | null = null
export function setHosted(c: HostedConnection | null) { connection = c }

export const onHosted = (s: AISettings) => modelsReady() && !isConfigured(s)
export const aiReady = (s: AISettings) => isConfigured(s) || modelsReady()
export const renderReady = (s: AISettings) => canRender(s) || onHosted(s)

export async function callHosted<T>(req: HostedRequest, signal?: AbortSignal): Promise<T> {
  return resultOf<T>(await post(req, signal))
}

async function post(req: HostedRequest, signal?: AbortSignal): Promise<Response> {
  if (!connection) throw new AIError('Sign in first.', 'auth')
  const home = 'home' in req ? req.home : connection.current?.()
  if (!('home' in req) && !modelsReady()) throw new AIError('You cannot use this home’s allowance.', 'auth')
  try {
    return await fetch(connection.url, { method: 'POST', headers: { 'content-type': 'application/json', ...(await connection.headers()) }, body: JSON.stringify({ ...req, home }), signal })
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e
    throw new AIError('Could not reach Floorimate. Check your connection.', 'network')
  }
}

async function resultOf<T>(res: Response): Promise<T> {
  if (res.status === 403) throw new AIError('You cannot use this home’s allowance.', 'auth')
  const body = (await res.json().catch(() => null)) as { result?: T; error?: { message: string; kind: AIErrorKind } } | null
  if (!res.ok || body?.result === undefined) throw new AIError(body?.error?.message ?? `Floorimate error ${res.status}.`, body?.error?.kind ?? 'other')
  return body.result
}

// ---------- Furniture models ----------
// These always use our server, even for a person with their own key: the provider does not answer web pages.

export const modelsReady = () => connection != null && connection.allowed?.() !== false
/** Starts turning a photo into a 3D model. Returns the job to ask about. */
export const startModelJob = async (photo: ImageInput) => (await callHosted<{ job: string }>({ job: 'model', photo })).job
export async function checkModelJob(id: string, home?: HomeRef): Promise<{ status: 'working' | 'failed' | 'gone' } | { status: 'done'; file: ArrayBuffer }> {
  const res = await post({ job: 'model-check', id, home })
  if (res.ok && res.headers.get('content-type')?.includes('gltf')) return { status: 'done', file: await res.arrayBuffer() }
  return resultOf(res)
}

// ---------- Near-photo homes ----------

/** Sends a home (gzip in base64) to have its light worked out. Returns the job to ask about. */
export const startLightJob = async (scene: string, home = connection?.current?.()) => (await callHosted<{ job: string }>({ job: 'light', scene, home })).job

export interface LightProgress {
  step: 'build' | 'walls' | 'furniture' | 'rooms' | 'save'
  done: number
  total: number
  share: number
}

export const checkLightJob = (id: string, home?: HomeRef) => callHosted<{ status: 'working'; progress?: LightProgress } | { status: 'failed' | 'gone' } | { status: 'done'; url: string }>({ job: 'light-check', id, home })
/** Tells our server that the file is saved here, so its copy can go. */
export const clearLightJob = (id: string, home?: HomeRef) => callHosted<true>({ job: 'light-done', id, home })
