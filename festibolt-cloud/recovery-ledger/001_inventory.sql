-- Apply only to the independent FestiBolt-Recovery-LAB project.
begin;
create schema festibolt_recovery;
revoke all on schema festibolt_recovery from public,anon,authenticated,service_role;
create table festibolt_recovery.inventory_history(
 source_project text not null check(source_project ~ '^[a-z0-9-]{1,80}$'),
 revision bigint not null check(revision>0), recorded_at timestamptz not null default clock_timestamp(),
 purpose text not null check(purpose in ('initial','admission_change','revocation','recovery_review','reconciliation')),
 inventory jsonb not null,
 previous_digest text not null,
 digest text not null,
 primary key(source_project,revision));
alter table festibolt_recovery.inventory_history enable row level security;
revoke all on festibolt_recovery.inventory_history from public,anon,authenticated,service_role;
create function festibolt_recovery.inventory_valid(v jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare x jsonb; k text; seen text[]; ident text; id_pattern text:='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
 if jsonb_typeof(v) is distinct from 'object' or (v-'admissions'-'operators'-'groups'-'memberships')<>'{}'::jsonb then return false;end if;
 foreach k in array array['admissions','operators','groups','memberships'] loop
  if jsonb_typeof(v->k) is distinct from 'array' or jsonb_array_length(v->k)>50000 then return false;end if;
  seen:='{}';
  for x in select value from jsonb_array_elements(v->k) loop
   if jsonb_typeof(x) is distinct from 'object' then return false;end if;
   if k='admissions' then
    if (x-'account_id'-'active')<>'{}'::jsonb or coalesce(x->>'account_id','') !~ id_pattern or jsonb_typeof(x->'active') is distinct from 'boolean' then return false;end if;
    ident:=x->>'account_id';
   elsif k='operators' then
    if (x-'account_id'-'role')<>'{}'::jsonb or coalesce(x->>'account_id','') !~ id_pattern or coalesce(x->>'role','') not in ('catalog_editor','catalog_reviewer','privacy_operator') then return false;end if;
    ident:=(x->>'account_id')||':'||(x->>'role');
   elsif k='groups' then
    if (x-'group_id'-'owner_id'-'archived')<>'{}'::jsonb or coalesce(x->>'group_id','') !~ id_pattern or coalesce(x->>'owner_id','') !~ id_pattern or jsonb_typeof(x->'archived') is distinct from 'boolean' then return false;end if;
    ident:=x->>'group_id';
   else
    if (x-'group_id'-'account_id'-'role'-'status')<>'{}'::jsonb or coalesce(x->>'group_id','') !~ id_pattern or coalesce(x->>'account_id','') !~ id_pattern or coalesce(x->>'role','') not in ('member','moderator') or coalesce(x->>'status','') not in ('active','invited','revoked') then return false;end if;
    ident:=(x->>'group_id')||':'||(x->>'account_id');
   end if;
   if ident=any(seen) then return false;end if;seen:=array_append(seen,ident);
  end loop;
 end loop;
 return true;
end $$;
create function festibolt_recovery.append_inventory(p_source text,p_expected_revision bigint,p_purpose text,p_inventory jsonb) returns jsonb language plpgsql set search_path='' as $$
declare rev bigint; prev text; d text;
begin
 if p_source is null or p_source !~ '^[a-z0-9-]{1,80}$' or p_expected_revision is null or p_expected_revision<0 or p_purpose is null or p_purpose not in ('initial','admission_change','revocation','recovery_review','reconciliation') or not festibolt_recovery.inventory_valid(p_inventory) then raise exception 'INVALID_INVENTORY' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_source,0));
 select revision,digest into rev,prev from festibolt_recovery.inventory_history where source_project=p_source order by revision desc limit 1;
 rev:=coalesce(rev,0);prev:=coalesce(prev,repeat('0',64));
 if rev<>p_expected_revision then raise exception 'INVENTORY_REVISION_CONFLICT' using errcode='40001';end if;
 if (rev=0)<>(p_purpose='initial') then raise exception 'INVENTORY_INITIAL_REQUIRED' using errcode='22023';end if;
 d:=encode(sha256(convert_to(jsonb_build_array(p_source,rev+1,p_purpose,p_inventory,prev)::text,'UTF8')),'hex');
 insert into festibolt_recovery.inventory_history(source_project,revision,purpose,inventory,previous_digest,digest) values(p_source,rev+1,p_purpose,p_inventory,prev,d);
 return jsonb_build_object('revision',(rev+1)::text,'digest',d);
end $$;
create function festibolt_recovery.reject_history_mutation() returns trigger language plpgsql set search_path='' as $$begin raise exception 'INVENTORY_APPEND_ONLY' using errcode='42501';end$$;
create trigger inventory_append_only before update or delete or truncate on festibolt_recovery.inventory_history for each statement execute function festibolt_recovery.reject_history_mutation();
revoke all on all functions in schema festibolt_recovery from public,anon,authenticated,service_role;
commit;
