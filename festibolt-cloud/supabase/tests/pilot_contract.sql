-- Run ONLY against a disposable local Supabase database after the migration.
-- psql -v ON_ERROR_STOP=1 "$LOCAL_DB_URL" -f supabase/tests/pilot_contract.sql
-- Synthetic identities and all writes rolled back. Does not test real Auth/JWT/HTTP.
begin;
insert into auth.users(id,aud,role,email,email_confirmed_at)
values ('c0000000-0000-4000-8000-000000000001','authenticated','authenticated','fixture-a@example.invalid',now()),
       ('c0000000-0000-4000-8000-000000000002','authenticated','authenticated','fixture-b@example.invalid',now()),
       ('c0000000-0000-4000-8000-000000000003','authenticated','authenticated','fixture-c@example.invalid',null),
       ('c0000000-0000-4000-8000-000000000004','authenticated','authenticated','fixture-d@example.invalid',now());
-- Synthetic SQL-session fixtures; rolled back with the test.
insert into auth.sessions(id,user_id,created_at) select id,id,clock_timestamp() from auth.users where id in ('c0000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000002','c0000000-0000-4000-8000-000000000003','c0000000-0000-4000-8000-000000000004');
insert into festibolt_private.pilot_allowlist(account_id,active) values
 ('c0000000-0000-4000-8000-000000000001',true),
 ('c0000000-0000-4000-8000-000000000002',true),
 ('c0000000-0000-4000-8000-000000000003',true);

do $$
begin
  if has_schema_privilege('authenticated','festibolt_private','USAGE') then raise exception 'private schema exposed'; end if;
  if has_table_privilege('authenticated','festibolt_private.records','SELECT,INSERT,UPDATE,DELETE') then raise exception 'direct table grants'; end if;
  if has_function_privilege('anon','public.festibolt_pilot_pull(uuid,bigint,integer)','EXECUTE') then raise exception 'anon read grant'; end if;
  if has_function_privilege('anon','public.festibolt_pilot_write(uuid,uuid,text,text,bigint,boolean,jsonb)','EXECUTE') then raise exception 'anon write grant'; end if;
  if (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
       where n.nspname='festibolt_private' and c.relkind='r' and c.relrowsecurity and c.relname in ('pilot_allowlist','pilot_accounts','records','receipts')) <> 4 then raise exception 'missing RLS'; end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub','c0000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"c0000000-0000-4000-8000-000000000001","session_id":"c0000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
do $$
declare
 a constant uuid := 'c0000000-0000-4000-8000-000000000001';
 b constant uuid := 'c0000000-0000-4000-8000-000000000002';
 op constant uuid := 'd0000000-0000-4000-8000-000000000001';
 out1 jsonb; out2 jsonb; page jsonb;
begin
  if public.festibolt_pilot_pull(a,0,10)->'items' <> '[]'::jsonb then raise exception 'A not empty'; end if;
  begin
    perform public.festibolt_pilot_pull(b,0,10);
    raise exception 'cross-account read';
  exception when insufficient_privilege then null; end;
  begin
    perform public.festibolt_pilot_write(b,op,'artist_preference','fixture',0,false,'{"favorite":true}');
    raise exception 'cross-account write';
  exception when insufficient_privilege then null; end;
  out1 := public.festibolt_pilot_write(a,op,'artist_preference','fixture',0,false,'{"favorite":true}');
  if out1->>'status' <> 'applied' or out1->>'revision' <> '1' or out1->>'seq' <> '1' then raise exception 'initial mutation'; end if;
  out2 := public.festibolt_pilot_write(a,op,'artist_preference','fixture',0,false,'{"favorite":true}');
  if out1 <> out2 then raise exception 'retry changed receipt'; end if;
  begin
    perform public.festibolt_pilot_write(a,op,'artist_preference','fixture',0,false,'{"favorite":false}');
    raise exception 'id reuse accepted';
  exception when invalid_parameter_value then null; end;
  out2 := public.festibolt_pilot_write(a,'d0000000-0000-4000-8000-000000000002','artist_preference','fixture',0,false,'{"favorite":false}');
  if out2->>'status' <> 'conflict' or out2->>'revision' <> '1' then raise exception 'stale edit accepted'; end if;
  out2 := public.festibolt_pilot_write(a,'d0000000-0000-4000-8000-000000000003','concert','fixture-concert',0,false,'{"title":"Test"}');
  if out2->>'seq' <> '2' then raise exception 'retry or conflict advanced sequence'; end if;
  page := public.festibolt_pilot_pull(a,0,1);
  if page->>'has_more' <> 'true' or page->>'next_cursor' <> '1' then raise exception 'pagination 1'; end if;
  page := public.festibolt_pilot_pull(a,1,1);
  if page->>'has_more' <> 'false' or page->>'next_cursor' <> '2' then raise exception 'pagination 2'; end if;
  out2 := public.festibolt_pilot_write(a,'d0000000-0000-4000-8000-000000000004','artist_preference','fixture',1,true,null);
  if out2->>'revision' <> '2' or out2->>'deleted' <> 'true' then raise exception 'tombstone'; end if;
  page := public.festibolt_pilot_pull(a,2,10);
  if page#>>'{items,0,deleted}' <> 'true' or page#>'{items,0,payload}' <> 'null'::jsonb then raise exception 'deleted payload leaked'; end if;
  out2 := public.festibolt_pilot_write(a,'d0000000-0000-4000-8000-000000000005','artist_preference','fixture',1,false,'{"favorite":false}');
  if out2->>'status' <> 'conflict' then raise exception 'stale resurrection'; end if;
  begin
    perform public.festibolt_pilot_pull(a,999,10);
    raise exception 'future cursor accepted';
  exception when invalid_parameter_value then null; end;
end $$;

select set_config('request.jwt.claim.sub','c0000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"c0000000-0000-4000-8000-000000000002","session_id":"c0000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
do $$
declare b constant uuid := 'c0000000-0000-4000-8000-000000000002'; out1 jsonb;
begin
  if public.festibolt_pilot_pull(b,0,10)->'items' <> '[]'::jsonb then raise exception 'A data visible to B'; end if;
  out1 := public.festibolt_pilot_write(b,'d0000000-0000-4000-8000-000000000001','artist_preference','fixture',0,false,'{"favorite":false}');
  if out1->>'revision' <> '1' or out1->>'seq' <> '1' then raise exception 'B collided with A'; end if;
end $$;

select set_config('request.jwt.claim.sub','c0000000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"c0000000-0000-4000-8000-000000000003","session_id":"c0000000-0000-4000-8000-000000000003","role":"authenticated"}',true);
do $$ begin
  begin
    perform public.festibolt_pilot_pull('c0000000-0000-4000-8000-000000000003',0,10);
    raise exception 'unverified account admitted';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','c0000000-0000-4000-8000-000000000004',true);
select set_config('request.jwt.claims','{"sub":"c0000000-0000-4000-8000-000000000004","session_id":"c0000000-0000-4000-8000-000000000004","role":"authenticated"}',true);
do $$ begin
  begin
    perform public.festibolt_pilot_pull('c0000000-0000-4000-8000-000000000004',0,10);
    raise exception 'uninvited account admitted';
  exception when insufficient_privilege then null; end;
end $$;

reset role;
update festibolt_private.pilot_allowlist set active=false where account_id='c0000000-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claim.sub','c0000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"c0000000-0000-4000-8000-000000000001","session_id":"c0000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
do $$ begin
  begin
    perform public.festibolt_pilot_pull('c0000000-0000-4000-8000-000000000001',0,10);
    raise exception 'revoked account admitted';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select 'FestiBolt pilot SQL contract PASS' as result;
rollback;
