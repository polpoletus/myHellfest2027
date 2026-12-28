// LAB catalog identity contract. Names are search hints, never identity evidence.
const id = v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const safe = (v,max=300)=>typeof v==="string"&&v.length>0&&[...v].length<=max&&
  v.trim()===v&&!/[\x00-\x1f\x7f]|[\uD800-\uDFFF]/u.test(v)&&!["__proto__","constructor","prototype"].includes(v);
export function artistNameSearchKey(name){
  if(typeof name!=="string")return "";
  return name.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu," ");
}
export function normalizeProviderIdentity(provider,value){
  if(provider==="spotify"&&typeof value==="string"&&/^[A-Za-z0-9]{22}$/.test(value))return {provider,value};
  if(provider==="musicbrainz"&&typeof value==="string"&&id(value.toLowerCase()))return {provider,value:value.toLowerCase()};
  return null;
}
const extKey=(p,v)=>JSON.stringify([p,v]);
const legacyKey=(source,scope,key)=>JSON.stringify([source,scope,key]);
function assertArtist(row,ids){
  if(!id(row?.artistId)||!ids.has(row.artistId))throw Error("INVALID_CATALOG_REFERENCE");
}
function addUnique(map,k,v){if(map.has(k)&&map.get(k)!==v)throw Error("CATALOG_IDENTITY_CONFLICT");map.set(k,v)}
// Only curated directory and verified links from the future administrative catalog.
export function buildArtistDirectory({artists,externalLinks=[],legacyLinks=[]}){
  if(!Array.isArray(artists)||!Array.isArray(externalLinks)||!Array.isArray(legacyLinks))throw Error("INVALID_CATALOG");
  const byId=new Map(),byName=new Map(),external=new Map(),legacy=new Map(),providerPerArtist=new Map();
  for(const a of artists){
    if(!id(a?.id)||!safe(a?.name,200)||byId.has(a.id))throw Error("INVALID_CATALOG_ARTIST");
    byId.set(a.id,{id:a.id,name:a.name});
    const k=artistNameSearchKey(a.name),hits=byName.get(k)??[];
    hits.push(a.id);byName.set(k,hits);
  }
  for(const r of externalLinks){
    assertArtist(r,byId);
    const p=normalizeProviderIdentity(r.provider,r.value);
    if(!p||r.verified!==true)throw Error("UNVERIFIED_EXTERNAL_LINK");
    addUnique(external,extKey(p.provider,p.value),r.artistId);
    addUnique(providerPerArtist,extKey(r.artistId,p.provider),p.value);
  }
  for(const r of legacyLinks){
    assertArtist(r,byId);
    if(!safe(r.source,60)||!safe(r.scope,160)||!safe(r.key)||r.verified!==true)throw Error("UNVERIFIED_LEGACY_LINK");
    addUnique(legacy,legacyKey(r.source,r.scope,r.key),r.artistId);
  }
  return Object.freeze({
    resolve({source,scope,key,providerIds=[],name}={}){
      if(!safe(source,60)||!safe(scope,160)||!safe(key)||!Array.isArray(providerIds))throw Error("INVALID_LEGACY_IDENTITY");
      const evidence=new Set(),unmapped=[];
      const linked=legacy.get(legacyKey(source,scope,key));if(linked)evidence.add(linked);
      const providerSeen=new Map();
      for(const row of providerIds){
        const p=normalizeProviderIdentity(row?.provider,row?.value);
        if(!p)return {status:"unresolved",reason:"invalid_provider_identity",candidates:[]};
        if(providerSeen.has(p.provider)&&providerSeen.get(p.provider)!==p.value)
          return {status:"conflict",reason:"multiple_provider_ids",candidates:[]};
        providerSeen.set(p.provider,p.value);
        const match=external.get(extKey(p.provider,p.value));
        if(match)evidence.add(match);else unmapped.push(p.provider);
      }
      const candidates=[...new Set(byName.get(artistNameSearchKey(name))??[])];
      if(evidence.size>1)return {status:"conflict",reason:"identity_evidence_disagrees",candidates:[...evidence]};
      // An unknown provider ID may signal a different artist, so do not auto-link with incomplete evidence.
      if(unmapped.length)return {status:"unresolved",reason:"unverified_provider_identity",candidates};
      if(evidence.size===1)return {status:"resolved",artistId:[...evidence][0]};
      return {status:"unresolved",reason:candidates.length>1?"ambiguous_name":"no_verified_identity",candidates};
    },
    search(name){return (byName.get(artistNameSearchKey(name))??[]).map(k=>({...byId.get(k)}))}
  });
}
