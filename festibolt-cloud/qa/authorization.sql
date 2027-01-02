-- FestiBolt-LAB after migration 00400. Synthetic claims, no JWT validation.
-- Fail if the RPC inventory, the early admission check or the privilege model changes.
begin;
set local statement_timeout='15s';
insert into auth.users(id,aud,role,email,email_confirmed_at)
select ('f1000000-0000-4000-8000-00000000000'||i)::uuid,'authenticated','authenticated',
       'qa-admission-'||i||'@example.invalid',case when i<>3 then now() end
from generate_series(1,4) as q(i);
-- Synthetic SQL-session fixtures; rolled back with the test.
insert into auth.sessions(id,user_id,created_at) select id,id,clock_timestamp() from auth.users where id in ('f1000000-0000-4000-8000-000000000001','f1000000-0000-4000-8000-000000000002','f1000000-0000-4000-8000-000000000003','f1000000-0000-4000-8000-000000000004');
insert into festibolt_private.pilot_allowlist(account_id,active)
values ('f1000000-0000-4000-8000-000000000001',true),
       ('f1000000-0000-4000-8000-000000000002',true),
       ('f1000000-0000-4000-8000-000000000003',true);
do $$
declare r text; f record; t record;
begin
 if (select count(*) from pg_class where relnamespace='festibolt_private'::regnamespace and relkind in ('r','p')) <> 32 then
  raise exception 'unexpected table count'; end if;
 foreach r in array array['anon','authenticated','service_role'] loop
  if has_schema_privilege(r,'festibolt_private','USAGE,CREATE') then raise exception 'schema grant %',r; end if;
  for t in select oid,relname,relrowsecurity from pg_class where relnamespace='festibolt_private'::regnamespace and relkind in ('r','p') loop
   if not t.relrowsecurity or has_table_privilege(r,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      or has_any_column_privilege(r,t.oid,'SELECT,INSERT,UPDATE,REFERENCES') then raise exception 'table % role %',t.relname,r; end if;
  end loop;
  for f in select oid,proname,prosecdef,proconfig,pronamespace='public'::regnamespace as rpc from pg_proc
           where pronamespace='festibolt_private'::regnamespace or (pronamespace='public'::regnamespace and starts_with(proname,'festibolt_')) loop
   if has_function_privilege(r,f.oid,'EXECUTE') is distinct from (f.rpc and r='authenticated') then raise exception 'grant % %',f.proname,r; end if;
   if f.rpc and (not f.prosecdef or not coalesce(f.proconfig @> array['search_path=""'],false)) then raise exception 'path or mode %',f.proname; end if;
  end loop;
 end loop;
end $$;
set local role authenticated;
do $$
declare a constant uuid:='f1000000-0000-4000-8000-000000000001';
begin
 perform set_config('request.jwt.claim.sub',a::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'session_id',a,'role','authenticated')::text,true);
 if public.festibolt_pilot_pull(a,0,1)->'items' is distinct from '[]'::jsonb then raise exception 'admission control failed'; end if;
end $$;
reset role;
update festibolt_private.pilot_allowlist set active=false where account_id='f1000000-0000-4000-8000-000000000001';
set local role authenticated;
do $$
declare
 a constant uuid:='f1000000-0000-4000-8000-000000000001';
 b constant uuid:='f1000000-0000-4000-8000-000000000002';
 c constant uuid:='f1000000-0000-4000-8000-000000000003';
 d constant uuid:='f1000000-0000-4000-8000-000000000004';
 f record; scenario record; n int:=0; suffix text;
 names text[]:=array['catalog_decide','catalog_page','catalog_proposals','catalog_submit','forum_groups','forum_page','forum_reports','forum_write',
 'notification_preference_set','notification_preferences','notification_read','notifications_list','onboarding_get','onboarding_save',
 'pilot_pull','pilot_write','pilot_pull_v2','pilot_write_v2','recovery_epoch','privacy_ack','privacy_cancel','privacy_list','privacy_queue','privacy_request','profile_get','profile_save'];
begin
 if (select count(*) from pg_proc where pronamespace='public'::regnamespace and starts_with(proname,'festibolt_')) <> 26 then raise exception 'inventory changed'; end if;
 for scenario in select * from (values (a,a,'revoked'),(b,a,'other account'),(c,c,'unconfirmed'),(d,d,'unlisted'),(null::uuid,b,'missing identity')) as s(actor,target,label) loop
  perform set_config('request.jwt.claim.sub',coalesce(scenario.actor::text,''),true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',scenario.actor,'session_id',scenario.actor,'role','authenticated')::text,true);
  for f in select proname,proargtypes from pg_proc where pronamespace='public'::regnamespace and proname=any(select 'festibolt_'||x from unnest(names) x) loop
   -- All current signatures start with p_account_id. Other arguments deliberately null.
   select coalesce(string_agg(',null::'||format_type(arg,null),'' order by pos),'') into suffix
      from unnest(f.proargtypes) with ordinality as x(arg,pos) where pos>1;
   begin
    execute format('select public.%I($1%s)',f.proname,suffix) using scenario.target;
    raise exception 'admission unexpectedly allowed for % / %',f.proname,scenario.label;
   exception when insufficient_privilege then
    if sqlerrm <> 'FESTIBOLT_AUTH_REQUIRED' then raise; end if;
    n:=n+1;
   end;
  end loop;
 end loop;
 if n<>130 then raise exception 'incomplete admission matrix %',n; end if;
end $$;
reset role;
select 'PASS 26 RPC x 5 admission checks = 130 denials. 32 tables and function grants checked.' as result;
rollback;
