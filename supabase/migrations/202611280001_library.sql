create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.routes (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  payload jsonb not null,
  revision bigint not null check (revision > 0),
  mutation uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create table public.trips (like public.routes including all);
create table public.categories (like public.routes including all);
create table public.user_settings (like public.routes including all);
alter table public.trips add foreign key (user_id) references auth.users(id) on delete cascade;
alter table public.categories add foreign key (user_id) references auth.users(id) on delete cascade;
alter table public.user_settings add foreign key (user_id) references auth.users(id) on delete cascade;

create table public.route_waypoints (
  id uuid not null,
  user_id uuid not null,
  route_id uuid not null,
  position integer not null,
  kind text not null check (kind in ('origin', 'via', 'destination')),
  payload jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, route_id, id),
  unique (user_id, route_id, position),
  foreign key (user_id, route_id) references public.routes(user_id, id) on delete cascade
);
create table public.trip_routes (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  trip_id uuid not null,
  route_id uuid not null,
  stage text not null,
  position bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  unique (user_id, route_id),
  foreign key (user_id, trip_id) references public.trips(user_id, id) on delete cascade,
  foreign key (user_id, route_id) references public.routes(user_id, id) on delete cascade
);

do $$
declare relation text;
begin
  foreach relation in array array['profiles','routes','trips','categories','user_settings','route_waypoints','trip_routes']
  loop
    execute format('alter table public.%I enable row level security', relation);
    execute format('revoke all on table public.%I from anon, authenticated', relation);
    execute format('grant select on table public.%I to authenticated', relation);
    execute format('create policy own_rows on public.%I for select to authenticated using ((select auth.uid()) = user_id)', relation);
  end loop;
end $$;

alter publication supabase_realtime add table public.routes, public.trips, public.categories, public.user_settings;

create function public.apply_library_change(
  p_kind text, p_id uuid, p_base bigint, p_mutation uuid, p_payload jsonb, p_owner uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  current_row jsonb;
  current_rev bigint;
  trip uuid;
  points jsonb;
begin
  if owner_id is null or p_owner is distinct from owner_id then raise exception 'authentication required'; end if;
  if p_kind is null or p_kind not in ('routes','categories','trips','user_settings') or p_id is null or
     p_mutation is null or p_base is null or p_base < 0 or jsonb_typeof(p_payload) is distinct from 'object' or
     (p_payload->>'id') is distinct from p_id::text or pg_column_size(p_payload) > 2500000 then
    raise exception 'invalid library change';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text, 0));
  execute format('select to_jsonb(t) from public.%I t where user_id = $1 and id = $2', p_kind)
    into current_row using owner_id, p_id;
  current_rev := coalesce((current_row->>'revision')::bigint, 0);
  if current_row->>'mutation' = p_mutation::text then
    return jsonb_build_object('ok', true, 'row', current_row);
  end if;
  if current_rev <> p_base then
    return jsonb_build_object('ok', false, 'row', current_row);
  end if;
  insert into public.profiles(user_id) values (owner_id) on conflict do nothing;
  execute format('insert into public.%I as t (user_id,id,payload,revision,mutation)
    values ($1,$2,$3,$4,$5) on conflict (user_id,id) do update set
    payload=excluded.payload, revision=excluded.revision, mutation=excluded.mutation, updated_at=now()
    returning to_jsonb(t)', p_kind)
    into current_row using owner_id, p_id, p_payload, current_rev + 1, p_mutation;

  if p_kind = 'routes' then
    if p_payload->>'deleted' = 'true' then
      delete from public.route_waypoints where user_id = owner_id and route_id = p_id;
      delete from public.trip_routes where user_id = owner_id and route_id = p_id;
    else
      points := jsonb_build_array(p_payload->'origin') || (p_payload->'waypoints') || jsonb_build_array(p_payload->'destination');
      delete from public.route_waypoints where user_id = owner_id and route_id = p_id
        and id not in (select (value->>'id')::uuid from jsonb_array_elements(points));
      -- Move the old positions out of the way before applying a reordered list.
      update public.route_waypoints set position = -position - 1 where user_id = owner_id and route_id = p_id;
      insert into public.route_waypoints(id,user_id,route_id,position,kind,payload)
        select (value->>'id')::uuid, owner_id, p_id, ordinality - 1,
          case when ordinality = 1 then 'origin' when ordinality = jsonb_array_length(points)
          then 'destination' else 'via' end, value
        from jsonb_array_elements(points) with ordinality
        on conflict (user_id,route_id,id) do update set
          position=excluded.position, kind=excluded.kind, payload=excluded.payload, updated_at=now();
      trip := nullif(p_payload->>'tripId','')::uuid;
      if trip is not null and exists (select 1 from public.trips
        where user_id = owner_id and id = trip and payload->>'deleted' is distinct from 'true') then
        insert into public.trip_routes(user_id,trip_id,route_id,stage,position)
          values(owner_id,trip,p_id,coalesce(p_payload->>'stage',''),(p_payload->>'position')::bigint)
          on conflict (user_id,route_id) do update set trip_id=excluded.trip_id, stage=excluded.stage,
          position=excluded.position, updated_at=now();
      else
        delete from public.trip_routes where user_id = owner_id and route_id = p_id;
      end if;
    end if;
  elsif p_kind = 'trips' then
    if p_payload->>'deleted' = 'true' then
      delete from public.trip_routes where user_id = owner_id and trip_id = p_id;
    else
      insert into public.trip_routes(user_id,trip_id,route_id,stage,position)
        select owner_id,p_id,id,coalesce(payload->>'stage',''),(payload->>'position')::bigint
        from public.routes where user_id = owner_id and payload->>'tripId' = p_id::text
          and payload->>'deleted' is distinct from 'true'
        on conflict (user_id,route_id) do update set trip_id=excluded.trip_id, stage=excluded.stage,
        position=excluded.position, updated_at=now();
    end if;
  end if;
  return jsonb_build_object('ok', true, 'row', current_row);
end $$;
revoke all on function public.apply_library_change(text,uuid,bigint,uuid,jsonb,uuid) from public;
grant execute on function public.apply_library_change(text,uuid,bigint,uuid,jsonb,uuid) to authenticated;

create table public.google_route_budget (
  user_id uuid primary key references auth.users(id) on delete cascade,
  hour timestamptz not null,
  count integer not null
);
alter table public.google_route_budget enable row level security;
revoke all on table public.google_route_budget from anon, authenticated;

create function public.consume_route_request() returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  current_hour timestamptz := date_trunc('hour', now());
  used integer;
begin
  if owner_id is null then return false; end if;
  insert into public.google_route_budget as b(user_id,hour,count) values(owner_id,current_hour,1)
  on conflict (user_id) do update set hour=excluded.hour,
    count=case when b.hour = excluded.hour then b.count+1 else 1 end
    where b.hour <> excluded.hour or b.count < 20
  returning count into used;
  return used is not null;
end $$;
revoke all on function public.consume_route_request() from public;
grant execute on function public.consume_route_request() to authenticated;
