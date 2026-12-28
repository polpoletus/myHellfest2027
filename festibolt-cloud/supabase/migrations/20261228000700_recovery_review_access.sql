-- Reopen independently reviewed positive grants atomically, never trust the restored grant rows.
begin;
create function festibolt_private.recovery_finish_reviewed(p_epoch uuid,p_accounts uuid[],p_operators jsonb,p_groups jsonb,p_members jsonb) returns void language plpgsql set search_path='' as $$
declare x jsonb; a uuid; g uuid;  reviewed_owner uuid; r text;
begin
 -- Existing recovery_finish checks the epoch, account array and quarantine. Any later
 -- validation/write error rolls back the entire operation, including the reopening.
 if jsonb_typeof(p_operators) is distinct from 'array' or jsonb_typeof(p_groups) is distinct from 'array' or jsonb_typeof(p_members) is distinct from 'array' then raise exception 'INVALID_REVIEWED_GRANTS' using errcode='22023';end if;
 perform festibolt_private.recovery_finish(p_epoch,p_accounts);
 for x in select value from jsonb_array_elements(p_operators) loop
  if jsonb_typeof(x) is distinct from 'object' or (x-'account_id'-'role')<>'{}'::jsonb then raise exception 'INVALID_REVIEWED_GRANTS' using errcode='22023';end if;
  a:=(x->>'account_id')::uuid;r:=x->>'role';
  if a is null or not(a=any(p_accounts)) or r is null or r not in ('catalog_editor','catalog_reviewer','privacy_operator') then raise exception 'INVALID_REVIEWED_GRANTS' using errcode='22023';end if;
  insert into festibolt_private.operator_roles(account_id,role) values(a,r);
 end loop;
 for x in select value from jsonb_array_elements(p_groups) loop
  if jsonb_typeof(x) is distinct from 'object' or (x-'group_id'-'owner_id')<>'{}'::jsonb then raise exception 'INVALID_REVIEWED_GRANTS' using errcode='22023';end if;
  g:=(x->>'group_id')::uuid;reviewed_owner:=(x->>'owner_id')::uuid;
  if reviewed_owner is null or not(reviewed_owner=any(p_accounts)) then raise exception 'INVALID_REVIEWED_GRANTS' using errcode='22023';end if;
  update festibolt_private.social_groups s set archived=false where s.id=g and s.owner_id=reviewed_owner and s.archived;
  if not found then raise exception 'INVALID_REVIEWED_GRANTS' using errcode='22023';end if;
 end loop;
 for x in select value from jsonb_array_elements(p_members) loop
  if jsonb_typeof(x) is distinct from 'object' or (x-'group_id'-'account_id'-'role')<>'{}'::jsonb then raise exception 'INVALID_REVIEWED_GRANTS' using errcode='22023';end if;
  g:=(x->>'group_id')::uuid;a:=(x->>'account_id')::uuid;r:=x->>'role';
  if a is null or not(a=any(p_accounts)) or r is null or r not in ('member','moderator') or not exists(select 1 from festibolt_private.social_groups s where s.id=g and not s.archived and s.owner_id<>a) then raise exception 'INVALID_REVIEWED_GRANTS' using errcode='22023';end if;
  -- Only existing restored membership is eligible; missing grants require new invitation.
  update festibolt_private.group_members m set status='active',role=r where m.group_id=g and m.account_id=a and m.status='revoked';
  if not found then raise exception 'INVALID_REVIEWED_GRANTS' using errcode='22023';end if;
 end loop;
end$$;
revoke all on function festibolt_private.recovery_finish_reviewed(uuid,uuid[],jsonb,jsonb,jsonb) from public,anon,authenticated,service_role;
commit;
