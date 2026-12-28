// Synthetic demo only. Never accepts or transmits a real email or password.
const A="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",B="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const demoAccounts=[
  {id:A,email:"alex@example.invalid",emailVerified:true},
  {id:B,email:"sam@example.invalid",emailVerified:true}
];
const profiles=new Map([
  [A,{accountId:A,displayName:"Alex",locale:"es",visibility:"private",revision:"1"}],
  [B,{accountId:B,displayName:"Sam",locale:"ca",visibility:"private",revision:"1"}]
]);
export function createDemoAuth(){
  let current=null;
  const clone=v=>v==null?null:structuredClone(v);
  return {
    projectRef:"synthetic-lab",
    async signIn(email,password){
      const a=demoAccounts.find(a=>a.email===email);
      if(!a||password!=="festibolt-demo")throw Error("demo denied");
      current=a;
    },
    async currentUser(){return clone(current)},
    async readProfile(uid){if(uid!==current?.id)throw Error("demo denied");return clone(profiles.get(uid)??null)},
    async saveProfile(uid,revision,p){
      if(uid!==current?.id)throw Error("demo denied");
      const old=profiles.get(uid);
      if(revision!==(old?.revision??"0"))return {status:"conflict",profile:clone(old??null)};
      const profile={accountId:uid,...p,revision:String(BigInt(revision)+1n)};
      profiles.set(uid,profile);return {status:"applied",profile:clone(profile)};
    },
    async signOut(){current=null},
    async requestRegistration(){return {status:"invite_only"}},
    async requestReset(email){if(!demoAccounts.some(a=>a.email===email))throw Error("demo denied");return {status:"simulated"}}
  };
}
