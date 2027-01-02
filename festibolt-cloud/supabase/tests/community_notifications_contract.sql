-- Disposable local Supabase only; run after ALL THREE migrations. All fixtures roll back.
begin;
insert into auth.users(id,aud,role,email,email_confirmed_at) values
 ('b0000000-0000-4000-8000-000000000001','authenticated','authenticated','community-a@example.invalid',now()),
 ('b0000000-0000-4000-8000-000000000002','authenticated','authenticated','community-b@example.invalid',now()),
 ('b0000000-0000-4000-8000-000000000003','authenticated','authenticated','community-c@example.invalid',now()),
 ('b0000000-0000-4000-8000-000000000004','authenticated','authenticated','community-d@example.invalid',now()),
 ('b0000000-0000-4000-8000-000000000005','authenticated','authenticated','community-e@example.invalid',null);
-- Synthetic SQL-session fixtures; rolled back with the test.
insert into auth.sessions(id,user_id,created_at) select id,id,clock_timestamp() from auth.users where id in ('b0000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000002','b0000000-0000-4000-8000-000000000003','b0000000-0000-4000-8000-000000000004','b0000000-0000-4000-8000-000000000005');
insert into festibolt_private.pilot_allowlist(account_id,active) select id,true from auth.users
 where id in ('b0000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000002','b0000000-0000-4000-8000-000000000003','b0000000-0000-4000-8000-000000000004','b0000000-0000-4000-8000-000000000005');
insert into festibolt_private.social_groups(id,owner_id,name) values
 ('a0000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000001','Fixture group'),
 ('a0000000-0000-4000-8000-000000000002','b0000000-0000-4000-8000-000000000004','Fixture other');
insert into festibolt_private.group_members(group_id,account_id,role,status) values
 ('a0000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000002','member','active'),
 ('a0000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000003','moderator','active'),
 ('a0000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000004','member','invited');
insert into festibolt_private.group_threads(id,group_id,author_id,title) values
 ('a0000000-0000-4000-8000-000000000010','a0000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000001','Fixture thread');
insert into festibolt_private.group_posts(id,thread_id,author_id,body) values
 ('a0000000-0000-4000-8000-000000000011','a0000000-0000-4000-8000-000000000010','b0000000-0000-4000-8000-000000000001','Fixture post');
do $$
declare t record; r text; f record;
begin
 if (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='festibolt_private' and c.relkind='r' and c.relrowsecurity and c.relname not in ('operator_roles','catalog_control','catalog_entries','catalog_proposals','onboarding_preferences','privacy_requests','recovery_control'))<>25 then raise exception 'missing RLS'; end if;
 for t in select c.oid,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='festibolt_private' and c.relkind='r' loop
  foreach r in array array['anon','authenticated','service_role'] loop
   if has_table_privilege(r,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then raise exception 'direct grant %, %',r,t.relname; end if;
  end loop;
 end loop;
 for f in select p.oid,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where (n.nspname='public' and (p.proname like 'festibolt_forum_%' or p.proname like 'festibolt_notification%'))
 or (n.nspname='festibolt_private' and p.proname in ('community_role','notice_default','notice_visible','notice_forum_reply')) loop
  if has_function_privilege('anon',f.oid,'EXECUTE') or has_function_privilege('service_role',f.oid,'EXECUTE') then raise exception 'unexpected execute %',f.proname; end if;
  if f.proname in ('community_role','notice_default','notice_visible','notice_forum_reply') and has_function_privilege('authenticated',f.oid,'EXECUTE') then raise exception 'private helper exposed %',f.proname; end if;
 end loop;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"b0000000-0000-4000-8000-000000000002","session_id":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
do $$
declare a constant uuid:='b0000000-0000-4000-8000-000000000001'; b constant uuid:='b0000000-0000-4000-8000-000000000002';
 g constant uuid:='a0000000-0000-4000-8000-000000000001'; t constant uuid:='a0000000-0000-4000-8000-000000000010';
 op constant uuid:='d0000000-0000-4000-8000-000000000001'; v jsonb; w jsonb;
begin
 if public.festibolt_forum_groups(b,null,10)#>>'{items,0,id}' is distinct from g::text then raise exception 'member group missing'; end if;
 if public.festibolt_forum_page(b,g,t,null,null,10)#>>'{items,0,body}' is distinct from 'Fixture post' then raise exception 'group read failed'; end if;
 begin
  perform public.festibolt_notifications_list(a,null,null,10,false); raise exception 'cross-account inbox';
 exception when insufficient_privilege then null; end;
 v:=public.festibolt_forum_write(b,op,g,'reply',jsonb_build_object('threadId',t,'body','Fixture reply'));
 if v->>'status' is distinct from 'applied' then raise exception 'reply failed'; end if;
 w:=public.festibolt_forum_write(b,op,g,'reply',jsonb_build_object('threadId',t,'body','Fixture reply'));
 if w is distinct from v then raise exception 'retry changed receipt'; end if;
 begin
  perform public.festibolt_forum_write(b,op,g,'reply',jsonb_build_object('threadId',t,'body','Wrong retry')); raise exception 'reused op';
 exception when invalid_parameter_value then null; end;
 w:=public.festibolt_forum_write(b,'d0000000-0000-4000-8000-000000000002',g,'report',jsonb_build_object('threadId',t,'postId','a0000000-0000-4000-8000-000000000011','reason','spam'));
 if w->>'status' is distinct from 'applied' then raise exception 'report failed'; end if;
 w:=public.festibolt_forum_write(b,'d0000000-0000-4000-8000-000000000003',g,'report',jsonb_build_object('threadId',t,'postId','a0000000-0000-4000-8000-000000000011','reason','spam'));
 if w->>'status' is distinct from 'duplicate' then raise exception 'duplicate report'; end if;
 begin
  perform public.festibolt_forum_reports(b,g,null,null,10); raise exception 'member report queue';
 exception when insufficient_privilege then null; end;
 if public.festibolt_notifications_list(b,null,null,10,false)->>'unread' is distinct from '0' then raise exception 'foreign notification leaked'; end if;
end $$;

select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"b0000000-0000-4000-8000-000000000001","session_id":"b0000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
do $$
declare a constant uuid:='b0000000-0000-4000-8000-000000000001'; v jsonb; w jsonb; n uuid;
begin
 if jsonb_array_length(public.festibolt_notification_preferences(a))<>9 then raise exception 'preference count'; end if;
 v:=public.festibolt_notifications_list(a,null,null,1,false);
 if v->>'unread' is distinct from '1' or v#>>'{items,0,kind}' is distinct from 'forum_reply' then raise exception 'notification dedup or routing failed'; end if;
 if (v#>'{items,0}')?'body' then raise exception 'private body copied'; end if;
 n:=(v#>>'{items,0,id}')::uuid;
 v:=public.festibolt_notification_read(a,n);w:=public.festibolt_notification_read(a,n);
 if v->>'status' is distinct from 'applied' or w is distinct from v then raise exception 'read not idempotent'; end if;
 if public.festibolt_notifications_list(a,null,null,10,true)->>'unread' is distinct from '0' then raise exception 'unread count'; end if;
 v:=public.festibolt_notification_preference_set(a,'forum_reply',false,0);
 if v->>'status' is distinct from 'applied' or v->>'revision' is distinct from '1' then raise exception 'pref update'; end if;
 v:=public.festibolt_notification_preference_set(a,'forum_reply',true,0);
 if v->>'status' is distinct from 'conflict' or v->>'enabled' is distinct from 'false' then raise exception 'pref conflict'; end if;
end $$;

select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"b0000000-0000-4000-8000-000000000002","session_id":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select public.festibolt_forum_write('b0000000-0000-4000-8000-000000000002','d0000000-0000-4000-8000-000000000004','a0000000-0000-4000-8000-000000000001','reply','{"threadId":"a0000000-0000-4000-8000-000000000010","body":"Disabled notice"}');

select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"b0000000-0000-4000-8000-000000000003","session_id":"b0000000-0000-4000-8000-000000000003","role":"authenticated"}',true);
do $$
declare c constant uuid:='b0000000-0000-4000-8000-000000000003'; g constant uuid:='a0000000-0000-4000-8000-000000000001'; t constant uuid:='a0000000-0000-4000-8000-000000000010'; v jsonb; report uuid;
begin
 v:=public.festibolt_forum_reports(c,g,null,null,10);
 if jsonb_array_length(v->'items')<>1 or (v#>'{items,0}')?'reporterId' then raise exception 'report queue'; end if;
 report:=(v#>>'{items,0,id}')::uuid;
 v:=public.festibolt_forum_write(c,'d0000000-0000-4000-8000-000000000010',g,'moderate',jsonb_build_object('reportId',report,'decision','hide'));
 if v->>'status' is distinct from 'applied' then raise exception 'hide failed'; end if;
 v:=public.festibolt_forum_write(c,'d0000000-0000-4000-8000-000000000011',g,'moderate',jsonb_build_object('reportId',report,'decision','dismiss'));
 if v->>'status' is distinct from 'conflict' then raise exception 'stale moderation'; end if;
 v:=public.festibolt_forum_page(c,g,t,null,null,10);
 if jsonb_array_length(v->'items')<>2 or exists(select 1 from jsonb_array_elements(v->'items') i where i->>'id'='a0000000-0000-4000-8000-000000000011') then raise exception 'hidden post leaked'; end if;
end $$;

select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000004',true);
select set_config('request.jwt.claims','{"sub":"b0000000-0000-4000-8000-000000000004","session_id":"b0000000-0000-4000-8000-000000000004","role":"authenticated"}',true);
do $$
declare d constant uuid:='b0000000-0000-4000-8000-000000000004'; g constant uuid:='a0000000-0000-4000-8000-000000000001';
begin
 begin
  perform public.festibolt_forum_page(d,g,null,null,null,10); raise exception 'invited outsider read';
 exception when insufficient_privilege then null; end;
 begin
  perform public.festibolt_forum_write(d,'d0000000-0000-4000-8000-000000000012','a0000000-0000-4000-8000-000000000002','reply','{"threadId":"a0000000-0000-4000-8000-000000000010","body":"wrong group"}'); raise exception 'cross-group write';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
 if (select count(*) from festibolt_private.notifications where account_id='b0000000-0000-4000-8000-000000000001')<>1 then raise exception 'disabled notification emitted'; end if;
 if (select count(*) from festibolt_private.forum_audit where moderator_id='b0000000-0000-4000-8000-000000000003')<>1 then raise exception 'audit missing'; end if;
end $$;
update festibolt_private.group_members set status='revoked' where account_id='b0000000-0000-4000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"b0000000-0000-4000-8000-000000000002","session_id":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
do $$ begin
 begin
  perform public.festibolt_forum_write('b0000000-0000-4000-8000-000000000002','d0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','reply','{"threadId":"a0000000-0000-4000-8000-000000000010","body":"Fixture reply"}'); raise exception 'revoked member replayed receipt';
 exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000005',true);
select set_config('request.jwt.claims','{"sub":"b0000000-0000-4000-8000-000000000005","session_id":"b0000000-0000-4000-8000-000000000005","role":"authenticated"}',true);
do $$ begin
 begin
  perform public.festibolt_notification_preferences('b0000000-0000-4000-8000-000000000005'); raise exception 'unverified account admitted';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
select 'FestiBolt community/notification SQL contract PASS' as result;
rollback;
