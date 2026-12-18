type Service={title:string;description:string;slug:string};
const stop=new Set(["what","your","you","are","the","for","and","with","offer","offers","services","service","about","have","can","does","how","our","need","want","reign"]);
const words=(s:string)=>new Set((s.toLowerCase().match(/[a-z0-9]{3,}/g)||[]).filter(w=>!stop.has(w)));
const clean=(s:string)=>s.replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim();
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
export function staffRecordReply(question:string,records:Record<string,unknown[]>):string {
  const q=question.toLowerCase();
  const key=/follow.?up/.test(q)?"contacts":/\b(tasks?|due)\b/.test(q)?"tasks":/\b(deals?|pipeline)\b/.test(q)?"deals":/\bprojects?\b/.test(q)?"projects":null;
  if(!key) return "Local AI is busy or unavailable. Please use the workspace records for this question, or ask about recent follow-ups, tasks, deals, or projects.";
  const rows=(records[key]||[]).slice(0,8) as Record<string,unknown>[];
  const lines=rows.map(r=>[r.title||r.name,r.stage||r.status,r.next_follow_up_at||r.due_date||r.expected_close].filter(v=>v!=null&&v!=="").map(String).join(" · ")).filter(Boolean);
  return lines.length?"Recent "+key+" from the workspace:\n"+lines.join("\n"):"No recent "+key+" were found in the supplied records.";
}
