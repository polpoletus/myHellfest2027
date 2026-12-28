-- Run privileged and read-only only on the SOURCE database, not the ledger.
-- Do not copy email addresses, tokens, private content or credentials.
select jsonb_build_object(
 'admissions',coalesce((select jsonb_agg(jsonb_build_object('account_id',account_id,'active',active) order by account_id) from festibolt_private.pilot_allowlist),'[]'::jsonb),
 'operators',coalesce((select jsonb_agg(jsonb_build_object('account_id',account_id,'role',role) order by account_id,role) from festibolt_private.operator_roles),'[]'::jsonb),
 'groups',coalesce((select jsonb_agg(jsonb_build_object('group_id',id,'owner_id',owner_id,'archived',archived) order by id) from festibolt_private.social_groups),'[]'::jsonb),
 'memberships',coalesce((select jsonb_agg(jsonb_build_object('group_id',group_id,'account_id',account_id,'role',role,'status',status) order by group_id,account_id) from festibolt_private.group_members),'[]'::jsonb)
) inventory;
