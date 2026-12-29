// Connects the handlers to Supabase, inside a Supabase Edge Function.
import { createClient } from '@supabase/supabase-js'
import { defaultAISettings, type AISettings } from '../src/ai/providers'
import type { AccountDeps } from './account'
import { PermissionDenied, type AIDeps, type Payer } from './ai'
import type { ShareDeps } from './share'
import { cloudRun } from './cloudrun'

declare const Deno: { env: { get: (name: string) => string | undefined } }

function admin() {
  // New projects have a set of named secret keys; older ones have the service role key.
  const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}') as Record<string, string>
  const key = keys.default ?? Object.values(keys)[0] ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  return createClient(Deno.env.get('SUPABASE_URL')!, key!, { auth: { persistSession: false, autoRefreshToken: false } })
}

function ourAI(): AISettings | null {
  const s = defaultAISettings()
  for (const [id, name] of [['gemini', 'GEMINI_API_KEY'], ['openrouter', 'OPENROUTER_API_KEY']] as const) {
    const key = Deno.env.get(name)
    if (key) return { active: id, providers: { ...s.providers, [id]: { ...s.providers[id], apiKey: key } } }
  }
  return null
}

function lightServer() {
  const job = Deno.env.get('LIGHT_JOB'), key = Deno.env.get('LIGHT_KEY')
  return job && key ? cloudRun(job, key) : null
}

const must = (error: { message: string } | null) => { if (error) throw new Error(error.message) }

export function connect(): AIDeps & AccountDeps & ShareDeps {
  const db = admin()
  const bucket = db.storage.from('homes'), light = db.storage.from('light')
  const shared = async ({ caller, owner, id }: Exclude<Payer, string>, job: string, args: Record<string, unknown>) => {
    const { data, error } = await db.rpc('shared_job', { caller, o: owner, p: id, job, ...args })
    must(error)
    if (data?.refused === 'permission') throw new PermissionDenied()
    return data
  }
  const removeLight = async (refs: string[]) => {
    if (!refs.length) return
    must((await light.remove(refs.flatMap((r) => [`${r}/home.gz`, `${r}/result`, `${r}/progress`]))).error)
    must((await db.from('light_jobs').update({ cleared: true }).in('ref', refs)).error)
  }
  return {
    viewHome: async (digest) => {
      const { data, error } = await db.rpc('view_home', { digest })
      must(error)
      return data
    },
    sign: async (paths, seconds) => {
      const { data, error } = await bucket.createSignedUrls(paths, seconds)
      must(error)
      return Object.fromEntries((data ?? []).flatMap((f) => f.signedUrl && f.path ? [[f.path, f.signedUrl]] : []))
    },
    ai: ourAI(),
    userOf: async (token) => (await db.auth.getUser(token)).data.user?.id ?? null,
    reserve: async (p_owner, p_job, p_model, p_cost) => {
      if (typeof p_owner !== 'string') return shared(p_owner, p_job, { model: p_model, cost: p_cost })
      const { data, error } = await db.rpc('reserve_ai', { p_owner, p_job, p_model, p_cost })
      must(error)
      return data
    },
    modelKey: Deno.env.get('OPENROUTER_API_KEY') || null,
    reserveModel: async (p_owner, p_cost) => {
      if (typeof p_owner !== 'string') return shared(p_owner, 'model', { cost: p_cost })
      const { data, error } = await db.rpc('reserve_model', { p_owner, p_cost })
      must(error)
      return data
    },
    releaseModel: async (id) => must((await db.from('model_jobs').delete().eq('id', id)).error),
    linkModel: async (id, ref) => must((await db.from('model_jobs').update({ ref }).eq('id', id)).error),
    modelOf: async (owner, ref) => {
      if (typeof owner !== 'string') return (await shared(owner, 'model-check', { job_ref: ref }))?.id ?? null
      const { data, error } = await db.from('model_jobs').select('id').eq('owner', owner).eq('ref', ref).maybeSingle()
      must(error)
      return data?.id ?? null
    },
    lightServer: lightServer(),
    reserveLight: async (p_owner, p_cost) => {
      if (typeof p_owner !== 'string') return shared(p_owner, 'light', { cost: p_cost })
      const { data, error } = await db.rpc('reserve_light', { p_owner, p_cost })
      must(error)
      return data
    },
    releaseLight: async (id) => must((await db.from('light_jobs').delete().eq('id', id)).error),
    failLight: async (id) => must((await db.from('light_jobs').update({ failed: true }).eq('id', id)).error),
    lightOf: async (owner, ref) => {
      if (typeof owner !== 'string') return shared(owner, 'light-check', { job_ref: ref })
      const { data, error } = await db.from('light_jobs').select('id, created_at').eq('owner', owner).eq('ref', ref).eq('failed', false).eq('cleared', false).maybeSingle()
      must(error)
      return data && { id: data.id, began: Date.parse(data.created_at) }
    },
    storeHome: async (ref, home) => {
      must((await light.upload(`${ref}/home.gz`, home, { contentType: 'application/gzip' })).error)
      const [read, put, progress] = await Promise.all([
        light.createSignedUrl(`${ref}/home.gz`, 2 * 3600),
        light.createSignedUploadUrl(`${ref}/result`),
        light.createSignedUploadUrl(`${ref}/progress`, { upsert: true }),
      ])
      must(read.error)
      must(put.error)
      must(progress.error)
      return { home: read.data!.signedUrl, result: put.data!.signedUrl, progress: progress.data!.signedUrl }
    },
    progressOf: async (ref) => {
      const { data } = await light.download(`${ref}/progress`)
      return data && data.size <= 1024 ? JSON.parse(await data.text()) : null
    },
    resultOf: async (ref) => {
      const { data, error } = await light.list(ref)
      must(error)
      const file = data?.find((f) => f.name === 'result')
      if (!file) return null
      if (String(file.metadata?.mimetype).startsWith('text/')) return 'failed'
      const link = await light.createSignedUrl(`${ref}/result`, 3600)
      must(link.error)
      return { url: link.data!.signedUrl }
    },
    removeLight,
    oldLight: async (date) => {
      const { data, error } = await db.from('light_jobs').select('ref').eq('cleared', false).lt('created_at', date.toISOString()).limit(100)
      must(error)
      return (data ?? []).map((j) => j.ref)
    },
    release: async (id) => must((await db.from('usage').delete().eq('id', id)).error),
    listFiles: async (user) => {
      const { data, error } = await bucket.list(user, { limit: 100 })
      must(error)
      return (data ?? []).map((f) => `${user}/${f.name}`)
    },
    removeFiles: async (paths) => must((await bucket.remove(paths)).error),
    removeUser: async (user) => {
      const { data, error } = await db.from('light_jobs').select('ref').eq('owner', user).eq('cleared', false)
      must(error)
      await removeLight((data ?? []).map((j) => j.ref))
      must((await db.auth.admin.deleteUser(user)).error)
    },
  }
}
