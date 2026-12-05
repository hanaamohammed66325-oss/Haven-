-- Project workspaces reuse the existing private planner membership and item transport.
-- Keep their directory separate, including for legacy clients.
create or replace function public.shared_planner_list()
returns table (id uuid, title text, role text, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id, p.title, m.role, p.updated_at
  from public.shared_planner_members m
  join public.shared_planners p on p.id = m.planner_id
  where m.user_id = auth.uid() and p.semester->>'purpose' is distinct from 'workspace'
  order by m.joined_at;
$$;

create function public.haven_group_workspace_list()
returns table (id uuid, title text, role text, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id, p.title, m.role, p.updated_at
  from public.shared_planner_members m
  join public.shared_planners p on p.id = m.planner_id
  where m.user_id = auth.uid() and p.semester->>'purpose' = 'workspace'
  order by p.updated_at desc;
$$;

create function public.haven_planner_editor_identity(p_planner uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('role', m.role, 'username', n.name)
  from public.shared_planner_members m
  left join haven_social.names n on n.account = m.user_id and n.release_at is null
  where m.user_id = auth.uid() and m.planner_id = p_planner;
$$;

create function public.haven_shared_notebook_member_handles(p_notebook uuid)
returns table (user_id uuid, display_name text, role text, is_me boolean, username text)
language sql stable security definer set search_path = '' as $$
  select m.user_id, m.display_name, m.role, m.is_me, n.name
  from public.shared_notebook_members(p_notebook) m
  left join haven_social.names n on n.account = m.user_id and n.release_at is null;
$$;

revoke all on function public.haven_group_workspace_list(),
  public.haven_planner_editor_identity(uuid),
  public.haven_shared_notebook_member_handles(uuid)
  from public, anon, authenticated;
grant execute on function public.haven_group_workspace_list(),
  public.haven_planner_editor_identity(uuid),
  public.haven_shared_notebook_member_handles(uuid)
  to authenticated;

-- Reject a missing membership explicitly in planner item and week mutations.
create or replace function public.shared_planner_add_item(p_planner uuid, p_week integer, p_day integer,
  p_text text, p_tag text, p_color text, p_due_time text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare new_id uuid;
begin
  if coalesce(public.shared_planner_role(p_planner), '') not in ('owner', 'editor') then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if (select count(*) from public.shared_planner_items where planner_id = p_planner) >= 3000 then
    raise exception 'too_many_items' using errcode = '23514';
  end if;
  insert into public.shared_planner_items (planner_id, week_number, day_of_week, note, tag, color, due_time, created_by, updated_by)
  values (p_planner, p_week, p_day, left(btrim(p_text), 300), p_tag, lower(p_color), p_due_time, auth.uid(), auth.uid())
  returning id into new_id;
  perform public.shared_planner_touch(p_planner);
  return new_id;
end $$;

create or replace function public.shared_planner_update_item(p_item uuid, p_patch jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare pid uuid;
begin
  select planner_id into pid from public.shared_planner_items where id = p_item;
  if pid is null then return; end if;
  if coalesce(public.shared_planner_role(pid), '') not in ('owner', 'editor') then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  update public.shared_planner_items set
    note = case when p_patch ? 'text' then left(btrim(p_patch->>'text'), 300) else note end,
    tag = case when p_patch ? 'tag' then p_patch->>'tag' else tag end,
    color = case when p_patch ? 'color' then lower(p_patch->>'color') else color end,
    done = case when p_patch ? 'done' then coalesce((p_patch->>'done')::boolean, false) else done end,
    due_time = case when p_patch ? 'dueTime' then p_patch->>'dueTime' else due_time end,
    updated_by = auth.uid(), updated_at = now()
  where id = p_item;
  perform public.shared_planner_touch(pid);
end $$;

create or replace function public.shared_planner_delete_item(p_item uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare pid uuid;
begin
  select planner_id into pid from public.shared_planner_items where id = p_item;
  if pid is null then return; end if;
  if coalesce(public.shared_planner_role(pid), '') not in ('owner', 'editor') then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  delete from public.shared_planner_items where id = p_item;
  perform public.shared_planner_touch(pid);
end $$;

create or replace function public.shared_planner_set_week_mark(p_planner uuid, p_kind text, p_key text, p_value text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(public.shared_planner_role(p_planner), '') not in ('owner', 'editor') then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_kind not in ('completedWeeks', 'weekIcons', 'weekStrikes') or p_key !~ '^week:[0-9]{1,2}$'
     or (p_value is not null and char_length(p_value) > 20) then
    raise exception 'bad_mark' using errcode = '22023';
  end if;
  update public.shared_planners set marks = case
      when p_value is null then jsonb_set(marks, array[p_kind], coalesce(marks->p_kind, '{}') - p_key)
      else jsonb_set(marks, array[p_kind], coalesce(marks->p_kind, '{}') || jsonb_build_object(p_key, p_value)) end,
    version = version + 1, updated_at = now()
  where id = p_planner;
end $$;

