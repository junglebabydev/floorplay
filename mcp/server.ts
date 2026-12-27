// The Floorimate MCP App: one tool that shows an interactive 3D home in ChatGPT or Claude.
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server'
import { McpServer, type CallToolResult, type ReadResourceResult } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { BRAND } from '../src/app/brand'
import { buildHome, SHOW_HOME_DESCRIPTION, showHomeInput } from './home'

export const WIDGET_URI = 'ui://floorimate/home.html'
export const VERSION = '0.3.0'

/** The view is one file that loads nothing, so both lists are empty. */
const CSP = { connectDomains: [], resourceDomains: [] }

export function createServer(widgetHtml: string, origin: string): McpServer {
  const server = new McpServer(
    { name: 'Floorimate', version: VERSION, title: 'Floorimate', websiteUrl: BRAND.site },
    { instructions: "Floorimate turns a floor plan image into an interactive, furnished 3D home inside the chat. Read the images yourself, then call show_home with the traced plan, any room finishes and the person's furniture." },
  )

  registerAppTool(
    server,
    'show_home',
    {
      title: 'Show a floor plan in 3D',
      description: SHOW_HOME_DESCRIPTION,
      inputSchema: showHomeInput,
      outputSchema: { project: z.looseObject({ name: z.string() }).describe('The home that the view draws') },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: {
        ui: { resourceUri: WIDGET_URI },
        'openai/toolInvocation/invoking': 'Building your home in 3D',
        'openai/toolInvocation/invoked': 'Your home is ready',
      },
    },
    async (args): Promise<CallToolResult> => {
      try {
        const { project, summary } = buildHome(args)
        return { content: [{ type: 'text', text: summary }], structuredContent: { project } }
      } catch (e) {
        return { isError: true, content: [{ type: 'text', text: `Could not build the home: ${(e as Error).message}. Check that walls were traced with 0 to 1000 coordinates, then try again.` }] }
      }
    },
  )

  const _meta = {
    ui: { csp: CSP, prefersBorder: false },
    // ChatGPT only. ui.domain means something else in Claude, so it is not set.
    'openai/widgetDomain': origin,
    'openai/widgetCSP': { connect_domains: [], resource_domains: [], redirect_domains: [new URL(BRAND.app).origin] },
    'openai/widgetDescription': 'The home in 3D. The person can turn it, switch to the plan, move furniture and open it in the web app.',
  }
  registerAppResource(server, 'Floorimate 3D home', WIDGET_URI, { mimeType: RESOURCE_MIME_TYPE, description: 'Interactive 3D view of a furnished home' }, async (): Promise<ReadResourceResult> => ({
    contents: [{ uri: WIDGET_URI, mimeType: RESOURCE_MIME_TYPE, text: widgetHtml, _meta }],
  }))

  return server
}
