-- FestiBolt-LAB. Restore only in isolation; a database cannot itself detect
-- that its entire state was rolled back. Rotate this fence BEFORE exposing it.
begin;
create table festibolt_private.recovery_control (
 singleton boolean primary key default true check(singleton),
 epoch uuid not null default gen_random_uuid(),
 recovering boolean not null default false,
 legacy_enabled boolean not null default true
);
insert into festibolt_private.recovery_control default values;
alter table festibolt_private.recovery_control enable row level security;
revoke all on festibolt_private.recovery_control from public,anon,authenticated,service_role;

create or replace function festibolt_private.require_account(p_account_id uuid)
returns uuid language plpgsql security definer set search_path=''
as $$
declare v_uid uuid := auth.uid();
begin
 -- This SHARE lock lasts through the RPC transaction; a recovery fence waits
 -- for in-flight RPCs to finish and blocks new admissions until complete.
 perform 1 from festibolt_private.recovery_control where singleton and not recovering for share;
 if not found then raise exception 'FESTIBOLT_AUTH_REQUIRED' using errcode='42501';end if;
 if v_uid is null or p_account_id is distinct from v_uid
 or not exists(select 1 from auth.users u where u.id=v_uid and u.email_confirmed_at is not null)
 then raise exception 'FESTIBOLT_AUTH_REQUIRED' using errcode='42501';end if;
 perform 1 from festibolt_private.pilot_allowlist where account_id=v_uid and active for share;
 if not found then raise exception 'FESTIBOLT_AUTH_REQUIRED' using errcode='42501';end if;
 return v_uid;
end $$;

-- Existing logic moved to private schema. Old clients are supported only
-- until the first recovery rotation. No public bypass through the internals.
alter function public.festibolt_pilot_pull(uuid,bigint,integer) set schema festibolt_private;
alter function public.festibolt_pilot_write(uuid,uuid,text,text,bigint,boolean,jsonb) set schema festibolt_private;
revoke all on function festibolt_private.festibolt_pilot_pull(uuid,bigint,integer),
 festibolt_private.festibolt_pilot_write(uuid,uuid,text,text,bigint,boolean,jsonb) from public,anon,authenticated,service_role;

create function public.festibolt_recovery_epoch(p_account_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform festibolt_private.require_account(p_account_id);
 return (select jsonb_build_object('epoch',epoch) from festibolt_private.recovery_control where singleton);
end $$;
create function public.festibolt_pilot_pull_v2(p_account_id uuid,p_epoch uuid,p_after bigint,p_limit integer) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform festibolt_private.require_account(p_account_id);
 if p_epoch is distinct from (select epoch from festibolt_private.recovery_control where singleton)
 then raise exception 'FESTIBOLT_RECOVERY_EPOCH_CHANGED' using errcode='22023';end if;
 return festibolt_private.festibolt_pilot_pull(p_account_id,p_after,p_limit);
end $$;
create function public.festibolt_pilot_write_v2(p_account_id uuid,p_epoch uuid,p_operation_id uuid,p_kind text,p_record_key text,p_expected_revision bigint,p_delete boolean,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform festibolt_private.require_account(p_account_id);
 if p_epoch is distinct from (select epoch from festibolt_private.recovery_control where singleton)
 then raise exception 'FESTIBOLT_RECOVERY_EPOCH_CHANGED' using errcode='22023';end if;
 return festibolt_private.festibolt_pilot_write(p_account_id,p_operation_id,p_kind,p_record_key,p_expected_revision,p_delete,p_payload);
end $$;
create function public.festibolt_pilot_pull(p_account_id uuid,p_after bigint default 0,p_limit integer default 100) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform festibolt_private.require_account(p_account_id);
 if not (select legacy_enabled from festibolt_private.recovery_control where singleton)
 then raise exception 'FESTIBOLT_RECOVERY_EPOCH_REQUIRED' using errcode='22023';end if;
 return festibolt_private.festibolt_pilot_pull(p_account_id,p_after,p_limit);
end $$;
create function public.festibolt_pilot_write(p_account_id uuid,p_operation_id uuid,p_kind text,p_record_key text,p_expected_revision bigint,p_delete boolean,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform festibolt_private.require_account(p_account_id);
 if not (select legacy_enabled from festibolt_private.recovery_control where singleton)
 then raise exception 'FESTIBOLT_RECOVERY_EPOCH_REQUIRED' using errcode='22023';end if;
 return festibolt_private.festibolt_pilot_write(p_account_id,p_operation_id,p_kind,p_record_key,p_expected_revision,p_delete,p_payload);
end $$;

revoke all on function public.festibolt_recovery_epoch(uuid),public.festibolt_pilot_pull_v2(uuid,uuid,bigint,integer),
 public.festibolt_pilot_write_v2(uuid,uuid,uuid,text,text,bigint,boolean,jsonb),
 public.festibolt_pilot_pull(uuid,bigint,integer),public.festibolt_pilot_write(uuid,uuid,text,text,bigint,boolean,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function public.festibolt_recovery_epoch(uuid),public.festibolt_pilot_pull_v2(uuid,uuid,bigint,integer),
 public.festibolt_pilot_write_v2(uuid,uuid,uuid,text,text,bigint,boolean,jsonb),
 public.festibolt_pilot_pull(uuid,bigint,integer),public.festibolt_pilot_write(uuid,uuid,text,text,bigint,boolean,jsonb) to authenticated;

-- Administrative functions are private, invoker-rights and never exposed to
-- clients. Call begin on an ISOLATED restored instance before network access.
create function festibolt_private.recovery_begin() returns uuid
language plpgsql set search_path='' as $$
declare e uuid;
begin
 update festibolt_private.recovery_control set epoch=gen_random_uuid(), recovering=true,legacy_enabled=false where singleton returning epoch into e;
 update festibolt_private.pilot_allowlist set active=false where active;
 -- Restored elevated access is not authoritative. Re-review independently.
 delete from festibolt_private.operator_roles;
 update festibolt_private.social_groups set archived=true where not archived;
 update festibolt_private.group_members set status='revoked' where status<>'revoked';
 return e;
end $$;
-- Allowlist must be supplied from reviewed evidence independent of backup.
-- Empty is valid (closed pilot); null, unknown IDs, duplicates are errors.
create function festibolt_private.recovery_finish(p_epoch uuid,p_reviewed_accounts uuid[]) returns void
language plpgsql set search_path='' as $$
begin
 perform 1 from festibolt_private.recovery_control where singleton and recovering and epoch=p_epoch for update;
 if not found or p_reviewed_accounts is null or array_position(p_reviewed_accounts,null) is not null
 or cardinality(p_reviewed_accounts)<>(select count(distinct x) from unnest(p_reviewed_accounts) x)
 or exists(select 1 from unnest(p_reviewed_accounts) x where not exists(select 1 from auth.users u where u.id=x and u.email_confirmed_at is not null))
 then raise exception 'FESTIBOLT_RECOVERY_INVALID_REVIEW' using errcode='22023';end if;
 update festibolt_private.pilot_allowlist set active=false where active;
 insert into festibolt_private.pilot_allowlist(account_id,active)
 select x,true from unnest(p_reviewed_accounts) x on conflict(account_id) do update set active=true;
 update festibolt_private.recovery_control set recovering=false where singleton;
end $$;
revoke all on function festibolt_private.recovery_begin(),festibolt_private.recovery_finish(uuid,uuid[]) from public,anon,authenticated,service_role;
commit;
