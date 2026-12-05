begin;

create schema haven_social;
revoke all on schema haven_social from public, anon, authenticated;

create table haven_social.names (
  name text primary key check (name ~ '^[a-z0-9._]{5,20}$'),
  account uuid not null references auth.users(id) on delete cascade,
  claimed_at timestamptz not null default now(),
  release_at timestamptz
);
create unique index social_current_name on haven_social.names(account) where release_at is null;
create index social_name_account on haven_social.names(account);

create table haven_social.connections (
  low uuid not null references auth.users(id) on delete cascade,
  high uuid not null references auth.users(id) on delete cascade,
  sender uuid not null,
  accepted boolean not null default false,
  primary key (low, high),
  check (low < high and sender in (low, high))
);
create index social_connection_high on haven_social.connections(high);

create table haven_social.blocks (
  blocker uuid not null references auth.users(id) on delete cascade,
  blocked uuid not null references auth.users(id) on delete cascade,
  primary key (blocker, blocked),
  check (blocker <> blocked)
);
create index social_block_target on haven_social.blocks(blocked);

create table haven_social.discovery_limit (
  account uuid primary key references auth.users(id) on delete cascade,
  started timestamptz not null,
  attempts integer not null
);

alter table haven_social.names enable row level security;
alter table haven_social.connections enable row level security;
alter table haven_social.blocks enable row level security;
alter table haven_social.discovery_limit enable row level security;

create function public.haven_username(p_name text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  old haven_social.names%rowtype;
  wanted text := pg_catalog.lower(pg_catalog.btrim(p_name) collate "C");
begin
  if me is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true' then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_name is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('social-user:' || me, 0));
  end if;
  select * into old from haven_social.names where account = me and release_at is null;
  if wanted is distinct from old.name and p_name is not null then
    if wanted !~ '^[a-z0-9._]{5,20}$' or wanted !~ '[a-z0-9]'
       or wanted in ('admin', 'administrator', 'support', 'moderator', 'system', 'haven', 'havenapp', 'haven.support', 'official', 'helpdesk') then
      return jsonb_build_object('error', 'invalid');
    end if;
    if old.claimed_at + interval '30 days' > now() then
      return jsonb_build_object('error', 'cooldown');
    end if;
    begin
      delete from haven_social.names where name = wanted and release_at <= now();
      delete from haven_social.names where account = me and release_at <= now();
      update haven_social.names set release_at = now() + interval '30 days'
        where account = me and release_at is null;
      insert into haven_social.names(name, account) values (wanted, me) returning * into old;
    exception when unique_violation then
      return jsonb_build_object('error', 'taken');
    end;
  end if;
  return jsonb_build_object('name', old.name, 'changeAfter', old.claimed_at + interval '30 days');
end;
$$;

create function public.haven_friends(p_action text, p_name text default null, p_target uuid default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  wanted text := pg_catalog.lower(pg_catalog.btrim(p_name) collate "C");
  target uuid := p_target;
  lo uuid;
  hi uuid;
  attempts integer;
  result jsonb;
begin
  if me is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true' then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_action = 'list' then
    select coalesce(jsonb_agg(jsonb_build_object('id', people.id, 'name', n.name, 'status', people.status) order by n.name), '[]'::jsonb)
    into result
    from (
      select case when c.low = me then c.high else c.low end as id,
        case when c.accepted then 'friend' when c.sender = me then 'sent' else 'received' end as status
      from haven_social.connections c where me in (c.low, c.high)
      union all
      select b.blocked, 'blocked' from haven_social.blocks b where b.blocker = me
    ) people join haven_social.names n on n.account = people.id and n.release_at is null;
    return result;
  end if;
  if p_action in ('lookup', 'send') then
    if not exists (select 1 from haven_social.names where account = me and release_at is null) then
      return jsonb_build_object('error', 'needName');
    end if;
    if wanted is null or wanted !~ '^[a-z0-9._]{5,20}$' then
      return jsonb_build_object('error', 'invalid');
    end if;
    insert into haven_social.discovery_limit as d values (me, now(), 1)
    on conflict (account) do update set
      started = case when d.started <= now() - interval '1 minute' then now() else d.started end,
      attempts = case when d.started <= now() - interval '1 minute' then 1 else least(31, d.attempts + 1) end
    returning d.attempts into attempts;
    select n.account into target from haven_social.names n where n.name = wanted and n.release_at is null;
    if attempts > 30 then return jsonb_build_object('error', 'rate'); end if;
  end if;
  if target is null or target = me then return jsonb_build_object('error', 'unavailable'); end if;
  lo := least(me, target);
  hi := greatest(me, target);
  if p_action <> 'lookup' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('social-pair:' || lo || ':' || hi, 0));
  end if;
  if p_action in ('lookup', 'send') then
    if not exists (select 1 from haven_social.names where account = target and name = wanted and release_at is null)
       or exists (select 1 from haven_social.blocks where (blocker, blocked) in ((me, target), (target, me))) then
      return jsonb_build_object('error', 'unavailable');
    end if;
    if p_action = 'lookup' then
      select to_jsonb(case when accepted then 'friend' when sender = me then 'sent' else 'received' end)
        into result from (
          select accepted, sender from haven_social.connections where low = lo and high = hi
        ) connection;
      return jsonb_build_object('name', wanted, 'status', result);
    end if;
    insert into haven_social.connections(low, high, sender) values (lo, hi, me) on conflict do nothing;
  elsif p_action = 'accept' then
    update haven_social.connections set accepted = true where low = lo and high = hi and sender = target;
  elsif p_action = 'remove' then
    delete from haven_social.connections where low = lo and high = hi;
  elsif p_action = 'block' then
    if not exists (select 1 from haven_social.connections where low = lo and high = hi) then
      return jsonb_build_object('error', 'unavailable');
    end if;
    insert into haven_social.blocks values (me, target) on conflict do nothing;
    delete from haven_social.connections where low = lo and high = hi;
  elsif p_action = 'unblock' then
    delete from haven_social.blocks where blocker = me and blocked = target;
  else
    return jsonb_build_object('error', 'invalid');
  end if;
  return '{}'::jsonb;
end;
$$;

revoke all on function public.haven_username(text), public.haven_friends(text, text, uuid) from public, anon, authenticated;
grant execute on function public.haven_username(text), public.haven_friends(text, text, uuid) to authenticated;

commit;
