-- Ready for everyone: a cap on what one account can store, and a refusal that says what the limit was.

-- Bytes of pictures this person has stored. Only ever answers about the person asking.
create function public.my_storage_bytes() returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum((o.metadata ->> 'size')::bigint), 0)::bigint from storage.objects o
    where o.bucket_id = 'homes' and (storage.foldername(o.name))[1] = (select auth.uid())::text
$$;
revoke all on function public.my_storage_bytes() from public, anon;
grant execute on function public.my_storage_bytes() to authenticated;

-- Added to the "own pictures" rule: no new pictures at 100 MB. Reading and deleting still work.
create policy "room for pictures" on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'homes' or (select public.my_storage_bytes()) < 104857600);

create function public.limit_homes() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- Saving a home again also comes through here, and must keep working at the limit.
  if not exists (select 1 from public.projects p where p.owner = new.owner and p.id = new.id)
    and (select count(*) from public.projects p where p.owner = new.owner) >= 30 then
    raise exception 'Your account is full: it holds up to 30 homes. Delete one to make room.';
  end if;
  return new;
end $$;
create trigger limit_homes before insert on public.projects for each row execute function public.limit_homes();

-- The same as before, but an "allowance" refusal now carries the limit, so the app can say what ran out.
create or replace function public.reserve_ai(p_owner uuid, p_job text, p_model text, p_cost numeric) returns jsonb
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
  if v_used >= v_allowed then return jsonb_build_object('refused', 'allowance', 'limit', v_allowed); end if;

  if (select coalesce(sum(u.cost_usd), 0) from public.usage u where u.created_at >= date_trunc('month', now(), 'UTC')) + p_cost > v_budget then
    return jsonb_build_object('refused', 'budget');
  end if;

  insert into public.usage (owner, job, model, cost_usd) values (p_owner, p_job, p_model, p_cost) returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;
