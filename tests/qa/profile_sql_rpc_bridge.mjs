// Test-only JSON-line transport to an ephemeral SQL engine, not a network server.
import {createInterface} from 'node:readline';
import {openProfileLab} from './profile_sql_fixture.mjs';
const db=await openProfileLab((...args)=>console.error(...args));
const account='72000000-0000-4000-8000-000000000001',session='72000000-0000-4000-8000-000000000003';
await db.query("insert into auth.users(id,aud,role,email,email_confirmed_at) values($1,'authenticated','authenticated','browser-lab@example.invalid',now())",[account]);
await db.query("insert into auth.sessions(id,user_id,created_at) values($1,$2,clock_timestamp())",[session,account]);
await db.query("insert into festibolt_private.pilot_allowlist values($1,true)",[account]);
const calls={
 festibolt_recovery_epoch:['$1::uuid',['p_account_id']],
 festibolt_music_profile_get:['$1::uuid,$2::uuid',['p_account_id','p_epoch']],
 festibolt_music_profile_save:['$1::uuid,$2::uuid,$3::bigint,$4::jsonb',['p_account_id','p_epoch','p_revision','p_data']],
 festibolt_pilot_pull_v2:['$1::uuid,$2::uuid,$3::bigint,$4::integer',['p_account_id','p_epoch','p_after','p_limit']],
 festibolt_pilot_write_v2:['$1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::bigint,$7::boolean,$8::jsonb',['p_account_id','p_epoch','p_operation_id','p_kind','p_record_key','p_expected_revision','p_delete','p_payload']]
};
console.log(JSON.stringify({ready:true}));
try{
 for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  try{
   const {name,args}=JSON.parse(line);
   if(!Object.hasOwn(calls,name))throw new Error('RPC not in test allowlist');
   const [signature,keys]=calls[name];
   if(args.p_account_id!==account)throw new Error('unexpected fixture identity');
   const params=keys.map(k=>['p_data','p_payload'].includes(k)?JSON.stringify(args[k]??null):args[k]);
   await db.exec('begin; set local role authenticated;');
   await db.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)",[account,JSON.stringify({sub:account,role:'authenticated',session_id:session})]);
   const result=(await db.query('select public.'+name+'('+signature+') as payload',params)).rows[0].payload;
   await db.exec('commit');
   // Owner readback is only for test assertions, never returned as a client API response.
   const profile=(await db.query("select revision::text,data from festibolt_private.music_profiles where account_id=$1",[account])).rows[0]??{revision:'0',data:null};
   const rows=(await db.query("select kind,record_key,revision::text,seq::text,deleted,payload from festibolt_private.records where account_id=$1 order by seq",[account])).rows;
   console.log(JSON.stringify({status:200,data:result,profile,rows}));
  }catch(e){await db.exec('rollback').catch(()=>{});console.error('RPC FAIL',e.message,e.code);console.log(JSON.stringify({status:e.code==='42501'?403:400,data:{error:e.message,code:e.code}}));}
 }
}finally{await db.close()}
