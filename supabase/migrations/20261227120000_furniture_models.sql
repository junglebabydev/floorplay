-- Real 3D models made from furniture photos. Each costs far more than the other AI jobs, so they have their
-- own allowance and budget. Both start empty, and making models stays off until they are filled in.
create table public.model_limits (
  plan text primary key check (plan in ('free', 'pro')),
  period text not null check (period in ('ever', 'month')),
  pieces int not null check (pieces >= 0)
);
create table public.model_budget (
  only_row boolean primary key default true check (only_row),
  monthly_usd numeric(10, 2) not null check (monthly_usd >= 0)
);

-- One row per model asked for. Deleting an account keeps the cost, but not who it was.
create table public.model_jobs (
  id bigint generated always as identity primary key,
  owner uuid references auth.users (id) on delete set null,
  -- The provider's id for the job, once it has started.
  ref text unique,
  cost_usd numeric(10, 4) not null check (cost_usd >= 0),
  created_at timestamptz not null default now()
);
create index model_jobs_owner on public.model_jobs (owner, created_at);
create index model_jobs_month on public.model_jobs (created_at);

alter table public.model_limits enable row level security;
alter table public.model_budget enable row level security;
alter table public.model_jobs enable row level security;
revoke all on public.model_limits, public.model_budget, public.model_jobs from anon, authenticated;
grant all on public.model_limits, public.model_budget, public.model_jobs to service_role;

-- Books one model before it is made, or says why it cannot be. One at a time, like reserve_ai.
create function public.reserve_model(p_owner uuid, p_cost numeric) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_plan text := 'free';
  v_limits public.model_limits;
  v_budget numeric;
  v_id bigint;
begin
  perform pg_advisory_xact_lock(hashtext('floorimate.reserve_model'));
  if exists (select 1 from public.subscriptions s where s.owner = p_owner and s.status = 'active' and (s.renews_at is null or s.renews_at > now())) then
    v_plan := 'pro';
  end if;
  select * into v_limits from public.model_limits l where l.plan = v_plan;
  select b.monthly_usd into v_budget from public.model_budget b;
  if v_limits.plan is null or v_budget is null then return jsonb_build_object('refused', 'off'); end if;

  if (select count(*) from public.model_jobs j where j.owner = p_owner
      and (v_limits.period = 'ever' or j.created_at >= date_trunc('month', now(), 'UTC'))) >= v_limits.pieces then
    return jsonb_build_object('refused', 'allowance');
  end if;
  if (select coalesce(sum(j.cost_usd), 0) from public.model_jobs j where j.created_at >= date_trunc('month', now(), 'UTC')) + p_cost > v_budget then
    return jsonb_build_object('refused', 'budget');
  end if;

  insert into public.model_jobs (owner, cost_usd) values (p_owner, p_cost) returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;
revoke all on function public.reserve_model(uuid, numeric) from public, anon, authenticated;
grant execute on function public.reserve_model(uuid, numeric) to service_role;
