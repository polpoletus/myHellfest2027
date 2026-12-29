-- R63 LAB candidate; NOT deployed. Inspect an exact original receipt without
-- repeating the original write. Missing is unknown, never evidence of non-delivery.
begin;
create function public.festibolt_pilot_receipt_v2(
 p_account_id uuid,p_epoch uuid,p_operation_id uuid,p_kind text,p_record_key text,
 p_expected_revision bigint,p_delete boolean,p_payload jsonb
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare
 v_uid uuid := festibolt_private.require_account(p_account_id);
 v_digest bytea;
 v_receipt festibolt_private.receipts%rowtype;
begin
 if p_epoch is distinct from (select epoch from festibolt_private.recovery_control where singleton)
 then raise exception 'FESTIBOLT_RECOVERY_EPOCH_CHANGED' using errcode='22023'; end if;
 if p_operation_id is null or p_kind is null
    or p_kind not in ('artist_preference','event_preference','concert')
    or p_record_key is null or char_length(p_record_key) not between 1 and 200
    or p_expected_revision is null or p_expected_revision < 0
    or p_delete is null
    or (p_delete and p_payload is not null)
    or (not p_delete and (p_payload is null or jsonb_typeof(p_payload) <> 'object'
                           or octet_length(p_payload::text) > 32768)) then
   raise exception 'FESTIBOLT_INVALID_REQUEST' using errcode='22023';
 end if;
 v_digest := pg_catalog.sha256(pg_catalog.convert_to(
   jsonb_build_array(p_kind,p_record_key,p_expected_revision,p_delete,p_payload)::text,'UTF8'));
 select * into v_receipt from festibolt_private.receipts
 where account_id=v_uid and operation_id=p_operation_id;
 if not found then return jsonb_build_object('status','unknown'); end if;
 if v_receipt.request_digest is distinct from v_digest then
   raise exception 'FESTIBOLT_OPERATION_ID_REUSED' using errcode='22023';
 end if;
 return jsonb_build_object('status','found','outcome',v_receipt.outcome);
end;
$$;
revoke all on function public.festibolt_pilot_receipt_v2(uuid,uuid,uuid,text,text,bigint,boolean,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function public.festibolt_pilot_receipt_v2(uuid,uuid,uuid,text,text,bigint,boolean,jsonb)
 to authenticated;
commit;
