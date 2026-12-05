-- These projections only return requested friend-facing fields. The requested
-- username is never used as evidence of authorization.
create or replace function public.haven_friend_cards(p_handle text default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  with caller as (select auth.uid() as id),
  friends as (
    select case when c.low = me.id then c.high else c.low end as id
    from haven_social.connections c cross join caller me
    where c.accepted and me.id in (c.low, c.high)
    union all
    select id from caller where id is not null and p_handle is null
  ),
  visible as (
    select f.id, n.name, coalesce(p.preferences, '{}'::jsonb) as prefs,
      s.name as term, s.progress
    from friends f cross join caller me
    join haven_social.names n on n.account = f.id and n.release_at is null
    left join public.profiles p on p.id = f.id
    left join lateral (
      select se.name, se.progress from public.semesters se
      where se.user_id = f.id and se.is_active limit 1
    ) s on true
    where (p_handle is null or n.name = lower(p_handle))
      and not exists (
        select 1 from haven_social.blocks b
        where (b.blocker = me.id and b.blocked = f.id)
           or (b.blocker = f.id and b.blocked = me.id)
      )
  ),
  fields as (
    select *, coalesce(progress->'academic', prefs->'academic', '{}'::jsonb) as academic,
      coalesce(progress->'gamification', prefs->'gamification', '{}'::jsonb) as game,
      coalesce(progress->'pomodoroStats', prefs->'pomodoroStats', '{}'::jsonb) as pomodoro
    from visible
  )
  select coalesce(jsonb_agg(
    case when p_handle is null then jsonb_build_object(
      'username', name, 'badges', game->'badges',
      'streak', game #> '{streak,current}', 'lastActive', game #> '{streak,lastActiveDate}',
      'outfit', prefs->'haviCosmetics', 'sessions', pomodoro->'totalSessions',
      'minutes', pomodoro->'totalFocusMinutes', 'isMe', id = auth.uid()
    ) else jsonb_build_object(
      'username', name, 'name', left(prefs->>'profileName', 100),
      'photo', case when length(prefs->>'profilePhoto') <= 500000 then prefs->>'profilePhoto' end,
      'term', left(term, 100), 'university', left(academic->>'universityName', 120),
      'level', left(academic->>'level', 60), 'major', left(academic->>'major', 100)
    ) end order by name), '[]'::jsonb)
  from fields;
$$;

revoke all on function public.haven_friend_cards(text) from public, anon, authenticated;
grant execute on function public.haven_friend_cards(text) to authenticated;

-- Add bounded activity to the existing friend-only projection. Keep the
-- original RPC available for older clients and reuse its visibility rules.
create or replace function public.haven_friend_league(p_today date)
returns jsonb language sql stable security definer set search_path = '' as $$
  with boundary as (
    select case when p_today between current_date - 1 and current_date + 1
      then p_today else current_date end as today
  ),
  permitted as (
    select card
    from jsonb_array_elements(public.haven_friend_cards(null)) as cards(card)
    where auth.uid() is not null
  )
  select coalesce(jsonb_agg(card || jsonb_build_object(
    'displayName', left(p.preferences->>'profileName', 100),
    'badgeTier', coalesce(active.progress->'gamification', p.preferences->'gamification')->'badgeTier',
    'periods', jsonb_build_object(
      'week', jsonb_build_object('minutes', coalesce(totals.week_minutes, 0), 'sessions', coalesce(totals.week_sessions, 0)),
      'month', jsonb_build_object('minutes', coalesce(totals.month_minutes, 0), 'sessions', coalesce(totals.month_sessions, 0))
    )
  ) order by n.name), '[]'::jsonb)
  from permitted
  join haven_social.names n on n.name = card->>'username' and n.release_at is null
  cross join boundary
  left join public.profiles p on p.id = n.account
  left join lateral (
    select s.progress from public.semesters s where s.user_id = n.account and s.is_active limit 1
  ) active on true
  cross join lateral (
    select coalesce(active.progress #> '{pomodoroStats,recentDays}', p.preferences #> '{pomodoroStats,recentDays}') as days
  ) activity
  cross join lateral (
    select sum(minutes) as month_minutes, sum(sessions) as month_sessions,
      sum(minutes) filter (where day >= (today - 6)::text) as week_minutes,
      sum(sessions) filter (where day >= (today - 6)::text) as week_sessions
    from (
      select entry->>'date' as day,
        case when entry->>'completedSessions' ~ '^[0-9]{1,7}$' then (entry->>'completedSessions')::int else 0 end as sessions,
        case when entry->>'totalFocusMinutes' ~ '^[0-9]{1,7}$' then (entry->>'totalFocusMinutes')::int else 0 end as minutes
      from jsonb_array_elements(case when jsonb_typeof(activity.days) = 'array' then activity.days else '[]'::jsonb end) as daily(entry)
      where entry->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    ) recorded
    where day between (today - 29)::text and today::text and sessions > 0
  ) totals;
$$;

revoke all on function public.haven_friend_league(date) from public, anon, authenticated;
grant execute on function public.haven_friend_league(date) to authenticated;
