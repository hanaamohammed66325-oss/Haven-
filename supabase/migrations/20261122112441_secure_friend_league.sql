-- Expose invoker-only RPCs; keep the guarded projections outside the Data API schema.
create schema haven_league_private;
revoke all on schema haven_league_private from public, anon, authenticated;
grant usage on schema haven_league_private to authenticated;

alter function public.haven_friend_cards(text) set schema haven_league_private;
alter function public.haven_friend_league(date) set schema haven_league_private;

create function public.haven_friend_cards(p_handle text default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select haven_league_private.haven_friend_cards(p_handle);
$$;

create function public.haven_friend_league(p_today date)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select haven_league_private.haven_friend_league(p_today);
$$;

revoke all on function public.haven_friend_cards(text), public.haven_friend_league(date) from public, anon, authenticated;
grant execute on function public.haven_friend_cards(text), public.haven_friend_league(date) to authenticated;
