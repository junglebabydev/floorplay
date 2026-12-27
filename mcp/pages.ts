// The two pages people can open in a browser: what this address is, and what happens to their data.
import { BRAND } from '../src/app/brand'
import { VERSION } from './server'

const page = (title: string, body: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>body{font:16px/1.55 system-ui,sans-serif;max-width:640px;margin:48px auto;padding:0 20px;color:#1f1d1a;background:#f6f5f2}h2{font-size:18px;margin-top:28px}code{background:#fff;border:1px solid #0001;border-radius:6px;padding:2px 6px;overflow-wrap:anywhere}</style>
${body}</html>`

export const infoPage = (origin: string) => page(`${BRAND.name} for ChatGPT and Claude`, `<h1>${BRAND.name} for ChatGPT and Claude</h1>
<p>Share a floor plan in the chat and see it as a furnished 3D home. Add this address as a connector (v${VERSION}):</p>
<p><code>${origin}/mcp</code></p>
<p>It needs no sign-in. The steps are in the <a href="${BRAND.repo}#use-it-inside-chatgpt-or-claude">setup guide</a>.</p>
<p><a href="${BRAND.site}">${BRAND.name} web app</a> · <a href="/privacy">Privacy</a> · <a href="${BRAND.repo}">Source</a></p>`)

/** Keep this in step with what the server does: wrangler.toml decides what is logged. */
export const privacyPage = () => page(`Privacy: ${BRAND.name} for ChatGPT and Claude`, `<h1>Privacy</h1>
<p>This covers the ${BRAND.name} connector for ChatGPT and Claude. Last updated 27 December 2026.</p>
<h2>What it receives</h2>
<p>When you ask to see a home, ChatGPT or Claude reads your pictures and sends this server a description: wall, door, window, stair and room positions, room names and sizes, floor and wall colours, and the names, sizes and colours of furniture. It does not receive your pictures, your chat, your name or your account details.</p>
<h2>What it does with it</h2>
<p>It works out the 3D home and sends it back to your chat. It does not store the description or the home, sell them, use them for advertising, or use them to train AI. If something goes wrong, an error message, with technical details of the request, may be logged for up to 7 days.</p>
<h2>Who else is involved</h2>
<p>The server runs on Cloudflare, which handles the connection, including the network address it comes from, under <a href="https://www.cloudflare.com/privacypolicy/">its own privacy policy</a>. Your chat, and the home shown in it, are kept by OpenAI or Anthropic under theirs.</p>
<h2>Open in ${BRAND.name}</h2>
<p>That button puts the home inside the link itself and opens the web app in your browser. Anyone you give the link to can see the home.</p>
<h2>Your choices</h2>
<p>We keep nothing to look up or delete. To remove a home, delete the chat. To stop, remove the connector.</p>
<h2>Contact</h2>
<p>Open an issue at <a href="${BRAND.repo}/issues">${BRAND.repo.replace('https://', '')}</a>. Issues are public, so leave out private details.</p>`)
