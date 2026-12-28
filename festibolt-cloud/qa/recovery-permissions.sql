begin;
insert into auth.users(id,aud,role,email,email_confirmed_at) values
 ('f7000000-0000-4000-8000-000000000001','authenticated','authenticated','access-a@example.invalid',now()),
 ('f7000000-0000-4000-8000-000000000002','authenticated','authenticated','access-b@example.invalid',now()),
 ('f7000000-0000-4000-8000-000000000003','authenticated','authenticated','access-c@example.invalid',now());
insert into festibolt_private.pilot_allowlist values ('f7000000-0000-4000-8000-000000000001',true),('f7000000-0000-4000-8000-000000000002',true),('f7000000-0000-4000-8000-000000000003',true);
insert into festibolt_private.social_groups(id,owner_id,name) values('f7000000-0000-4000-8000-000000000010','f7000000-0000-4000-8000-000000000001','synthetic group');
insert into festibolt_private.group_members values('f7000000-0000-4000-8000-000000000010','f7000000-0000-4000-8000-000000000002','moderator','active'),('f7000000-0000-4000-8000-000000000010','f7000000-0000-4000-8000-000000000003','member','active');
insert into festibolt_private.operator_roles values('f7000000-0000-4000-8000-000000000003','privacy_operator');
do $$declare e uuid; a uuid:='f7000000-0000-4000-8000-000000000001';b uuid:='f7000000-0000-4000-8000-000000000002';c uuid:='f7000000-0000-4000-8000-000000000003';g uuid:='f7000000-0000-4000-8000-000000000010'; groups jsonb; m jsonb;
begin
 e:=festibolt_private.recovery_begin();groups:=jsonb_build_array(jsonb_build_object('group_id',g,'owner_id',a));m:=jsonb_build_array(jsonb_build_object('group_id',g,'account_id',b,'role','member'));
 begin perform festibolt_private.recovery_finish_reviewed(e,array[a,b],jsonb_build_array(jsonb_build_object('account_id',c,'role','privacy_operator')),groups,m);raise exception 'unadmitted operator reopened';exception when invalid_parameter_value then null;end;
 if not (select recovering from festibolt_private.recovery_control) or exists(select from festibolt_private.pilot_allowlist where active) then raise exception 'failure did not roll back';end if;
 perform festibolt_private.recovery_finish_reviewed(e,array[a,b],jsonb_build_array(jsonb_build_object('account_id',b,'role','catalog_editor')),groups,m);
 if (select archived from festibolt_private.social_groups where id=g) or not exists(select from festibolt_private.group_members where group_id=g and account_id=b and status='active' and role='member') or not exists(select from festibolt_private.group_members where group_id=g and account_id=c and status='revoked') or not exists(select from festibolt_private.operator_roles where account_id=b and role='catalog_editor') or exists(select from festibolt_private.operator_roles where account_id=c) then raise exception 'reviewed grant mismatch';end if;
 if exists(select from pg_roles where rolname in ('anon','authenticated','service_role') and has_function_privilege(rolname,'festibolt_private.recovery_finish_reviewed(uuid,uuid[],jsonb,jsonb,jsonb)','EXECUTE')) then raise exception 'client privilege';end if;
end$$;
select 'PASS atomic reviewed groups, member downgrade, excluded member/operator, rollback and grants' result;
rollback;
