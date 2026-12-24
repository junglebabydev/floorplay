-- Floorimate accounts: saved homes, their files, AI usage and subscriptions.
-- Everyone can reach only their own rows. Usage, subscriptions and limits are written by the server only.

create table public.projects (
  id text not null check (length(id) between 1 and 64),
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (length(name) <= 200),
  -- The home as the app keeps it, with pictures swapped for paths in the "homes" bucket.
  home jsonb not null check (octet_length(home::text) <= 2000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner, id)
);

create table public.files (
  path text primary key,
  owner uuid not null default auth.uid(),
  project_id text not null,
  kind text not null check (kind in ('plan', 'photo', 'furniture', 'render', 'video', 'pdf')),
  size bigint not null check (size >= 0),
  created_at timestamptz not null default now(),
  foreign key (owner, project_id) references public.projects (owner, id) on delete cascade,
  check (split_part(path, '/', 1) = owner::text)
);
create index files_project on public.files (owner, project_id);

create table public.subscriptions (
  owner uuid primary key references auth.users (id) on delete cascade,
  plan text not null default 'pro' check (plan = 'pro'),
  status text not null,
  renews_at timestamptz
);

-- Deleting an account keeps the cost, so the monthly budget stays right, but not who it was.
create table public.usage (
  id bigint generated always as identity primary key,
  owner uuid references auth.users (id) on delete set null,
  job text not null check (job in ('home', 'photo', 'render')),
  model text not null,
  cost_usd numeric(10, 4) not null check (cost_usd >= 0),
  created_at timestamptz not null default now()
);
create index usage_owner on public.usage (owner, job, created_at);
create index usage_month on public.usage (created_at);

-- How many AI jobs each plan gets, and the most to spend in a calendar month (UTC).
-- Both start empty, and the AI stays off until they are filled in.
create table public.ai_limits (
  plan text primary key check (plan in ('free', 'pro')),
  period text not null check (period in ('ever', 'month')),
  home int not null check (home >= 0),
  photo int not null check (photo >= 0),
  render int not null check (render >= 0)
);
create table public.ai_budget (
  only_row boolean primary key default true check (only_row),
  monthly_usd numeric(10, 2) not null check (monthly_usd >= 0)
);

alter table public.projects enable row level security;
alter table public.files enable row level security;
alter table public.subscriptions enable row level security;
alter table public.usage enable row level security;
alter table public.ai_limits enable row level security;
alter table public.ai_budget enable row level security;

revoke all on public.projects, public.files, public.subscriptions, public.usage, public.ai_limits, public.ai_budget from anon, authenticated;
grant select, insert, update, delete on public.projects, public.files to authenticated;
grant select on public.subscriptions, public.usage to authenticated;
grant all on public.projects, public.files, public.subscriptions, public.usage, public.ai_limits, public.ai_budget to service_role;

create policy "own homes" on public.projects for all to authenticated
  using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
create policy "own files" on public.files for all to authenticated
  using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
create policy "own subscription" on public.subscriptions for select to authenticated using (owner = (select auth.uid()));
create policy "own usage" on public.usage for select to authenticated using (owner = (select auth.uid()));

-- Pictures: a private bucket with one folder per person.
insert into storage.buckets (id, name, public, file_size_limit) values ('homes', 'homes', false, 20971520);
create policy "own pictures" on storage.objects for all to authenticated
  using (bucket_id = 'homes' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'homes' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Books one AI job before it runs, or says why it cannot run. One at a time, so that parallel
-- requests cannot slip past a limit together.
create function public.reserve_ai(p_owner uuid, p_job text, p_model text, p_cost numeric) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_plan text := 'free';
  v_limits public.ai_limits;
  v_budget numeric;
  v_allowed int;
  v_used int;
  v_id bigint;
begin
  perform pg_advisory_xact_lock(hashtext('floorimate.reserve_ai'));
  if exists (select 1 from public.subscriptions s where s.owner = p_owner and s.status = 'active' and (s.renews_at is null or s.renews_at > now())) then
    v_plan := 'pro';
  end if;
  select * into v_limits from public.ai_limits l where l.plan = v_plan;
  select b.monthly_usd into v_budget from public.ai_budget b;
  if v_limits.plan is null or v_budget is null then return jsonb_build_object('refused', 'off'); end if;

  v_allowed := case p_job when 'home' then v_limits.home when 'photo' then v_limits.photo when 'render' then v_limits.render else 0 end;
  select count(*) into v_used from public.usage u
    where u.owner = p_owner and u.job = p_job
      and (v_limits.period = 'ever' or u.created_at >= date_trunc('month', now(), 'UTC'));
  if v_used >= v_allowed then return jsonb_build_object('refused', 'allowance'); end if;

  if (select coalesce(sum(u.cost_usd), 0) from public.usage u where u.created_at >= date_trunc('month', now(), 'UTC')) + p_cost > v_budget then
    return jsonb_build_object('refused', 'budget');
  end if;

  insert into public.usage (owner, job, model, cost_usd) values (p_owner, p_job, p_model, p_cost) returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;
revoke all on function public.reserve_ai(uuid, text, text, numeric) from public, anon, authenticated;
grant execute on function public.reserve_ai(uuid, text, text, numeric) to service_role;
