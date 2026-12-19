type Service={title:string;description:string;slug:string};
const stop=new Set(["what","your","you","are","the","for","and","with","offer","offers","services","service","about","have","can","does","how","our","need","want","reign"]);
const words=(s:string)=>new Set((s.toLowerCase().match(/[a-z0-9]{3,}/g)||[]).filter(w=>!stop.has(w)));
const clean=(s:string)=>s.replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim();
// Consultation requests are not bookings. Chat has no calendar or booking tool.
export function customerConsultationStatusReply(question:string,consultation:{url:string}):string|null {
  if(!/\b(?:consultations?|appointments?|site visits?)\b/i.test(question)) return null;
  if(!/\b(?:book(?:ed|ing)?|schedul(?:e|ed|ing)|confirm(?:ed|ation)?|availab(?:le|ility)|openings?|time slots?|when (?:can|could) (?:i|we))\b/i.test(question)) return null;
  return "Chat can't schedule or confirm an appointment. Use " + consultation.url + " to request a free consultation. The Reign team will confirm availability and whether you're booked.";
}
export function customerRecordReply(question:string,services:Service[]) {
  const q=words(question);
  const matches=services.map(s=>({s,score:[...words(s.title+" "+s.slug.replace(/-/g," "))].filter(w=>q.has(w)).length}))
    .filter(x=>x.score>0).sort((a,b)=>b.score-a.score).slice(0,3);
  if(matches.length) return matches.map(({s})=>s.title+": "+clean(s.description).slice(0,600)).join("\n\n")+"\n\nRequest a free consultation at /contact for project-specific details.";
  const names=services.map(s=>s.title).slice(0,12).join(", ");
  return names
    ? "Our listed services include "+names+". Our team can confirm details and availability through the free consultation form at /contact."
    : "Our team can help confirm your project details through the free consultation form at /contact.";
}
export function staffRecordReply(question:string,records:Record<string,unknown[]>,now=new Date()):string {
  const q=question.toLowerCase();
  // A date qualifier must not take priority over an explicit record type.
  const key=/follow.?up/.test(q)?"contacts":/\btasks?\b/.test(q)?"tasks":/\b(deals?|pipeline)\b/.test(q)?"deals":/\bprojects?\b/.test(q)?"projects":/\bdue\b/.test(q)?"tasks":null;
  if(!key) return "Local AI is busy or unavailable. Please use the workspace records for this question, or ask about recent follow-ups, tasks, deals, or projects.";
  let rows=(records[key]||[]) as Record<string,unknown>[];
  if(key==="contacts") rows=rows.filter(r=>r.next_follow_up_at!=null);
  const dateKey=key==="contacts"?"next_follow_up_at":key==="tasks"||key==="projects"?"due_date":"expected_close";
  const today=now.toLocaleDateString("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"});
  const dateOf=(value:unknown)=>{
    if(!value) return "";
    if(typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const d=value instanceof Date?value:new Date(String(value));
    return Number.isNaN(d.getTime())?"":d.toLocaleDateString("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"});
  };
  if(/\boverdue\b/.test(q)) rows=rows.filter(r=>!!dateOf(r[dateKey])&&dateOf(r[dateKey])<today);
  else if(/\btoday\b/.test(q)) rows=rows.filter(r=>dateOf(r[dateKey])===today);
  else if(/\bdue\b/.test(q)) rows=rows.filter(r=>!!dateOf(r[dateKey])&&dateOf(r[dateKey])<=today);
  rows=rows.slice(0,8);
  const lines=rows.map(r=>[r.title||r.name,r.stage||r.status,r.next_follow_up_at||r.due_date||r.expected_close].filter(v=>v!=null&&v!=="").map(String).join(" · ")).filter(Boolean);
  return lines.length?"Recent "+key+" from the workspace:\n"+lines.join("\n"):"No recent "+key+" were found in the supplied records.";
}
