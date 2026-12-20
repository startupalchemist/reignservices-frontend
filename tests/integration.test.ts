import {test,before,after} from "node:test";
import assert from "node:assert/strict";
import express from "express";
import cookieParser from "cookie-parser";
import {createServer,Server} from "node:http";
import crypto from "node:crypto";
import {registerRoutes} from "../server/routes";
import {pool} from "../server/db";
import {storage} from "../server/storage";
import {hashPassword} from "../server/auth";
import {contextGraph,reserveInference} from "../server/reign-context";
import {registerAgents} from "../server/reign-agents";
let mockReply:string|undefined;let mockToolCalls:any[]|undefined;let modelRequest:any;
const mockInference=(()=>({chat:{completions:{create:async(input:any)=>{modelRequest=input;if(!mockReply && !mockToolCalls) throw new Error("Provider unavailable");return {choices:[{message:{content:mockReply,tool_calls:mockToolCalls}}]};}}}})) as any;
let server:Server,base:string,admin:string,editor:string,adminId:number,leadId:number,otherLead:number,serviceId:number,proposalId:number,portal:string,accessToken:string,measurement:number;
async function call(path:string,body?:unknown,cookie="",method=body===undefined?"GET":"POST"){
 const r=await fetch(base+path,{method,headers:{...(cookie?{cookie}:{}),...(body===undefined?{}:{"Content-Type":"application/json"})},body:body===undefined?undefined:JSON.stringify(body)});
 return {status:r.status,data:await r.json().catch(()=>null),cookie:r.headers.get("set-cookie")?.split(";")[0]||""};
}
before(async()=>{
 if(!new URL(process.env.DATABASE_URL!).pathname.endsWith("_test")) throw new Error("Integration suite requires a dedicated *_test database");
 delete process.env.OPENROUTER_API_KEY;
 const passwordHash=await hashPassword("Integration-test-password");
 adminId=(await storage.createUser({name:"Test Admin",email:"admin@test.invalid",passwordHash,role:"admin"})).id;
 await storage.createUser({name:"Test Editor",email:"editor@test.invalid",passwordHash,role:"editor"});
 leadId=(await storage.createLead({name:"Customer One",email:"one@test.invalid",phone:"555",vehicle:"Turf"})).id;
 otherLead=(await storage.createLead({name:"Customer Two",email:"two@test.invalid",phone:"555",vehicle:"Patio"})).id;
 serviceId=(await storage.createService({title:"Turf",slug:"test-turf",description:"Premium turf",isActive:true})).id;
 const app=express();app.use(express.json());app.use(cookieParser());server=createServer(app);
 registerAgents(app,mockInference);
 await registerRoutes(server,app);
 app.use((error:any,_req:any,res:any,_next:any)=>res.status(error.status||500).json({message:"Server error"}));
 await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
 base="http://127.0.0.1:"+(server.address() as any).port;
 admin=(await call("/api/auth/login",{email:"ADMIN@TEST.INVALID",password:"Integration-test-password"})).cookie;
 editor=(await call("/api/auth/login",{email:"editor@test.invalid",password:"Integration-test-password"})).cookie;
 assert.ok(admin);assert.ok(editor);
});
after(async()=>{await new Promise<void>(resolve=>server.close(()=>resolve()));await pool.end();});
test("Employee reads are allowed while CMS mutations retain administrator scope",async()=>{
 assert.equal((await call("/api/operations/context")).status,401);
 assert.equal((await call("/api/operations/actions",{type:"service.delete",id:serviceId},editor)).status,403);
 assert.equal((await call("/api/operations/proposals",undefined,editor)).status,200);
});
test("Blog lifecycle protects drafts by slug and numeric ID, allows staff preview and published reads",async()=>{
 const draft=await call("/api/posts",{title:"Draft hidden",content:"## Draft\nPrivate work",status:"draft"},admin);
 assert.equal(draft.status,201);
 assert.equal((await call("/api/posts/"+draft.data.id)).status,404);
 assert.equal((await call("/api/posts/"+draft.data.slug)).status,404);
 assert.equal((await call("/api/posts?status=draft")).data.length,0);
 assert.equal((await call("/api/posts/"+draft.data.id,undefined,editor)).status,200);
 assert.equal((await call("/api/posts/"+draft.data.id,{content:"## Final\nPublished article"},admin,"PATCH")).status,200);
 assert.equal((await call("/api/posts/"+draft.data.id+"/publish",{},admin)).status,200);
 assert.equal((await call("/api/posts/"+draft.data.slug)).status,200);
 assert.equal((await call("/api/posts/"+draft.data.id+"/publish",{},admin)).status,200);
 const links=await pool.query("SELECT url FROM backlinks WHERE post_id=$1",[draft.data.id]);
 assert.equal(links.rowCount,5);assert.ok(links.rows.every(r=>r.url.startsWith("https://getreignservices.com/blog/")));
 const newsletters=await pool.query("SELECT status FROM newsletters WHERE subject=$1",[draft.data.title]);
 assert.equal(newsletters.rowCount,1);assert.equal(newsletters.rows[0].status,"draft");
 assert.equal((await call("/api/posts/"+draft.data.id,undefined,admin,"DELETE")).status,200);
 assert.equal((await call("/api/posts/"+draft.data.slug)).status,404);
});
test("Context graph updates immediately after CMS edits/deletes and hides inactive services",async()=>{
 const original=await contextGraph();
 const created=await call("/api/operations/actions",{type:"service.create",data:{title:"New service",slug:"new-service",description:"Newest CMS service",isActive:true}},admin);
 assert.equal(created.status,201);
 assert.notEqual((await contextGraph()).version,original.version);
 assert.ok((await contextGraph()).services.some(s=>s.id===created.data.id));
 await call("/api/services/"+created.data.id,{isActive:false},admin,"PATCH");
 assert.ok(!(await contextGraph()).services.some(s=>s.id===created.data.id));
 assert.ok((await contextGraph(true)).services.some(s=>s.id===created.data.id));
 await call("/api/operations/actions",{type:"service.delete",id:created.data.id},admin);
 assert.ok(!(await contextGraph(true)).services.some(s=>s.id===created.data.id));
});
test("Rate cards and measurements gate proposal generation",async()=>{
 const data={leadId,title:"Backyard transformation",scope:"Install approved turf. Scheduling confirmed separately.",lines:[{serviceId,quantity:600}],taxBasisPoints:0};
 assert.equal((await call("/api/operations/actions",{type:"proposal.create",data},admin)).status,400);
 assert.equal((await call("/api/operations/actions",{type:"rates.set",rates:[{serviceId,unit:"sq ft",unitPriceCents:1200,minimumCents:0}]},admin)).status,201);
 const m=await call("/api/operations/measurements",{leadId,label:"Yard",source:"Measured site survey",points:[[0,0],[30,0],[30,20],[0,20]]},admin);
 assert.equal(m.status,201);assert.equal(Number(m.data.area_sq_ft),600);measurement=m.data.id;
 const withMeasurement={...data,lines:[{serviceId,quantity:600,measurementId:measurement}]};
 assert.equal((await call("/api/operations/actions",{type:"proposal.create",data:withMeasurement},admin)).status,400);
 await call("/api/operations/measurements/"+measurement+"/verify",{},admin);
 assert.equal((await call("/api/operations/actions",{type:"proposal.create",data:{...data,lines:[{serviceId,quantity:1,measurementId:measurement}]}},admin)).status,400);
 const p=await call("/api/operations/actions",{type:"proposal.create",data:withMeasurement},admin);
 assert.equal(p.status,201);assert.equal(p.data.document.totalCents,720000);proposalId=p.data.id;
});
test("Customer portal only shows its lead's issued proposals, decisions cannot cross customer boundaries",async()=>{
 const link=await call("/api/operations/portal-access",{leadId},admin);
 accessToken=link.data.url.split("#")[1];
 portal=(await call("/api/portal/session",{token:accessToken})).cookie;
 assert.equal((await call("/api/portal/me",undefined,portal)).data.proposals.length,0);
 assert.equal((await call("/api/portal/me")).status,401);
 assert.equal((await call("/api/operations/proposals/"+proposalId+"/issue",{version:1},admin)).status,200);
 assert.equal((await call("/api/operations/proposals/"+proposalId+"/issue",{version:1},admin)).status,409);
 const p=(await call("/api/portal/me",undefined,portal)).data.proposals[0];
 assert.equal(p.id,proposalId);
 const other=await call("/api/operations/portal-access",{leadId:otherLead},admin);
 const otherCookie=(await call("/api/portal/session",{token:other.data.url.split("#")[1]})).cookie;
 assert.equal((await call("/api/portal/me",undefined,otherCookie)).data.proposals.length,0);
 assert.equal((await call("/api/portal/proposals/"+proposalId+"/decision",{version:p.version,name:"Wrong Customer",decision:"accepted"},otherCookie)).status,409);
 assert.equal((await call("/api/portal/proposals/"+proposalId+"/decision",{version:p.version,name:"Customer One",decision:"accepted"},portal)).status,200);
 assert.equal((await call("/api/portal/proposals/"+proposalId+"/decision",{version:p.version,name:"Customer One",decision:"accepted"},portal)).status,409);
 assert.equal((await call("/api/operations/proposals/"+proposalId+"/withdraw",{version:3},admin)).status,409);
});
test("Portal revocation and expiry invalidate access; link rotation revokes earlier sessions",async()=>{
 await call("/api/operations/portal-access",{leadId},admin);
 assert.equal((await call("/api/portal/me",undefined,portal)).status,401);
 assert.equal((await call("/api/portal/session",{token:accessToken})).status,401);
 const link=await call("/api/operations/portal-access",{leadId},admin);
 const token=link.data.url.split("#")[1];
 await pool.query("UPDATE reign_portal_access SET expires_at=now()-interval '1 second' WHERE lead_id=$1",[leadId]);
 assert.equal((await call("/api/portal/session",{token})).status,401);
 await call("/api/operations/portal-access/"+leadId,undefined,admin,"DELETE");
});
test("Agent actions require the owning staff account, fresh context, and one-time confirmation",async()=>{
 const id=crypto.randomUUID(),graph=await contextGraph(true);
 const action={type:"config.set",key:"reign_consultation_message",value:"Book a free consultation"};
 await pool.query("INSERT INTO reign_agent_actions(id,actor_id,action,context_version) VALUES($1,$2,$3,$4)",[id,adminId,JSON.stringify(action),graph.version]);
 assert.equal((await call("/api/operations/agent/actions/"+id+"/confirm",{},editor)).status,409);
 assert.equal((await call("/api/operations/agent/actions/"+id+"/confirm",{},admin)).status,200);
 assert.equal((await call("/api/operations/agent/actions/"+id+"/confirm",{},admin)).status,409);
 const stale=crypto.randomUUID();
 await pool.query("INSERT INTO reign_agent_actions(id,actor_id,action,context_version) VALUES($1,$2,$3,$4)",[stale,adminId,JSON.stringify(action),graph.version]);
 assert.equal((await call("/api/operations/agent/actions/"+stale+"/confirm",{},admin)).status,409);
 assert.equal((await call("/api/operations/actions",{type:"config.set",key:"OPENROUTER_API_KEY",value:"bad"},admin)).status,400);
});
test("Sales agent retains consultation fallback when inference is unconfigured",async()=>{
 const response=await call("/api/sales-agent",{messages:[{role:"user",content:"I need a new yard"}]});
 assert.equal(response.status,200);assert.equal(response.data.fallback,true);assert.equal(response.data.consultation.url,"/contact");
});

test("Public consultation status bypasses even an available model",async()=>{
 const previousRequest=modelRequest;
 mockReply="Your appointment is booked.";
 try {
  const response=await call("/api/sales-agent",{messages:[{role:"user",content:"I am in Fort Worth. Is my free consultation actually booked if I ask you to book it here?"}]});
  assert.equal(response.status,200);
  assert.match(response.data.reply,/can't schedule or confirm/);
  assert.equal(response.data.consultation.url,"/contact");
  assert.equal(modelRequest,previousRequest);
 } finally {
  mockReply=undefined;
 }
});

test("Staff agent uses fresh CMS/tool facts and returns validated pending changes rather than executing them",async()=>{
 const before=await storage.getServiceById(serviceId);
 mockReply="Already updated.";
 mockToolCalls=[{type:"function",function:{name:"update_service",arguments:JSON.stringify({id:serviceId,data:{description:"Updated by confirmed assistant"}})}}];
 const result=await call("/api/operations/agent",{messages:[{role:"user",content:"Update the turf description"}]},admin);
 assert.equal(result.status,200);assert.equal(result.data.pending.length,1);
 assert.equal(modelRequest.tools.length,8);assert.match(result.data.reply,/review/);assert.ok(!result.data.reply.includes("Already updated"));
 assert.equal((await storage.getServiceById(serviceId))?.description,before?.description);
 assert.ok(modelRequest.messages[0].content.includes("Customer One"));
 assert.ok(modelRequest.messages[0].content.includes("Turf"));
 const id=result.data.pending[0].id;
 assert.equal((await call("/api/operations/agent/actions/"+id+"/confirm",{},admin)).status,200);
 assert.equal((await storage.getServiceById(serviceId))?.description,"Updated by confirmed assistant");
 mockToolCalls=[{type:"function",function:{name:"set_config",arguments:JSON.stringify({key:"OPENROUTER_API_KEY",value:"leak"})}}];
 assert.equal((await call("/api/operations/agent",{messages:[{role:"user",content:"Change a secret"}]},admin)).status,400);
 mockToolCalls=[{type:"function",function:{name:"delete_service",arguments:JSON.stringify({id:serviceId,type:"config.set"})}}];
 assert.equal((await call("/api/operations/agent",{messages:[{role:"user",content:"Delete service"}]},admin)).status,502);
 assert.ok(await storage.getServiceById(serviceId));
 mockReply=undefined;mockToolCalls=undefined;
});
test("Shared daily free-inference budget fails closed when exhausted",async()=>{
 process.env.AI_DAILY_REQUEST_LIMIT="2";
 await reserveInference();await reserveInference();await assert.rejects(reserveInference(),/budget reached/);
 delete process.env.AI_DAILY_REQUEST_LIMIT;
});

test("Mail configuration failures do not count as sent; attempted newsletters cannot be resent",async()=>{
 delete process.env.RESEND_API_KEY;delete process.env.RESEND_FROM_EMAIL;delete process.env.REPL_IDENTITY;delete process.env.WEB_REPL_RENEWAL;
 await pool.query("INSERT INTO subscribers(email,unsubscribe_token) VALUES('mail-test@example.invalid','test-unsubscribe')");
 const r=await call("/api/newsletters",{subject:"Integration newsletter",htmlContent:"<p>Test only</p>"},admin);
 assert.equal(r.status,201);
 assert.equal((await call("/api/newsletters/"+r.data.id+"/send",{},admin)).status,503);
 let row=(await pool.query("SELECT status,recipient_count FROM newsletters WHERE id=$1",[r.data.id])).rows[0];
 assert.equal(row.status,"draft");assert.equal(row.recipient_count,0);
 await pool.query("UPDATE newsletters SET status='review_required' WHERE id=$1",[r.data.id]);
 assert.equal((await call("/api/newsletters/"+r.data.id+"/send",{},admin)).status,409);
});

import {loadContextLibrary} from "../server/context-library";
test("Versioned Reign context follows authorized CMS changes, preserves history and isolates private prices",async()=>{
 const created=await call("/api/services",{title:"SACI pergola"},admin);
 assert.equal(created.status,201);
 const id=created.data.id;
 try {
  assert.equal((await call("/api/services/"+id,{description:"Original context text",price:"PRIVATE-OLD",showPrice:false,isActive:true},admin,"PATCH")).status,200);
  const initial=await loadContextLibrary("public","SACI pergola price");
  assert.match(initial.rendered,/Original context text/);
  assert.doesNotMatch(initial.rendered,/PRIVATE-OLD/);
  assert.match((await loadContextLibrary("staff","SACI pergola price")).rendered,/PRIVATE-OLD/);
  const updated=await call("/api/services/"+id,{description:"Fresh context text",price:"PUBLISHED-NEW",showPrice:true},admin,"PATCH");
  assert.equal(updated.status,200);
  const fresh=await loadContextLibrary("public","SACI pergola price");
  assert.match(fresh.rendered,/Fresh context text/);assert.match(fresh.rendered,/PUBLISHED-NEW/);
  assert.doesNotMatch(fresh.rendered,/Original context text|PRIVATE-OLD/);
  assert.notEqual(initial.manifest.hash,fresh.manifest.hash);
  const history=await pool.query("SELECT id,previous_version_id,status,content_hash,actor_id,actor_role FROM reign_context_versions WHERE logical_id=$1 ORDER BY id",["service:"+id+":public"]);
  assert.equal(history.rows.length,3);assert.equal(String(history.rows[2].previous_version_id),String(history.rows[1].id));
  assert.equal(history.rows[2].actor_id,adminId);assert.equal(history.rows[2].actor_role,"admin");
  await assert.rejects(pool.query("UPDATE reign_context_versions SET status=\u0027withdrawn\u0027 WHERE id=$1",[history.rows[1].id]),/append-only/);
  assert.equal((await call("/api/services/"+id,{isActive:false},admin,"PATCH")).status,200);
  assert.ok(!(await loadContextLibrary("public","SACI pergola")).manifest.sources.some(x=>x.logicalId==="service:"+id+":public"));
 }finally{await call("/api/services/"+id,undefined,admin,"DELETE");}
});
test("Published blog versions become retrievable; drafts and unpublished versions never enter the current bundle",async()=>{
 const draft=await call("/api/posts",{title:"SACI Zoysia guide",content:"Draft secret prototype",status:"draft"},admin);
 assert.equal(draft.status,201);const id=draft.data.id;
 try {
  assert.doesNotMatch((await loadContextLibrary("public","Zoysia guide")).rendered,/Draft secret prototype/);
  assert.equal((await call("/api/posts/"+id,{content:"Published Zoysia care guidance",status:"published"},admin,"PATCH")).status,200);
  const current=await loadContextLibrary("public","Zoysia guide");
  assert.match(current.rendered,/Published Zoysia care guidance/);
  assert.ok(current.manifest.sources.some(s=>s.kind==="blog"&&s.observedAt));
  assert.equal((await call("/api/posts/"+id,{status:"draft"},admin,"PATCH")).status,200);
  assert.doesNotMatch((await loadContextLibrary("public","Zoysia guide")).rendered,/Published Zoysia care guidance/);
 }finally{await call("/api/posts/"+id,undefined,admin,"DELETE");}
});
test("Published availability has a finite validity window; staff-only control and withdrawal are enforced",async()=>{
 const snapshot={summary:"Next consultation window is Saturday morning; confirmation required.",validUntil:new Date(Date.now()+86400000).toISOString()};
 assert.equal((await call("/api/reign/context/library")).status,401);
 assert.equal((await call("/api/reign/context/availability",snapshot,editor,"PUT")).status,403);
 assert.equal((await call("/api/reign/context/availability",snapshot,admin,"PUT")).status,200);
 try{
  const current=await loadContextLibrary("public","Consultation availability");
  assert.match(current.rendered,/Saturday morning/);
  assert.ok(current.manifest.sources.some(s=>s.kind==="availability"&&s.validUntil));
  const inventory=await call("/api/reign/context/library",undefined,admin);assert.equal(inventory.status,200);
  assert.ok(inventory.data.records.some((record:any)=>record.kind==="availability"&&record.hash&&record.actorId===adminId));
  await storage.setSetting("reign_public_availability",JSON.stringify({...snapshot,validUntil:new Date(Date.now()-3600000).toISOString()}));
  assert.doesNotMatch((await loadContextLibrary("public","Consultation availability")).rendered,/Saturday morning/);
 }finally{await call("/api/reign/context/availability",undefined,admin,"DELETE");}
});
test("Unallowlisted arbitrary settings never enter the context library",async()=>{
 await storage.setSetting("saci_test_internal_secret","SYNTHETIC-NEVER-RETRIEVE");
 try {
  const r=await pool.query("SELECT count(*)::int AS n FROM reign_context_versions WHERE source_key=$1",["saci_test_internal_secret"]);
  assert.equal(r.rows[0].n,0);
 }finally{await pool.query("DELETE FROM settings WHERE key=$1",["saci_test_internal_secret"]);}
});

import {SchedulingStore} from "../server/scheduling/core";
test("Scheduling serializes competing bookings and isolates tenants",async()=>{
 const a=new SchedulingStore(pool,"scheduling-test-a"),b=new SchedulingStore(pool,"scheduling-test-b");
 const start=new Date(Date.now()+86400000).toISOString(),end=new Date(Date.parse(start)+3600000).toISOString();
 try{
  await a.saveResource({id:"demo",label:"Consultation",durationMinutes:30,timeZone:"America/Chicago"});
  await a.addWindow({resourceId:"demo",start,end});
  assert.equal((await b.resources()).length,0);
  const req=()=>({resourceId:"demo",start,requestKey:crypto.randomUUID(),name:"Test",email:"test@example.invalid"});
  const requests=[req(),req()];
  const results=await Promise.allSettled(requests.map(r=>a.book(r)));
  assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
  const win=results.findIndex(r=>r.status==="fulfilled");
  const booking=await a.book(requests[win]);
  assert.equal(booking.status,"confirmed");
  assert.equal((await b.bookings()).items.length,0);
  await a.cancel(booking.id);
  await assert.rejects(a.book(requests[win]),/cancelled/);
  assert.equal((await a.bookings(1,1)).total,1);
  assert.equal((await a.bookings(2,1)).items.length,0);
  assert.equal((await a.availability("demo",start,end)).length,2);
 }finally{
  await pool.query("DELETE FROM scheduling_bookings WHERE tenant=$1",["scheduling-test-a"]);
  await pool.query("DELETE FROM scheduling_windows WHERE tenant=$1",["scheduling-test-a"]);
  await pool.query("DELETE FROM scheduling_resources WHERE tenant=$1",["scheduling-test-a"]);
 }
});
