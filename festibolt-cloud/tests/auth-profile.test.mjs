import test from "node:test";
import assert from "node:assert/strict";
import {validateProfileFields,createSessionController,createSupabaseAuthAdapter} from "../auth-profile.mjs";
import {createDemoAuth} from "../lab/demo-auth.mjs";
const A="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",B="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const fields={displayName:"Alex",locale:"ca",visibility:"private"};
const profile={accountId:A,...fields,revision:"1"};
const adapter=(overrides={})=>({async signIn(){},async currentUser(){return {id:A,emailVerified:true}},async readProfile(){return profile},async signOut(){},async saveProfile(uid,revision,p){return {status:"applied",profile:{accountId:uid,...p,revision:String(BigInt(revision)+1n)}}},...overrides});
test("profile field validation and no client-controlled authority",()=>{
  assert.deepEqual(validateProfileFields({...fields,role:"admin"}),fields);
  for(const patch of [{displayName:" "},{displayName:"A\nB"},{locale:"xx"},{visibility:"public"}])assert.throws(()=>validateProfileFields({...fields,...patch}),/INVALID/);
});
test("adapter invokes Auth getUser and own RPC, registration is invitation-only",async()=>{
  const calls=[];
  const client={auth:{async signInWithPassword(x){calls.push(["signin",x]);return {error:null}},async getUser(){return {data:{user:{id:A,email_confirmed_at:"2026-12-28T12:00:00Z"}}}},async signOut(x){calls.push(["signout",x]);return {error:null}}},async rpc(name,args){calls.push([name,args]);return {data:name.endsWith("get")?profile:{status:"applied",profile:{...profile,revision:"2"}}}}};
  const api=createSupabaseAuthAdapter(client,{projectRef:"lab"});
  await api.signIn("fixture@example.invalid","test");
  assert.deepEqual(await api.currentUser(),{id:A,emailVerified:true});
  assert.deepEqual(await api.readProfile(A),profile);
  assert.equal((await api.saveProfile(A,"1",fields)).profile.revision,"2");
  assert.deepEqual(await api.requestRegistration(),{status:"invite_only"});
  await assert.rejects(api.requestReset("fixture@example.invalid"),/NOT_CONFIGURED/);
  await api.signOut();
  assert.deepEqual(calls.map(x=>x[0]),["signin","festibolt_profile_get","festibolt_profile_save","signout"]);
});
test("unsafe reset redirect rejected",()=>{
  const client={auth:{getUser(){}},rpc(){}};
  assert.throws(()=>createSupabaseAuthAdapter(client,{projectRef:"lab",resetRedirect:"http://example.invalid"}),/REDIRECT/);
});
test("controller with verified user only, profile update CAS",async()=>{
  const c=createSessionController(adapter());
  assert.equal((await c.signIn("fixture","x")).phase,"ready");
  assert.equal((await c.saveProfile({...fields,displayName:"Alex demo"})).profile.revision,"2");
  assert.equal((await c.signOut()).profile,null);
});
test("unverified account and allowlist denial never reveal account data",async()=>{
  for(const a of [adapter({async currentUser(){return {id:A,emailVerified:false}}}),adapter({async readProfile(){throw Error("denied")}})]){
    const c=createSessionController(a),s=await c.signIn("fixture","x");
    assert.equal(s.phase,"locked");assert.equal(s.accountId,null);assert.equal(s.profile,null);
  }
});
test("cross-account response rejected even with verified login",async()=>{
  const c=createSessionController(adapter({async readProfile(){return {...profile,accountId:B}}}));
  assert.equal((await c.signIn("fixture","x")).phase,"locked");
});
test("conflict blocks edits until refreshed",async()=>{
  const c=createSessionController(adapter({async saveProfile(){return {status:"conflict",profile:{...profile,revision:"2"}}}}));
  await c.signIn("fixture","x");
  assert.equal((await c.saveProfile(fields)).phase,"profile_conflict");
  await assert.rejects(c.saveProfile(fields),/SESSION_REQUIRED/);
  assert.equal((await c.refresh()).phase,"ready");
});
test("failed or lost save requires explicit reconciliation",async()=>{
  const c=createSessionController(adapter({async saveProfile(){throw Error("lost")}}));
  await c.signIn("fixture","x");
  assert.equal((await c.saveProfile(fields)).phase,"profile_uncertain");
  assert.equal(c.state().profile,null);
});
test("stale save never restores old profile after logout",async()=>{
  let end;const pending=new Promise(r=>end=r);
  const c=createSessionController(adapter({async saveProfile(){return pending}}));
  await c.signIn("fixture","x");
  const save=c.saveProfile(fields);
  await c.signOut();end({status:"applied",profile:{...profile,revision:"2"}});
  assert.equal((await save).phase,"signed_out");assert.equal(c.state().profile,null);
});
test("failed logout blocks automatic reentry",async()=>{
  const c=createSessionController(adapter({async signOut(){throw Error("network")}}));
  await c.signIn("fixture","x");
  assert.equal((await c.signOut()).phase,"locked");
  assert.equal((await c.refresh()).phase,"locked");
});
test("demo uses only fixture accounts, profile isolation and no cross-account read",async()=>{
  const demo=createDemoAuth(),c=createSessionController(demo);
  assert.equal((await c.signIn("real@example.invalid","x")).phase,"signed_out");
  await c.signIn("alex@example.invalid","festibolt-demo");
  await c.saveProfile({...fields,displayName:"Changed example"});
  await c.signOut();
  const s=await c.signIn("sam@example.invalid","festibolt-demo");
  assert.equal(s.profile.displayName,"Sam");
  await assert.rejects(demo.readProfile(A),/denied/);
});
