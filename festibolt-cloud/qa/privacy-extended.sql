-- FestiBolt-LAB after 00400. Synthetic identities and simulated SQL claims only.
-- Run the whole script in one call. Any assertion raises an error. Never commit.
-- Privacy intake, not a worker for exporting data or deleting a real account.
begin isolation level repeatable read;
set local statement_timeout = '15s';
set local lock_timeout = '3s';

-- Avoid reading any pre-existing cases in the operator queue.
do $$ begin
  if exists (select 1 from festibolt_private.privacy_requests where status in ('pending','in_review'))
    then raise exception 'QA requires an empty active privacy queue'; end if;
end $$;

-- 1/2 requesters, 3/4 reviewers, 5 unconfirmed, 6 suspended.
insert into auth.users(id,aud,role,email,email_confirmed_at)
select ('fba60000-0000-4000-8000-00000000000'||i)::uuid, 'authenticated','authenticated',
       'fb-privacy-qa-'||i||'@example.invalid', case when i<>5 then now() end
from generate_series(1,6) i;
-- Synthetic SQL-session fixtures; rolled back with the test.
insert into auth.sessions(id,user_id,created_at) select id,id,clock_timestamp() from auth.users where id in ('fba60000-0000-4000-8000-000000000001','fba60000-0000-4000-8000-000000000002','fba60000-0000-4000-8000-000000000003','fba60000-0000-4000-8000-000000000004','fba60000-0000-4000-8000-000000000005','fba60000-0000-4000-8000-000000000006');
insert into festibolt_private.pilot_allowlist(account_id,active)
select ('fba60000-0000-4000-8000-00000000000'||i)::uuid, i<>6
from generate_series(1,6) i;
insert into festibolt_private.operator_roles(account_id,role) values
 ('fba60000-0000-4000-8000-000000000002','catalog_editor'),
 ('fba60000-0000-4000-8000-000000000003','privacy_operator'),
 ('fba60000-0000-4000-8000-000000000004','privacy_operator');

set local role authenticated;
do $$
declare
  a constant uuid := 'fba60000-0000-4000-8000-000000000001';
  b constant uuid := 'fba60000-0000-4000-8000-000000000002';
  op constant uuid := 'fba60000-0000-4000-8000-000000000003';
  op2 constant uuid := 'fba60000-0000-4000-8000-000000000004';
  ex constant uuid := 'fba60000-0000-4000-8000-000000000011';
  del constant uuid := 'fba60000-0000-4000-8000-000000000012';
  op_ex constant uuid := 'fba60000-0000-4000-8000-000000000013';
  spare constant uuid := 'fba60000-0000-4000-8000-000000000014';
  prefs constant jsonb := '{"genres":["metal"],"artistIds":[],"country":null,"recommendations":false}';
  u uuid; id_new uuid; r jsonb; e jsonb; d jsonb; sample jsonb;
begin
  foreach u in array array['fba60000-0000-4000-8000-000000000005'::uuid,
                           'fba60000-0000-4000-8000-000000000006'::uuid] loop
    perform set_config('request.jwt.claim.sub',u::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'session_id',u,'role','authenticated')::text,true);
    begin perform public.festibolt_privacy_request(u,spare,'delete'); raise exception 'inadmissible request';
    exception when insufficient_privilege then null; end;
    begin perform public.festibolt_privacy_list(u); raise exception 'inadmissible history';
    exception when insufficient_privilege then null; end;
  end loop;

  perform set_config('request.jwt.claim.sub',a::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'session_id',a,'role','authenticated')::text,true);
  if public.festibolt_privacy_list(a) is distinct from '[]'::jsonb then raise exception 'unexpected history'; end if;
  if public.festibolt_onboarding_get(a) is not null then raise exception 'unexpected onboarding'; end if;
  if public.festibolt_onboarding_save(a,0,prefs) is distinct from
     jsonb_build_object('status','applied','revision','1','data',prefs) then raise exception 'onboarding initial'; end if;
  if public.festibolt_onboarding_save(a,0,prefs||'{"country":"ES"}') is distinct from
     jsonb_build_object('status','conflict','revision','1','data',prefs) then raise exception 'stale preferences'; end if;
  foreach sample in array array[
    prefs||'{"genres":["metal","metal"]}', prefs||'{"genres":["rock","metal","pop","jazz","folk","other"]}',
    prefs||'{"country":"XXY"}', prefs||'{"recommendations":"true"}', prefs||'{"extra":true}',
    prefs||'{"artistIds":["fba60000-0000-4000-8000-000000000099"]}'
  ] loop
    begin perform public.festibolt_onboarding_save(a,1,sample); raise exception 'invalid onboarding accepted';
    exception when invalid_parameter_value then null; end;
  end loop;

  begin perform public.festibolt_privacy_request(a,null,'export'); raise exception 'missing request id';
  exception when invalid_parameter_value then null; end;
  begin perform public.festibolt_privacy_request(a,spare,'complete'); raise exception 'invalid action';
  exception when invalid_parameter_value then null; end;
  begin perform public.festibolt_privacy_request(a,spare,null); raise exception 'missing action';
  exception when invalid_parameter_value then null; end;
  e:=public.festibolt_privacy_request(a,ex,'export');
  d:=public.festibolt_privacy_request(a,del,'delete');
  if e is distinct from jsonb_build_object('id',ex,'kind','export','status','pending')
     or d is distinct from jsonb_build_object('id',del,'kind','delete','status','pending')
     then raise exception 'invalid pending request'; end if;
  if public.festibolt_privacy_request(a,ex,'export') is distinct from e then raise exception 'retry export'; end if;
  if public.festibolt_privacy_request(a,spare,'export') is distinct from e then raise exception 'duplicate pending'; end if;
  begin perform public.festibolt_privacy_request(a,ex,'delete'); raise exception 'changed kind for same id';
  exception when insufficient_privilege then null; end;
  begin perform public.festibolt_privacy_ack(a,ex); raise exception 'user acknowledged request';
  exception when insufficient_privilege then null; end;
  begin perform public.festibolt_privacy_queue(a); raise exception 'user read queue';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',b::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'session_id',b,'role','authenticated')::text,true);
  if public.festibolt_privacy_list(b) is distinct from '[]'::jsonb then raise exception 'history leak'; end if;
  begin perform public.festibolt_privacy_request(b,ex,'export'); raise exception 'UUID shared by two accounts';
  exception when insufficient_privilege then null; end;
  begin perform public.festibolt_privacy_list(a); raise exception 'cross-account history';
  exception when insufficient_privilege then null; end;
  begin perform public.festibolt_privacy_request(a,spare,'export'); raise exception 'cross-account request';
  exception when insufficient_privilege then null; end;
  begin perform public.festibolt_privacy_cancel(b,del); raise exception 'cross-account cancellation';
  exception when insufficient_privilege then null; end;
  begin perform public.festibolt_privacy_queue(b); raise exception 'catalog role read privacy queue';
  exception when insufficient_privilege then null; end;
  begin perform public.festibolt_privacy_ack(b,del); raise exception 'catalog role reviewed request';
  exception when insufficient_privilege then null; end;
  begin perform public.festibolt_onboarding_save(a,1,prefs); raise exception 'cross-account preferences';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',op::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',op,'session_id',op,'role','authenticated')::text,true);
  if public.festibolt_privacy_queue(op) is distinct from jsonb_build_array(e,d)
    then raise exception 'operator queue order, fields or duplicate'; end if;
  begin perform public.festibolt_privacy_list(a); raise exception 'operator saw private history';
  exception when insufficient_privilege then null; end;
  begin perform public.festibolt_onboarding_get(a); raise exception 'operator saw private preferences';
  exception when insufficient_privilege then null; end;
  begin perform public.festibolt_privacy_cancel(op,ex); raise exception 'operator cancelled other request';
  exception when insufficient_privilege then null; end;
  perform public.festibolt_privacy_request(op,op_ex,'export');
  begin perform public.festibolt_privacy_ack(op,op_ex); raise exception 'operator self review';
  exception when insufficient_privilege then null; end;
  perform public.festibolt_privacy_cancel(op,op_ex);
  e:=e||'{"status":"in_review"}';
  if public.festibolt_privacy_ack(op,ex) is distinct from e then raise exception 'review transition'; end if;
  if public.festibolt_privacy_ack(op,ex) is distinct from e then raise exception 'review retry'; end if;

  perform set_config('request.jwt.claim.sub',op2::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',op2,'session_id',op2,'role','authenticated')::text,true);
  begin perform public.festibolt_privacy_ack(op2,ex); raise exception 'review reassigned';
  exception when insufficient_privilege then null; end;
  if public.festibolt_privacy_queue(op2) is distinct from jsonb_build_array(e,d)
    then raise exception 'unexpected reviewer queue'; end if;

  perform set_config('request.jwt.claim.sub',a::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'session_id',a,'role','authenticated')::text,true);
  if public.festibolt_privacy_request(a,spare,'export') is distinct from e then raise exception 'duplicate review'; end if;
  -- clock_timestamp() may tie, in which case the documented UUID tie-break applies.
  r:=public.festibolt_privacy_list(a);
  if r is distinct from jsonb_build_array(d,e) and r is distinct from jsonb_build_array(e,d)
    then raise exception 'requester history'; end if;
  e:=e||'{"status":"cancelled"}'; d:=d||'{"status":"cancelled"}';
  if public.festibolt_privacy_cancel(a,ex) is distinct from e then raise exception 'cancel during review'; end if;
  if public.festibolt_privacy_cancel(a,del) is distinct from d then raise exception 'cancel pending'; end if;
  if public.festibolt_privacy_cancel(a,del) is distinct from d then raise exception 'cancel retry'; end if;
  if public.festibolt_privacy_request(a,del,'delete') is distinct from d then raise exception 'cancelled case reopened'; end if;
  if public.festibolt_onboarding_get(a) is distinct from jsonb_build_object('revision','1','data',prefs)
     then raise exception 'preferences changed during intake'; end if;

  -- Two new requests so far. Repeated and invalid requests must not consume the quota.
  for i in 3..5 loop
    id_new:=('fba60000-0000-4000-8000-00000000002'||i)::uuid;
    r:=public.festibolt_privacy_request(a,id_new,'delete');
    if r is distinct from jsonb_build_object('id',id_new,'kind','delete','status','pending')
      then raise exception 'new request failed %',i; end if;
    perform public.festibolt_privacy_cancel(a,id_new);
  end loop;
  begin perform public.festibolt_privacy_request(a,spare,'export'); raise exception 'sixth request allowed';
  exception when invalid_parameter_value then if sqlerrm<>'PRIVACY_RATE_LIMIT' then raise; end if; end;
  if public.festibolt_privacy_request(a,ex,'export') is distinct from e then raise exception 'retry at quota'; end if;
  if jsonb_array_length(public.festibolt_privacy_list(a)) is distinct from 5 then raise exception 'wrong count'; end if;

  perform set_config('request.jwt.claim.sub',op::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',op,'session_id',op,'role','authenticated')::text,true);
  if public.festibolt_privacy_queue(op) is distinct from '[]'::jsonb then raise exception 'cancelled in queue'; end if;
  begin perform public.festibolt_privacy_ack(op,ex); raise exception 'review after cancellation';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Simulate one request ageing beyond the rolling 24-hour window.
update festibolt_private.privacy_requests set created_at=now()-interval '25 hours'
 where id='fba60000-0000-4000-8000-000000000011' and account_id='fba60000-0000-4000-8000-000000000001';
-- Add older cases from the same fixture for the recent-history limit.
insert into festibolt_private.privacy_requests(id,account_id,kind,status,created_at,updated_at)
select ('fba60000-0000-4000-8000-0000000000'||i)::uuid,'fba60000-0000-4000-8000-000000000001',
       'export','cancelled',now()-(i-30)*interval '1 day',now()-(i-30)*interval '1 day'
 from generate_series(32,47) i;
set local role authenticated;
do $$
declare a constant uuid := 'fba60000-0000-4000-8000-000000000001';
        ex constant uuid := 'fba60000-0000-4000-8000-000000000014';
        history jsonb;
begin
  perform set_config('request.jwt.claim.sub',a::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'session_id',a,'role','authenticated')::text,true);
  if public.festibolt_privacy_request(a,ex,'export') is distinct from
     jsonb_build_object('id',ex,'status','pending','kind','export') then raise exception 'quota did not recover'; end if;
  history:=public.festibolt_privacy_list(a);
  if jsonb_array_length(history) is distinct from 20
     or history->19->>'id' is distinct from 'fba60000-0000-4000-8000-000000000045'
     or not (history @> jsonb_build_array(jsonb_build_object('id',ex,'kind','export','status','pending')))
     then raise exception 'recent history window'; end if;
end $$;
reset role;
do $$ begin
  if not exists (select 1 from festibolt_private.privacy_requests where
      id='fba60000-0000-4000-8000-000000000011' and account_id='fba60000-0000-4000-8000-000000000001'
      and reviewer_id='fba60000-0000-4000-8000-000000000003' and status='cancelled')
    then raise exception 'review link lost'; end if;
  if not exists (select 1 from auth.users where id='fba60000-0000-4000-8000-000000000001')
    then raise exception 'requester missing'; end if;
end $$;
select 'PASS privacy intake + onboarding | 6 fixtures | no export or hard deletion' as result;
rollback;
