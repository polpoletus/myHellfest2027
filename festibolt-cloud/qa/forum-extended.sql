-- Private synthetic group. No external delivery. Run whole file in the LAB.
begin;
set local statement_timeout='15s';
set local lock_timeout='2s';
insert into auth.users(id,aud,role,email,email_confirmed_at)
select ('f3000000-0000-4000-8000-00000000000'||i)::uuid,'authenticated','authenticated','qa-forum-'||i||'@example.invalid',now()
from generate_series(1,2) i;
-- Synthetic SQL-session fixtures; rolled back with the test.
insert into auth.sessions(id,user_id,created_at) select id,id,clock_timestamp() from auth.users where id in ('f3000000-0000-4000-8000-000000000001','f3000000-0000-4000-8000-000000000002');
insert into festibolt_private.pilot_allowlist(account_id,active)
values ('f3000000-0000-4000-8000-000000000001',true),('f3000000-0000-4000-8000-000000000002',true);
insert into festibolt_private.social_groups(id,owner_id,name)
values ('f3110000-0000-4000-8000-000000000001','f3000000-0000-4000-8000-000000000001','Paged QA');
insert into festibolt_private.group_members(group_id,account_id,role,status)
values ('f3110000-0000-4000-8000-000000000001','f3000000-0000-4000-8000-000000000002','member','active');
set local role authenticated;
do $$
declare
 a constant uuid:='f3000000-0000-4000-8000-000000000001';
 b constant uuid:='f3000000-0000-4000-8000-000000000002';
 g constant uuid:='f3110000-0000-4000-8000-000000000001';
 t uuid; item jsonb; page jsonb; first_id uuid:=gen_random_uuid(); latest jsonb;
 post_ids uuid[]:='{}'; full_set jsonb; x jsonb; y jsonb;
begin
 perform set_config('request.jwt.claim.sub',b::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'session_id',b,'role','authenticated')::text,true);
 item:=public.festibolt_forum_write(b,gen_random_uuid(),g,'thread','{"title":"QA","body":"Synthetic"}');
 t:=(item->>'threadId')::uuid;
 perform public.festibolt_forum_write(b,gen_random_uuid(),g,'reply',jsonb_build_object('threadId',t,'body','Self reply'));
 if public.festibolt_notifications_list(b,null,null,1,false)->>'unread' is distinct from '0' then raise exception 'self notice';end if;
 perform set_config('request.jwt.claim.sub',a::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'session_id',a,'role','authenticated')::text,true);
 foreach x in array array['" "'::jsonb,to_jsonb(repeat('x',4001)),to_jsonb(123)] loop
  begin
   perform public.festibolt_forum_write(a,gen_random_uuid(),g,'reply',jsonb_build_object('threadId',t,'body',x));
   raise exception 'invalid reply accepted';
  exception when invalid_parameter_value then if sqlerrm<>'INVALID_FORUM' then raise; end if;end;
 end loop;
 for i in 1..12 loop
  latest:=public.festibolt_forum_write(a,case when i=1 then first_id else gen_random_uuid() end,g,'reply',jsonb_build_object('threadId',t,'body','Reply '||i));
  if latest->>'status' is distinct from 'applied' then raise exception 'reply %',i;end if;
  post_ids:=array_append(post_ids,(latest->>'postId')::uuid);
 end loop;
 begin
  perform public.festibolt_forum_write(a,gen_random_uuid(),g,'reply',jsonb_build_object('threadId',t,'body','Blocked'));
  raise exception '13th write accepted';
 exception when invalid_parameter_value then if sqlerrm<>'FORUM_RATE_LIMIT' then raise; end if; end;
 latest:=public.festibolt_forum_write(a,first_id,g,'reply',jsonb_build_object('threadId',t,'body','Reply 1'));
 if latest->>'postId' is distinct from post_ids[1]::text then raise exception 'replay at limit';end if;
 perform set_config('request.jwt.claim.sub',b::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'session_id',b,'role','authenticated')::text,true);
 full_set:=public.festibolt_forum_page(b,g,t,null,null,50);
 x:=public.festibolt_forum_page(b,g,t,null,null,7);
 y:=public.festibolt_forum_page(b,g,t,(x#>>'{items,6,createdAt}')::timestamptz,(x#>>'{items,6,id}')::uuid,7);
 if jsonb_array_length(full_set->'items') is distinct from 14 or x->>'hasMore' is distinct from 'true'
   or y->>'hasMore' is distinct from 'false' or (x->'items')||(y->'items') is distinct from full_set->'items' then raise exception 'post pages';end if;
 full_set:=public.festibolt_notifications_list(b,null,null,50,false);
 x:=public.festibolt_notifications_list(b,null,null,5,false);
 y:=public.festibolt_notifications_list(b,(x#>>'{items,4,createdAt}')::timestamptz,(x#>>'{items,4,id}')::uuid,7,false);
 if full_set->>'unread' is distinct from '12' or x->>'hasMore' is distinct from 'true'
   or y->>'hasMore' is distinct from 'false' or (x->'items')||(y->'items') is distinct from full_set->'items'
   or exists(select from jsonb_array_elements(full_set->'items') n where n ?| array['body','email','authorId','accountId'])
   then raise exception 'notification pages or unexpected fields';end if;
 perform public.festibolt_notification_read(b,(x#>>'{items,0,id}')::uuid);
 page:=public.festibolt_notifications_list(b,null,null,50,true);
 if page->>'unread' is distinct from '11' or jsonb_array_length(page->'items') is distinct from 11 then raise exception 'unread filter';end if;
 perform set_config('qa.notice',x#>>'{items,1,id}',true);
 perform set_config('qa.thread',t::text,true);
end $$;
reset role;
update festibolt_private.group_members set status='revoked' where group_id='f3110000-0000-4000-8000-000000000001' and account_id='f3000000-0000-4000-8000-000000000002';
set local role authenticated;
do $$
declare b constant uuid:='f3000000-0000-4000-8000-000000000002';
 g constant uuid:='f3110000-0000-4000-8000-000000000001';
begin
 if auth.uid() is distinct from b then raise exception 'wrong session'; end if;
 if public.festibolt_notifications_list(b,null,null,50,false) is distinct from '{"items":[],"unread":"0","hasMore":false}'::jsonb
 or public.festibolt_notification_read(b,current_setting('qa.notice')::uuid)->>'status' is distinct from 'not_found'
 or public.festibolt_forum_groups(b,null,10)->'items' is distinct from '[]'::jsonb then raise exception 'revoked view';end if;
 begin
  perform public.festibolt_forum_page(b,g,current_setting('qa.thread')::uuid,null,null,50);
  raise exception 'revoked group access';
 exception when insufficient_privilege then null;end;
end $$;
reset role;
select 'PASS forum 12+1 rate limit, replay, 14 posts, 12 notices, unread and membership revocation' as result;
rollback;
