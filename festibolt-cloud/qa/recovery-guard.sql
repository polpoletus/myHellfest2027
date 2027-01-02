-- All changes, including the temporary fence, are rolled back. Only LAB.
begin;
set local statement_timeout='15s';
set local lock_timeout='2s';
insert into auth.users(id,aud,role,email,email_confirmed_at) values
 ('f4000000-0000-4000-8000-000000000001','authenticated','authenticated','recovery-a@example.invalid',now()),
 ('f4000000-0000-4000-8000-000000000002','authenticated','authenticated','recovery-b@example.invalid',now());
-- Synthetic SQL-session fixtures; rolled back with the test.
insert into auth.sessions(id,user_id,created_at) select id,id,clock_timestamp() from auth.users where id in ('f4000000-0000-4000-8000-000000000001','f4000000-0000-4000-8000-000000000002');
insert into festibolt_private.pilot_allowlist values
 ('f4000000-0000-4000-8000-000000000001',true),('f4000000-0000-4000-8000-000000000002',true);
insert into festibolt_private.operator_roles values ('f4000000-0000-4000-8000-000000000002','privacy_operator');
select set_config('qa.previous_epoch',(select epoch::text from festibolt_private.recovery_control),true);
set local role authenticated;
select set_config('request.jwt.claim.sub','f4000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"f4000000-0000-4000-8000-000000000001","session_id":"f4000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
do $$ declare a uuid:=auth.uid();e uuid:=current_setting('qa.previous_epoch')::uuid;
begin
 if public.festibolt_pilot_write_v2(a,e,gen_random_uuid(),'artist_preference','qa',0,false,'{"rating":6}')->>'status'<>'applied' then raise exception 'write';end if;
 if public.festibolt_pilot_pull_v2(a,e,0,10)#>>'{items,0,payload,rating}' is distinct from '6' then raise exception 'pull';end if;
 begin perform festibolt_private.recovery_begin();raise exception 'client admin'; exception when insufficient_privilege then null;end;
end $$;
reset role;
select set_config('qa.new_epoch',festibolt_private.recovery_begin()::text,true);
set local role authenticated;
do $$ begin
 begin perform public.festibolt_profile_get(auth.uid());raise exception 'maintenance bypass'; exception when insufficient_privilege then null;end;
end $$;
reset role;
do $$ begin
 if current_setting('qa.new_epoch')=current_setting('qa.previous_epoch') then raise exception 'epoch reuse';end if;
 begin perform festibolt_private.recovery_finish(current_setting('qa.new_epoch')::uuid,null);raise exception 'missing review accepted';exception when invalid_parameter_value then null;end;
 if exists(select from festibolt_private.pilot_allowlist where active) or exists(select from festibolt_private.operator_roles) then raise exception 'restored privileges';end if;
end $$;
select festibolt_private.recovery_finish(current_setting('qa.new_epoch')::uuid,array['f4000000-0000-4000-8000-000000000001'::uuid]);
set local role authenticated;
do $$begin begin perform public.festibolt_recovery_epoch(auth.uid());raise exception 'restored session accepted';exception when insufficient_privilege then null;end;end$$;
reset role;
-- Model new login with new creation timestamp in the SQL-only fixture.
update auth.sessions set created_at=clock_timestamp() where user_id='f4000000-0000-4000-8000-000000000001';
set local role authenticated;
do $$ declare a uuid:=auth.uid(); old_e uuid:=current_setting('qa.previous_epoch')::uuid; new_e uuid:=current_setting('qa.new_epoch')::uuid;
begin
 begin perform public.festibolt_pilot_write_v2(a,old_e,gen_random_uuid(),'artist_preference','qa',1,false,'{"rating":9}');raise exception 'old epoch write';exception when invalid_parameter_value then if sqlerrm<>'FESTIBOLT_RECOVERY_EPOCH_CHANGED' then raise;end if;end;
 begin perform public.festibolt_pilot_pull_v2(a,old_e,1,10);raise exception 'old epoch read';exception when invalid_parameter_value then if sqlerrm<>'FESTIBOLT_RECOVERY_EPOCH_CHANGED' then raise;end if;end;
 begin perform public.festibolt_pilot_write(a,gen_random_uuid(),'artist_preference','qa',1,false,'{"rating":9}');raise exception 'legacy write';exception when invalid_parameter_value then if sqlerrm<>'FESTIBOLT_RECOVERY_EPOCH_REQUIRED' then raise;end if;end;
 begin perform public.festibolt_pilot_pull(a,1,10);raise exception 'legacy read';exception when invalid_parameter_value then if sqlerrm<>'FESTIBOLT_RECOVERY_EPOCH_REQUIRED' then raise;end if;end;
 if public.festibolt_pilot_pull_v2(a,new_e,0,10)#>>'{items,0,payload,rating}' is distinct from '6' then raise exception 'lost record';end if;
 if public.festibolt_pilot_write_v2(a,new_e,gen_random_uuid(),'artist_preference','qa',1,false,'{"rating":7}')->>'status'<>'applied' then raise exception 'new write';end if;
end $$;
select set_config('request.jwt.claim.sub','f4000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"f4000000-0000-4000-8000-000000000002","session_id":"f4000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
do $$ begin
 begin perform public.festibolt_recovery_epoch(auth.uid());raise exception 'B readmitted';exception when insufficient_privilege then null;end;
 begin perform public.festibolt_privacy_queue(auth.uid());raise exception 'B operator';exception when insufficient_privilege then null;end;
end $$;
reset role;
select 'PASS recovery fence, explicit admission, refreshed epoch, old and legacy requests blocked, new writes allowed' as result;
rollback;
