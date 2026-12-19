import crypto from "node:crypto";

export const CONTEXT_COMPILER_VERSION="reign-saci-pilot-v0.1";
export type ContextScope="public"|"staff";
export type ContextRecord={
  versionId:string; logicalId:string; scope:ContextScope; kind:string;
  locator:string; tags:string[]; content:Record<string,unknown>; hash:string;
  status:"approved"|"withdrawn"; observedAt:string; validFrom:string|null; validUntil:string|null;
};
type ManifestEntry=Omit<ContextRecord,"content"|"status"> & {reason:string};
const noise=new Set(["what","the","how","does","our","your","about","this","that","can","you","are","and","for","with","have","tell","reign","services","service","price","prices","pricing","cost","costs","much","rates","rate","quote","estimate","budget","do","offer","options"]);
const tokenize=(s:string)=>Array.from(new Set((s.toLowerCase().match(/[a-z0-9]{2,}/g)||[]).filter(w=>!noise.has(w))));
const plain=(s:string)=>s.replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim();
const sha=(s:string)=>crypto.createHash("sha256").update(s).digest("hex");
const text=(x:unknown)=>x==null?"":typeof x==="string"?plain(x):JSON.stringify(x);
function excerpt(value:unknown,terms:string[],limit:number) {
  const s=text(value);
  if(s.length<=limit) return s;
  const lower=s.toLowerCase(),positions=terms.map(t=>lower.indexOf(t)).filter(i=>i>=0);
  const start=positions.length?Math.max(0,Math.min(...positions)-Math.floor(limit/4)):0;
  return (start?"…":"")+s.slice(start,start+limit)+(start+limit<s.length?"…":"");
}
function categories(question:string) {
  return {
    pricing:/\b(price|prices|pricing|cost|costs|rates?|quote|estimate|expensive|budget|how much)\b/i.test(question),
    availability:/\b(available|availability|schedule|appointments?|booking|consultations?|calendar|slots?|openings?|hours)\b/i.test(question),
    services:/\b(offer|services?|renovation|work|projects?|do you do)\b/i.test(question),
    blog:/\b(blog|articles?|posts?|guide|tips|learn|published)\b/i.test(question),
    gallery:/\b(gallery|photos?|portfolio|examples?|before and after)\b/i.test(question),
    business:/\b(contact|phone|email|address|location|region|hours|policy|policies|business|company)\b/i.test(question),
  };
}
export function compileContext(rows:ContextRecord[],question:string,scope:ContextScope,
  {now=new Date(),maxChars=4600}:{now?:Date;maxChars?:number}={}) {
  const start=performance.now();
  const terms=tokenize(question),intent=categories(question);
  // Only authorized current versions may enter lexical ranking. SQL applies the same
  // filters at source; this check is defense in depth, including expired availability.
  const eligible=rows.filter(r=>r.status==="approved"&&(r.scope==="public"||scope==="staff")&&
    (!r.validFrom||Date.parse(r.validFrom)<=now.getTime())&&(!r.validUntil||Date.parse(r.validUntil)>now.getTime()));
  const staffServiceIds=new Set(eligible.filter(r=>r.scope==="staff"&&r.kind==="service").map(r=>r.logicalId.replace(/:staff$/,"")));
  const ranked=eligible.filter(r=>!(scope==="staff"&&r.kind==="service"&&r.scope==="public"&&staffServiceIds.has(r.logicalId.replace(/:public$/,"")))).map(r=>{
    const title=text(r.content.title||r.content.name||"").toLowerCase();
    const tag=r.tags.join(" ").toLowerCase(), body=JSON.stringify(r.content).toLowerCase();
    const lexical=terms.reduce((n,t)=>n+(title.includes(t)?6:0)+(tag.includes(t)?3:0)+(body.includes(t)?1:0),0);
    let boost=0;
    if(r.kind==="service"&&(intent.services||intent.pricing)) boost+=intent.pricing?10:6;
    if(r.kind==="service"&&intent.pricing&&terms.length&&lexical===0) boost=0;
    // Historical educational articles are not price/availability authority.
    if(r.kind==="blog"&&intent.blog) boost+=12;
    if(r.kind==="blog"&&(intent.pricing||intent.availability)&&!intent.blog) boost-=20;
    if(r.kind==="availability"&&intent.availability) boost+=22;
    if(r.kind==="consultation"&&intent.availability) boost+=14;
    if(r.kind==="business"&&intent.business) boost+=14;
    if(r.kind==="gallery"&&intent.gallery) boost+=12;
    if(r.kind==="rates"&&intent.pricing&&scope==="staff") boost+=12;
    return {r,score:lexical+boost,reason:boost>0?"intent+lexical":"lexical"};
  }).filter(x=>x.score>0).sort((a,b)=>b.score-a.score||a.r.logicalId.localeCompare(b.r.logicalId));
  const budget=Math.min(6000,Math.max(0,maxChars));
  const selected:{record:ContextRecord;snippet:string;reason:string}[]=[];
  let rendered="";
  for(const {r,reason} of ranked) {
    const metadata={kind:r.kind,source:r.locator,version:r.versionId,observedAt:r.observedAt,
      ...(r.validUntil?{validUntil:r.validUntil}:{})};
    const c=r.content;
    const snippet= r.kind==="blog" ?
      [text(c.title),excerpt(c.excerpt,terms,250),excerpt(c.body,terms,650)].filter(Boolean).join(" — ") :
      r.kind==="service" ?
      [text(c.title),text(c.isActive===false?"Inactive service":""),excerpt(c.header,terms,120),
        excerpt(c.description,terms,420),c.price!=null?"Current listed price: "+excerpt(c.price,terms,120):"",
        c.keyDetails?"Details: "+excerpt(c.keyDetails,terms,120):""].filter(Boolean).join(" — ") :
      excerpt(c,terms,750);
    const line=JSON.stringify({...metadata,fact:snippet});
    if(rendered.length+line.length+1>budget) continue;
    selected.push({record:r,snippet,reason});
    rendered+=(rendered?"\n":"")+line;
  }
  const entries:ManifestEntry[]=selected.map(({record:r,reason})=>({
    versionId:r.versionId,logicalId:r.logicalId,scope:r.scope,kind:r.kind,locator:r.locator,
    tags:r.tags,hash:r.hash,observedAt:r.observedAt,validFrom:r.validFrom,validUntil:r.validUntil,reason
  }));
  const manifest={compiler:CONTEXT_COMPILER_VERSION,scope,asOf:now.toISOString(),sources:entries,
    hash:sha(JSON.stringify({compiler:CONTEXT_COMPILER_VERSION,scope,renderedHash:sha(rendered),sources:entries.map(s=>[s.versionId,s.hash,s.validUntil])})),
    contextChars:rendered.length,assemblyMs:Math.round((performance.now()-start)*100)/100};
  return {manifest,rendered,selected};
}
export type CompiledContext=ReturnType<typeof compileContext>;
export function groundedLibraryReply(compiled:CompiledContext,question:string):string|null {
  // Do not turn a blog excerpt into a quote or an availability promise.
  const intent=categories(question);
  const matches=compiled.selected.filter(({record:r})=>
    intent.pricing?r.kind==="service"&&r.content.price!=null:
    intent.availability?r.kind==="availability"||r.kind==="consultation":
    intent.blog?r.kind==="blog":intent.gallery?r.kind==="gallery":intent.business?r.kind==="business":r.kind==="service"||r.kind==="blog"
  ).slice(0,3);
  if(!matches.length) return null;
  return "From Reign's current published records:\n"+matches.map(({record,snippet})=>
    snippet+" ("+record.locator+")").join("\n\n")+"\nFor project-specific quotes or confirmed scheduling, contact the Reign team at /contact.";
}
