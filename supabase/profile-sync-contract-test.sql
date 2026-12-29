-- ONLY on an isolated LAB or local clone, after profile-sync-candidate.sql. Rollback all fixtures.
begin;
set local statement_timeout='15s';
set local lock_timeout='2s';
insert into auth.users(id,aud,role,email,email_confirmed_at) values
 ('f5600000-0000-4000-8000-000000000001','authenticated','authenticated','profile-r56-a@example.invalid',now()),
 ('f5600000-0000-4000-8000-000000000002','authenticated','authenticated','profile-r56-b@example.invalid',now());
insert into auth.sessions(id,user_id,created_at) values
 ('f5600000-0000-4000-8000-000000000011','f5600000-0000-4000-8000-000000000001',clock_timestamp()),
 ('f5600000-0000-4000-8000-000000000012','f5600000-0000-4000-8000-000000000002',clock_timestamp());
insert into festibolt_private.pilot_allowlist values
 ('f5600000-0000-4000-8000-000000000001',true),('f5600000-0000-4000-8000-000000000002',true);
select set_config('qa.epoch',(select epoch::text from festibolt_private.recovery_control where singleton),true);
set local role authenticated;
select set_config('request.jwt.claim.sub','f5600000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"f5600000-0000-4000-8000-000000000001","role":"authenticated","session_id":"f5600000-0000-4000-8000-000000000011"}',true);
do $$ declare a uuid:=auth.uid(); b uuid:='f5600000-0000-4000-8000-000000000002'; e uuid:=current_setting('qa.epoch')::uuid; p jsonb:='{"done":true,"genres":["family:metal"],"artists":["name:synthetic"],"city":"Barcelona","country":"ES","radius":"250"}'; r jsonb;
begin
 if public.festibolt_music_profile_get(a,e)->>'revision' <> '0' then raise exception 'empty profile';end if;
 r:=public.festibolt_music_profile_save(a,e,0,p);
 if r->>'status'<>'applied' or r->>'revision'<>'1' or r->'data'<>p then raise exception 'save';end if;
 if public.festibolt_music_profile_get(a,e)->'data'<>p then raise exception 'read';end if;
 r:=public.festibolt_music_profile_save(a,e,0,p||'{"city":"Madrid"}');
 if r->>'status'<>'conflict' or r->'data'<>p then raise exception 'CAS failed';end if;
 if public.festibolt_music_profile_save(a,e,1,p||'{"city":"Madrid"}')->>'revision'<>'2' then raise exception 'edit';end if;
 begin perform public.festibolt_music_profile_get(b,e);raise exception 'cross-account read';exception when insufficient_privilege then null;end;
 begin perform public.festibolt_music_profile_save(b,e,0,p);raise exception 'cross-account write';exception when insufficient_privilege then null;end;
 begin perform public.festibolt_music_profile_get(a,'f5600000-0000-4000-8000-000000000099');raise exception 'stale epoch';exception when insufficient_privilege then null;end;
 begin perform public.festibolt_music_profile_save(a,e,2,p||'{"city":123}');raise exception 'invalid city';exception when invalid_parameter_value then null;end;
 begin perform public.festibolt_music_profile_save(a,e,2,p||'{"genres":["family:metal","family:metal"]}');raise exception 'duplicate genre';exception when invalid_parameter_value then null;end;
 begin perform public.festibolt_music_profile_save(a,e,2,p||'{"location":{"lat":1,"lon":2}}');raise exception 'extra fields';exception when invalid_parameter_value then null;end;
 begin perform 1 from festibolt_private.music_profiles;raise exception 'direct table read';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','f5600000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"f5600000-0000-4000-8000-000000000002","role":"authenticated","session_id":"f5600000-0000-4000-8000-000000000012"}',true);
do $$ begin if public.festibolt_music_profile_get(auth.uid(),current_setting('qa.epoch')::uuid)->>'revision'<>'0' then raise exception 'profile leak';end if;end $$;
reset role;
update festibolt_private.pilot_allowlist set active=false where account_id='f5600000-0000-4000-8000-000000000002';
set local role authenticated;
do $$ begin begin perform public.festibolt_music_profile_get(auth.uid(),current_setting('qa.epoch')::uuid);raise exception 'revoked beta access';exception when insufficient_privilege then null;end;end $$;
reset role;
set local role anon;
do $$ begin begin perform public.festibolt_music_profile_get('f5600000-0000-4000-8000-000000000001',current_setting('qa.epoch')::uuid);raise exception 'anon execute allowed';exception when insufficient_privilege then null;end;end $$;
reset role;
select 'PASS music profile validation, CAS, isolation, allowlist, epoch, anon, no direct data access' result;
rollback;
