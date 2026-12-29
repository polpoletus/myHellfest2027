-- Run with FESTIBOLT_TEST_DEFAULT_GRANTS=1; explicit deny despite inherited defaults.
begin;
do $$ begin
 if has_function_privilege('service_role','public.festibolt_music_profile_get(uuid,uuid)','EXECUTE') then
  raise exception 'service_role retained EXECUTE on profile getter under fixture default grants';end if;
 if has_function_privilege('service_role','public.festibolt_music_profile_save(uuid,uuid,bigint,jsonb)','EXECUTE') then
  raise exception 'service_role retained EXECUTE on profile saver';end if;
 if has_function_privilege('service_role','festibolt_private.music_profile_validate(jsonb)','EXECUTE') then
  raise exception 'service_role retained EXECUTE on profile validator';end if;
 if has_function_privilege('service_role','festibolt_private.music_profile_utf16_length(text)','EXECUTE') then raise exception 'service_role retained EXECUTE on length helper';end if;
 if has_table_privilege('service_role','festibolt_private.music_profiles','SELECT') or has_table_privilege('service_role','festibolt_private.music_profiles','UPDATE') then
  raise exception 'service_role retained direct table grants';end if;
 if not has_function_privilege('authenticated','public.festibolt_music_profile_get(uuid,uuid)','EXECUTE') then raise exception 'authenticated unexpectedly denied';end if;
end $$;
select 'PASS explicit service_role deny under default grant fixture' result;
rollback;
