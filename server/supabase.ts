// Connects the handlers to Supabase, inside a Supabase Edge Function.
import { createClient } from '@supabase/supabase-js'
import { defaultAISettings, type AISettings } from '../src/ai/providers'
import type { AccountDeps } from './account'
import type { AIDeps } from './ai'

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

const must = (error: { message: string } | null) => { if (error) throw new Error(error.message) }

export function connect(): AIDeps & AccountDeps {
  const db = admin()
  const bucket = db.storage.from('homes')
  return {
    ai: ourAI(),
    userOf: async (token) => (await db.auth.getUser(token)).data.user?.id ?? null,
    reserve: async (p_owner, p_job, p_model, p_cost) => {
      const { data, error } = await db.rpc('reserve_ai', { p_owner, p_job, p_model, p_cost })
      must(error)
      return data
    },
    modelKey: Deno.env.get('OPENROUTER_API_KEY') || null,
    reserveModel: async (p_owner, p_cost) => {
      const { data, error } = await db.rpc('reserve_model', { p_owner, p_cost })
      must(error)
      return data
    },
    releaseModel: async (id) => must((await db.from('model_jobs').delete().eq('id', id)).error),
    linkModel: async (id, ref) => must((await db.from('model_jobs').update({ ref }).eq('id', id)).error),
    modelOf: async (owner, ref) => {
      const { data, error } = await db.from('model_jobs').select('id').eq('owner', owner).eq('ref', ref).maybeSingle()
      must(error)
      return data?.id ?? null
    },
    release: async (id) => must((await db.from('usage').delete().eq('id', id)).error),
    listFiles: async (user) => {
      const { data, error } = await bucket.list(user, { limit: 100 })
      must(error)
      return (data ?? []).map((f) => `${user}/${f.name}`)
    },
    removeFiles: async (paths) => must((await bucket.remove(paths)).error),
    removeUser: async (user) => must((await db.auth.admin.deleteUser(user)).error),
  }
}
