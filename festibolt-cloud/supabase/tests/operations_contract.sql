-- Disposable Supabase local only, after migrations 00100 through 00400. Roll back fixtures.
begin;
insert into auth.users(id,aud,role,email,email_confirmed_at) values
 ('74000000-0000-4000-8000-000000000001','authenticated','authenticated','editor@example.invalid',now()),
 ('74000000-0000-4000-8000-000000000002','authenticated','authenticated','reviewer@example.invalid',now()),
 ('74000000-0000-4000-8000-000000000003','authenticated','authenticated','user@example.invalid',now()),
 ('74000000-0000-4000-8000-000000000004','authenticated','authenticated','privacy@example.invalid',now());
-- Synthetic SQL-session fixtures; rolled back with the test.
insert into auth.sessions(id,user_id,created_at) select id,id,clock_timestamp() from auth.users where id in ('74000000-0000-4000-8000-000000000001','74000000-0000-4000-8000-000000000002','74000000-0000-4000-8000-000000000003','74000000-0000-4000-8000-000000000004');
insert into festibolt_private.pilot_allowlist(account_id,active) select id,true from auth.users where id in
 ('74000000-0000-4000-8000-000000000001','74000000-0000-4000-8000-000000000002','74000000-0000-4000-8000-000000000003','74000000-0000-4000-8000-000000000004');
insert into festibolt_private.operator_roles(account_id,role) values
 ('74000000-0000-4000-8000-000000000001','catalog_editor'),
 ('74000000-0000-4000-8000-000000000001','catalog_reviewer'),
 ('74000000-0000-4000-8000-000000000002','catalog_reviewer'),
 ('74000000-0000-4000-8000-000000000004','privacy_operator');
do $$
declare t record; r text; f record;
begin
 if (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='festibolt_private' and c.relkind='r' and c.relrowsecurity)<>32 then raise exception 'missing RLS';end if;
 for t in select c.oid,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='festibolt_private' and c.relkind='r' loop
  foreach r in array array['anon','authenticated','service_role'] loop
   if has_table_privilege(r,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then raise exception 'direct grant %, %',r,t.relname;end if;
  end loop;
 end loop;
 for f in select p.oid,p.proname,n.nspname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where
 (n.nspname='public' and (p.proname like 'festibolt_catalog_%' or p.proname like 'festibolt_onboarding_%' or p.proname like 'festibolt_privacy_%'))
 or (n.nspname='festibolt_private' and (p.proname like 'catalog_%' or p.proname in ('operator_has','onboarding_validate'))) loop
  if has_function_privilege('anon',f.oid,'EXECUTE') or has_function_privilege('service_role',f.oid,'EXECUTE') then raise exception 'unexpected execute %',f.proname;end if;
  if f.nspname='festibolt_private' and has_function_privilege('authenticated',f.oid,'EXECUTE') then raise exception 'private helper exposed %',f.proname;end if;
 end loop;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub','74000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"74000000-0000-4000-8000-000000000001","session_id":"74000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
do $$
declare u constant uuid:='74000000-0000-4000-8000-000000000001'; p constant uuid:='74000000-0000-4000-8000-000000000010'; v jsonb; w jsonb;
 c jsonb:='[
 {"kind":"appearance","id":"74000000-0000-4000-8000-000000000023","expectedRevision":"0","data":{"editionId":"74000000-0000-4000-8000-000000000022","artistId":"74000000-0000-4000-8000-000000000021","legacyKey":"fixture-set","stage":"A","startsAt":"2027-06-10T23:30:00Z","endsAt":"2027-06-11T00:30:00Z","status":"confirmed"},"sourceUrl":"https://example.invalid/fixture"},
 {"kind":"edition","id":"74000000-0000-4000-8000-000000000022","expectedRevision":"0","data":{"festivalKey":"fixture-operations","year":2027,"name":"Fixture festival","country":"ES","timezone":"Europe/Madrid"},"sourceUrl":"https://example.invalid/fixture"},
 {"kind":"artist","id":"74000000-0000-4000-8000-000000000021","expectedRevision":"0","data":{"name":"Fixture artist","country":"ES","genre":"metal"},"sourceUrl":"https://example.invalid/fixture"}
 ]'::jsonb;
begin
 v:=public.festibolt_catalog_submit(u,p,0,c);
 if v->>'status' is distinct from 'submitted' then raise exception 'submit failed';end if;
 w:=public.festibolt_catalog_submit(u,p,0,c);if w is distinct from v then raise exception 'submission not idempotent';end if;
 if jsonb_array_length(public.festibolt_catalog_page(u,null,null,null,10)->'items')<>0 then raise exception 'draft leaked';end if;
 begin
  perform public.festibolt_catalog_decide(u,p,'publish');raise exception 'self approval';
 exception when insufficient_privilege then null;end;
 v:=public.festibolt_catalog_submit(u,'74000000-0000-4000-8000-000000000011',0,'[{"kind":"artist","id":"74000000-0000-4000-8000-000000000024","expectedRevision":"0","data":{"name":"Second artist","country":null,"genre":null},"sourceUrl":"https://example.invalid/fixture"}]');
 if v->>'status' is distinct from 'submitted' then raise exception 'second submit';end if;
end $$;

select set_config('request.jwt.claim.sub','74000000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"74000000-0000-4000-8000-000000000003","session_id":"74000000-0000-4000-8000-000000000003","role":"authenticated"}',true);
do $$
declare u constant uuid:='74000000-0000-4000-8000-000000000003';v jsonb;
begin
 begin perform public.festibolt_catalog_proposals(u,null,10);raise exception 'ordinary account accessed drafts';exception when insufficient_privilege then null;end;
 begin perform public.festibolt_catalog_decide(u,'74000000-0000-4000-8000-000000000010','publish');raise exception 'ordinary account published';exception when insufficient_privilege then null;end;
 if public.festibolt_catalog_page(u,null,null,null,10)->>'generation' is distinct from '0' then raise exception 'unreviewed generation';end if;
end $$;

select set_config('request.jwt.claim.sub','74000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"74000000-0000-4000-8000-000000000002","session_id":"74000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
do $$
declare u constant uuid:='74000000-0000-4000-8000-000000000002'; v jsonb; w jsonb;
begin
 if jsonb_array_length(public.festibolt_catalog_proposals(u,null,10)->'items')<>2 then raise exception 'review queue';end if;
 v:=public.festibolt_catalog_decide(u,'74000000-0000-4000-8000-000000000010','publish');
 if v->>'status' is distinct from 'published' then raise exception 'publication failed';end if;
 w:=public.festibolt_catalog_decide(u,'74000000-0000-4000-8000-000000000010','publish');if w is distinct from v then raise exception 'publish retry';end if;
 v:=public.festibolt_catalog_decide(u,'74000000-0000-4000-8000-000000000011','publish');
 if v->>'status' is distinct from 'stale' then raise exception 'stale batch accepted';end if;
 v:=public.festibolt_catalog_page(u,0,null,null,10);if v->>'status' is distinct from 'restart_required' then raise exception 'mixed snapshot';end if;
 v:=public.festibolt_catalog_page(u,null,null,null,1);
 if v->>'generation' is distinct from '1' or v->>'hasMore' is distinct from 'true' or jsonb_array_length(v->'items')<>1 then raise exception 'catalog pagination';end if;
end $$;

select set_config('request.jwt.claim.sub','74000000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"74000000-0000-4000-8000-000000000003","session_id":"74000000-0000-4000-8000-000000000003","role":"authenticated"}',true);
do $$
declare u constant uuid:='74000000-0000-4000-8000-000000000003'; p constant uuid:='74000000-0000-4000-8000-000000000030'; v jsonb;w jsonb;
begin
 v:=public.festibolt_onboarding_save(u,0,'{"genres":["metal"],"artistIds":["74000000-0000-4000-8000-000000000021"],"country":null,"recommendations":false}');
 if v->>'status' is distinct from 'applied' then raise exception 'onboarding save';end if;
 w:=public.festibolt_onboarding_save(u,0,'{"genres":[],"artistIds":[],"country":"ES","recommendations":false}');
 if w->>'status' is distinct from 'conflict' then raise exception 'onboarding CAS';end if;
 begin perform public.festibolt_onboarding_get('74000000-0000-4000-8000-000000000001');raise exception 'cross-account onboarding';exception when insufficient_privilege then null;end;
 v:=public.festibolt_privacy_request(u,p,'delete');w:=public.festibolt_privacy_request(u,'74000000-0000-4000-8000-000000000031','delete');
 if v->>'status' is distinct from 'pending' or v is distinct from w then raise exception 'privacy request dedup';end if;
 begin perform public.festibolt_privacy_queue(u);raise exception 'ordinary account accessed queue';exception when insufficient_privilege then null;end;
end $$;

select set_config('request.jwt.claim.sub','74000000-0000-4000-8000-000000000004',true);
select set_config('request.jwt.claims','{"sub":"74000000-0000-4000-8000-000000000004","session_id":"74000000-0000-4000-8000-000000000004","role":"authenticated"}',true);
do $$
declare u constant uuid:='74000000-0000-4000-8000-000000000004';p constant uuid:='74000000-0000-4000-8000-000000000030';v jsonb;
begin
 v:=public.festibolt_privacy_queue(u);if jsonb_array_length(v)<>1 or (v->0)?'accountId' then raise exception 'privacy queue';end if;
 v:=public.festibolt_privacy_ack(u,p);if v->>'status' is distinct from 'in_review' then raise exception 'privacy ack';end if;
 begin perform public.festibolt_privacy_cancel(u,p);raise exception 'operator cancelled other account';exception when insufficient_privilege then null;end;
end $$;

select set_config('request.jwt.claim.sub','74000000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"74000000-0000-4000-8000-000000000003","session_id":"74000000-0000-4000-8000-000000000003","role":"authenticated"}',true);
do $$
declare u constant uuid:='74000000-0000-4000-8000-000000000003';v jsonb;
begin
 v:=public.festibolt_privacy_cancel(u,'74000000-0000-4000-8000-000000000030');if v->>'status' is distinct from 'cancelled' then raise exception 'cancel failed';end if;
 if public.festibolt_onboarding_get(u)->>'revision' is distinct from '1' then raise exception 'account data deleted';end if;
end $$;
reset role;
do $$ begin
 if (select count(*) from festibolt_private.catalog_entries)<>3 then raise exception 'partial or duplicate catalog';end if;
 if not exists(select 1 from festibolt_private.festival_appearances where id='74000000-0000-4000-8000-000000000023' and announced_at is null and not announcement_verified) then raise exception 'catalog wrongly verified announcement';end if;
end $$;
select 'FestiBolt operations SQL contract PASS' as result;
rollback;
