import { describe, expect, it } from 'vitest'
import { makeFetchHandler } from './http'

const handle = makeFetchHandler('<!doctype html><p>view</p>')
const at = (path: string, init?: RequestInit) => new Request(`https://mcp.example.com${path}`, init)
const rpc = (method: string, params: object = {}) => at('/mcp', {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
})
/** The answer comes as plain JSON or as one server-sent event. */
const answer = async (res: Response) => { const t = await res.text(); return JSON.parse(t.startsWith('{') ? t : t.split('data: ')[1]).result }

describe('MCP server over HTTP', () => {
  it('describes a read-only tool with the hints both directories require', async () => {
    const { tools } = await answer(await handle(rpc('tools/list')))
    expect(tools).toHaveLength(1)
    expect(tools[0]).toMatchObject({ name: 'show_home', title: expect.any(String), annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } })
    expect(tools[0].outputSchema.properties.project).toBeDefined()
  })

  it('serves the view with a policy that loads nothing', async () => {
    const { contents } = await answer(await handle(rpc('resources/read', { uri: 'ui://floorimate/home.html' })))
    expect(contents[0].text).toContain('view')
    expect(contents[0]._meta.ui.csp).toEqual({ connectDomains: [], resourceDomains: [] })
    expect(contents[0]._meta['openai/widgetDomain']).toBe('https://mcp.example.com')
  })

  it('turns down requests far bigger than a home', async () => {
    expect((await handle(at('/mcp', { method: 'POST', body: 'x'.repeat(1_100_000) }))).status).toBe(413)
  })

  it('shows its address, its privacy page and, once set, the OpenAI token', async () => {
    expect(await (await handle(at('/'))).text()).toContain('https://mcp.example.com/mcp')
    expect((await handle(at('/privacy'))).status).toBe(200)
    const path = '/.well-known/openai-apps-challenge'
    expect((await handle(at(path))).status).toBe(404)
    expect(await (await handle(at(path), { openaiChallenge: 'token' })).text()).toBe('token')
  })
})
