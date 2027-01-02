-- LAB only, after 00100-00300; reviewed catalog publication, own onboarding, privacy intake.
-- No global user browser, hard deletes, real exports, role assignment RPC or production integration.
begin;
create table festibolt_private.operator_roles (
 account_id uuid not null references auth.users(id) on delete cascade,
 role text not null check(role in ('catalog_editor','catalog_reviewer','privacy_operator')),
 primary key(account_id,role)
);
create table festibolt_private.catalog_control (
 singleton boolean primary key default true check(singleton),
 generation bigint not null check(generation>=0)
);
insert into festibolt_private.catalog_control(singleton,generation) values(true,0);
-- Read projection for reviewed catalog rows; canonical IDs are the existing domain tables.
-- Only the publication RPC changes this projection and its corresponding canonical row.
create table festibolt_private.catalog_entries (
 kind text not null check(kind in ('artist','edition','appearance')),
 entity_id uuid not null,
 revision bigint not null check(revision>0),
 generation bigint not null check(generation>0),
 data jsonb not null check(jsonb_typeof(data)='object'),
 source_url text not null check(char_length(source_url) between 1 and 1000),
 primary key(kind,entity_id)
);
create table festibolt_private.catalog_proposals (
 id uuid primary key,
 author_id uuid not null references auth.users(id),
 reviewer_id uuid references auth.users(id),
 base_generation bigint not null check(base_generation>=0),
 status text not null default 'submitted' check(status in ('submitted','published','rejected','stale')),
 changes jsonb not null check(jsonb_typeof(changes)='array' and jsonb_array_length(changes) between 1 and 100 and octet_length(changes::text)<=350000),
 created_at timestamptz not null default clock_timestamp(),
 reviewed_at timestamptz,
 check(reviewer_id is null or reviewer_id<>author_id),
 check((status='submitted')=(reviewer_id is null and reviewed_at is null))
);
create index catalog_review_status on festibolt_private.catalog_proposals(status,id);
create table festibolt_private.onboarding_preferences (
 account_id uuid primary key references auth.users(id) on delete cascade,
 revision bigint not null check(revision>0),
 data jsonb not null check(jsonb_typeof(data)='object'),
 updated_at timestamptz not null default clock_timestamp()
);
create table festibolt_private.privacy_requests (
 id uuid primary key,
 account_id uuid not null references auth.users(id),
 kind text not null check(kind in ('export','delete')),
 status text not null default 'pending' check(status in ('pending','in_review','cancelled')),
 reviewer_id uuid references auth.users(id),
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp()
);
create unique index privacy_one_active on festibolt_private.privacy_requests(account_id,kind) where status in ('pending','in_review');
create index privacy_review_queue on festibolt_private.privacy_requests(status,created_at,id);

alter table festibolt_private.operator_roles enable row level security;
alter table festibolt_private.catalog_control enable row level security;
alter table festibolt_private.catalog_entries enable row level security;
alter table festibolt_private.catalog_proposals enable row level security;
alter table festibolt_private.onboarding_preferences enable row level security;
alter table festibolt_private.privacy_requests enable row level security;
revoke all on all tables in schema festibolt_private from public,anon,authenticated,service_role;

create function festibolt_private.operator_has(p_uid uuid,p_role text) returns boolean language plpgsql security definer set search_path=''
as $$ begin
 perform 1 from festibolt_private.operator_roles where account_id=p_uid and role=p_role for share;
 return found;
end $$;
create function festibolt_private.catalog_exact(p jsonb,keys text[]) returns boolean language sql immutable set search_path=''
as $$ select coalesce(jsonb_typeof(p)='object' and p ?& keys and (p-keys)='{}'::jsonb,false) $$;
create function festibolt_private.catalog_text(p jsonb,lim int) returns boolean language sql immutable set search_path=''
as $$ select coalesce(jsonb_typeof(p)='string' and (p#>>'{}')=btrim(p#>>'{}') and char_length(p#>>'{}') between 1 and lim and (p#>>'{}') !~ '[[:cntrl:]]' and (p#>>'{}') ~ '[^[:space:]]',false) $$;
create function festibolt_private.catalog_uuid(p jsonb) returns boolean language sql immutable set search_path=''
as $$ select coalesce(jsonb_typeof(p)='string' and (p#>>'{}') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',false) $$;
create function festibolt_private.catalog_country(p jsonb) returns boolean language sql immutable set search_path=''
as $$ select coalesce(p='null'::jsonb or (jsonb_typeof(p)='string' and (p#>>'{}') ~ '^[A-Z]{2}$'),false) $$;
create function festibolt_private.catalog_genre(p jsonb) returns boolean language sql immutable set search_path=''
as $$ select coalesce(jsonb_typeof(p)='string' and (p#>>'{}') in ('rock','metal','pop','indie','electronic','hip-hop','jazz','folk','flamenco','classical','other'),false) $$;
create function festibolt_private.catalog_instant(p jsonb) returns boolean language plpgsql stable set search_path=''
as $$
declare s text:=p#>>'{}';
begin
 if jsonb_typeof(p) is distinct from 'string' or s !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$' then return false; end if;
 return to_char(s::timestamptz at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')=s;
exception when datetime_field_overflow or invalid_datetime_format then return false;
end $$;
create function festibolt_private.catalog_validate(p jsonb) returns void language plpgsql set search_path=''
as $$
declare d jsonb:=p->'data'; k text:=p->>'kind'; rev text:=p->>'expectedRevision'; s text:=p->>'sourceUrl';
begin
 if not festibolt_private.catalog_exact(p,array['kind','id','expectedRevision','data','sourceUrl'])
 or not festibolt_private.catalog_uuid(p->'id') or jsonb_typeof(p->'expectedRevision') is distinct from 'string'
 or rev !~ '^(0|[1-9][0-9]*)$' or length(rev)>19 or not festibolt_private.catalog_text(p->'sourceUrl',1000)
 or s !~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?(/|[?#]|$)' or s ~ '[[:space:]]' or position(chr(92) in s)>0 then
 raise exception 'INVALID_CATALOG_CHANGE' using errcode='22023'; end if;
 if rev::numeric>9223372036854775807 then raise exception 'INVALID_CATALOG_REVISION' using errcode='22023'; end if;
 if k='artist' then
 if not festibolt_private.catalog_exact(d,array['name','country','genre']) or not festibolt_private.catalog_text(d->'name',200)
 or not festibolt_private.catalog_country(d->'country') or not (d->'genre'='null'::jsonb or festibolt_private.catalog_genre(d->'genre')) then raise exception 'INVALID_ARTIST' using errcode='22023'; end if;
 elsif k='edition' then
 if not festibolt_private.catalog_exact(d,array['festivalKey','year','name','country','timezone'])
 or not festibolt_private.catalog_text(d->'festivalKey',160) or jsonb_typeof(d->'year') is distinct from 'number'
 or (d->>'year') !~ '^[0-9]{4}$' or not festibolt_private.catalog_text(d->'name',200)
 or not festibolt_private.catalog_country(d->'country') or not festibolt_private.catalog_text(d->'timezone',80) then raise exception 'INVALID_EDITION' using errcode='22023'; end if;
 if (d->>'year')::int not between 2020 and 2100 or (d->>'timezone') !~ '^(UTC|[A-Za-z_]+/[A-Za-z0-9_+/-]+)$' or not exists(select 1 from pg_catalog.pg_timezone_names z where z.name=d->>'timezone') then raise exception 'INVALID_EDITION' using errcode='22023'; end if;
 elsif k='appearance' then
 if not festibolt_private.catalog_exact(d,array['editionId','artistId','legacyKey','stage','startsAt','endsAt','status'])
 or not festibolt_private.catalog_uuid(d->'editionId') or not festibolt_private.catalog_uuid(d->'artistId') or not festibolt_private.catalog_text(d->'legacyKey',300)
 or not (d->'stage'='null'::jsonb or festibolt_private.catalog_text(d->'stage',100)) or coalesce(d->>'status','') not in ('confirmed','cancelled') then raise exception 'INVALID_APPEARANCE' using errcode='22023'; end if;
 if not (d->'startsAt'='null'::jsonb and d->'endsAt'='null'::jsonb) then
  if not (festibolt_private.catalog_instant(d->'startsAt') and festibolt_private.catalog_instant(d->'endsAt')) then raise exception 'INVALID_TIMES' using errcode='22023'; end if;
  if (d->>'startsAt')::timestamptz >= (d->>'endsAt')::timestamptz then raise exception 'INVALID_TIMES' using errcode='22023'; end if;
 end if;
 else raise exception 'INVALID_CATALOG_KIND' using errcode='22023'; end if;
end $$;

create function public.festibolt_catalog_page(p_account_id uuid,p_generation bigint,p_after_kind text,p_after_id uuid,p_limit int)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_uid uuid:=festibolt_private.require_account(p_account_id); g bigint; rows jsonb;
begin
 if p_limit is null or p_limit not between 1 and 200 or (p_after_kind is null)<>(p_after_id is null)
 or (p_after_kind is not null and (p_generation is null or p_after_kind not in ('artist','edition','appearance'))) or (p_generation is not null and p_generation<0)
 then raise exception 'INVALID_CATALOG_PAGE' using errcode='22023'; end if;
 select generation into g from festibolt_private.catalog_control where singleton for share;
 if p_generation is not null and p_generation<>g then return jsonb_build_object('status','restart_required','generation',g::text); end if;
 select coalesce(jsonb_agg(jsonb_build_object('kind',r.kind,'id',r.entity_id,'revision',r.revision::text,'data',r.data,'sourceUrl',r.source_url) order by r.kind collate "C",r.entity_id),'[]'::jsonb) into rows
 from (select * from festibolt_private.catalog_entries where p_after_kind is null or (kind collate "C",entity_id)>(p_after_kind collate "C",p_after_id) order by kind collate "C",entity_id limit p_limit+1) r;
 return jsonb_build_object('status','ok','generation',g::text,'items',case when jsonb_array_length(rows)>p_limit then rows-p_limit else rows end,'hasMore',jsonb_array_length(rows)>p_limit);
end $$;

create function public.festibolt_catalog_submit(p_account_id uuid,p_proposal_id uuid,p_base_generation bigint,p_changes jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare u uuid:=festibolt_private.require_account(p_account_id); r festibolt_private.catalog_proposals%rowtype; ch jsonb; g bigint;
begin
 if not festibolt_private.operator_has(u,'catalog_editor') then raise exception 'CATALOG_DENIED' using errcode='42501'; end if;
 if p_proposal_id is null or p_base_generation is null or p_base_generation<0 or jsonb_typeof(p_changes) is distinct from 'array' or octet_length(p_changes::text)>350000 then raise exception 'INVALID_PROPOSAL' using errcode='22023'; end if;
 if jsonb_array_length(p_changes) not between 1 and 100 then raise exception 'INVALID_PROPOSAL' using errcode='22023'; end if;
 for ch in select value from jsonb_array_elements(p_changes) loop perform festibolt_private.catalog_validate(ch); end loop;
 if (select count(distinct (value->>'kind',value->>'id')) from jsonb_array_elements(p_changes))<>jsonb_array_length(p_changes) then raise exception 'DUPLICATE_CHANGE' using errcode='22023'; end if;
 select generation into g from festibolt_private.catalog_control where singleton for share;
 select * into r from festibolt_private.catalog_proposals where id=p_proposal_id;
 if found then
  if r.author_id<>u or r.base_generation<>p_base_generation or r.changes<>p_changes then raise exception 'PROPOSAL_DENIED' using errcode='42501'; end if;
  return jsonb_build_object('id',r.id,'baseGeneration',r.base_generation::text,'status',r.status);
 end if;
 if p_base_generation<>g then raise exception 'CATALOG_GENERATION_CHANGED' using errcode='22023'; end if;
 insert into festibolt_private.catalog_proposals(id,author_id,base_generation,changes)
 values(p_proposal_id,u,p_base_generation,p_changes) on conflict(id) do nothing returning * into r;
 if not found then
  select * into r from festibolt_private.catalog_proposals where id=p_proposal_id;
  if r.author_id<>u or r.base_generation<>p_base_generation or r.changes<>p_changes then raise exception 'PROPOSAL_DENIED' using errcode='42501'; end if;
 end if;
 return jsonb_build_object('id',r.id,'baseGeneration',r.base_generation::text,'status',r.status);
end $$;

create function public.festibolt_catalog_proposals(p_account_id uuid,p_after uuid,p_limit int)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare u uuid:=festibolt_private.require_account(p_account_id); reviewer boolean; editor boolean; rows jsonb;
begin
 reviewer:=festibolt_private.operator_has(u,'catalog_reviewer');editor:=festibolt_private.operator_has(u,'catalog_editor');
 if not (reviewer or editor) then raise exception 'CATALOG_DENIED' using errcode='42501'; end if;
 if p_limit is null or p_limit not between 1 and 10 then raise exception 'INVALID_PAGE' using errcode='22023'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'baseGeneration',r.base_generation::text,'status',r.status,'changes',r.changes) order by r.id),'[]'::jsonb) into rows
 from (select * from festibolt_private.catalog_proposals where (p_after is null or id>p_after) and (reviewer or author_id=u) order by id limit p_limit+1) r;
 return jsonb_build_object('items',case when jsonb_array_length(rows)>p_limit then rows-p_limit else rows end,'hasMore',jsonb_array_length(rows)>p_limit);
end $$;

create function public.festibolt_catalog_decide(p_account_id uuid,p_proposal_id uuid,p_decision text)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare u uuid:=festibolt_private.require_account(p_account_id); r festibolt_private.catalog_proposals%rowtype; g bigint;
 ch jsonb; d jsonb; k text; v_id uuid; rev bigint; old festibolt_private.catalog_entries%rowtype;
begin
 if not festibolt_private.operator_has(u,'catalog_reviewer') then raise exception 'CATALOG_DENIED' using errcode='42501'; end if;
 if p_decision is null or p_decision not in ('publish','reject') then raise exception 'INVALID_DECISION' using errcode='22023'; end if;
 select generation into g from festibolt_private.catalog_control where singleton for update;
 select * into r from festibolt_private.catalog_proposals where id=p_proposal_id for update;
 if not found or r.author_id=u then raise exception 'CATALOG_DENIED' using errcode='42501'; end if;
 if r.status<>'submitted' then return jsonb_build_object('id',r.id,'baseGeneration',r.base_generation::text,'status',r.status); end if;
 if p_decision='reject' or r.base_generation<>g then
  update festibolt_private.catalog_proposals set status=case when p_decision='reject' then 'rejected' else 'stale' end,reviewer_id=u,reviewed_at=clock_timestamp() where id=r.id returning * into r;
  return jsonb_build_object('id',r.id,'baseGeneration',r.base_generation::text,'status',r.status);
 end if;
 -- All mutations in one transaction. Parent records before appearances, no automatic merge by name.
 for ch in select value from jsonb_array_elements(r.changes) order by case value->>'kind' when 'artist' then 1 when 'edition' then 2 else 3 end loop
  perform festibolt_private.catalog_validate(ch);k:=ch->>'kind';v_id:=(ch->>'id')::uuid;d:=ch->'data';rev:=(ch->>'expectedRevision')::bigint;
  select * into old from festibolt_private.catalog_entries where kind=k and entity_id=v_id;
  if coalesce(old.revision,0)<>rev then raise exception 'CATALOG_REVISION_CONFLICT' using errcode='22023'; end if;
  if k='artist' then
   insert into festibolt_private.artists(id,name) values(v_id,d->>'name') on conflict(id) do update set name=excluded.name;
  elsif k='edition' then
   insert into festibolt_private.festival_editions(id,festival_key,edition_year) values(v_id,d->>'festivalKey',(d->>'year')::int) on conflict(id) do nothing;
   if not exists(select 1 from festibolt_private.festival_editions where id=v_id and festival_key=d->>'festivalKey' and edition_year=(d->>'year')::int) then raise exception 'IMMUTABLE_EDITION' using errcode='22023'; end if;
  else
   if not exists(select 1 from festibolt_private.catalog_entries where kind='edition' and entity_id=(d->>'editionId')::uuid) or
      not exists(select 1 from festibolt_private.catalog_entries where kind='artist' and entity_id=(d->>'artistId')::uuid) then raise exception 'MISSING_CATALOG_REFERENCE' using errcode='22023'; end if;
   insert into festibolt_private.festival_appearances(id,edition_id,artist_id,legacy_appearance_key)
   values(v_id,(d->>'editionId')::uuid,(d->>'artistId')::uuid,d->>'legacyKey') on conflict(id) do nothing;
   if not exists(select 1 from festibolt_private.festival_appearances where id=v_id and edition_id=(d->>'editionId')::uuid and artist_id=(d->>'artistId')::uuid and legacy_appearance_key=d->>'legacyKey') then raise exception 'IMMUTABLE_APPEARANCE' using errcode='22023'; end if;
  end if;
  insert into festibolt_private.catalog_entries(kind,entity_id,revision,generation,data,source_url)
  values(k,v_id,rev+1,g+1,d,ch->>'sourceUrl') on conflict(kind,entity_id) do update set revision=excluded.revision,generation=excluded.generation,data=excluded.data,source_url=excluded.source_url;
 end loop;
 update festibolt_private.catalog_control set generation=g+1 where singleton;
 update festibolt_private.catalog_proposals set status='published',reviewer_id=u,reviewed_at=clock_timestamp() where id=r.id returning * into r;
 return jsonb_build_object('id',r.id,'baseGeneration',r.base_generation::text,'status',r.status);
end $$;

create function festibolt_private.onboarding_validate(p jsonb) returns void language plpgsql set search_path=''
as $$
declare x jsonb;
begin
 if not festibolt_private.catalog_exact(p,array['genres','artistIds','country','recommendations'])
 or jsonb_typeof(p->'genres') is distinct from 'array' or jsonb_typeof(p->'artistIds') is distinct from 'array'
 or not festibolt_private.catalog_country(p->'country') or jsonb_typeof(p->'recommendations') is distinct from 'boolean' then raise exception 'INVALID_ONBOARDING' using errcode='22023'; end if;
 if jsonb_array_length(p->'genres')>5 or jsonb_array_length(p->'artistIds')>5 then raise exception 'INVALID_ONBOARDING' using errcode='22023'; end if;
 if (select count(distinct value) from jsonb_array_elements(p->'genres'))<>jsonb_array_length(p->'genres') or (select count(distinct value) from jsonb_array_elements(p->'artistIds'))<>jsonb_array_length(p->'artistIds') then raise exception 'DUPLICATE_ONBOARDING' using errcode='22023'; end if;
 for x in select value from jsonb_array_elements(p->'genres') loop
 if not festibolt_private.catalog_genre(x) then raise exception 'INVALID_ONBOARDING_GENRE' using errcode='22023'; end if; end loop;
 for x in select value from jsonb_array_elements(p->'artistIds') loop
 if not festibolt_private.catalog_uuid(x) then raise exception 'INVALID_ONBOARDING_ARTIST' using errcode='22023'; end if;
 if not exists(select 1 from festibolt_private.catalog_entries where kind='artist' and entity_id=(x#>>'{}')::uuid) then raise exception 'INVALID_ONBOARDING_ARTIST' using errcode='22023'; end if; end loop;
end $$;
create function public.festibolt_onboarding_get(p_account_id uuid) returns jsonb language plpgsql security definer set search_path=''
as $$
declare u uuid:=festibolt_private.require_account(p_account_id); r jsonb;
begin
 select jsonb_build_object('revision',revision::text,'data',data) into r from festibolt_private.onboarding_preferences where account_id=u;return r;
end $$;
create function public.festibolt_onboarding_save(p_account_id uuid,p_revision bigint,p_data jsonb) returns jsonb language plpgsql security definer set search_path=''
as $$
declare u uuid:=festibolt_private.require_account(p_account_id); r festibolt_private.onboarding_preferences%rowtype; s text;
begin
 if p_revision is null or p_revision<0 or p_data is null or octet_length(p_data::text)>4000 then raise exception 'INVALID_ONBOARDING' using errcode='22023'; end if;
 perform festibolt_private.onboarding_validate(p_data);
 if p_revision=0 then insert into festibolt_private.onboarding_preferences(account_id,revision,data) values(u,1,p_data) on conflict(account_id) do nothing returning * into r;
 else update festibolt_private.onboarding_preferences set revision=revision+1,data=p_data,updated_at=clock_timestamp() where account_id=u and revision=p_revision returning * into r;
 end if;
 if found then s:='applied';else s:='conflict';select * into r from festibolt_private.onboarding_preferences where account_id=u;end if;
 return jsonb_build_object('status',s,'revision',coalesce(r.revision,0)::text,'data',coalesce(r.data,'{"genres":[],"artistIds":[],"country":null,"recommendations":false}'::jsonb));
end $$;

-- Privacy intake only. Neither request nor review acknowledgement exports or deletes data.
create function public.festibolt_privacy_list(p_account_id uuid) returns jsonb language plpgsql security definer set search_path=''
as $$
declare u uuid:=festibolt_private.require_account(p_account_id); rows jsonb;
begin
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'kind',r.kind,'status',r.status) order by r.created_at desc,r.id),'[]'::jsonb) into rows from
 (select * from festibolt_private.privacy_requests where account_id=u order by created_at desc,id limit 20) r;return rows;
end $$;
create function public.festibolt_privacy_request(p_account_id uuid,p_request_id uuid,p_kind text) returns jsonb language plpgsql security definer set search_path=''
as $$
declare u uuid:=festibolt_private.require_account(p_account_id); r festibolt_private.privacy_requests%rowtype;
begin
 if p_request_id is null or p_kind is null or p_kind not in ('export','delete') then raise exception 'INVALID_PRIVACY_REQUEST' using errcode='22023'; end if;
 insert into festibolt_private.pilot_accounts(account_id) values(u) on conflict(account_id) do nothing;
 perform 1 from festibolt_private.pilot_accounts where account_id=u for update;
 select * into r from festibolt_private.privacy_requests where id=p_request_id;
 if found then
  if r.account_id<>u or r.kind<>p_kind then raise exception 'PRIVACY_DENIED' using errcode='42501';end if;
 else
  select * into r from festibolt_private.privacy_requests where account_id=u and kind=p_kind and status in ('pending','in_review');
  if not found then
   if (select count(*) from festibolt_private.privacy_requests where account_id=u and created_at>clock_timestamp()-interval '1 day')>=5 then raise exception 'PRIVACY_RATE_LIMIT' using errcode='22023';end if;
   insert into festibolt_private.privacy_requests(id,account_id,kind) values(p_request_id,u,p_kind) returning * into r;
  end if;
 end if;
 return jsonb_build_object('id',r.id,'kind',r.kind,'status',r.status);
end $$;
create function public.festibolt_privacy_cancel(p_account_id uuid,p_request_id uuid) returns jsonb language plpgsql security definer set search_path=''
as $$
declare u uuid:=festibolt_private.require_account(p_account_id);r festibolt_private.privacy_requests%rowtype;
begin
 update festibolt_private.privacy_requests set status='cancelled',updated_at=clock_timestamp() where id=p_request_id and account_id=u and status in ('pending','in_review','cancelled') returning * into r;
 if not found then raise exception 'PRIVACY_DENIED' using errcode='42501';end if;
 return jsonb_build_object('id',r.id,'kind',r.kind,'status',r.status);
end $$;
create function public.festibolt_privacy_queue(p_account_id uuid) returns jsonb language plpgsql security definer set search_path=''
as $$
declare u uuid:=festibolt_private.require_account(p_account_id); rows jsonb;
begin
 if not festibolt_private.operator_has(u,'privacy_operator') then raise exception 'PRIVACY_DENIED' using errcode='42501';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'kind',r.kind,'status',r.status) order by r.created_at,r.id),'[]'::jsonb) into rows
 from (select * from festibolt_private.privacy_requests where status in ('pending','in_review') order by created_at,id limit 50) r;return rows;
end $$;
create function public.festibolt_privacy_ack(p_account_id uuid,p_request_id uuid) returns jsonb language plpgsql security definer set search_path=''
as $$
declare u uuid:=festibolt_private.require_account(p_account_id);r festibolt_private.privacy_requests%rowtype;
begin
 if not festibolt_private.operator_has(u,'privacy_operator') then raise exception 'PRIVACY_DENIED' using errcode='42501';end if;
 update festibolt_private.privacy_requests set status='in_review',reviewer_id=coalesce(reviewer_id,u),updated_at=clock_timestamp() where id=p_request_id and account_id<>u and (status='pending' or (status='in_review' and reviewer_id=u)) returning * into r;
 if not found then raise exception 'PRIVACY_DENIED' using errcode='42501';end if;
 return jsonb_build_object('id',r.id,'kind',r.kind,'status',r.status);
end $$;

revoke all on function festibolt_private.operator_has(uuid,text),festibolt_private.catalog_exact(jsonb,text[]),festibolt_private.catalog_text(jsonb,int),festibolt_private.catalog_uuid(jsonb),festibolt_private.catalog_country(jsonb),festibolt_private.catalog_genre(jsonb),festibolt_private.catalog_instant(jsonb),festibolt_private.catalog_validate(jsonb),festibolt_private.onboarding_validate(jsonb) from public,anon,authenticated,service_role;
revoke all on function public.festibolt_catalog_page(uuid,bigint,text,uuid,int),public.festibolt_catalog_submit(uuid,uuid,bigint,jsonb),public.festibolt_catalog_proposals(uuid,uuid,int),public.festibolt_catalog_decide(uuid,uuid,text),public.festibolt_onboarding_get(uuid),public.festibolt_onboarding_save(uuid,bigint,jsonb),public.festibolt_privacy_list(uuid),public.festibolt_privacy_request(uuid,uuid,text),public.festibolt_privacy_cancel(uuid,uuid),public.festibolt_privacy_queue(uuid),public.festibolt_privacy_ack(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.festibolt_catalog_page(uuid,bigint,text,uuid,int),public.festibolt_catalog_submit(uuid,uuid,bigint,jsonb),public.festibolt_catalog_proposals(uuid,uuid,int),public.festibolt_catalog_decide(uuid,uuid,text),public.festibolt_onboarding_get(uuid),public.festibolt_onboarding_save(uuid,bigint,jsonb),public.festibolt_privacy_list(uuid),public.festibolt_privacy_request(uuid,uuid,text),public.festibolt_privacy_cancel(uuid,uuid),public.festibolt_privacy_queue(uuid),public.festibolt_privacy_ack(uuid,uuid) to authenticated;
commit;
