-- Sequential SQL with synthetic Auth claims; no real JWT issuer, sessions or data.
begin;
insert into auth.users(id,aud,role,email,email_confirmed_at) values
 ('f6000000-0000-4000-8000-000000000001','authenticated','authenticated','r60-a@example.invalid',now()),
 ('f6000000-0000-4000-8000-000000000002','authenticated','authenticated','r60-b@example.invalid',now()),
 ('f6000000-0000-4000-8000-000000000003','authenticated','authenticated','r60-unconfirmed@example.invalid',null);
insert into auth.sessions(id,user_id,created_at) values
 ('f6000000-0000-4000-8000-000000000011','f6000000-0000-4000-8000-000000000001',clock_timestamp()),
 ('f6000000-0000-4000-8000-000000000012','f6000000-0000-4000-8000-000000000002',clock_timestamp()),
 ('f6000000-0000-4000-8000-000000000013','f6000000-0000-4000-8000-000000000003',clock_timestamp());
insert into festibolt_private.pilot_allowlist values
 ('f6000000-0000-4000-8000-000000000001',true),('f6000000-0000-4000-8000-000000000002',true),('f6000000-0000-4000-8000-000000000003',true);
select set_config('qa.epoch',(select epoch::text from festibolt_private.recovery_control where singleton),true);
select set_config('qa.profile','{"done":true,"genres":["family:metal"],"artists":["name:synthetic"],"city":"Barcelona","country":"ES","radius":"250"}',true);
set local role authenticated;
select set_config('request.jwt.claim.sub','f6000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"f6000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"f6000000-0000-4000-8000-000000000011"}',true);
do $$ declare a uuid:=auth.uid();e uuid:=current_setting('qa.epoch')::uuid;p jsonb:=current_setting('qa.profile')::jsonb;
begin
 if public.festibolt_music_profile_save(a,e,0,p)->>'status' is distinct from 'applied' then raise exception 'valid save';end if;
 -- A lost response with the same revision cannot double-apply.
 if public.festibolt_music_profile_save(a,e,0,p)->>'revision' is distinct from '1' then raise exception 'lost response revision';end if;
 if public.festibolt_music_profile_get(a,e)->'data' is distinct from p then raise exception 'lost response data';end if;
end $$;
reset role;
-- Session revoked: same signed-claim fixture still present but authoritative session is gone.
delete from auth.sessions where id='f6000000-0000-4000-8000-000000000011';
set local role authenticated;
do $$ declare a uuid:=auth.uid();e uuid:=current_setting('qa.epoch')::uuid;p jsonb:=current_setting('qa.profile')::jsonb;
begin
 begin perform public.festibolt_music_profile_get(a,e);raise exception 'revoked session read';exception when insufficient_privilege then null;end;
 begin perform public.festibolt_music_profile_save(a,e,1,p);raise exception 'revoked session write';exception when insufficient_privilege then null;end;
end $$;
reset role;
insert into auth.sessions(id,user_id,created_at,not_after) values
 ('f6000000-0000-4000-8000-000000000011','f6000000-0000-4000-8000-000000000001',clock_timestamp(),clock_timestamp()-interval '1 second');
set local role authenticated;
do $$ begin
 begin perform public.festibolt_music_profile_get(auth.uid(),current_setting('qa.epoch')::uuid);raise exception 'expired session read';exception when insufficient_privilege then null;end;
end $$;
reset role;
update auth.sessions set not_after=null where id='f6000000-0000-4000-8000-000000000011';
-- Unconfirmed account, even though its allowlist and session exist.
set local role authenticated;
select set_config('request.jwt.claim.sub','f6000000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"f6000000-0000-4000-8000-000000000003","role":"authenticated","session_id":"f6000000-0000-4000-8000-000000000013"}',true);
do $$ begin
 begin perform public.festibolt_music_profile_get(auth.uid(),current_setting('qa.epoch')::uuid);raise exception 'unconfirmed account read';exception when insufficient_privilege then null;end;
end $$;
reset role;
select set_config('qa.new_epoch',festibolt_private.recovery_begin()::text,true);
set local role authenticated;
select set_config('request.jwt.claim.sub','f6000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"f6000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"f6000000-0000-4000-8000-000000000011"}',true);
do $$ begin
 begin perform public.festibolt_music_profile_get(auth.uid(),current_setting('qa.new_epoch')::uuid);raise exception 'read during quarantine';exception when insufficient_privilege then null;end;
 begin perform public.festibolt_music_profile_save(auth.uid(),current_setting('qa.new_epoch')::uuid,1,current_setting('qa.profile')::jsonb);raise exception 'write during quarantine';exception when insufficient_privilege then null;end;
end $$;
reset role;
select festibolt_private.recovery_finish(current_setting('qa.new_epoch')::uuid,array['f6000000-0000-4000-8000-000000000001'::uuid]);
set local role authenticated;
do $$ begin
 begin perform public.festibolt_music_profile_get(auth.uid(),current_setting('qa.new_epoch')::uuid);raise exception 'restored session accepted';exception when insufficient_privilege then null;end;
end $$;
reset role;
insert into auth.sessions(id,user_id,created_at) values
 ('f6000000-0000-4000-8000-000000000021','f6000000-0000-4000-8000-000000000001',clock_timestamp()),
 ('f6000000-0000-4000-8000-000000000022','f6000000-0000-4000-8000-000000000002',clock_timestamp());
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"f6000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"f6000000-0000-4000-8000-000000000021"}',true);
do $$ declare a uuid:=auth.uid();e uuid:=current_setting('qa.new_epoch')::uuid;p jsonb:=current_setting('qa.profile')::jsonb;
begin
 begin perform public.festibolt_music_profile_get(a,current_setting('qa.epoch')::uuid);raise exception 'old epoch read';exception when insufficient_privilege then null;end;
 begin perform public.festibolt_music_profile_save(a,current_setting('qa.epoch')::uuid,1,p);raise exception 'old epoch write';exception when insufficient_privilege then null;end;
 if public.festibolt_music_profile_get(a,e)->'data' is distinct from p then raise exception 'profile not preserved in recovery';end if;
 if public.festibolt_music_profile_get(a,e)->>'revision' is distinct from '1' then raise exception 'denied attempt changed revision';end if;
end $$;
select set_config('request.jwt.claim.sub','f6000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"f6000000-0000-4000-8000-000000000002","role":"authenticated","session_id":"f6000000-0000-4000-8000-000000000022"}',true);
do $$ begin
 begin perform public.festibolt_music_profile_get(auth.uid(),current_setting('qa.new_epoch')::uuid);raise exception 'unreviewed account read';exception when insufficient_privilege then null;end;
end $$;
reset role;
select 'PASS retry, revoked/expired/unconfirmed sessions, quarantine, epoch rotation, approved new session, old session, unreviewed account, unchanged profile' result;
rollback;
