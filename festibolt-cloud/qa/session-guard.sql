begin;
insert into auth.users(id,aud,role,email,email_confirmed_at) values
 ('f6000000-0000-4000-8000-000000000001','authenticated','authenticated','session-qa-a@example.invalid',now()),
 ('f6000000-0000-4000-8000-000000000002','authenticated','authenticated','session-qa-b@example.invalid',now());
insert into auth.sessions(id,user_id,created_at,not_after) values
 ('f6000000-0000-4000-8000-000000000011','f6000000-0000-4000-8000-000000000001',clock_timestamp(),null),
 ('f6000000-0000-4000-8000-000000000012','f6000000-0000-4000-8000-000000000002',clock_timestamp(),null),
 ('f6000000-0000-4000-8000-000000000013','f6000000-0000-4000-8000-000000000001',clock_timestamp(),now()-interval '1 second');
insert into festibolt_private.pilot_allowlist values ('f6000000-0000-4000-8000-000000000001',true),('f6000000-0000-4000-8000-000000000002',true);
set local role authenticated;
do $$ declare a uuid:='f6000000-0000-4000-8000-000000000001';s text; good text:='f6000000-0000-4000-8000-000000000011';begin
 perform set_config('request.jwt.claim.sub',a::text,true);
 foreach s in array array[null,'bad-uuid','f6000000-0000-4000-8000-000000000099','f6000000-0000-4000-8000-000000000012','f6000000-0000-4000-8000-000000000013'] loop
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','session_id',s)::text,true);
  begin perform public.festibolt_recovery_epoch(a);raise exception 'invalid session allowed';exception when insufficient_privilege then null;end;
 end loop;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','session_id',good)::text,true);
 if public.festibolt_recovery_epoch(a)->>'epoch' is null then raise exception 'valid session blocked';end if;
end$$;
reset role;
delete from auth.sessions where id='f6000000-0000-4000-8000-000000000011';
set local role authenticated;
do $$begin begin perform public.festibolt_recovery_epoch(auth.uid());raise exception 'deleted session accepted';exception when insufficient_privilege then null;end;end$$;
reset role;
select 'PASS session missing, malformed, unknown, other user, expired, valid, deleted' result;
rollback;
