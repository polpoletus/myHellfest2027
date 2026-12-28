-- Only in the isolated LAB. All writes are synthetic and rolled back.
begin;
set local statement_timeout='18s';
set local lock_timeout='2s';
insert into auth.users(id,aud,role,email,email_confirmed_at)
values ('f2000000-0000-4000-8000-000000000001','authenticated','authenticated','qa-paged@example.invalid',now());
-- Synthetic SQL-session fixtures; rolled back with the test.
insert into auth.sessions(id,user_id,created_at) select id,id,clock_timestamp() from auth.users where id in ('f2000000-0000-4000-8000-000000000001');
insert into festibolt_private.pilot_allowlist(account_id,active) values ('f2000000-0000-4000-8000-000000000001',true);
set local role authenticated;
do $$
declare
 u constant uuid:='f2000000-0000-4000-8000-000000000001';
 k text; v jsonb; page jsonb; it jsonb; pos int:=0; n int:=0; curs bigint:=0; first_op uuid:=gen_random_uuid();
 snap jsonb; seen text[]:='{}'; largeval jsonb;
begin
 perform set_config('request.jwt.claim.sub',u::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'session_id',u,'role','authenticated')::text,true);
 for i in 1..425 loop
  k:=(array['artist_preference','event_preference','concert'])[1+((i-1)%3)];
  v:=public.festibolt_pilot_write(u,case when i=1 then first_op else gen_random_uuid() end,k,'QA-'||i,0,false,jsonb_build_object('qa',i));
  if v is distinct from jsonb_build_object('status','applied','revision','1','seq',i::text,'deleted',false) then raise exception 'write % failed',i;end if;
  if i=1 then snap:=v; end if;
 end loop;
 loop
  page:=public.festibolt_pilot_pull(u,curs,200);
  n:=n+1;
  if n>3 or jsonb_array_length(page->'items') is distinct from (case when n=3 then 25 else 200 end)
    or (page->>'has_more')::boolean is distinct from (n<3) then raise exception 'bad page %',n; end if;
  for it in select value from jsonb_array_elements(page->'items') loop
   pos:=pos+1;
   if it->>'seq' is distinct from pos::text or it->>'record_key' is distinct from 'QA-'||pos or
      it#>>'{payload,qa}' is distinct from pos::text or it->>'record_key'=any(seen) then raise exception 'bad item %',pos;end if;
   seen:=array_append(seen,it->>'record_key');
  end loop;
  curs:=(page->>'next_cursor')::bigint;
  if curs is distinct from pos then raise exception 'misaligned cursor';end if;
  exit when not (page->>'has_more')::boolean;
 end loop;
 if pos<>425 or public.festibolt_pilot_pull(u,curs,10)->'items' is distinct from '[]'::jsonb then raise exception 'incomplete download';end if;
 -- An update to the oldest key must be visible after advancing the cursor.
 v:=public.festibolt_pilot_write(u,gen_random_uuid(),'artist_preference','QA-1',1,false,'{"qa":1001}');
 if v->>'seq' is distinct from '426' then raise exception 'update missing';end if;
 v:=public.festibolt_pilot_write(u,gen_random_uuid(),'event_preference','QA-2',1,true,null);
 if v->>'seq' is distinct from '427' then raise exception 'delete missing';end if;
 if public.festibolt_pilot_write(u,first_op,'artist_preference','QA-1',0,false,'{"qa":1}') is distinct from snap then raise exception 'old receipt lost';end if;
 v:=public.festibolt_pilot_write(u,gen_random_uuid(),'event_preference','QA-2',1,false,'{"qa":2}');
 if v is distinct from '{"status":"conflict","revision":"2","deleted":true}'::jsonb then raise exception 'deleted row resurrected by old edit'; end if;
 page:=public.festibolt_pilot_pull(u,curs,200);
 if jsonb_array_length(page->'items') is distinct from 2 or page#>>'{items,0,payload,qa}' is distinct from '1001'
    or page#>>'{items,1,deleted}' is distinct from 'true' or page#>'{items,1,payload}' is distinct from 'null'::jsonb
    or page->>'next_cursor' is distinct from '427' then raise exception 'lost incremental updates';end if;
 -- Verify encoded payload size, including JSON syntax, and key lengths.
 largeval:=jsonb_build_object('qa',repeat('x',32768-octet_length('{"qa": ""}')));
 if octet_length(largeval::text)<>32768 then raise exception 'invalid fixture size';end if;
 v:=public.festibolt_pilot_write(u,gen_random_uuid(),'concert',repeat('y',200),0,false,largeval);
 if v->>'seq' is distinct from '428' then raise exception 'valid boundary rejected'; end if;
 begin
  perform public.festibolt_pilot_write(u,gen_random_uuid(),'concert','big',0,false,jsonb_build_object('qa',(largeval->>'qa')||'x'));
  raise exception 'oversized payload allowed';
 exception when invalid_parameter_value then null;end;
 begin
  perform public.festibolt_pilot_write(u,gen_random_uuid(),'concert',repeat('y',201),0,false,'{}');
  raise exception 'oversized key allowed';
 exception when invalid_parameter_value then null;end;
 foreach pos in array array[0,201,-1] loop
  begin perform public.festibolt_pilot_pull(u,0,pos); raise exception 'invalid page size';
  exception when invalid_parameter_value then null; end;
 end loop;
 page:=public.festibolt_pilot_pull(u,427,1);
 if page#>'{items,0,payload}' is distinct from largeval or page->>'next_cursor' is distinct from '428' then raise exception 'payload changed';end if;
end $$;
reset role;
do $$ begin
 if (select count(*) from festibolt_private.receipts where account_id='f2000000-0000-4000-8000-000000000001')<>429
 or (select count(*) from festibolt_private.records where account_id='f2000000-0000-4000-8000-000000000001')<>426 then raise exception 'final counts'; end if;
end $$;
select 'PASS 425 snapshots in 200+200+25, deltas, exact retries, conflicts and size boundaries' as result;
rollback;
