// Runs the real migrations in an in-memory Postgres, with stand-ins for the parts Supabase provides.
import { readdirSync, readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

const A = '00000000-0000-0000-0000-00000000000a', B = '00000000-0000-0000-0000-00000000000b'
let db: PGlite

beforeAll(async () => {
  db = await PGlite.create()
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema storage;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
    create table storage.objects (bucket_id text, name text, metadata jsonb);
    alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
    grant usage on schema public, auth, storage to anon, authenticated, service_role;
    grant all on storage.objects to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  `)
  const dir = new URL('../supabase/migrations/', import.meta.url)
  for (const f of readdirSync(dir).sort()) await db.exec(readFileSync(new URL(f, dir), 'utf8'))
}, 60_000)

beforeEach(async () => {
  await db.exec(`delete from public.usage; delete from public.model_jobs; delete from public.model_limits; delete from public.model_budget; delete from public.light_jobs; delete from public.light_limits; delete from public.light_budget; delete from public.ai_limits; delete from public.ai_budget; delete from storage.objects; delete from auth.users; insert into auth.users values ('${A}'), ('${B}')`)
})

/** Runs SQL the way the web app would: as this person, or as nobody. */
async function as(who: string | null, sql: string) {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role ${who ? 'authenticated' : 'anon'}; set local request.uid = '${who ?? ''}'`)
    const r = await tx.query(sql)
    return r.rows.length || r.affectedRows || 0
  })
}
const reserve = async (job = 'home', cost = 0.06, who = A) =>
  (await db.query<{ r: { id?: number; refused?: string } }>('select public.reserve_ai($1, $2, $3, $4) as r', [who, job, 'm', cost])).rows[0].r
const limits = (budget = 10) => db.exec(`insert into public.ai_limits values ('free', 'ever', 1, 3, 0), ('pro', 'month', 5, 50, 5); insert into public.ai_budget (monthly_usd) values (${budget})`)
const addHome = (who: string) => as(who, `insert into public.projects (id, name, home) values ('p1', 'Home', '{}') returning id`)

describe('Who can see what', () => {
  it('keeps homes, files and pictures to their owner', async () => {
    await addHome(A)
    await as(A, `insert into public.files (path, project_id, kind, size) values ('${A}/x', 'p1', 'plan', 1) returning path`)
    await as(A, `insert into storage.objects values ('homes', '${A}/x') returning name`)
    for (const table of ['public.projects', 'public.files', 'storage.objects']) {
      expect(await as(A, `select * from ${table}`)).toBe(1)
      expect(await as(B, `select * from ${table}`)).toBe(0)
      expect(await as(B, `delete from ${table} returning *`)).toBe(0)
    }
    await expect(as(null, 'select * from public.projects')).rejects.toThrow(/permission denied/)
    await expect(as(B, `insert into public.projects (id, owner, name, home) values ('p2', '${A}', 'x', '{}')`)).rejects.toThrow(/row-level security/)
    await expect(as(B, `insert into storage.objects values ('homes', '${A}/y')`)).rejects.toThrow(/row-level security/)
  })

  it('lets nobody give themselves Pro, more allowance or free AI', async () => {
    await expect(as(A, `insert into public.subscriptions (owner, status) values ('${A}', 'active')`)).rejects.toThrow(/permission denied/)
    await expect(as(A, 'delete from public.usage')).rejects.toThrow(/permission denied/)
    await expect(as(A, 'select * from public.ai_limits')).rejects.toThrow(/permission denied/)
    await expect(as(A, `select public.reserve_ai('${A}', 'home', 'm', 0)`)).rejects.toThrow(/permission denied/)
  })

  it('removes homes and files with the account, and keeps only the cost of its AI use', async () => {
    await limits()
    await addHome(A)
    await as(A, `insert into public.files (path, project_id, kind, size) values ('${A}/x', 'p1', 'plan', 1) returning path`)
    await reserve()
    await db.exec(`delete from auth.users where id = '${A}'`)
    expect((await db.query('select * from public.projects')).rows).toHaveLength(0)
    expect((await db.query('select * from public.files')).rows).toHaveLength(0)
    expect((await db.query('select owner from public.usage')).rows).toEqual([{ owner: null }])
  })
})

describe('Storage limits', () => {
  const picture = (who: string, name: string, mb: number) => as(who, `insert into storage.objects values ('homes', '${who}/${name}', '{"size": ${mb * 1048576}}') returning name`)
  it('stops new pictures at 100 MB, for that person only, and lets them make room', async () => {
    expect(await picture(A, 'a', 60)).toBe(1)
    expect(await picture(A, 'b', 40)).toBe(1)
    await expect(picture(A, 'c', 1)).rejects.toThrow(/row-level security/)
    expect(await picture(B, 'a', 1)).toBe(1)
    expect(await as(A, `delete from storage.objects where name = '${A}/b' returning name`)).toBe(1)
    expect(await picture(A, 'c', 1)).toBe(1)
  })

  it('stops at 30 homes, but still saves changes to the ones there', async () => {
    const save = (id: string) => as(A, `insert into public.projects (id, name, home) values ('${id}', 'Home', '{}') on conflict (owner, id) do update set name = 'Changed' returning id`)
    for (let i = 0; i < 30; i++) await save(`h${i}`)
    await expect(save('h30')).rejects.toThrow(/up to 30 homes/)
    expect(await save('h3')).toBe(1)
    expect(await addHome(B)).toBe(1)
  })
})

describe('AI limits', () => {
  it('is off until limits and a budget are set', async () => {
    expect(await reserve()).toEqual({ refused: 'off' })
    await db.exec(`insert into public.ai_limits values ('free', 'ever', 1, 1, 1)`)
    expect(await reserve()).toEqual({ refused: 'off' })
  })

  it('stops at the free allowance, for that person and that job only', async () => {
    await limits()
    expect((await reserve()).id).toBeGreaterThan(0)
    expect(await reserve()).toEqual({ refused: 'allowance', limit: 1 })
    expect((await reserve('photo')).id).toBeGreaterThan(0)
    expect(await reserve('render')).toEqual({ refused: 'allowance', limit: 0 })
    expect((await reserve('home', 0.06, B)).id).toBeGreaterThan(0)
  })

  it('gives more to an active subscriber, counted by month', async () => {
    await limits()
    await db.exec(`insert into public.subscriptions (owner, status) values ('${A}', 'active')`)
    await db.exec(`insert into public.usage (owner, job, model, cost_usd, created_at) select '${A}', 'home', 'm', 0, now() - interval '40 days' from generate_series(1, 5)`)
    expect((await reserve()).id).toBeGreaterThan(0)
    await db.exec(`update public.subscriptions set renews_at = now() - interval '1 day'`)
    expect(await reserve()).toEqual({ refused: 'allowance', limit: 1 })
  })

  it('stops everyone at the monthly budget', async () => {
    await limits(0.1)
    expect((await reserve()).id).toBeGreaterThan(0)
    expect(await reserve('home', 0.06, B)).toEqual({ refused: 'budget' })
    await db.exec(`update public.usage set created_at = now() - interval '40 days'`)
    expect((await reserve('home', 0.06, B)).id).toBeGreaterThan(0)
  })
})

describe('Furniture model limits', () => {
  const book = async (who = A) => (await db.query<{ r: { id?: number; refused?: string } }>('select public.reserve_model($1, 1.4) as r', [who])).rows[0].r

  it('is off until its own limits are set, then stops at the allowance and at the budget', async () => {
    await limits()
    expect(await book()).toEqual({ refused: 'off' })
    await db.exec(`insert into public.model_limits values ('free', 'ever', 2); insert into public.model_budget (monthly_usd) values (4)`)
    expect((await book()).id).toBeTypeOf('number')
    expect((await book()).id).toBeTypeOf('number')
    expect(await book()).toEqual({ refused: 'allowance' })
    expect(await book(B)).toEqual({ refused: 'budget' })
  })

  it('cannot be reached from the app, and does not use up the other AI', async () => {
    await expect(as(A, `select public.reserve_model('${A}', 0)`)).rejects.toThrow(/permission denied/)
    await expect(as(A, 'select * from public.model_jobs')).rejects.toThrow(/permission denied/)
    await limits(0.06)
    await db.exec(`insert into public.model_limits values ('free', 'ever', 1); insert into public.model_budget (monthly_usd) values (9)`)
    await book()
    expect((await reserve()).id).toBeTypeOf('number')
  })
})

describe('Near-photo limits', () => {
  const book = async (who = A) => (await db.query<{ r: { id?: number; refused?: string } }>('select public.reserve_light($1, 0.15) as r', [who])).rows[0].r

  it('is off until its own limits are set, then stops at the allowance and at the budget', async () => {
    expect(await book()).toEqual({ refused: 'off' })
    await db.exec(`insert into public.light_limits values ('free', 'month', 2); insert into public.light_budget (monthly_usd) values (0.4)`)
    expect((await book()).id).toBeTypeOf('number')
    expect((await book()).id).toBeTypeOf('number')
    expect(await book()).toEqual({ refused: 'allowance' })
    expect(await book(B)).toEqual({ refused: 'budget' })
  })

  it('never books more than the budget, however many people ask at once', async () => {
    await db.exec(`insert into public.light_limits values ('free', 'ever', 100); insert into public.light_budget (monthly_usd) values (1)`)
    const got = await Promise.all(Array.from({ length: 20 }, (_, i) => book(i % 2 ? A : B)))
    expect(got.filter((r) => r.id)).toHaveLength(6) // 6 x $0.15 is under $1, and 7 is over
    expect(got.filter((r) => r.refused === 'budget')).toHaveLength(14)
    await db.exec('update public.light_budget set monthly_usd = 0')
    expect(await book()).toEqual({ refused: 'budget' })
  })

  it('keeps the cost of failed homes but not the allowance, up to three a month', async () => {
    await db.exec(`insert into public.light_limits values ('free', 'ever', 1); insert into public.light_budget (monthly_usd) values (10)`)
    for (let i = 0; i < 3; i++) await db.query('update public.light_jobs set failed = true where id = $1', [(await book()).id])
    expect(await book()).toEqual({ refused: 'allowance' })
    expect((await db.query<{ s: string }>('select sum(cost_usd) as s from public.light_jobs')).rows[0].s).toBe('0.4500')
  })

  it('cannot be reached from the app', async () => {
    await expect(as(A, `select public.reserve_light('${A}', 0)`)).rejects.toThrow(/permission denied/)
    await expect(as(A, 'select * from public.light_jobs')).rejects.toThrow(/permission denied/)
  })
})
