-- LAB migration, AFTER 00100 and 00200. Do not deploy before SQL/Auth review.
-- Private groups only, no public forum, public signup, notifications push or global admin.
begin;
alter table festibolt_private.group_threads add column hidden_at timestamptz;
alter table festibolt_private.group_posts add column hidden_at timestamptz;
alter table festibolt_private.group_threads add constraint threads_id_group unique(id,group_id);
alter table festibolt_private.group_posts add constraint posts_id_thread unique(id,thread_id);

create table festibolt_private.notification_preferences (
  account_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check(kind in ('lineup','favorite_artist','schedule','friend_request','prediction','forum_reply','group_expense','recommendation','release')),
  enabled boolean not null,
  revision bigint not null check(revision>0),
  primary key(account_id,kind)
);
create table festibolt_private.notifications (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check(kind in ('lineup','favorite_artist','schedule','friend_request','prediction','forum_reply','group_expense','recommendation','release')),
  event_key text not null check(char_length(event_key) between 1 and 200),
  group_id uuid references festibolt_private.social_groups(id) on delete cascade,
  thread_id uuid,
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz,
  foreign key(thread_id,group_id) references festibolt_private.group_threads(id,group_id) on delete cascade,
  check((kind='forum_reply' and group_id is not null and thread_id is not null)
    or (kind='group_expense' and group_id is not null and thread_id is null)
    or (kind not in ('forum_reply','group_expense') and group_id is null and thread_id is null)),
  unique(account_id,kind,event_key)
);
create index notifications_inbox on festibolt_private.notifications(account_id,created_at desc,id desc);

create table festibolt_private.forum_reports (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null,
  thread_id uuid not null,
  post_id uuid,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check(reason in ('spam','harassment','unsafe','off_topic','other')),
  status text not null default 'open' check(status in ('open','dismissed','hidden')),
  created_at timestamptz not null default clock_timestamp(),
  foreign key(thread_id,group_id) references festibolt_private.group_threads(id,group_id) on delete cascade,
  foreign key(post_id,thread_id) references festibolt_private.group_posts(id,thread_id) on delete cascade
);
create unique index forum_report_thread_once on festibolt_private.forum_reports(reporter_id,thread_id) where post_id is null;
create unique index forum_report_post_once on festibolt_private.forum_reports(reporter_id,post_id) where post_id is not null;
create index forum_report_queue on festibolt_private.forum_reports(group_id,status,created_at,id);
create table festibolt_private.forum_audit (
  report_id uuid primary key references festibolt_private.forum_reports(id) on delete cascade,
  moderator_id uuid not null references auth.users(id) on delete cascade,
  decision text not null check(decision in ('dismiss','hide')),
  created_at timestamptz not null default clock_timestamp()
);
create table festibolt_private.community_receipts (
  account_id uuid not null references auth.users(id) on delete cascade,
  operation_id uuid not null,
  request_digest bytea not null,
  outcome jsonb not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key(account_id,operation_id)
);
create index community_receipt_rate on festibolt_private.community_receipts(account_id,created_at);
create index forum_threads_page on festibolt_private.group_threads(group_id,created_at desc,id desc) where hidden_at is null;
create index forum_posts_page on festibolt_private.group_posts(thread_id,created_at desc,id desc) where hidden_at is null;

alter table festibolt_private.notification_preferences enable row level security;
alter table festibolt_private.notifications enable row level security;
alter table festibolt_private.forum_reports enable row level security;
alter table festibolt_private.forum_audit enable row level security;
alter table festibolt_private.community_receipts enable row level security;
revoke all on all tables in schema festibolt_private from public, anon, authenticated, service_role;

-- Scope helper only used inside private/RPC code, never executable by clients.
-- Permission checks are at the time of the operation; downloaded content cannot be recalled.
create function festibolt_private.community_role(p_actor uuid,p_group uuid)
returns text language sql stable security definer set search_path=''
as $$
 select case when g.owner_id=p_actor then 'owner' else m.role end
 from festibolt_private.social_groups g
 join festibolt_private.pilot_allowlist a on a.account_id=g.owner_id and a.active
 join auth.users u on u.id=g.owner_id and u.email_confirmed_at is not null
 left join festibolt_private.group_members m on m.group_id=g.id and m.account_id=p_actor and m.status='active'
 where g.id=p_group and not g.archived
 and (g.owner_id=p_actor or m.role in ('member','moderator'))
 and exists(select 1 from festibolt_private.pilot_allowlist x join auth.users y on y.id=x.account_id
            where x.account_id=p_actor and x.active and y.email_confirmed_at is not null)
$$;
create function festibolt_private.notice_default(p_kind text) returns boolean language sql immutable set search_path=''
as $$ select p_kind in ('lineup','favorite_artist','schedule','friend_request','prediction','forum_reply','group_expense') $$;
create function festibolt_private.notice_visible(p_actor uuid,p_group uuid,p_thread uuid)
returns boolean language sql stable security definer set search_path=''
as $$
 select (p_group is null and p_thread is null) or
 (festibolt_private.community_role(p_actor,p_group) is not null and
  (p_thread is null or exists(select 1 from festibolt_private.group_threads t
     where t.id=p_thread and t.group_id=p_group and t.hidden_at is null)))
$$;
-- Only the reviewed server event path may enqueue messages. No client RPC to emit.
-- At this stage the sole producer is a forum reply to the thread owner; no bodies or user names copied.
create function festibolt_private.notice_forum_reply(p_actor uuid,p_group uuid,p_thread uuid,p_post uuid)
returns void language plpgsql security definer set search_path=''
as $$
declare v_recipient uuid;
begin
 select t.author_id into v_recipient from festibolt_private.group_threads t
 where t.id=p_thread and t.group_id=p_group and t.hidden_at is null;
 if v_recipient is null or v_recipient=p_actor or
    not festibolt_private.notice_visible(v_recipient,p_group,p_thread) then return; end if;
 if not coalesce((select p.enabled from festibolt_private.notification_preferences p
   where p.account_id=v_recipient and p.kind='forum_reply'),festibolt_private.notice_default('forum_reply')) then return; end if;
 insert into festibolt_private.notifications(account_id,kind,event_key,group_id,thread_id)
 values(v_recipient,'forum_reply',p_post::text,p_group,p_thread)
 on conflict(account_id,kind,event_key) do nothing;
end $$;

create function public.festibolt_notification_preferences(p_account_id uuid)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_uid uuid:=festibolt_private.require_account(p_account_id);
begin
 return (select jsonb_agg(jsonb_build_object('kind',k,'enabled',coalesce(p.enabled,festibolt_private.notice_default(k)),
 'revision',coalesce(p.revision,0)::text) order by k)
 from unnest(array['lineup','favorite_artist','schedule','friend_request','prediction','forum_reply','group_expense','recommendation','release']) as kinds(k)
 left join festibolt_private.notification_preferences p on p.account_id=v_uid and p.kind=k);
end $$;
create function public.festibolt_notification_preference_set(p_account_id uuid,p_kind text,p_enabled boolean,p_revision bigint)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_uid uuid:=festibolt_private.require_account(p_account_id);
 v_row festibolt_private.notification_preferences%rowtype; v_status text;
begin
 if p_kind is null or p_kind not in ('lineup','favorite_artist','schedule','friend_request','prediction','forum_reply','group_expense','recommendation','release')
 or p_enabled is null or p_revision is null or p_revision<0 then raise exception 'INVALID_PREFERENCE' using errcode='22023'; end if;
 if p_revision=0 then
    insert into festibolt_private.notification_preferences(account_id,kind,enabled,revision)
    values(v_uid,p_kind,p_enabled,1) on conflict(account_id,kind) do nothing returning * into v_row;
 else
    update festibolt_private.notification_preferences set enabled=p_enabled,revision=revision+1
    where account_id=v_uid and kind=p_kind and revision=p_revision returning * into v_row;
 end if;
 if found then v_status:='applied';
 else v_status:='conflict'; select * into v_row from festibolt_private.notification_preferences where account_id=v_uid and kind=p_kind; end if;
 return jsonb_build_object('status',v_status,'kind',p_kind,'enabled',coalesce(v_row.enabled,festibolt_private.notice_default(p_kind)),
 'revision',coalesce(v_row.revision,0)::text);
end $$;

-- Keyset pagination, exact unread count for currently visible notifications.
create function public.festibolt_notifications_list(p_account_id uuid,p_before timestamptz,p_before_id uuid,p_limit int,p_unread_only boolean)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_uid uuid:=festibolt_private.require_account(p_account_id); v_items jsonb; v_unread bigint;
begin
 if p_limit is null or p_limit not between 1 and 50 or (p_before is null)<>(p_before_id is null) or p_unread_only is null then
   raise exception 'INVALID_PAGE' using errcode='22023'; end if;
 select count(*) into v_unread from festibolt_private.notifications n where n.account_id=v_uid and n.read_at is null
 and festibolt_private.notice_visible(v_uid,n.group_id,n.thread_id);
 select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'kind',s.kind,'groupId',s.group_id,'threadId',s.thread_id,
  'createdAt',s.created_at,'readAt',s.read_at) order by s.created_at desc,s.id desc),'[]'::jsonb) into v_items
 from (select n.* from festibolt_private.notifications n where n.account_id=v_uid
 and (not p_unread_only or n.read_at is null)
 and festibolt_private.notice_visible(v_uid,n.group_id,n.thread_id)
 and (p_before is null or (n.created_at,n.id)<(p_before,p_before_id))
 order by n.created_at desc,n.id desc limit p_limit+1)s;
 return jsonb_build_object('items',case when jsonb_array_length(v_items)>p_limit then v_items - p_limit else v_items end,
 'hasMore',jsonb_array_length(v_items)>p_limit,'unread',v_unread::text);
end $$;
create function public.festibolt_notification_read(p_account_id uuid,p_notification_id uuid)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_uid uuid:=festibolt_private.require_account(p_account_id); v_read timestamptz;
begin
 if p_notification_id is null then raise exception 'INVALID_NOTIFICATION' using errcode='22023'; end if;
 update festibolt_private.notifications n set read_at=coalesce(n.read_at,clock_timestamp())
 where n.account_id=v_uid and n.id=p_notification_id and festibolt_private.notice_visible(v_uid,n.group_id,n.thread_id)
 returning read_at into v_read;
 return jsonb_build_object('status',case when found then 'applied' else 'not_found' end,'readAt',v_read);
end $$;

create function public.festibolt_forum_groups(p_account_id uuid,p_after uuid,p_limit int)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_uid uuid:=festibolt_private.require_account(p_account_id); v_items jsonb;
begin
 if p_limit is null or p_limit not between 1 and 50 then raise exception 'INVALID_PAGE' using errcode='22023'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'role',s.access_role) order by s.id),'[]'::jsonb) into v_items
 from (select g.id,g.name,festibolt_private.community_role(v_uid,g.id) access_role
 from festibolt_private.social_groups g where (p_after is null or g.id>p_after)
 and festibolt_private.community_role(v_uid,g.id) is not null order by g.id limit p_limit+1)s;
 return jsonb_build_object('items',case when jsonb_array_length(v_items)>p_limit then v_items-p_limit else v_items end,'hasMore',jsonb_array_length(v_items)>p_limit);
end $$;
-- One read boundary: no raw auth emails, reporter identities, profile names or hidden body.
create function public.festibolt_forum_page(p_account_id uuid,p_group_id uuid,p_thread_id uuid,p_before timestamptz,p_before_id uuid,p_limit int)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_uid uuid:=festibolt_private.require_account(p_account_id); v_items jsonb;
begin
 if p_limit is null or p_limit not between 1 and 50 or (p_before is null)<>(p_before_id is null) then raise exception 'INVALID_PAGE' using errcode='22023'; end if;
 if festibolt_private.community_role(v_uid,p_group_id) is null then raise exception 'FORUM_DENIED' using errcode='42501'; end if;
 if p_thread_id is null then
 select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,'createdAt',s.created_at,'mine',s.author_id=v_uid)
 order by s.created_at desc,s.id desc),'[]'::jsonb) into v_items
 from (select t.* from festibolt_private.group_threads t where t.group_id=p_group_id and t.hidden_at is null
 and festibolt_private.community_role(v_uid,p_group_id) is not null
 and (p_before is null or (t.created_at,t.id)<(p_before,p_before_id)) order by t.created_at desc,t.id desc limit p_limit+1)s;
 else
 if not exists(select 1 from festibolt_private.group_threads where id=p_thread_id and group_id=p_group_id and hidden_at is null) then
 raise exception 'FORUM_DENIED' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'body',s.body,'createdAt',s.created_at,'mine',s.author_id=v_uid)
 order by s.created_at desc,s.id desc),'[]'::jsonb) into v_items
 from (select p.* from festibolt_private.group_posts p join festibolt_private.group_threads t on t.id=p.thread_id
 where p.thread_id=p_thread_id and p.hidden_at is null and t.group_id=p_group_id and t.hidden_at is null
 and festibolt_private.community_role(v_uid,p_group_id) is not null
 and (p_before is null or (p.created_at,p.id)<(p_before,p_before_id)) order by p.created_at desc,p.id desc limit p_limit+1)s;
 end if;
 return jsonb_build_object('items',case when jsonb_array_length(v_items)>p_limit then v_items-p_limit else v_items end,'hasMore',jsonb_array_length(v_items)>p_limit);
end $$;

-- Moderation review returns only reports in the requested group. Content is bounded text,
-- no private account IDs or reporter identities. A hidden target is redacted.
create function public.festibolt_forum_reports(p_account_id uuid,p_group_id uuid,p_before timestamptz,p_before_id uuid,p_limit int)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_uid uuid:=festibolt_private.require_account(p_account_id); v_items jsonb;
begin
 if p_limit is null or p_limit not between 1 and 50 or (p_before is null)<>(p_before_id is null) then raise exception 'INVALID_PAGE' using errcode='22023'; end if;
 if coalesce(festibolt_private.community_role(v_uid,p_group_id),'') not in ('owner','moderator') then raise exception 'FORUM_DENIED' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'threadId',s.thread_id,'postId',s.post_id,'reason',s.reason,'createdAt',s.created_at,
 'excerpt',case when s.thread_hidden is not null or s.post_hidden is not null then null
 else left(case when s.post_id is null then s.title else s.body end,300) end) order by s.created_at desc,s.id desc),'[]'::jsonb) into v_items
 from (select r.*,t.title,t.hidden_at thread_hidden,p.body,p.hidden_at post_hidden
 from festibolt_private.forum_reports r join festibolt_private.group_threads t on t.id=r.thread_id
 left join festibolt_private.group_posts p on p.id=r.post_id
 where r.group_id=p_group_id and r.status='open' and festibolt_private.community_role(v_uid,p_group_id) in ('owner','moderator') and (p_before is null or (r.created_at,r.id)<(p_before,p_before_id))
 order by r.created_at desc,r.id desc limit p_limit+1)s;
 return jsonb_build_object('items',case when jsonb_array_length(v_items)>p_limit then v_items-p_limit else v_items end,'hasMore',jsonb_array_length(v_items)>p_limit);
end $$;

-- Unified narrowly shaped forum mutation. Caller identity, membership, target scope and role
-- are rechecked every time, including operation replay. No privileged client role argument.
create function public.festibolt_forum_write(p_account_id uuid,p_operation_id uuid,p_group_id uuid,p_action text,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_uid uuid:=festibolt_private.require_account(p_account_id); v_role text; v_digest bytea;
 v_receipt festibolt_private.community_receipts%rowtype; v_result jsonb;
 v_thread uuid; v_post uuid; v_report uuid; v_title text; v_body text; v_reason text; v_decision text;
 v_r festibolt_private.forum_reports%rowtype;
begin
 if p_operation_id is null or p_group_id is null or p_action is null or p_action not in ('thread','reply','report','moderate')
 or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>20000 then raise exception 'INVALID_FORUM' using errcode='22023'; end if;
 -- Serialize writes per account and group; operator membership mutations must also lock group.
 insert into festibolt_private.pilot_accounts(account_id) values(v_uid) on conflict(account_id) do nothing;
 perform 1 from festibolt_private.pilot_accounts where account_id=v_uid for update;
 perform 1 from festibolt_private.social_groups where id=p_group_id for update;
 perform 1 from festibolt_private.group_members where group_id=p_group_id and account_id=v_uid for share;
 v_role:=festibolt_private.community_role(v_uid,p_group_id);
 if v_role is null or (p_action='moderate' and v_role not in ('owner','moderator')) then raise exception 'FORUM_DENIED' using errcode='42501'; end if;
 v_digest:=pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_array(p_group_id,p_action,p_payload)::text,'UTF8'));
 select * into v_receipt from festibolt_private.community_receipts where account_id=v_uid and operation_id=p_operation_id;
 if found then
  if v_receipt.request_digest is distinct from v_digest then raise exception 'OPERATION_REUSED' using errcode='22023'; end if;
  return v_receipt.outcome;
 end if;
 if (select count(*) from festibolt_private.community_receipts where account_id=v_uid and created_at>clock_timestamp()-interval '1 minute')>=12 then
 raise exception 'FORUM_RATE_LIMIT' using errcode='22023'; end if;
 if p_action='thread' then
  if (p_payload - array['title','body'])<>'{}'::jsonb or jsonb_typeof(p_payload->'title') is distinct from 'string' or jsonb_typeof(p_payload->'body') is distinct from 'string' then
  raise exception 'INVALID_FORUM' using errcode='22023'; end if;
  v_title:=btrim(p_payload->>'title'); v_body:=btrim(p_payload->>'body');
  if char_length(v_title) not between 1 and 120 or v_title ~ '[[:cntrl:]]' or char_length(v_body) not between 1 and 4000 or v_body !~ '[^[:space:]]' then raise exception 'INVALID_FORUM' using errcode='22023'; end if;
  insert into festibolt_private.group_threads(group_id,author_id,title) values(p_group_id,v_uid,v_title) returning id into v_thread;
  insert into festibolt_private.group_posts(thread_id,author_id,body) values(v_thread,v_uid,v_body) returning id into v_post;
  v_result:=jsonb_build_object('status','applied','threadId',v_thread,'postId',v_post);
 elsif p_action in ('reply','report') then
  if jsonb_typeof(p_payload->'threadId') is distinct from 'string' then raise exception 'INVALID_FORUM' using errcode='22023'; end if;
  v_thread:=(p_payload->>'threadId')::uuid;
  if not exists(select 1 from festibolt_private.group_threads where id=v_thread and group_id=p_group_id and hidden_at is null) then raise exception 'FORUM_DENIED' using errcode='42501'; end if;
  if p_action='reply' then
   if (p_payload-array['threadId','body'])<>'{}'::jsonb or jsonb_typeof(p_payload->'body') is distinct from 'string' then raise exception 'INVALID_FORUM' using errcode='22023'; end if;
   v_body:=btrim(p_payload->>'body');
   if char_length(v_body) not between 1 and 4000 or v_body !~ '[^[:space:]]' then raise exception 'INVALID_FORUM' using errcode='22023'; end if;
   insert into festibolt_private.group_posts(thread_id,author_id,body) values(v_thread,v_uid,v_body) returning id into v_post;
   perform festibolt_private.notice_forum_reply(v_uid,p_group_id,v_thread,v_post);
   v_result:=jsonb_build_object('status','applied','threadId',v_thread,'postId',v_post);
  else
   if (p_payload-array['threadId','postId','reason'])<>'{}'::jsonb or jsonb_typeof(p_payload->'reason') is distinct from 'string'
   or (p_payload?'postId' and jsonb_typeof(p_payload->'postId') not in ('string','null')) then raise exception 'INVALID_FORUM' using errcode='22023'; end if;
   v_reason:=p_payload->>'reason'; v_post:=(p_payload->>'postId')::uuid;
   if v_reason not in ('spam','harassment','unsafe','off_topic','other') then raise exception 'INVALID_FORUM' using errcode='22023'; end if;
   if v_post is not null and not exists(select 1 from festibolt_private.group_posts where id=v_post and thread_id=v_thread and hidden_at is null) then raise exception 'FORUM_DENIED' using errcode='42501'; end if;
   insert into festibolt_private.forum_reports(group_id,thread_id,post_id,reporter_id,reason)
    values(p_group_id,v_thread,v_post,v_uid,v_reason) on conflict do nothing returning id into v_report;
   v_result:=jsonb_build_object('status',case when found then 'applied' else 'duplicate' end);
  end if;
 else
  if (p_payload-array['reportId','decision'])<>'{}'::jsonb or jsonb_typeof(p_payload->'reportId') is distinct from 'string'
  or jsonb_typeof(p_payload->'decision') is distinct from 'string' then raise exception 'INVALID_FORUM' using errcode='22023'; end if;
  v_report:=(p_payload->>'reportId')::uuid; v_decision:=p_payload->>'decision';
  if v_decision not in ('dismiss','hide') then raise exception 'INVALID_FORUM' using errcode='22023'; end if;
  select * into v_r from festibolt_private.forum_reports where id=v_report and group_id=p_group_id for update;
  if not found then raise exception 'FORUM_DENIED' using errcode='42501'; end if;
  if v_r.status<>'open' then v_result:=jsonb_build_object('status','conflict');
  else
   if v_decision='hide' then
    if v_r.post_id is null then update festibolt_private.group_threads set hidden_at=coalesce(hidden_at,clock_timestamp()) where id=v_r.thread_id;
    else update festibolt_private.group_posts set hidden_at=coalesce(hidden_at,clock_timestamp()) where id=v_r.post_id; end if;
   end if;
   update festibolt_private.forum_reports set status=case when v_decision='hide' then 'hidden' else 'dismissed' end where id=v_report;
   insert into festibolt_private.forum_audit(report_id,moderator_id,decision) values(v_report,v_uid,v_decision);
   v_result:=jsonb_build_object('status','applied');
  end if;
 end if;
 insert into festibolt_private.community_receipts(account_id,operation_id,request_digest,outcome) values(v_uid,p_operation_id,v_digest,v_result);
 return v_result;
end $$;

revoke all on function festibolt_private.community_role(uuid,uuid),festibolt_private.notice_default(text),
 festibolt_private.notice_visible(uuid,uuid,uuid),festibolt_private.notice_forum_reply(uuid,uuid,uuid,uuid)
 from public,anon,authenticated,service_role;
revoke all on function public.festibolt_notification_preferences(uuid),public.festibolt_notification_preference_set(uuid,text,boolean,bigint),
 public.festibolt_notifications_list(uuid,timestamptz,uuid,int,boolean),public.festibolt_notification_read(uuid,uuid),
 public.festibolt_forum_groups(uuid,uuid,int),public.festibolt_forum_page(uuid,uuid,uuid,timestamptz,uuid,int),
 public.festibolt_forum_reports(uuid,uuid,timestamptz,uuid,int), public.festibolt_forum_write(uuid,uuid,uuid,text,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function public.festibolt_notification_preferences(uuid),public.festibolt_notification_preference_set(uuid,text,boolean,bigint),
 public.festibolt_notifications_list(uuid,timestamptz,uuid,int,boolean),public.festibolt_notification_read(uuid,uuid),
 public.festibolt_forum_groups(uuid,uuid,int),public.festibolt_forum_page(uuid,uuid,uuid,timestamptz,uuid,int),
 public.festibolt_forum_reports(uuid,uuid,timestamptz,uuid,int),public.festibolt_forum_write(uuid,uuid,uuid,text,jsonb) to authenticated;
commit;
