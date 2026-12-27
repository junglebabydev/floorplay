import { defineConfig } from 'vitest/config'
import { loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'node:path'

/** Pages can hold two versions of a text: <!--accounts-->with accounts on<!--else-->off<!--end-->. Text for near-photo homes: <!--near-photo-->...<!--end-->. */
export const pickText = (html: string, accounts: boolean, nearPhoto = false) =>
  html.replace(/<!--accounts-->([\s\S]*?)<!--else-->([\s\S]*?)<!--end-->/g, (_, on: string, off: string) => (accounts ? on : off))
    .replace(/<!--near-photo-->([\s\S]*?)<!--end-->/g, (_, on: string) => (nearPhoto ? on : ''))
const accountsText = (accounts: boolean, nearPhoto: boolean): Plugin => ({
  name: 'accounts-text',
  transformIndexHtml: { order: 'pre', handler: (html) => pickText(html, accounts, nearPhoto) },
})

// Relative base so the build works at any path (GitHub Pages serves it under /floorplay/).
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, import.meta.dirname)
  const accounts = Boolean(env.VITE_SUPABASE_URL && env.VITE_SUPABASE_KEY)
  if (command === 'build' && accounts && !env.VITE_CONTACT_EMAIL) throw new Error('Accounts are on, so the privacy page needs VITE_CONTACT_EMAIL (.env.production).')
  return {
    base: './',
    plugins: [accountsText(accounts, env.VITE_NEAR_PHOTO === 'on'), react(), tailwindcss()],
    build: {
      chunkSizeWarningLimit: 2000,
      rollupOptions: {
        input: {
          landing: resolve(import.meta.dirname, 'index.html'),
          app: resolve(import.meta.dirname, 'app/index.html'),
          ...(accounts && { privacy: resolve(import.meta.dirname, 'privacy/index.html') }),
        },
      },
    },
    test: { environment: 'node' },
  }
})
