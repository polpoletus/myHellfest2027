begin;
do $$ declare v jsonb:='{"admissions":[{"account_id":"a0000000-0000-4000-8000-000000000001","active":true}],"operators":[],"groups":[],"memberships":[]}'::jsonb; a jsonb;b jsonb;
begin
 a:=festibolt_recovery.append_inventory('synthetic-qa',0,'initial',v);
 v:=jsonb_set(v,'{admissions,0,active}','false');
 b:=festibolt_recovery.append_inventory('synthetic-qa',1,'revocation',v);
 if a->>'revision'<>'1' or b->>'revision'<>'2' or (select previous_digest from festibolt_recovery.inventory_history where source_project='synthetic-qa' and revision=2)<>a->>'digest' then raise exception 'chain';end if;
 begin perform festibolt_recovery.append_inventory('synthetic-qa',1,'reconciliation',v);raise exception 'stale accepted';exception when serialization_failure then null;end;
 begin perform festibolt_recovery.append_inventory('synthetic-qa',2,'reconciliation',v||'{"password":"forbidden"}');raise exception 'unexpected field accepted';exception when invalid_parameter_value then null;end;
 begin perform festibolt_recovery.append_inventory('synthetic-qa',2,'reconciliation',jsonb_set(v,'{admissions}',(v->'admissions')||(v->'admissions')));raise exception 'duplicate accepted';exception when invalid_parameter_value then null;end;
 begin update festibolt_recovery.inventory_history set purpose='initial' where source_project='synthetic-qa' and revision=2;raise exception 'rewrite accepted';exception when insufficient_privilege then null;end;
 begin delete from festibolt_recovery.inventory_history where source_project='synthetic-qa';raise exception 'delete accepted';exception when insufficient_privilege then null;end;
 if exists(select from pg_roles where rolname in ('anon','authenticated','service_role') and (has_schema_privilege(rolname,'festibolt_recovery','USAGE') or has_table_privilege(rolname,'festibolt_recovery.inventory_history','SELECT') or has_function_privilege(rolname,'festibolt_recovery.append_inventory(text,bigint,text,jsonb)','EXECUTE'))) then raise exception 'grant leak';end if;
 if (select inventory#>>'{admissions,0,active}' from festibolt_recovery.inventory_history where source_project='synthetic-qa' order by revision desc limit 1)<>'false' then raise exception 'revocation lost';end if;
end$$;
select 'PASS version, chain, stale CAS, unexpected data, duplicates, rewrite, delete, grants, revocation' result;
rollback;
