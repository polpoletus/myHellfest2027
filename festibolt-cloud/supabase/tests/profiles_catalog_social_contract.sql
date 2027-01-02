-- Disposable local Supabase only; run after both migrations. All fixtures roll back.
begin;
insert into auth.users(id,aud,role,email,email_confirmed_at) values
 ('e0000000-0000-4000-8000-000000000001','authenticated','authenticated','profile-a@example.invalid',now()),
 ('e0000000-0000-4000-8000-000000000002','authenticated','authenticated','profile-b@example.invalid',now()),
 ('e0000000-0000-4000-8000-000000000003','authenticated','authenticated','profile-c@example.invalid',null),
 ('e0000000-0000-4000-8000-000000000004','authenticated','authenticated','profile-d@example.invalid',now());
-- Synthetic SQL-session fixtures; rolled back with the test.
insert into auth.sessions(id,user_id,created_at) select id,id,clock_timestamp() from auth.users where id in ('e0000000-0000-4000-8000-000000000001','e0000000-0000-4000-8000-000000000002','e0000000-0000-4000-8000-000000000003','e0000000-0000-4000-8000-000000000004');
insert into festibolt_private.pilot_allowlist(account_id,active) values
 ('e0000000-0000-4000-8000-000000000001',true),
 ('e0000000-0000-4000-8000-000000000002',true),
 ('e0000000-0000-4000-8000-000000000003',true);
do $$
declare t record; r text;
begin
  if (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='festibolt_private' and c.relkind='r' and c.relrowsecurity and c.relname in ('pilot_allowlist','pilot_accounts','records','receipts','profiles','artists','artist_external_ids','artist_legacy_links','festival_editions','festival_appearances','friend_links','friend_plans','friend_plan_picks','friend_plan_grants','social_groups','group_members','group_threads','group_posts','predictions','prediction_picks')) <> 20 then raise exception 'missing RLS'; end if;
  for t in select c.oid,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
           where n.nspname='festibolt_private' and c.relkind='r' loop
    foreach r in array array['anon','authenticated','service_role'] loop
      if has_table_privilege(r,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then raise exception 'direct grant %, %',r,t.relname; end if;
    end loop;
  end loop;
  if has_function_privilege('anon','public.festibolt_profile_get(uuid)','EXECUTE') or
     has_function_privilege('anon','public.festibolt_profile_save(uuid,bigint,text,text,text)','EXECUTE') then raise exception 'anon profile grant'; end if;
end $$;
-- Structural integrity checks run as the database administrator (not client).
insert into festibolt_private.artists(id,name) values
 ('f0000000-0000-4000-8000-000000000001','Echo'),
 ('f0000000-0000-4000-8000-000000000002','Echo');
insert into festibolt_private.artist_external_ids(provider,provider_id,artist_id) values
 ('spotify','ABCDEF0123456789abcdef','f0000000-0000-4000-8000-000000000001');
insert into festibolt_private.friend_links(requester_id,recipient_id) values
 ('e0000000-0000-4000-8000-000000000001','e0000000-0000-4000-8000-000000000002');
do $$ begin
  begin
    insert into festibolt_private.artist_external_ids(provider,provider_id,artist_id) values
      ('spotify','ABCDEF0123456789abcdef','f0000000-0000-4000-8000-000000000002');
    raise exception 'duplicate provider identity accepted';
  exception when unique_violation then null; end;
  begin
    insert into festibolt_private.friend_links(requester_id,recipient_id) values
      ('e0000000-0000-4000-8000-000000000002','e0000000-0000-4000-8000-000000000001');
    raise exception 'duplicate reciprocal friendship accepted';
  exception when unique_violation then null; end;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','e0000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"e0000000-0000-4000-8000-000000000001","session_id":"e0000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
do $$
declare a constant uuid:='e0000000-0000-4000-8000-000000000001'; b constant uuid:='e0000000-0000-4000-8000-000000000002'; v jsonb;
begin
  if public.festibolt_profile_get(a) is not null then raise exception 'new profile unexpectedly exists'; end if;
  v:=public.festibolt_profile_save(a,0,'Alex','es','private');
  if v->>'status' is distinct from 'applied' or v#>>'{profile,revision}' is distinct from '1' then raise exception 'create failed'; end if;
  v:=public.festibolt_profile_save(a,0,'Wrong','es','private');
  if v->>'status' is distinct from 'conflict' or v#>>'{profile,displayName}' is distinct from 'Alex' then raise exception 'create CAS failed'; end if;
  v:=public.festibolt_profile_save(a,1,'Alex demo','ca','friends');
  if v->>'status' is distinct from 'applied' or v#>>'{profile,revision}' is distinct from '2' then raise exception 'update failed'; end if;
  begin
    perform public.festibolt_profile_get(b); raise exception 'cross-account read';
  exception when insufficient_privilege then null; end;
  begin
    perform public.festibolt_profile_save(b,0,'Wrong','es','private'); raise exception 'cross-account write';
  exception when insufficient_privilege then null; end;
  begin
    perform public.festibolt_profile_save(a,2,'Alex','es','public'); raise exception 'bad visibility accepted';
  exception when invalid_parameter_value then null; end;
end $$;
select set_config('request.jwt.claim.sub','e0000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"e0000000-0000-4000-8000-000000000002","session_id":"e0000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
do $$ begin
  if public.festibolt_profile_get('e0000000-0000-4000-8000-000000000002') is not null then raise exception 'foreign profile exposed'; end if;
  begin
    perform public.festibolt_profile_get('e0000000-0000-4000-8000-000000000001'); raise exception 'friends preference exposed profile';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','e0000000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"e0000000-0000-4000-8000-000000000003","session_id":"e0000000-0000-4000-8000-000000000003","role":"authenticated"}',true);
do $$ begin
  begin
    perform public.festibolt_profile_get('e0000000-0000-4000-8000-000000000003'); raise exception 'unverified user admitted';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','e0000000-0000-4000-8000-000000000004',true);
select set_config('request.jwt.claims','{"sub":"e0000000-0000-4000-8000-000000000004","session_id":"e0000000-0000-4000-8000-000000000004","role":"authenticated"}',true);
do $$ begin
  begin
    perform public.festibolt_profile_get('e0000000-0000-4000-8000-000000000004'); raise exception 'uninvited user admitted';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
update festibolt_private.pilot_allowlist set active=false where account_id='e0000000-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claim.sub','e0000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"e0000000-0000-4000-8000-000000000001","session_id":"e0000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
do $$ begin
  begin
    perform public.festibolt_profile_get('e0000000-0000-4000-8000-000000000001'); raise exception 'revoked user admitted';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select 'FestiBolt profiles/catalog SQL contract PASS' as result;
rollback;
