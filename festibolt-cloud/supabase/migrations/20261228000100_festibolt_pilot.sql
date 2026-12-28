-- FestiBolt / initial isolated pilot substrate. Never run against Kilaro.
-- No production data, no public registration, and no changes to the existing PWA.
begin;

create schema festibolt_private;
revoke all on schema festibolt_private from public, anon, authenticated, service_role;

-- Explicit invitation list. Create/verify test identities through Supabase Auth
-- and admit them through a trusted operator, never from the browser.
create table festibolt_private.pilot_allowlist (
  account_id uuid primary key references auth.users(id) on delete cascade,
  active boolean not null default false
);

create table festibolt_private.pilot_accounts (
  account_id uuid primary key references auth.users(id) on delete cascade,
  last_seq bigint not null default 0 check (last_seq >= 0)
);

create table festibolt_private.records (
  account_id uuid not null references festibolt_private.pilot_accounts(account_id) on delete cascade,
  kind text not null check (kind in ('artist_preference','event_preference','concert')),
  record_key text not null check (char_length(record_key) between 1 and 200),
  revision bigint not null check (revision > 0),
  seq bigint not null check (seq > 0),
  deleted boolean not null,
  payload jsonb,
  updated_at timestamptz not null default now(),
  primary key (account_id, kind, record_key),
  unique (account_id, seq),
  check (case when deleted then payload is null
    else payload is not null and jsonb_typeof(payload) = 'object'
      and octet_length(payload::text) <= 32768 end)
);

-- Receipts retain only a digest and compact outcome, not a second copy of the payload.
-- No automatic expiry in this pilot: expiring them would require a retry epoch protocol.
create table festibolt_private.receipts (
  account_id uuid not null references festibolt_private.pilot_accounts(account_id) on delete cascade,
  operation_id uuid not null,
  request_digest bytea not null,
  outcome jsonb not null,
  created_at timestamptz not null default now(),
  primary key (account_id, operation_id)
);

alter table festibolt_private.pilot_allowlist enable row level security;
alter table festibolt_private.pilot_accounts enable row level security;
alter table festibolt_private.records enable row level security;
alter table festibolt_private.receipts enable row level security;

-- Deny by default. These policies are additional safeguards, not the authorization
-- mechanism of owner-executed SECURITY DEFINER RPCs. No client table grants.
create policy own_pilot_account on festibolt_private.pilot_accounts
  for select to authenticated using (account_id = (select auth.uid()));
create policy own_records on festibolt_private.records
  for select to authenticated using (account_id = (select auth.uid()));
create policy own_receipts on festibolt_private.receipts
  for select to authenticated using (account_id = (select auth.uid()));

revoke all on all tables in schema festibolt_private from public, anon, authenticated, service_role;

-- Every entry point must compare the expected account with the active token.
-- Confirm email in auth.users rather than trusting a client-supplied role or claim.
create function festibolt_private.require_account(p_account_id uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null or p_account_id is distinct from v_uid
     or not exists (select 1 from auth.users u
                    where u.id = v_uid and u.email_confirmed_at is not null) then
    raise exception 'FESTIBOLT_AUTH_REQUIRED' using errcode = '42501';
  end if;
  -- Serialize in-flight operations with changes to the pilot admission row.
  perform 1 from festibolt_private.pilot_allowlist a
    where a.account_id = v_uid and a.active for share;
  if not found then
    raise exception 'FESTIBOLT_AUTH_REQUIRED' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;
revoke all on function festibolt_private.require_account(uuid) from public, anon, authenticated, service_role;

-- One mutation, one unique operation ID; a repeated ID with different content fails.
-- Lock per account before checking receipts, versions and advancing the sequence.
create function public.festibolt_pilot_write(
  p_account_id uuid, p_operation_id uuid, p_kind text, p_record_key text,
  p_expected_revision bigint, p_delete boolean, p_payload jsonb
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := festibolt_private.require_account(p_account_id);
  v_digest bytea;
  v_receipt festibolt_private.receipts%rowtype;
  v_record festibolt_private.records%rowtype;
  v_revision bigint := 0;
  v_seq bigint;
  v_result jsonb;
begin
  if p_operation_id is null or p_kind is null
      or p_kind not in ('artist_preference','event_preference','concert')
      or p_record_key is null or char_length(p_record_key) not between 1 and 200
      or p_expected_revision is null or p_expected_revision < 0
      or p_delete is null
      or (p_delete and p_payload is not null)
      or (not p_delete and (p_payload is null or jsonb_typeof(p_payload) <> 'object'
                           or octet_length(p_payload::text) > 32768)) then
    raise exception 'FESTIBOLT_INVALID_REQUEST' using errcode = '22023';
  end if;

  v_digest := pg_catalog.sha256(pg_catalog.convert_to(
    jsonb_build_array(p_kind,p_record_key,p_expected_revision,p_delete,p_payload)::text,'UTF8'));
  insert into festibolt_private.pilot_accounts(account_id) values (v_uid)
    on conflict (account_id) do nothing;
  perform 1 from festibolt_private.pilot_accounts where account_id = v_uid for update;

  select * into v_receipt from festibolt_private.receipts
    where account_id = v_uid and operation_id = p_operation_id;
  if found then
    if v_receipt.request_digest is distinct from v_digest then
      raise exception 'FESTIBOLT_OPERATION_ID_REUSED' using errcode = '22023';
    end if;
    return v_receipt.outcome;
  end if;

  select * into v_record from festibolt_private.records
    where account_id = v_uid and kind = p_kind and record_key = p_record_key;
  if found then v_revision := v_record.revision; end if;

  if p_expected_revision <> v_revision or (p_delete and (v_revision = 0 or v_record.deleted)) then
    v_result := jsonb_build_object('status','conflict','revision',v_revision::text,
                                  'deleted',coalesce(v_record.deleted,false));
  else
    update festibolt_private.pilot_accounts set last_seq = last_seq + 1
      where account_id = v_uid returning last_seq into v_seq;
    v_revision := v_revision + 1;
    insert into festibolt_private.records (account_id,kind,record_key,revision,seq,deleted,payload)
      values (v_uid,p_kind,p_record_key,v_revision,v_seq,p_delete,p_payload)
      on conflict (account_id,kind,record_key) do update
      set revision = excluded.revision, seq = excluded.seq, deleted = excluded.deleted,
          payload = excluded.payload, updated_at = clock_timestamp();
    v_result := jsonb_build_object('status','applied','revision',v_revision::text,
                                   'seq',v_seq::text,'deleted',p_delete);
  end if;

  insert into festibolt_private.receipts(account_id,operation_id,request_digest,outcome)
    values (v_uid,p_operation_id,v_digest,v_result);
  return v_result;
end;
$$;

-- Incremental state read: current record snapshots (including tombstones), NOT change history.
-- Page within a single SQL snapshot; repeat until has_more=false. A cursor ahead
-- of the server fails closed. Rollback/restore epochs are a separate future gate.
create function public.festibolt_pilot_pull(
  p_account_id uuid, p_after bigint default 0, p_limit integer default 100
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := festibolt_private.require_account(p_account_id);
  v_high bigint;
  v_result jsonb;
begin
  if p_after is null or p_after < 0 or p_limit is null or p_limit not between 1 and 200 then
    raise exception 'FESTIBOLT_INVALID_CURSOR' using errcode = '22023';
  end if;
  with boundary as (
    select coalesce((select last_seq from festibolt_private.pilot_accounts
                      where account_id = v_uid),0) as high
  ), candidates as (
    select r.kind,r.record_key,r.revision,r.seq,r.deleted,r.payload,r.updated_at
    from festibolt_private.records r cross join boundary b
    where r.account_id = v_uid and r.seq > p_after and r.seq <= b.high
    order by r.seq limit p_limit + 1
  ), page as (
    select * from candidates order by seq limit p_limit
  )
  select b.high, jsonb_build_object(
    'items',coalesce((select jsonb_agg(jsonb_build_object(
      'kind',kind,'record_key',record_key,'revision',revision::text,'seq',seq::text,
      'deleted',deleted,'payload',payload,'updated_at',updated_at) order by seq) from page),'[]'::jsonb),
    'next_cursor',case when (select count(*) from candidates) > p_limit
      then (select max(seq)::text from page) else b.high::text end,
    'has_more',(select count(*) from candidates) > p_limit)
  into v_high,v_result from boundary b;
  if p_after > v_high then
    raise exception 'FESTIBOLT_CURSOR_AHEAD' using errcode = '22023';
  end if;
  return v_result;
end;
$$;

revoke all on function public.festibolt_pilot_write(uuid,uuid,text,text,bigint,boolean,jsonb) from public, anon, authenticated, service_role;
revoke all on function public.festibolt_pilot_pull(uuid,bigint,integer) from public, anon, authenticated, service_role;
grant execute on function public.festibolt_pilot_write(uuid,uuid,text,text,bigint,boolean,jsonb) to authenticated;
grant execute on function public.festibolt_pilot_pull(uuid,bigint,integer) to authenticated;

commit;
