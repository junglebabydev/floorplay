// Web-standard request routing shared by the Cloudflare Worker and the local Node server.
import { createMcpHandler } from '@modelcontextprotocol/server'
import { infoPage, privacyPage } from './pages'
import { createServer, VERSION } from './server'

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
  'access-control-allow-headers': '*',
  'access-control-expose-headers': 'mcp-session-id, mcp-protocol-version',
}

function withCors(res: Response): Response {
  const headers = new Headers(res.headers)
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v)
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
}

/** A furnished home is a few dozen KB. Anything far bigger is not one. */
const MAX_BODY = 1_000_000

export interface HandlerOptions { /** Token from OpenAI's submission form that proves who runs this address. */ openaiChallenge?: string }

export function makeFetchHandler(widgetHtml: string) {
  let mcp: { origin: string; handler: ReturnType<typeof createMcpHandler> } | undefined
  const handlerFor = (origin: string) => {
    if (mcp?.origin !== origin) mcp = { origin, handler: createMcpHandler(() => createServer(widgetHtml, origin), { onerror: (e) => console.error('[mcp]', e.message) }) }
    return mcp.handler
  }
  const html = (body: string) => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } })
  return async (request: Request, { openaiChallenge }: HandlerOptions = {}): Promise<Response> => {
    const url = new URL(request.url)
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
    if (url.pathname === '/mcp' || url.pathname === '/mcp/') {
      if (request.method !== 'POST') return withCors(await handlerFor(url.origin).fetch(request))
      const body = await request.arrayBuffer()
      if (body.byteLength > MAX_BODY) return withCors(new Response('Request too large', { status: 413 }))
      return withCors(await handlerFor(url.origin).fetch(new Request(request.url, { method: 'POST', headers: request.headers, body })))
    }
    if (request.method === 'GET') {
      if (url.pathname === '/') return html(infoPage(url.origin))
      if (url.pathname === '/privacy') return html(privacyPage())
      if (url.pathname === '/health') return Response.json({ ok: true, version: VERSION })
      if (url.pathname === '/.well-known/openai-apps-challenge' && openaiChallenge) return new Response(openaiChallenge, { headers: { 'content-type': 'text/plain' } })
    }
    return new Response('Not found', { status: 404 })
  }
}
