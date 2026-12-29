-- R56: review-only candidate. Apply only after independent tests and approval.
-- Isolated owned profile record; does not change legacy onboarding or pilot sync kinds.
begin;
create table festibolt_private.music_profiles (
 account_id uuid primary key references auth.users(id) on delete cascade,
 revision bigint not null check (revision>0),
 data jsonb not null check (jsonb_typeof(data)='object'),
 updated_at timestamptz not null default clock_timestamp()
);
alter table festibolt_private.music_profiles enable row level security;
revoke all on table festibolt_private.music_profiles from public, anon, authenticated, service_role;
-- JavaScript String.length counts UTF-16 code units, not Unicode code points.
-- Supplementary characters need two units so an admitted record can be read by the PWA.
create function festibolt_private.music_profile_utf16_length(p text) returns integer
language sql immutable strict set search_path='' as $$
 select length(p)+(select count(*)::integer from regexp_split_to_table(p,'') as c(ch) where ascii(ch)>65535)
$$;
create function festibolt_private.music_profile_validate(p jsonb) returns void
language plpgsql set search_path='' as $$
begin
 if p is null or octet_length(p::text)>20000 or jsonb_typeof(p) is distinct from 'object' then
   raise exception 'INVALID_MUSIC_PROFILE' using errcode='22023'; end if;
 if not (p ?& array['done','genres','artists','city','country','radius'])
 or (select count(*) from jsonb_object_keys(p))<>6
 or p->'done' is distinct from 'true'::jsonb
 or jsonb_typeof(p->'genres') is distinct from 'array'
 or jsonb_typeof(p->'artists') is distinct from 'array'
 or jsonb_typeof(p->'city') is distinct from 'string'
 or jsonb_typeof(p->'country') is distinct from 'string'
 or jsonb_typeof(p->'radius') is distinct from 'string'
 or festibolt_private.music_profile_utf16_length(p->>'city')>120 or (p->>'country') not in ('','ES','FR','GB','DE','NL','BE','PT','IT','CH','AT','CZ','PL','DK','SE','NO','FI','IE','HU','GR','RO','LU','LV','EE','LT','HR','SI','SK','BG','IS','MT','CY','RS','UA','AL','BA','ME','MK','MD','BY','TR','US','CA','MX','AR','BR','CL','CO','AU','JP','NZ','IN','ZA','OTHER')
 or (p->>'radius') not in ('50','250','country','europe','world')
 then raise exception 'INVALID_MUSIC_PROFILE' using errcode='22023'; end if;
 if jsonb_array_length(p->'genres')>20 or jsonb_array_length(p->'artists')>50
 or (select count(distinct value) from jsonb_array_elements(p->'genres'))<>jsonb_array_length(p->'genres')
 or (select count(distinct value) from jsonb_array_elements(p->'artists'))<>jsonb_array_length(p->'artists')
 or exists(select 1 from jsonb_array_elements(p->'genres') as g(v) where jsonb_typeof(v)<>'string' or v#>>'{}' not in ('family:rock','family:metal','family:pop','family:electronic','family:rap','family:flamenco','family:folk','family:soul','family:jazz','family:reggae','family:latin','family:world','family:other','family:unknown'))
 or exists(select 1 from jsonb_array_elements(p->'artists') as a(v) where jsonb_typeof(v)<>'string' or festibolt_private.music_profile_utf16_length(v#>>'{}') not between 1 and 300 or v#>>'{}' in ('__proto__','constructor','prototype'))
 then raise exception 'INVALID_MUSIC_PROFILE' using errcode='22023'; end if;
end $$;
create function public.festibolt_music_profile_get(p_account_id uuid,p_epoch uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=festibolt_private.require_account(p_account_id); r festibolt_private.music_profiles%rowtype;
begin
 if p_epoch is distinct from (select epoch from festibolt_private.recovery_control where singleton) then
 raise exception 'FESTIBOLT_RECOVERY_EPOCH_CHANGED' using errcode='42501';end if;
 select * into r from festibolt_private.music_profiles where account_id=u;
 return jsonb_build_object('revision',coalesce(r.revision,0)::text,'data',r.data);
end $$;
create function public.festibolt_music_profile_save(p_account_id uuid,p_epoch uuid,p_revision bigint,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=festibolt_private.require_account(p_account_id); r festibolt_private.music_profiles%rowtype; outcome text;
begin
 if p_epoch is distinct from (select epoch from festibolt_private.recovery_control where singleton) then
 raise exception 'FESTIBOLT_RECOVERY_EPOCH_CHANGED' using errcode='42501';end if;
 if p_revision is null or p_revision<0 then raise exception 'INVALID_REVISION' using errcode='22023';end if;
 perform festibolt_private.music_profile_validate(p_data);
 if p_revision=0 then
   insert into festibolt_private.music_profiles(account_id,revision,data) values(u,1,p_data)
   on conflict(account_id) do nothing returning * into r;
 else
   update festibolt_private.music_profiles set revision=revision+1,data=p_data,updated_at=clock_timestamp()
   where account_id=u and revision=p_revision returning * into r;
 end if;
 if found then outcome:='applied';else
   outcome:='conflict';select * into r from festibolt_private.music_profiles where account_id=u;
 end if;
 return jsonb_build_object('status',outcome,'revision',coalesce(r.revision,0)::text,'data',r.data);
end $$;
revoke all on function festibolt_private.music_profile_utf16_length(text),festibolt_private.music_profile_validate(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.festibolt_music_profile_get(uuid,uuid),public.festibolt_music_profile_save(uuid,uuid,bigint,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.festibolt_music_profile_get(uuid,uuid),public.festibolt_music_profile_save(uuid,uuid,bigint,jsonb) to authenticated;
commit;
