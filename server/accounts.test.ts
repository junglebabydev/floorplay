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
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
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
async function as(who: string | null, sql: string, tab = '') {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role ${who ? 'authenticated' : 'anon'}; set local request.uid = '${who ?? ''}'; set local request.headers = '{"x-edit-tab":"${tab}"}'`)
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

describe('Sharing', () => {
  const C = '00000000-0000-0000-0000-00000000000c'
  const invite = (id = 'p1') => as(A, `insert into designers(project_id,email) values ('${id}','b@test.com')`)
  const drop = () => as(A, 'delete from designers')
  const lock = (user = B, tab = B, release = false) =>
    as(user, `select 1 where edit_home('${A}','p1','${tab}',${release})`)
  const save = `update projects set home = '{"id":"p1"}', revision = 1 where owner = '${A}' and id = 'p1' returning id`
  beforeEach(async () => {
    await db.exec(`update auth.users set email = case when id = '${A}' then 'a@test.com' else 'B@test.com' end, email_confirmed_at = now();
      insert into auth.users values ('${C}','c@test.com',now())`)
    await addHome(A)
    await invite()
  })

  it('uses confirmed email only and keeps management with the owner', async () => {
    for (const table of ['designers', 'edit_locks', 'view_links']) {
      await expect(as(null, `select owner from ${table}`)).rejects.toThrow(/permission denied/)
    }
    expect(await as(C, 'select * from projects')).toBe(0)
    expect(await lock(C)).toBe(0)
    expect(await as(B, 'select * from projects')).toBe(1)
    expect(await as(B, 'delete from projects returning id')).toBe(0)
    expect(await as(B, 'update designers set can_spend = true returning owner')).toBe(0)
    await expect(as(B, `insert into designers values ('${A}','p1','c@test.com')`)).rejects.toThrow()
    await expect(as(B, `insert into view_links values ('${A}','p1',repeat('a',64))`)).rejects.toThrow()
    await db.exec(`update auth.users set email_confirmed_at = null where id = '${B}'`)
    expect(await as(B, 'select * from projects')).toBe(0)
    expect(await lock()).toBe(0)
    await as(A, "insert into designers(project_id,email) select 'p1',i||'@x.com' from generate_series(1,4) i")
    await expect(as(A, "insert into designers(project_id,email) values ('p1','six@x.com')")).rejects.toThrow(/5 co-designers/)
  })

  it('requires the right tab and next revision, supports renewal, release, expiry and removal', async () => {
    await expect(as(B, save)).rejects.toThrow()
    expect(await lock()).toBe(1)
    expect(await lock()).toBe(1)
    expect(await lock(B,C)).toBe(0)
    await expect(as(A, `insert into projects(id,name,home) values ('p1','x','{}')
      on conflict(owner,id) do update set home = excluded.home`, A)).rejects.toThrow(/Cannot edit/)
    expect(await lock(A,A)).toBe(0)
    expect(await lock(B,C,true)).toBe(0)
    await expect(as(A, 'select tab from edit_locks')).rejects.toThrow()
    await expect(as(A, save, B)).rejects.toThrow()
    await expect(as(B, save, C)).rejects.toThrow()
    await expect(as(B, "update projects set id = 'new'", B)).rejects.toThrow()
    await expect(as(B, `update projects set owner = '${B}'`, B)).rejects.toThrow()
    await expect(as(B, save.replace('p1','evil'), B)).rejects.toThrow()
    expect(await as(B, save, B)).toBe(1)
    await expect(as(B, save, B)).rejects.toThrow(/Reload/)
    expect(await lock(B,B,true)).toBe(1)
    expect(await lock(A,A)).toBe(1)
    await db.exec('update edit_locks set expires_at = now()')
    expect(await lock()).toBe(1)
    await drop()
    expect(await as(B, save, B)).toBe(0)
    expect(await lock()).toBe(0)
    expect(await as(A, "update projects set name = 'Mine' returning id")).toBe(1)
  })

  it('matches exact file ids with embedded separators, applies the owner cap and revokes immediately', async () => {
    const ids = ['p1', 'p11', 'p1__x', 'p1__x__z']
    const path = (id: string) => `${A}/${id}__furniture-abc`
    const picture = (id: string, size = 1) => `insert into storage.objects values ('homes','${path(id)}','{"size":${size}}') returning name`
    const file = (id: string) => `insert into files(path,owner,project_id,kind,size) values ('${path(id)}','${A}','${id}','furniture',1) returning path`
    await drop()
    for (const id of ids) {
      if (id !== 'p1') await as(A, `insert into projects(id,name,home) values ('${id}','x','{}')`)
      await as(A, picture(id))
      await as(A, file(id))
    }
    await invite('p1__x')
    expect(await as(B, 'select * from files')).toBe(1)
    expect(await as(B, 'select * from storage.objects')).toBe(1)
    expect(await as(C, 'select * from storage.objects')).toBe(0)
    await expect(as(C, picture('p1__x'), B)).rejects.toThrow(/row-level/)
    expect(await as(B, 'delete from storage.objects returning name')).toBe(0)
    await expect(as(B, picture('p1__x'))).rejects.toThrow()
    await as(B, `select edit_home('${A}','p1__x','${B}')`)
    for (const id of ['p1','p11','p1__x__z']) await expect(as(B, picture(id), B)).rejects.toThrow()
    await expect(as(B, file('p1__x').replace(path('p1__x'),path('p1')+'x'), B)).rejects.toThrow()
    expect(await as(B, 'delete from files returning path', C)).toBe(0)
    expect(await as(B, 'delete from files returning path', B)).toBe(1)
    expect(await as(B, 'delete from storage.objects returning name')).toBe(1)
    expect(await as(B, file('p1__x'), B)).toBe(1)
    await as(A, `insert into storage.objects values ('homes','${A}/other','{"size":104857596}')`)
    expect(await as(C, `select 1 where folder_bytes('${path('p1__x')}') is null`)).toBe(1)
    expect(await as(B, picture('p1__x').replace('{"size":1}', '{}'))).toBe(1)
    expect(await as(B, `update storage.objects set metadata = '{"size":1}' returning name`, C)).toBe(1)
    await expect(as(B, picture('p1__x'))).rejects.toThrow(/row-level/)
    expect(await as(A, `delete from files where project_id='p1__x' returning path`)).toBe(1)
    expect(await as(A, `delete from storage.objects where name='${path('p1__x')}' returning name`)).toBe(1)
    await drop()
    expect(await as(B, 'select * from storage.objects')).toBe(0)
    expect(await as(B, 'delete from files returning path', B)).toBe(0)
    await expect(as(B, picture('p1__x'), B)).rejects.toThrow(/row-level/)
  })

  it('cleans up the right rows when either account is deleted', async () => {
    await lock()
    await as(A, "insert into view_links(project_id,token_hash) values ('p1',repeat('a',64))")
    await db.exec(`delete from auth.users where id = '${B}'`)
    expect(await as(A, 'select * from designers')).toBe(0)
    expect(await as(A, 'select editor from edit_locks')).toBe(0)
    expect(await as(A, 'select * from projects')).toBe(1)
    expect(await as(A, 'select * from view_links')).toBe(1)
    await db.exec(`delete from auth.users where id = '${A}'`)
    expect((await db.query('select * from view_links')).rows).toHaveLength(0)
  })

  it('only resolves live links for the server and replaces the previous token', async () => {
    const lookup = (hash: string) => `select 1 where view_home(repeat('${hash}',64)) is not null`
    await as(A, "insert into view_links(project_id,token_hash) values ('p1',repeat('a',64))")
    await expect(as(B, lookup('a'))).rejects.toThrow(/permission denied/)
    await expect(as(null, lookup('a'))).rejects.toThrow(/permission denied/)
    expect((await db.query(lookup('a'))).rows).toHaveLength(1)
    await as(A, "update view_links set token_hash = repeat('b',64)")
    expect((await db.query(lookup('a'))).rows).toHaveLength(0)
    await as(A, 'delete from view_links')
    expect((await db.query(lookup('b'))).rows).toHaveLength(0)
  })

  it('books only against the owner and checks each result against the home and current permission', async () => {
    await limits()
    await db.exec(`insert into model_limits values ('free','ever',2); insert into model_budget(monthly_usd) values (10);
      insert into light_limits values ('free','ever',2); insert into light_budget(monthly_usd) values (10)`)
    const job = async (kind: string, ref = '', caller = B, id = 'p1') =>
      (await db.query<{ r: { refused?: string; id?: number; ref?: string } }>(
        'select shared_job($1,$2,$3,$4,0.1,\'m\',$5) r', [caller,A,id,kind,ref])).rows[0].r
    const denied = { refused: 'permission' }
    await expect(as(B, `select shared_job('${B}','${A}','p1','home',0,'m')`)).rejects.toThrow(/permission denied/)
    for (const kind of ['home','model','light']) expect(await job(kind)).toEqual(denied)
    await as(A, 'update designers set can_spend = true')
    expect(await job('home','',C)).toEqual(denied)
    expect((await job('home')).id).toBeTruthy()
    const model = await job('model'), light = await job('light')
    await db.exec("update model_jobs set ref = 'm1'")
    for (const table of ['usage','model_jobs','light_jobs']) expect((await db.query('select owner from '+table)).rows).toEqual([{ owner: A }])
    expect((await job('model-check','m1')).id).toBe(model.id)
    expect((await job('light-check',light.ref)).id).toBe(light.id)
    await as(A, "insert into projects(id,name,home) values ('p2','x','{}')")
    await invite('p2')
    await as(A, 'update designers set can_spend = true')
    expect(await job('light-check',light.ref,B,'p2')).toBeNull()
    await as(A, 'update designers set can_spend = false')
    expect(await job('light-check',light.ref)).toEqual(denied)
    await drop()
    expect(await job('model-check','m1')).toEqual(denied)
    expect(await job('home')).toEqual(denied)
  })
})
