-- Keep the preference independent from GPA sharing and all profile writes.
create table haven_league_private.league_opt_out (
  account uuid primary key references auth.users(id) on delete cascade
);
alter table haven_league_private.league_opt_out enable row level security;
revoke all on haven_league_private.league_opt_out from public, anon, authenticated;

-- This projection is the common source of all ranking variants, including
-- legacy clients. A single requested handle still opens the friend profile.
alter function haven_league_private.haven_friend_cards(text) rename to friend_cards_unfiltered;
revoke all on function haven_league_private.friend_cards_unfiltered(text) from public, anon, authenticated;

create function haven_league_private.haven_friend_cards(p_handle text default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(card order by position), '[]'::jsonb)
  from jsonb_array_elements(haven_league_private.friend_cards_unfiltered(p_handle))
    with ordinality as cards(card, position)
  where p_handle is not null or not exists (
    select 1 from haven_league_private.league_opt_out hidden
    join haven_social.names n on n.account = hidden.account and n.release_at is null
    where n.name = card->>'username'
  );
$$;

create function haven_league_private.league_participation(p_participates boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_participates is false then
    insert into haven_league_private.league_opt_out(account) values (caller) on conflict do nothing;
  elsif p_participates is true then
    delete from haven_league_private.league_opt_out where account = caller;
  end if;
  return not exists (select 1 from haven_league_private.league_opt_out where account = caller);
end;
$$;

create function public.haven_league_participation(p_participates boolean default null)
returns boolean language sql security invoker set search_path = '' as $$
  select haven_league_private.league_participation(p_participates);
$$;

revoke all on function haven_league_private.haven_friend_cards(text),
  haven_league_private.league_participation(boolean),
  public.haven_league_participation(boolean) from public, anon, authenticated;
grant execute on function haven_league_private.haven_friend_cards(text),
  haven_league_private.league_participation(boolean),
  public.haven_league_participation(boolean) to authenticated;
