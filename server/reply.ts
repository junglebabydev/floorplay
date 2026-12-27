// What every function answers with.
import type { AIErrorKind } from '../src/ai/client'

export const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'authorization, apikey, content-type' }
export const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json' } })
export const fail = (status: number, message: string, kind: AIErrorKind = 'other') => reply(status, { error: { message, kind } })
export const preflight = () => new Response(null, { status: 204, headers: CORS })
export const bearer = (req: Request) => req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1] ?? ''
