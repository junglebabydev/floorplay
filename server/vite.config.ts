import { defineConfig } from 'vite'
import { resolve } from 'node:path'

// Bundles each Supabase Edge Function into one file, so it can share src/ai with the app.
// `vite build --mode ai` or `--mode delete-account`.
export default defineConfig(({ mode }) => ({
  configFile: false,
  publicDir: false,
  ssr: { noExternal: true, target: 'webworker' },
  build: {
    ssr: resolve(import.meta.dirname, `functions/${mode}.ts`),
    outDir: resolve(import.meta.dirname, `../supabase/functions/${mode}`),
    emptyOutDir: true,
    minify: false,
    target: 'es2022',
    rollupOptions: { output: { entryFileNames: 'index.js', codeSplitting: false } },
  },
}))
