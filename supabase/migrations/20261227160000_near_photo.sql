-- Near-photo homes: the light in a home worked out on our light server. It has its own allowance and budget.
-- Both start empty, and it stays off until they are filled in.
create table public.light_limits (
  plan text primary key check (plan in ('free', 'pro')),
  period text not null check (period in ('ever', 'month')),
  homes int not null check (homes >= 0)
);
create table public.light_budget (
  only_row boolean primary key default true check (only_row),
  monthly_usd numeric(10, 2) not null check (monthly_usd >= 0)
);

-- One row per home sent. Deleting an account keeps the cost, but not who it was.
create table public.light_jobs (
  id bigint generated always as identity primary key,
  owner uuid references auth.users (id) on delete set null,
  -- Names the job's folder in the "light" bucket.
  ref uuid not null unique default gen_random_uuid(),
  -- A failed job keeps its cost, because the server ran, but does not use up the person's allowance.
  failed boolean not null default false,
  -- Its files are deleted.
  cleared boolean not null default false,
  cost_usd numeric(10, 4) not null check (cost_usd >= 0),
  created_at timestamptz not null default now()
);
create index light_jobs_owner on public.light_jobs (owner, created_at);
create index light_jobs_month on public.light_jobs (created_at);

-- Homes on their way to the light server, and results on their way back. No policies: only our server can open it.
insert into storage.buckets (id, name, public, file_size_limit) values ('light', 'light', false, 52428800);

alter table public.light_limits enable row level security;
alter table public.light_budget enable row level security;
alter table public.light_jobs enable row level security;
revoke all on public.light_limits, public.light_budget, public.light_jobs from anon, authenticated;
grant all on public.light_limits, public.light_budget, public.light_jobs to service_role;

-- Books one home before it is sent, or says why it cannot be. One at a time, like reserve_ai.
create function public.reserve_light(p_owner uuid, p_cost numeric) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_plan text := 'free';
  v_limits public.light_limits;
  v_budget numeric;
  v_job public.light_jobs;
begin
  perform pg_advisory_xact_lock(hashtext('floorimate.reserve_light'));
  if exists (select 1 from public.subscriptions s where s.owner = p_owner and s.status = 'active' and (s.renews_at is null or s.renews_at > now())) then
    v_plan := 'pro';
  end if;
  select * into v_limits from public.light_limits l where l.plan = v_plan;
  select b.monthly_usd into v_budget from public.light_budget b;
  if v_limits.plan is null or v_budget is null then return jsonb_build_object('refused', 'off'); end if;

  if (select count(*) from public.light_jobs j where j.owner = p_owner and not j.failed
      and (v_limits.period = 'ever' or j.created_at >= date_trunc('month', now(), 'UTC'))) >= v_limits.homes then
    return jsonb_build_object('refused', 'allowance');
  end if;
  -- Someone whose homes keep failing cannot use up everyone's budget.
  if (select count(*) from public.light_jobs j where j.owner = p_owner and j.failed and j.created_at >= date_trunc('month', now(), 'UTC')) >= 3 then
    return jsonb_build_object('refused', 'allowance');
  end if;
  if (select coalesce(sum(j.cost_usd), 0) from public.light_jobs j where j.created_at >= date_trunc('month', now(), 'UTC')) + p_cost > v_budget then
    return jsonb_build_object('refused', 'budget');
  end if;

  insert into public.light_jobs (owner, cost_usd) values (p_owner, p_cost) returning * into v_job;
  return jsonb_build_object('id', v_job.id, 'ref', v_job.ref);
end $$;
revoke all on function public.reserve_light(uuid, numeric) from public, anon, authenticated;
grant execute on function public.reserve_light(uuid, numeric) to service_role;
