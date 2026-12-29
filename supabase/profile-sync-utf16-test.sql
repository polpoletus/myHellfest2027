-- Synthetic profile values. The client JS uses String.length, i.e. UTF-16 code units.
begin;
insert into auth.users(id,aud,role,email,email_confirmed_at) values
 ('f6000000-0000-4000-8000-000000000001','authenticated','authenticated','r60-invalid@example.invalid',now());
insert into auth.sessions(id,user_id,created_at) values
 ('f6000000-0000-4000-8000-000000000011','f6000000-0000-4000-8000-000000000001',clock_timestamp());
insert into festibolt_private.pilot_allowlist values ('f6000000-0000-4000-8000-000000000001',true);
select set_config('qa.epoch',(select epoch::text from festibolt_private.recovery_control where singleton),true);
set local role authenticated;
select set_config('request.jwt.claim.sub','f6000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"f6000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"f6000000-0000-4000-8000-000000000011"}',true);
do $$ declare a uuid:=auth.uid();e uuid:=current_setting('qa.epoch')::uuid;
 p jsonb:='{"done":true,"genres":["family:metal"],"artists":["name:synthetic"],"city":"Barcelona","country":"ES","radius":"250"}';
 r jsonb;
begin
 -- Boundary: 60 non-BMP characters = 120 UTF-16 units. 61 = 122.
 r:=public.festibolt_music_profile_save(a,e,0,p||jsonb_build_object('city',repeat('😀',60)));
 if r->>'status' is distinct from 'applied' then raise exception 'valid city boundary rejected';end if;
 begin
  perform public.festibolt_music_profile_save(a,e,1,p||jsonb_build_object('city',repeat('😀',61)));
  raise exception 'server accepted city rejected by JS: 61 astral chars / 122 UTF-16 units';
 exception when invalid_parameter_value then null;end;
 -- Boundary: 150 non-BMP characters = 300 units; 151 = 302.
 r:=public.festibolt_music_profile_save(a,e,1,p||jsonb_build_object('artists',jsonb_build_array(repeat('😀',150))));
 if r->>'status' is distinct from 'applied' then raise exception 'valid artist boundary rejected';end if;
 begin
  perform public.festibolt_music_profile_save(a,e,2,p||jsonb_build_object('artists',jsonb_build_array(repeat('😀',151))));
  raise exception 'server accepted artist rejected by JS: 151 astral chars / 302 UTF-16 units';
 exception when invalid_parameter_value then null;end;
 begin
  perform public.festibolt_music_profile_save(a,e,2,p||jsonb_build_object('artists',(select jsonb_agg('name:'||i||':'||repeat('€',280)) from generate_series(1,50) i)));
  raise exception 'server accepted oversized UTF-8 envelope';
 exception when invalid_parameter_value then null;end;
 if public.festibolt_music_profile_get(a,e)->>'revision' is distinct from '2' then raise exception 'invalid write changed profile';end if;
 r:=public.festibolt_music_profile_save(a,e,2,p||'{"city":"","country":"","genres":[],"artists":[]}');
 if r->>'status' is distinct from 'applied' then raise exception 'valid empty completed profile rejected';end if;
end $$;
reset role;
select 'PASS Unicode boundaries agree with JS and invalid writes preserve revision' result;
rollback;
