-- FestiBolt LAB only, after 20261228000100_festibolt_pilot.sql.
-- Private schema, no public registration or social write/read endpoints.
begin;

create table festibolt_private.profiles (
  account_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (display_name = btrim(display_name) and char_length(display_name) between 1 and 60 and display_name !~ '[[:cntrl:]]'),
  locale text not null default 'es' check (locale in ('es','ca','en','fr')),
  visibility text not null default 'private' check (visibility in ('private','friends')),
  revision bigint not null check (revision > 0),
  updated_at timestamptz not null default clock_timestamp()
);

-- Catalog IDs are opaque and shared across future music products only after review.
-- No unique name constraint: homonymous artists must remain separate.
create table festibolt_private.artists (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 200)
);
create table festibolt_private.artist_external_ids (
  provider text not null,
  provider_id text not null,
  artist_id uuid not null references festibolt_private.artists(id),
  verified_at timestamptz not null default clock_timestamp(),
  primary key(provider,provider_id),
  unique(artist_id,provider),
  check ((provider='spotify' and provider_id ~ '^[A-Za-z0-9]{22}$') or
         (provider='musicbrainz' and provider_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'))
);
create table festibolt_private.artist_legacy_links (
  source text not null check (char_length(source) between 1 and 60),
  source_scope text not null check (char_length(source_scope) between 1 and 160),
  source_key text not null check (char_length(source_key) between 1 and 300),
  artist_id uuid not null references festibolt_private.artists(id),
  verified_at timestamptz not null default clock_timestamp(),
  primary key(source,source_scope,source_key)
);
create table festibolt_private.festival_editions (
  id uuid primary key default gen_random_uuid(),
  festival_key text not null check (char_length(festival_key) between 1 and 160),
  edition_year int not null check (edition_year between 2020 and 2100),
  unique(festival_key,edition_year)
);
create table festibolt_private.festival_appearances (
  id uuid primary key default gen_random_uuid(),
  edition_id uuid not null references festibolt_private.festival_editions(id),
  artist_id uuid not null references festibolt_private.artists(id),
  legacy_appearance_key text not null check (char_length(legacy_appearance_key) between 1 and 300),
  announced_at timestamptz, -- NULL means evidence unavailable; it does not mean unannounced
  announcement_verified boolean not null default false,
  unique(edition_id,legacy_appearance_key),
  unique(id,edition_id),
  check (not announcement_verified or announced_at is not null)
);

-- Exactly one relationship for a pair, regardless of request direction.
create table festibolt_private.friend_links (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check(status in ('pending','accepted','declined','revoked')),
  created_at timestamptz not null default clock_timestamp(),
  check(requester_id<>recipient_id)
);
create unique index friend_links_pair on festibolt_private.friend_links
 ((least(requester_id,recipient_id)), (greatest(requester_id,recipient_id)));

create table festibolt_private.friend_plans (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  edition_id uuid not null references festibolt_private.festival_editions(id),
  revision bigint not null default 1 check(revision>0),
  archived boolean not null default false,
  unique(owner_id,edition_id),
  unique(id,edition_id)
);
create table festibolt_private.friend_plan_picks (
  plan_id uuid not null,
  edition_id uuid not null,
  appearance_id uuid not null,
  priority text not null check(priority in ('must','yes','maybe')),
  primary key(plan_id,appearance_id),
  foreign key(plan_id,edition_id) references festibolt_private.friend_plans(id,edition_id) on delete cascade,
  foreign key(appearance_id,edition_id) references festibolt_private.festival_appearances(id,edition_id)
);
create table festibolt_private.friend_plan_grants (
  plan_id uuid not null references festibolt_private.friend_plans(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  granted_at timestamptz not null default clock_timestamp(),
  revoked_at timestamptz,
  primary key(plan_id,recipient_id)
);

create table festibolt_private.social_groups (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check(char_length(btrim(name)) between 1 and 80 and name !~ '[[:cntrl:]]'),
  edition_id uuid references festibolt_private.festival_editions(id),
  archived boolean not null default false
);
create table festibolt_private.group_members (
  group_id uuid not null references festibolt_private.social_groups(id) on delete cascade,
  account_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check(role in ('member','moderator')),
  status text not null default 'invited' check(status in ('invited','active','revoked')),
  primary key(group_id,account_id)
);
-- Future group forum: disabled until moderation, retention and reporting are validated.
create table festibolt_private.group_threads (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references festibolt_private.social_groups(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  title text not null check(char_length(btrim(title)) between 1 and 120),
  created_at timestamptz not null default clock_timestamp()
);
create table festibolt_private.group_posts (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references festibolt_private.group_threads(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  body text not null check(char_length(btrim(body)) between 1 and 4000),
  created_at timestamptz not null default clock_timestamp()
);

-- Private predictions first. Only the future validated server flow can lock or score.
create table festibolt_private.predictions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  edition_id uuid not null references festibolt_private.festival_editions(id),
  revision bigint not null default 1 check(revision>0),
  locked_at timestamptz,
  unique(owner_id,edition_id)
);
create table festibolt_private.prediction_picks (
  prediction_id uuid not null references festibolt_private.predictions(id) on delete cascade,
  artist_id uuid not null references festibolt_private.artists(id),
  slot int not null check(slot between 1 and 20),
  primary key(prediction_id,artist_id),
  unique(prediction_id,slot)
);

-- All new tables are private, deny by default, with no client grants.
-- No social/catalog tables have read/write policies yet: future RPCs require review.
alter table festibolt_private.profiles enable row level security;
alter table festibolt_private.artists enable row level security;
alter table festibolt_private.artist_external_ids enable row level security;
alter table festibolt_private.artist_legacy_links enable row level security;
alter table festibolt_private.festival_editions enable row level security;
alter table festibolt_private.festival_appearances enable row level security;
alter table festibolt_private.friend_links enable row level security;
alter table festibolt_private.friend_plans enable row level security;
alter table festibolt_private.friend_plan_picks enable row level security;
alter table festibolt_private.friend_plan_grants enable row level security;
alter table festibolt_private.social_groups enable row level security;
alter table festibolt_private.group_members enable row level security;
alter table festibolt_private.group_threads enable row level security;
alter table festibolt_private.group_posts enable row level security;
alter table festibolt_private.predictions enable row level security;
alter table festibolt_private.prediction_picks enable row level security;
revoke all on all tables in schema festibolt_private from public, anon, authenticated, service_role;
create policy profile_own on festibolt_private.profiles for select to authenticated using(account_id=(select auth.uid()));

-- Own profile only. No public discovery, user-supplied roles, public list or friend access.
-- All caller authorization is through the existing verified, invite-only require_account.
create function public.festibolt_profile_get(p_account_id uuid)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_uid uuid := festibolt_private.require_account(p_account_id);
        v_result jsonb;
begin
  select jsonb_build_object('accountId',account_id,'displayName',display_name,'locale',locale,
    'visibility',visibility,'revision',revision::text) into v_result
  from festibolt_private.profiles where account_id=v_uid;
  return v_result;
end;
$$;

create function public.festibolt_profile_save(p_account_id uuid,p_expected_revision bigint,
 p_display_name text,p_locale text,p_visibility text)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_uid uuid:=festibolt_private.require_account(p_account_id);
        v_row festibolt_private.profiles%rowtype;
        v_status text;
begin
  if p_expected_revision is null or p_expected_revision<0 or p_display_name is null
     or p_display_name<>btrim(p_display_name) or char_length(p_display_name) not between 1 and 60
     or p_display_name ~ '[[:cntrl:]]' or p_locale is null or p_locale not in ('es','ca','en','fr')
     or p_visibility is null or p_visibility not in ('private','friends') then
    raise exception 'FESTIBOLT_PROFILE_INVALID' using errcode='22023';
  end if;
  if p_expected_revision=0 then
    insert into festibolt_private.profiles(account_id,display_name,locale,visibility,revision)
      values(v_uid,p_display_name,p_locale,p_visibility,1)
      on conflict(account_id) do nothing returning * into v_row;
  else
    update festibolt_private.profiles set display_name=p_display_name,locale=p_locale,
      visibility=p_visibility,revision=revision+1,updated_at=clock_timestamp()
      where account_id=v_uid and revision=p_expected_revision returning * into v_row;
  end if;
  if found then v_status:='applied';
  else
    v_status:='conflict';
    select * into v_row from festibolt_private.profiles where account_id=v_uid;
  end if;
  return jsonb_build_object('status',v_status,'profile',
    case when v_row.account_id is null then null else jsonb_build_object('accountId',v_row.account_id,
    'displayName',v_row.display_name,'locale',v_row.locale,'visibility',v_row.visibility,'revision',v_row.revision::text) end);
end;
$$;
revoke all on function public.festibolt_profile_get(uuid) from public, anon, authenticated, service_role;
revoke all on function public.festibolt_profile_save(uuid,bigint,text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.festibolt_profile_get(uuid) to authenticated;
grant execute on function public.festibolt_profile_save(uuid,bigint,text,text,text) to authenticated;
commit;
