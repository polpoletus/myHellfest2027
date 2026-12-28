-- FestiBolt-LAB after 00400. Send the entire script in one call.
-- Empty catalog only. Synthetic Auth fixtures and transaction-local JWT claims.
-- No HTTP, real identities, grants, or persistent catalog publications.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '25s';
do $$
begin
  if (select generation from festibolt_private.catalog_control where singleton for update)
     is distinct from 0 or exists(select from festibolt_private.catalog_entries)
     or exists(select from festibolt_private.catalog_proposals)
     or exists(select from festibolt_private.artists)
     or exists(select from festibolt_private.festival_editions)
     or exists(select from festibolt_private.festival_appearances) then
    raise exception 'An empty LAB catalog is required';
  end if;
end $$;

insert into auth.users(id,aud,role,email,email_confirmed_at)
select ('cafa0000-0000-4000-8000-00000000000'||i)::uuid,
 'authenticated','authenticated','catalog-qa-'||i||'@example.invalid',now()
from generate_series(1,5) i;
-- Synthetic SQL-session fixtures; rolled back with the test.
insert into auth.sessions(id,user_id,created_at) select id,id,clock_timestamp() from auth.users where id in ('cafa0000-0000-4000-8000-000000000001','cafa0000-0000-4000-8000-000000000002','cafa0000-0000-4000-8000-000000000003','cafa0000-0000-4000-8000-000000000004','cafa0000-0000-4000-8000-000000000005');
insert into festibolt_private.pilot_allowlist(account_id,active)
select ('cafa0000-0000-4000-8000-00000000000'||i)::uuid,true from generate_series(1,4) i;
insert into festibolt_private.operator_roles(account_id,role) values
 ('cafa0000-0000-4000-8000-000000000001','catalog_editor'),
 ('cafa0000-0000-4000-8000-000000000002','catalog_reviewer'),
 ('cafa0000-0000-4000-8000-000000000003','catalog_editor'),
 ('cafa0000-0000-4000-8000-000000000003','catalog_reviewer');

set local role authenticated;
do $$
declare
  editor constant uuid := 'cafa0000-0000-4000-8000-000000000001';
  reviewer constant uuid := 'cafa0000-0000-4000-8000-000000000002';
  dual_role constant uuid := 'cafa0000-0000-4000-8000-000000000003';
  reader constant uuid := 'cafa0000-0000-4000-8000-000000000004';
  excluded constant uuid := 'cafa0000-0000-4000-8000-000000000005';
  main_id constant uuid := 'cafb0000-0000-4000-8000-000000000001';
  other_id constant uuid := 'cafb0000-0000-4000-8000-000000000002';
  stale_id constant uuid := 'cafb0000-0000-4000-8000-000000000003';
  update_id constant uuid := 'cafb0000-0000-4000-8000-000000000004';
  bulk_id constant uuid := 'cafb0000-0000-4000-8000-000000000005';
  artist constant jsonb := '{"kind":"artist","id":"cafc0000-0000-4000-8000-000000000001","expectedRevision":"0","data":{"name":"QA Echo","country":"ES","genre":"metal"},"sourceUrl":"https://example.invalid/artist"}';
  namesake constant jsonb := jsonb_set(artist,'{id}','"cafc0000-0000-4000-8000-000000000002"');
  edition constant jsonb := '{"kind":"edition","id":"cafc0000-0000-4000-8000-000000000003","expectedRevision":"0","data":{"festivalKey":"qa-extended","year":2027,"name":"QA Edition","country":"ES","timezone":"Europe/Madrid"},"sourceUrl":"https://example.invalid/edition"}';
  appearance constant jsonb := '{"kind":"appearance","id":"cafc0000-0000-4000-8000-000000000004","expectedRevision":"0","data":{"artistId":"cafc0000-0000-4000-8000-000000000001","editionId":"cafc0000-0000-4000-8000-000000000003","legacyKey":"qa-set","stage":"QA","startsAt":"2027-06-13T23:30:00Z","endsAt":"2027-06-14T00:30:00Z","status":"confirmed"},"sourceUrl":"https://example.invalid/set"}';
  first_batch constant jsonb := jsonb_build_array(appearance,edition,namesake,artist);
  changed_artist constant jsonb := jsonb_set(artist,'{data,name}','"QA Echo II"')||'{"expectedRevision":"1"}';
  cancelled constant jsonb := jsonb_set(appearance,'{data,status}','"cancelled"')||'{"expectedRevision":"1"}';
  bulk jsonb; page jsonb; prior jsonb; cases record; invalid_id uuid;
  n integer := 0;
begin
  perform set_config('request.jwt.claim.sub',excluded::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',excluded,'session_id',excluded)::text,true);
  begin
    perform public.festibolt_catalog_page(excluded,null,null,null,1);
    raise exception 'Uninvited reader admitted';
  exception when insufficient_privilege then n:=n+1; end;

  perform set_config('request.jwt.claim.sub',reader::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',reader,'session_id',reader)::text,true);
  begin
    perform public.festibolt_catalog_submit(reader,main_id,0,first_batch);
    raise exception 'Reader submitted changes';
  exception when insufficient_privilege then n:=n+1; end;
  begin
    perform public.festibolt_catalog_page(editor,null,null,null,5);
    raise exception 'Cross-account page allowed';
  exception when insufficient_privilege then n:=n+1; end;
  for cases in select * from (values
    (0,'artist',null::uuid,2),(0,null,main_id,2),(null,'artist',main_id,2),
    (0,'unknown',main_id,2),(-1,null,null,1),(0,null,null,0),(0,null,null,201)
  ) args(g,k,id,lim) loop
    begin
      perform public.festibolt_catalog_page(reader,cases.g,cases.k,cases.id,cases.lim);
      raise exception 'Invalid cursor or limit accepted';
    exception when invalid_parameter_value then
      if sqlerrm <> 'INVALID_CATALOG_PAGE' then raise; end if;
      n:=n+1;
    end;
  end loop;

  perform set_config('request.jwt.claim.sub',editor::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',editor,'session_id',editor)::text,true);
  select jsonb_agg(jsonb_set(artist,'{id}',to_jsonb('cafd0000-0000-4000-8000-'||lpad(i::text,12,'0'))) order by i)
  into bulk from generate_series(1,100) i;
  for cases in select * from (values
    ('INVALID_PROPOSAL','[]'::jsonb),
    ('INVALID_PROPOSAL',bulk||jsonb_build_array(artist)),
    ('DUPLICATE_CHANGE',jsonb_build_array(artist,artist)),
    ('INVALID_CATALOG_CHANGE',jsonb_build_array(artist||'{"sourceUrl":"http://example.invalid"}')),
    ('INVALID_CATALOG_CHANGE',jsonb_build_array(artist||'{"expectedRevision":1}')),
    ('INVALID_CATALOG_REVISION',jsonb_build_array(artist||'{"expectedRevision":"9223372036854775808"}')),
    ('INVALID_ARTIST',jsonb_build_array(jsonb_set(artist,'{data,name}','"  "'))),
    ('INVALID_ARTIST',jsonb_build_array(jsonb_set(artist,'{data,genre}','"not-a-genre"'))),
    ('INVALID_ARTIST',jsonb_build_array(jsonb_set(artist,'{data,country}','"ESP"'))),
    ('INVALID_EDITION',jsonb_build_array(jsonb_set(edition,'{data,timezone}','"Nowhere/QALab"'))),
    ('INVALID_EDITION',jsonb_build_array(jsonb_set(edition,'{data,year}','2101'))),
    ('INVALID_APPEARANCE',jsonb_build_array(jsonb_set(appearance,'{data,status}','"unknown"'))),
    ('INVALID_TIMES',jsonb_build_array(jsonb_set(appearance,'{data,endsAt}','null'))),
    ('INVALID_TIMES',jsonb_build_array(jsonb_set(appearance,'{data,startsAt}','"2027-02-29T23:30:00Z"'))),
    ('INVALID_TIMES',jsonb_build_array(jsonb_set(appearance,'{data,endsAt}','"2027-06-13T23:00:00Z"')))
  ) bad(reason,changes) loop
    begin
      perform public.festibolt_catalog_submit(editor,main_id,0,cases.changes);
      raise exception 'Accepted invalid proposal expecting %',cases.reason;
    exception when invalid_parameter_value then
      if sqlerrm <> cases.reason then raise; end if;
      n:=n+1;
    end;
  end loop;

  prior:=public.festibolt_catalog_submit(editor,main_id,0,first_batch);
  if prior->>'status' is distinct from 'submitted'
    or public.festibolt_catalog_submit(editor,main_id,0,first_batch) is distinct from prior
    then raise exception 'Submission retry was not idempotent'; end if;
  n:=n+1;
  begin
    perform public.festibolt_catalog_submit(editor,main_id,0,jsonb_build_array(artist));
    raise exception 'Proposal content changed';
  exception when insufficient_privilege then n:=n+1; end;
  begin
    perform public.festibolt_catalog_decide(editor,main_id,'publish');
    raise exception 'Editor published';
  exception when insufficient_privilege then n:=n+1; end;

  perform set_config('request.jwt.claim.sub',dual_role::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',dual_role,'session_id',dual_role)::text,true);
  perform public.festibolt_catalog_submit(dual_role,other_id,0,jsonb_build_array(artist));
  perform public.festibolt_catalog_submit(dual_role,stale_id,0,jsonb_build_array(artist));
  begin
    perform public.festibolt_catalog_decide(dual_role,other_id,'publish');
    raise exception 'Self-review accepted';
  exception when insufficient_privilege then n:=n+1; end;
  perform set_config('request.jwt.claim.sub',editor::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',editor,'session_id',editor)::text,true);
  page:=public.festibolt_catalog_proposals(editor,null,10);
  if jsonb_array_length(page->'items') is distinct from 1 or page#>>'{items,0,id}' is distinct from main_id::text
    then raise exception 'Editor draft scope incorrect'; end if;
  n:=n+1;

  perform set_config('request.jwt.claim.sub',reviewer::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',reviewer,'session_id',reviewer)::text,true);
  begin
    perform public.festibolt_catalog_submit(reviewer,bulk_id,0,bulk);
    raise exception 'Reviewer submitted changes';
  exception when insufficient_privilege then n:=n+1; end;
  page:=public.festibolt_catalog_proposals(reviewer,null,2);
  if page#>>'{items,1,id}' is distinct from other_id::text or page->>'hasMore' is distinct from 'true'
    then raise exception 'Bad review queue page 1'; end if;
  page:=public.festibolt_catalog_proposals(reviewer,other_id,2);
  if page#>>'{items,0,id}' is distinct from stale_id::text or page->>'hasMore' is distinct from 'false'
    or jsonb_array_length(page->'items') is distinct from 1 then raise exception 'Bad review queue page 2'; end if;
  n:=n+1;
  prior:=public.festibolt_catalog_decide(reviewer,other_id,'reject');
  if prior->>'status' is distinct from 'rejected' or public.festibolt_catalog_decide(reviewer,other_id,'publish') is distinct from prior
    or public.festibolt_catalog_page(reviewer,0,null,null,200)->'items' is distinct from '[]'::jsonb
    then raise exception 'Rejection did not stick'; end if;
  n:=n+1;
  prior:=public.festibolt_catalog_decide(reviewer,main_id,'publish');
  if prior->>'status' is distinct from 'published' or public.festibolt_catalog_decide(reviewer,main_id,'publish') is distinct from prior
    then raise exception 'First publication or retry failed'; end if;
  n:=n+1;
  if public.festibolt_catalog_decide(reviewer,stale_id,'publish')->>'status' is distinct from 'stale'
    then raise exception 'Stale proposal was usable'; end if;
  n:=n+1;

  perform set_config('request.jwt.claim.sub',reader::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',reader,'session_id',reader)::text,true);
  prior:=public.festibolt_catalog_page(reader,1,null,null,200);
  page:=public.festibolt_catalog_page(reader,1,null,null,2);
  if page->>'hasMore' is distinct from 'true' or page#>>'{items,0,kind}' is distinct from 'appearance'
    or page#>>'{items,1,id}' is distinct from artist->>'id' then raise exception 'Page 1 sorting failed'; end if;
  page:=public.festibolt_catalog_page(reader,1,page#>>'{items,1,kind}',(page#>>'{items,1,id}')::uuid,2);
  if page->>'hasMore' is distinct from 'false' or page#>>'{items,0,id}' is distinct from namesake->>'id'
    or page#>>'{items,1,id}' is distinct from edition->>'id' then raise exception 'Page 2 hole or duplicate'; end if;
  n:=n+1;

  -- Each of these proposals passes submission checks but must fail atomically at publication.
  for cases in select * from (values
    ('MISSING_CATALOG_REFERENCE',jsonb_build_array(changed_artist,jsonb_set(cancelled,'{data,artistId}','"cafc0000-0000-4000-8000-000000000099"'))),
    ('CATALOG_REVISION_CONFLICT',jsonb_build_array(changed_artist,appearance)),
    ('IMMUTABLE_EDITION',jsonb_build_array(changed_artist,jsonb_set(edition,'{data,year}','2028')||'{"expectedRevision":"1"}')),
    ('IMMUTABLE_APPEARANCE',jsonb_build_array(changed_artist,jsonb_set(cancelled,'{data,artistId}',namesake->'id'))),
    ('23505',jsonb_build_array(changed_artist,jsonb_set(edition,'{id}','"cafc0000-0000-4000-8000-000000000005"'))),
    ('23505',jsonb_build_array(changed_artist,jsonb_set(appearance,'{id}','"cafc0000-0000-4000-8000-000000000006"')))
  ) invalid(reason,changes) loop
    invalid_id:=gen_random_uuid();
    perform set_config('request.jwt.claim.sub',editor::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',editor,'session_id',editor)::text,true);
    perform public.festibolt_catalog_submit(editor,invalid_id,1,cases.changes);
    perform set_config('request.jwt.claim.sub',reviewer::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',reviewer,'session_id',reviewer)::text,true);
    begin
      perform public.festibolt_catalog_decide(reviewer,invalid_id,'publish');
      raise exception 'Invalid publication accepted, expected %',cases.reason;
    exception when invalid_parameter_value or unique_violation then
      if (sqlstate='22023' and sqlerrm<>cases.reason) or (sqlstate='23505' and cases.reason<>'23505') then raise; end if;
    end;
    if public.festibolt_catalog_page(reviewer,1,null,null,200) is distinct from prior
      then raise exception 'Partial publication after %',cases.reason; end if;
    n:=n+1;
  end loop;

  perform set_config('request.jwt.claim.sub',editor::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',editor,'session_id',editor)::text,true);
  begin
    perform public.festibolt_catalog_submit(editor,update_id,0,jsonb_build_array(cancelled));
    raise exception 'Obsolete generation accepted';
  exception when invalid_parameter_value then
    if sqlerrm <> 'CATALOG_GENERATION_CHANGED' then raise; end if;
    n:=n+1;
  end;
  perform public.festibolt_catalog_submit(editor,update_id,1,jsonb_build_array(cancelled,changed_artist));
  perform set_config('request.jwt.claim.sub',reviewer::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',reviewer,'session_id',reviewer)::text,true);
  if public.festibolt_catalog_decide(reviewer,update_id,'publish')->>'status' is distinct from 'published'
    then raise exception 'Second publication failed'; end if;
  page:=public.festibolt_catalog_page(reviewer,1,'artist',(artist->>'id')::uuid,2);
  if page is distinct from '{"status":"restart_required","generation":"2"}'::jsonb
    then raise exception 'Mixed cursor generations'; end if;
  n:=n+1;
  page:=public.festibolt_catalog_page(reviewer,2,null,null,200);
  if page#>>'{items,0,data,status}' is distinct from 'cancelled' or page#>>'{items,0,revision}' is distinct from '2'
    or page#>>'{items,1,data,name}' is distinct from 'QA Echo II' or page#>>'{items,1,revision}' is distinct from '2'
    or page#>>'{items,2,data,name}' is distinct from 'QA Echo' or page#>>'{items,2,revision}' is distinct from '1'
    or page#>>'{items,3,revision}' is distinct from '1' then raise exception 'Cancellation or revision isolation failed'; end if;
  n:=n+1;

  perform set_config('request.jwt.claim.sub',editor::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',editor,'session_id',editor)::text,true);
  perform public.festibolt_catalog_submit(editor,bulk_id,2,bulk);
  perform set_config('request.jwt.claim.sub',reviewer::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',reviewer,'session_id',reviewer)::text,true);
  if public.festibolt_catalog_decide(reviewer,bulk_id,'publish')->>'status' is distinct from 'published'
    then raise exception 'Maximum-size batch failed'; end if;
  n:=n+1;
  perform set_config('request.jwt.claim.sub',reader::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',reader,'session_id',reader)::text,true);
  page:=public.festibolt_catalog_page(reader,3,null,null,100);
  if jsonb_array_length(page->'items') is distinct from 100 or page->>'hasMore' is distinct from 'true'
    then raise exception 'Wrong bulk page count'; end if;
  prior:=page;
  page:=public.festibolt_catalog_page(reader,3,page#>>'{items,99,kind}',(page#>>'{items,99,id}')::uuid,100);
  if jsonb_array_length(page->'items') is distinct from 4 or page->>'hasMore' is distinct from 'false'
    or (prior->'items')||(page->'items') is distinct from (public.festibolt_catalog_page(reader,3,null,null,200)->'items')
    then raise exception 'Loss or duplicate across 100+4 boundary'; end if;
  n:=n+1;
  perform set_config('qa.catalog_cases',n::text,true);
end $$;
reset role;
do $$
begin
  if (select count(*) from festibolt_private.artists)<>102
    or (select count(*) from festibolt_private.festival_editions)<>1
    or (select count(*) from festibolt_private.festival_appearances)<>1
    or (select count(*) from festibolt_private.catalog_entries)<>104
    or (select count(*) from festibolt_private.catalog_proposals where status='published')<>3
    or not exists(select from festibolt_private.artists where id='cafc0000-0000-4000-8000-000000000001' and name='QA Echo II')
    or not exists(select from festibolt_private.festival_appearances where id='cafc0000-0000-4000-8000-000000000004'
      and artist_id='cafc0000-0000-4000-8000-000000000001' and announced_at is null and not announcement_verified)
    then raise exception 'Canonical catalog state mismatch'; end if;
end $$;
select 'FestiBolt catalog extended PASS' as result, current_setting('qa.catalog_cases')::int + 1 as checked_cases;
rollback;
