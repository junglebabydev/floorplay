// AI without a key: when the app is signed in to a Floorimate account, jobs go to our own server (server/ai.ts).
// A key the person connected themselves always wins. Off unless the app calls setHosted.
import { AIError, type AIErrorKind, type ImageInput } from './client'
import { canRender, isConfigured, type AISettings } from './providers'

export type HostedRequest =
  | { job: 'trace'; image: ImageInput; hint: string }
  | { job: 'furniture'; images: ImageInput[]; hint: string; rooms: string[] }
  | { job: 'finishes'; images: ImageInput[]; rooms: string[]; sizes?: string[] }
  | { job: 'room'; image: ImageInput; room: string }
  | { job: 'render'; view: ImageInput; refs: { image: ImageInput; name: string }[]; floor?: string }

export interface HostedConnection { url: string; headers: () => Promise<Record<string, string>> }

let connection: HostedConnection | null = null
export function setHosted(c: HostedConnection | null) { connection = c }

export const onHosted = (s: AISettings) => connection != null && !isConfigured(s)
export const aiReady = (s: AISettings) => isConfigured(s) || connection != null
export const renderReady = (s: AISettings) => canRender(s) || onHosted(s)

export async function callHosted<T>(req: HostedRequest, signal?: AbortSignal): Promise<T> {
  if (!connection) throw new AIError('Sign in first.', 'auth')
  let res: Response
  try {
    res = await fetch(connection.url, { method: 'POST', headers: { 'content-type': 'application/json', ...(await connection.headers()) }, body: JSON.stringify(req), signal })
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e
    throw new AIError('Could not reach Floorimate. Check your connection.', 'network')
  }
  const body = (await res.json().catch(() => null)) as { result?: T; error?: { message: string; kind: AIErrorKind } } | null
  if (!res.ok || body?.result === undefined) throw new AIError(body?.error?.message ?? `Floorimate error ${res.status}.`, body?.error?.kind ?? 'other')
  return body.result
}
