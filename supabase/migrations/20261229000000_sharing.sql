-- A home is always identified by both owner and id.
alter table public.projects add column revision bigint not null default 0;
alter table public.files drop constraint files_kind_check,
  add check (kind in ('plan','photo','furniture','render','video','pdf','light'));
create unique index one_light on public.files(owner, project_id) where kind = 'light';

create table public.designers (
  owner uuid not null default auth.uid(),
  project_id text not null,
  email text not null check (email = lower(trim(email)) and length(email) between 3 and 320 and position('@' in email) > 1),
  can_spend boolean not null default false,
  primary key (owner, project_id, email),
  foreign key (owner, project_id) references public.projects on delete cascade
);
create index designer_email on public.designers(email);
create table public.view_links (
  owner uuid not null default auth.uid(),
  project_id text not null,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  primary key (owner, project_id),
  foreign key (owner, project_id) references public.projects on delete cascade
);
create table public.edit_locks (
  owner uuid not null,
  project_id text not null,
  editor uuid not null references auth.users on delete cascade,
  email text not null,
  tab uuid not null,
  expires_at timestamptz not null,
  primary key (owner, project_id),
  foreign key (owner, project_id) references public.projects on delete cascade
);
alter table public.designers enable row level security;
alter table public.view_links enable row level security;
alter table public.edit_locks enable row level security;
revoke all on public.designers, public.view_links, public.edit_locks from public, anon, authenticated;
grant select, insert, delete on public.designers, public.view_links to authenticated;
grant update(can_spend) on public.designers to authenticated;
grant update on public.view_links to authenticated;
grant select(owner, project_id, editor, email, expires_at) on public.edit_locks to authenticated;

create function public.my_email() returns text language sql stable security definer set search_path = '' as $$
  select lower(email) from auth.users where id = auth.uid() and email_confirmed_at is not null
$$;
create policy "manage designers" on public.designers for all to authenticated using (owner = auth.uid());
create policy "my invitation" on public.designers for select to authenticated using (email = public.my_email());
create policy "manage links" on public.view_links for all to authenticated using (owner = auth.uid());

create function public.can_read_home(o uuid, p text) returns boolean language sql stable security definer set search_path = '' as $$
  select o = auth.uid() or exists (select from public.designers where owner = o and project_id = p and email = public.my_email())
$$;
create policy "see editor" on public.edit_locks for select to authenticated using (public.can_read_home(owner, project_id));
create policy "shared homes" on public.projects for select to authenticated using (public.can_read_home(owner, id));
create policy "edit shared homes" on public.projects for update to authenticated using (public.can_read_home(owner, id));

-- Serialize invitations and saves with changes of editor.
create function public.change_designers() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    perform 1 from public.projects where owner = old.owner and id = old.project_id for update;
    delete from public.edit_locks where owner = old.owner and project_id = old.project_id
      and (email = old.email or not exists (select from public.designers where owner = old.owner and project_id = old.project_id));
  else
    perform 1 from public.projects where owner = new.owner and id = new.project_id for update;
    if (select count(*) from public.designers where owner = new.owner and project_id = new.project_id) > 5 then
      raise exception 'A home can have up to 5 co-designers.';
    end if;
  end if;
  return null;
end $$;
create trigger change_designers after insert or delete on public.designers for each row execute function public.change_designers();

create function public.edit_home(o uuid, p text, t uuid, release_lock boolean default false) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.projects where owner = o and id = p and public.can_read_home(o,p) for update;
  if not found or not public.can_read_home(o,p) then return false; end if;
  if release_lock then
    delete from public.edit_locks where owner = o and project_id = p and editor = auth.uid() and tab = t;
  else
    insert into public.edit_locks as l
      values (o,p,auth.uid(),public.my_email(),t,clock_timestamp() + interval '60 seconds')
      on conflict (owner,project_id) do update set editor = excluded.editor, email = excluded.email,
        tab = t, expires_at = excluded.expires_at
      where l.expires_at <= clock_timestamp() or (l.editor = auth.uid() and l.tab = t);
  end if;
  return found;
end $$;

-- The tab secret is never in a readable column. Storage may omit request headers.
create function public.can_edit_home(o uuid, p text, storage_write boolean default false) returns boolean language sql security definer set search_path = '' as $$
  select case when exists (select from public.designers where owner = o and project_id = p)
    then public.can_read_home(o,p) and exists (
      select from public.edit_locks where owner = o and project_id = p and editor = auth.uid()
        and expires_at > clock_timestamp()
        and (storage_write or tab::text = (nullif(current_setting('request.headers',true),'')::jsonb ->> 'x-edit-tab')))
    else o = auth.uid() end
$$;

create function public.check_save() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (old.owner,old.id) <> (new.owner,new.id) or public.can_edit_home(old.owner,old.id) is not true then
    raise exception 'Cannot edit this home.';
  end if;
  if exists (select from public.designers where owner = old.owner and project_id = old.id)
    and (new.revision <> old.revision + 1 or new.home->>'id' is distinct from old.id) then
    raise exception 'Reload the latest home before saving.';
  end if;
  new.revision := old.revision + 1;
  return new;
end $$;
create trigger check_save before update on public.projects for each row execute function public.check_save();

create or replace function public.limit_homes() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.owner <> auth.uid() then return new; end if;
  perform pg_advisory_xact_lock(hashtext(new.owner::text));
  if not exists (select from public.projects where owner = new.owner and id = new.id)
    and (select count(*) from public.projects where owner = new.owner) >= 30 then
    raise exception 'Your account is full: it holds up to 30 homes. Delete one to make room.';
  end if;
  return new;
end $$;

-- Only the LAST separator ends the id. File suffixes never contain underscores.
create function public.file_home(path text) returns text language sql immutable set search_path = '' as $$
  select substring(path from '^[^/]+/([^/]+)__[^/_]+$')
$$;
drop policy "own files" on public.files;
create policy "read files" on public.files for select to authenticated using (public.can_read_home(owner, project_id));
create policy "edit files" on public.files for all to authenticated
  using (public.can_edit_home(owner,project_id))
  with check (public.can_edit_home(owner,project_id) and
    (public.file_home(path) = project_id or (owner = auth.uid() and position('__' in path) = 0)));

create function public.picture_access(path text, writing boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  folder text := split_part(path,'/',1);
  p text := public.file_home(path);
  o uuid;
begin
  if path !~ '^[^/]+/[^/]+$' then return false; end if;
  if p is null then return folder = auth.uid()::text and position('__' in path) = 0; end if;
  if folder !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return false; end if;
  o := folder::uuid;
  if writing then return public.can_edit_home(o,p,true); end if;
  return public.can_read_home(o,p);
end $$;
drop policy "own pictures" on storage.objects;
drop policy "room for pictures" on storage.objects;
create policy "read pictures" on storage.objects for select to authenticated
  using (bucket_id = 'homes' and public.picture_access(name,false));
create policy "edit pictures" on storage.objects for all to authenticated
  using (bucket_id = 'homes' and public.picture_access(name,true))
  with check (bucket_id = 'homes' and public.picture_access(name,true));

create policy "owner removes pictures" on storage.objects for delete to authenticated
  using (bucket_id = 'homes' and split_part(name,'/',1) = auth.uid()::text);
create policy "owner removes files" on public.files for delete to authenticated using (owner = auth.uid());

-- Storage can insert the row before it knows the size. Check existing usage only.
create function public.folder_bytes(path text) returns bigint language sql stable security definer set search_path = '' as $$
  select case when public.picture_access(path,false) then
    (select coalesce(sum((metadata->>'size')::bigint),0)::bigint from storage.objects
      where bucket_id = 'homes' and split_part(name,'/',1) = split_part(path,'/',1))
  end
$$;
revoke execute on function public.folder_bytes(text) from public, anon;
grant execute on function public.folder_bytes(text) to authenticated;
create policy "room for pictures" on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'homes' or public.folder_bytes(name) < 104857600);

revoke execute on function public.my_email(), public.can_read_home(uuid,text), public.can_edit_home(uuid,text,boolean),
  public.picture_access(text,boolean), public.file_home(text), public.edit_home(uuid,text,uuid,boolean) from public, anon;
grant execute on function public.my_email(), public.can_read_home(uuid,text), public.can_edit_home(uuid,text,boolean),
  public.picture_access(text,boolean), public.file_home(text), public.edit_home(uuid,text,uuid,boolean) to authenticated;

-- Only the Edge Function supplies the authenticated caller and the price. Check and book
-- in one transaction. A job reference from another home is useless, even with the same owner.
alter table public.model_jobs add column project_id text;
alter table public.light_jobs add column project_id text;
create function public.shared_job(caller uuid, o uuid, p text, job text, cost numeric default null,
  model text default null, job_ref text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare booking jsonb;
begin
  perform 1 from public.designers d join auth.users u on lower(u.email) = d.email
    where d.owner = o and d.project_id = p and d.can_spend and u.id = caller
      and u.email_confirmed_at is not null for share of d;
  if not found then return jsonb_build_object('refused','permission'); end if;
  case job
    when 'model-check' then
      select jsonb_build_object('id',id) into booking from public.model_jobs
        where owner = o and project_id = p and ref = job_ref;
    when 'light-check' then
      select jsonb_build_object('id',id,'began',extract(epoch from created_at)*1000) into booking from public.light_jobs
        where owner = o and project_id = p and ref = job_ref::uuid and not failed and not cleared;
    when 'model' then
      booking := public.reserve_model(o,cost);
      update public.model_jobs set project_id = p where id = (booking->>'id')::bigint;
    when 'light' then
      booking := public.reserve_light(o,cost);
      update public.light_jobs set project_id = p where id = (booking->>'id')::bigint;
    else booking := public.reserve_ai(o,job,model,cost);
  end case;
  return booking;
end $$;
revoke execute on function public.shared_job(uuid,uuid,text,text,numeric,text,text) from public, anon, authenticated;
grant execute on function public.shared_job(uuid,uuid,text,text,numeric,text,text) to service_role;

-- Forget the association, but keep the booked cost.
alter table public.model_jobs add foreign key (owner,project_id) references public.projects on delete set null (project_id);
alter table public.light_jobs add foreign key (owner,project_id) references public.projects on delete set null (project_id);

create function public.view_home(digest text) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('owner',l.owner,'id',l.project_id,'home',p.home,'files',
    coalesce((select jsonb_agg(jsonb_build_object('path',path,'kind',kind)) from public.files
      where owner = l.owner and project_id = l.project_id and kind in ('furniture','light')), '[]'))
  from public.view_links l join public.projects p on p.owner = l.owner and p.id = l.project_id
  where l.token_hash = digest
$$;
revoke execute on function public.view_home(text) from public, anon, authenticated;
grant execute on function public.view_home(text) to service_role;

-- Removing an account also removes invitations to its confirmed address.
create function public.forget_designer() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.email_confirmed_at is not null then delete from public.designers where email = lower(old.email); end if;
  return old;
end $$;
create trigger forget_designer before delete on auth.users for each row execute function public.forget_designer();
revoke execute on function public.forget_designer(), public.check_save(), public.change_designers(),
  public.limit_homes() from public, anon, authenticated;
