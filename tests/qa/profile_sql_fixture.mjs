// Shared memory-only database fixture. Seven exact migration blobs from cloud-lab 3062769.
import {readFile,readdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const known={"20261228000100_festibolt_pilot.sql":"a3823d13db760e21166d7bed5db85b09fbc4ee20","20261228000200_profiles_catalog_social_lab.sql":"283688a3be1e592aa3ec10f56cbb5b1f8ee1ccab","20261228000300_community_notifications_lab.sql":"a18f256784cb7294a40a91c2d1f8b457636e430d","20261228000400_operations_lab.sql":"90da9d96adf8d3dbbc02dd764ca9d9c19fdecb71","20261228000500_recovery_guard.sql":"3cedc90a7c0f18eb48b0161ea6e14fc67921f70b","20261228000600_session_guard.sql":"dbe315883e6dd3a5a872ae004cbd5dab52ac7f45","20261228000700_recovery_review_access.sql":"79832b978f6662303129a8e689fc3980a96ebb5c"};
const modulePath=process.env.FESTIBOLT_PGLITE_MODULE, migrations=process.env.FESTIBOLT_MIGRATIONS;
if(!modulePath||!migrations)throw new Error('Provide verified local engine and migration directory; no network install');
const {PGlite}=await import(pathToFileURL(resolve(modulePath)).href);
const bootstrap=`
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY, aud text, role text, email text UNIQUE, email_confirmed_at timestamptz);
CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,created_at timestamptz,not_after timestamptz);
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,jsonb_build_object('session_id',nullif(current_setting('request.jwt.claim.sub',true),''))) $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE SET search_path='' AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon,authenticated,service_role;
`;

export async function openProfileLab(log=console.log){
 const db=new PGlite(); // no directory or remote connection string
 async function exec(label,sql){
  try{const results=await db.exec(sql);log('PASS',label,JSON.stringify(results.flatMap(r=>r.rows??[]).filter(r=>r.result)));return results;}
  catch(e){await db.exec('rollback').catch(()=>{});throw new Error(label+': '+e.message,{cause:e});}
 }
 try{ await db.waitReady;
 log('ENGINE',JSON.stringify((await db.query('select version()')).rows));
 await exec('Auth fixture',bootstrap);
 const files=(await readdir(migrations)).filter(f=>/^20261228000[1-7]00_.*\.sql$/.test(f)).sort();
 assert.equal(files.length,7);
 for(const name of files){
  const bytes=await readFile(join(migrations,name));
  const sha=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
  assert.equal(sha,known[name],'Migration differs from authorized cloud-lab commit: '+name);
  await exec(name,bytes.toString('utf8'));
 }
 if(process.env.FESTIBOLT_TEST_DEFAULT_GRANTS==='1')
  await exec('simulated platform default grants',`alter default privileges in schema public grant execute on functions to service_role;
alter default privileges in schema festibolt_private grant all on tables to service_role;
alter default privileges in schema festibolt_private grant execute on functions to service_role;`);
 await exec('candidate',await readFile('supabase/profile-sync-candidate.sql','utf8'));

 return db;
 }catch(e){await db.close();throw e;}
}
