-- Require a live Auth session behind every authenticated application RPC.
begin;
alter table festibolt_private.recovery_control add column session_not_before timestamptz not null default '-infinity';
create or replace function festibolt_private.require_account(p_account_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=auth.uid(); v_session text:=auth.jwt()->>'session_id'; v_cutoff timestamptz;
begin
 select session_not_before into v_cutoff from festibolt_private.recovery_control where singleton and not recovering for share;
 if not found or v_uid is null or p_account_id is distinct from v_uid
 or v_session is null or v_session !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
 or not exists(select 1 from auth.users u where u.id=v_uid and u.email_confirmed_at is not null)
 then raise exception 'FESTIBOLT_AUTH_REQUIRED' using errcode='42501';end if;
 -- A signed JWT can outlive logout. The authoritative session must still exist.
 perform 1 from auth.sessions s where s.id=v_session::uuid and s.user_id=v_uid
 and s.created_at>=v_cutoff and (s.not_after is null or s.not_after>clock_timestamp()) for share;
 if not found then raise exception 'FESTIBOLT_AUTH_REQUIRED' using errcode='42501';end if;
 perform 1 from festibolt_private.pilot_allowlist where account_id=v_uid and active for share;
 if not found then raise exception 'FESTIBOLT_AUTH_REQUIRED' using errcode='42501';end if;
 return v_uid;
end $$;
-- Set a new cutoff atomically at reopening; restored sessions must not work.
create or replace function festibolt_private.recovery_finish(p_epoch uuid,p_reviewed_accounts uuid[]) returns void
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
 update festibolt_private.recovery_control set recovering=false,session_not_before=clock_timestamp() where singleton;
end $$;
-- Platform trigger helper is not a client RPC. Preserve trigger operation.
do $$begin if to_regprocedure('public.rls_auto_enable()') is not null then execute 'revoke execute on function public.rls_auto_enable() from public,anon,authenticated,service_role';end if;end$$;
commit;
