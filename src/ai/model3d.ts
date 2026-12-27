// Turns a photo of a piece of furniture into a real 3D model, with Tencent Hunyuan 3D through OpenRouter.
// OpenRouter does not let web pages call this service, so it runs on our server only (server/ai.ts).
// Docs: https://openrouter.ai/docs/guides/overview/multimodal/3d-generation (an early version that can change).
import { AIError, type ImageInput } from './client'

const API = 'https://openrouter.ai/api/alpha/3d'
export const MODEL_3D = 'tencent/hy-3d-3.6'
/** Plenty for one piece in a home. The app slims it down further. */
const FACES = 50_000

type FetchLike = typeof fetch
let fetcher: FetchLike = (...a) => fetch(...a)
/** Tests swap in a fake fetch. */
export function setModelFetch(f: FetchLike) { fetcher = f }

export const isJobId = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,100}$/.test(v)

async function call(url: string, key: string, init: RequestInit = {}): Promise<Response> {
  let res: Response
  try { res = await fetcher(url, { ...init, headers: { ...init.headers, authorization: `Bearer ${key}` } }) } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e
    throw new AIError('Could not reach OpenRouter.', 'network')
  }
  if (res.status < 400) return res
  const body = await res.json().catch(() => null)
  const why = body?.detail ?? body?.error?.message ?? `HTTP ${res.status}`
  // 402: our credit has run out.
  throw new AIError(String(why), res.status === 401 || res.status === 402 || res.status === 403 ? 'auth' : res.status === 429 ? 'rate' : 'other')
}

/** Starts a model and returns its job id. Making it takes 4 to 8 minutes. */
export async function startModel(key: string, photo: ImageInput, signal?: AbortSignal): Promise<string> {
  const res = await call(API, key, {
    method: 'POST', signal, headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL_3D, image_url: `data:${photo.mediaType};base64,${photo.base64}`, output_format: 'glb', face_count: FACES }),
  })
  const id = (await res.json().catch(() => null))?.id
  if (!isJobId(id)) throw new AIError('OpenRouter did not start the model.', 'format')
  return id
}

export type ModelJob = { status: 'working' } | { status: 'failed' } | { status: 'gone' } | { status: 'done'; file: Response }

/** How a job is doing, with the model file once it is ready. */
export async function checkModel(key: string, id: string, signal?: AbortSignal): Promise<ModelJob> {
  const job = await (await call(`${API}/${id}`, key, { signal })).json().catch(() => null) as { status?: string } | null
  if (job?.status === 'failed') return { status: 'failed' }
  if (job?.status === 'expired') return { status: 'gone' }
  if (job?.status !== 'completed') return { status: 'working' }
  // The key goes to OpenRouter only. The file itself comes from a signed address that must not get it.
  const at = (await call(`${API}/${id}/content`, key, { signal, redirect: 'manual' })).headers.get('location')
  if (!at?.startsWith('https://')) throw new AIError('OpenRouter did not hand over the model.', 'format')
  const file = await fetcher(at, { signal })
  if (!file.ok || !file.body) throw new AIError('The model could not be downloaded.', 'network')
  return { status: 'done', file }
}
