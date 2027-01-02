// LAB transport and session coordinator. No credentials in source; no public signup.
// The UI must use an injected client bound to the reviewed FestiBolt LAB project.
const uuid = v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const decimal = v=>typeof v==="string"&&/^(0|[1-9][0-9]*)$/.test(v)&&v.length<=19&&BigInt(v)<=9223372036854775807n;
const locales=new Set(["es","ca","en","fr"]),visibility=new Set(["private","friends"]);
export function validateProfileFields(input){
  if(!input||typeof input.displayName!=="string"||input.displayName!==input.displayName.trim()||
     [...input.displayName].length<1||[...input.displayName].length>60||
     /[\x00-\x1f\x7f]|[\uD800-\uDFFF]/u.test(input.displayName)||
     !locales.has(input.locale)||!visibility.has(input.visibility))throw Error("PROFILE_INVALID");
  return {displayName:input.displayName,locale:input.locale,visibility:input.visibility};
}
function checkedProfile(row,accountId){
  if(row===null)return null;
  if(!row||row.accountId!==accountId||!decimal(row.revision)||row.revision==="0")throw Error("INVALID_PROFILE_RESPONSE");
  return {accountId,...validateProfileFields(row),revision:row.revision};
}
function verifiedUser(user){
  if(!user)return null;
  const id=typeof user.id==="string"?user.id.toLowerCase():null;
  if(!uuid(id))throw Error("INVALID_AUTH_USER");
  // Supabase's server-returned email_confirmed_at, not browser user metadata.
  return {id,emailVerified:typeof user.email_confirmed_at==="string"&&Number.isFinite(Date.parse(user.email_confirmed_at))};
}
export function createSupabaseAuthAdapter(client,{projectRef,resetRedirect}={}){
  if(typeof projectRef!=="string"||!/^[a-z0-9-]{1,80}$/.test(projectRef)||
     typeof client?.auth?.getUser!=="function"||typeof client?.rpc!=="function")throw Error("INVALID_AUTH_CONFIGURATION");
  // Only an explicit HTTPS URL (or localhost during development); no email-controlled redirect.
  let redirect=null;
  if(resetRedirect!==undefined){
    const u=new URL(resetRedirect);
    if(u.username||u.password||u.hash||u.search||!(u.protocol==="https:"||(u.protocol==="http:"&&u.hostname==="localhost")))
      throw Error("INVALID_RESET_REDIRECT");
    redirect=u.href;
  }
  async function rpc(name,args){
    const {data,error}=await client.rpc(name,args);
    if(error)throw Error("PROFILE_UNAVAILABLE");
    return data;
  }
  return Object.freeze({
    projectRef,
    async signIn(email,password){
      const {error}=await client.auth.signInWithPassword({email,password});
      if(error)throw Error("AUTH_UNAVAILABLE");
    },
    async currentUser(){
      const {data,error}=await client.auth.getUser();
      if(error)throw Error("AUTH_UNAVAILABLE");
      return verifiedUser(data?.user??null);
    },
    async readProfile(accountId){
      if(!uuid(accountId))throw Error("INVALID_ACCOUNT");
      return checkedProfile(await rpc("festibolt_profile_get",{p_account_id:accountId}),accountId);
    },
    async saveProfile(accountId,revision,fields){
      if(!uuid(accountId)||!decimal(revision))throw Error("INVALID_PROFILE_REVISION");
      const p=validateProfileFields(fields);
      const data=await rpc("festibolt_profile_save",{p_account_id:accountId,p_expected_revision:revision,
        p_display_name:p.displayName,p_locale:p.locale,p_visibility:p.visibility});
      if(!data||!["applied","conflict"].includes(data.status))throw Error("INVALID_PROFILE_RESPONSE");
      const profile=checkedProfile(data.profile,accountId);
      if(data.status==="applied"&&(!profile||BigInt(profile.revision)!==BigInt(revision)+1n||
         Object.entries(p).some(([k,v])=>profile[k]!==v)))throw Error("INVALID_PROFILE_RESPONSE");
      return {status:data.status,profile};
    },
    async signOut(){
      const {error}=await client.auth.signOut({scope:"local"});
      if(error)throw Error("AUTH_UNAVAILABLE");
    },
    async requestReset(email){
      if(!redirect)throw Error("RESET_NOT_CONFIGURED");
      // The response is intentionally generic, so callers do not distinguish existing users.
      const {error}=await client.auth.resetPasswordForEmail(email,{redirectTo:redirect});
      if(error)throw Error("RESET_UNAVAILABLE");
    },
    async requestRegistration(){return {status:"invite_only"}}
  });
}

// View state changes immediately when invalidated. No profile is exposed until Auth AND
// the allowlisted profile RPC have succeeded. Auth mutations are serialized.
export function createSessionController(adapter){
  let state={phase:"signed_out",accountId:null,profile:null,notice:null};
  let generation=0,chain=Promise.resolve(),manualSignInRequired=false;
  const snapshot=()=>structuredClone(state);
  function set(phase,accountId=null,profile=null,notice=null){state={phase,accountId,profile,notice}}
  function change(){generation++;return generation}
  function enqueue(fn){const run=chain.then(fn,fn);chain=run.catch(()=>{});return run}
  async function verify(g){
    try{
      const user=await adapter.currentUser();
      if(g!==generation)return snapshot();
      if(!user){set("signed_out");return snapshot()}
      if(!uuid(user.id)||user.emailVerified!==true){set("locked",null,null,"email_or_access_pending");return snapshot()}
      const profile=checkedProfile(await adapter.readProfile(user.id),user.id);
      if(g===generation)set("ready",user.id,profile);
    }catch{if(g===generation)set("locked",null,null,"verification_unavailable")}
    return snapshot();
  }
  return Object.freeze({
    state:snapshot,
    invalidate(){change();set("signed_out");return snapshot()},
    async refresh(){
      if(manualSignInRequired)return snapshot();
      const g=change();set("verifying");
      return enqueue(()=>g===generation?verify(g):snapshot());
    },
    async signIn(email,password){
      if(typeof email!=="string"||!email.trim()||typeof password!=="string"||!password)throw Error("AUTH_FIELDS_REQUIRED");
      const g=change();manualSignInRequired=false;set("verifying");
      return enqueue(async()=>{
        if(g!==generation)return snapshot();
        try{await adapter.signIn(email.trim(),password)}
        catch{if(g===generation){manualSignInRequired=true;set("signed_out",null,null,"sign_in_failed")}return snapshot()}
        return g===generation?verify(g):snapshot();
      });
    },
    async signOut(){
      const g=change();manualSignInRequired=true;set("signed_out");
      return enqueue(async()=>{
        try{await adapter.signOut()}
        catch{if(g===generation)set("locked",null,null,"sign_out_unconfirmed")}
        return snapshot();
      });
    },
    async saveProfile(fields){
      if(state.phase!=="ready")throw Error("PROFILE_SESSION_REQUIRED");
      const p=validateProfileFields(fields),accountId=state.accountId,revision=state.profile?.revision??"0";
      const g=change();set("saving",accountId,state.profile);
      try{
        const result=await adapter.saveProfile(accountId,revision,p);
        if(g!==generation)return snapshot();
        const profile=checkedProfile(result?.profile,accountId);
        if(result?.status==="applied"&&profile&&BigInt(profile.revision)===BigInt(revision)+1n&&
           Object.entries(p).every(([k,v])=>profile[k]===v))set("ready",accountId,profile,"profile_saved");
        else if(result?.status==="conflict")set("profile_conflict",accountId,profile,"review_before_saving");
        else set("profile_uncertain",null,null,"refresh_before_saving");
      }catch{if(g===generation)set("profile_uncertain",null,null,"refresh_before_saving")}
      return snapshot();
    }
  });
}
