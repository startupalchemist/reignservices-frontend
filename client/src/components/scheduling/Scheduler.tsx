import {useEffect,useMemo,useRef,useState} from "react";
import "./scheduler.css";

type Resource={id:string;label:string;durationMinutes:number;timeZone:string};
type Booking={id:string;resourceId:string;start:string;end:string;name:string;email:string;status:string};
type BookingRequest={resourceId:string;start:string;name:string;email:string;requestKey:string};
class ApiError extends Error {constructor(public status:number,message:string){super(message)}}
type Window={id:string;resourceId:string;start:string;end:string};
export type SchedulerProps={endpoint:string;mode?:"booking"|"manage";headers?:Record<string,string>;title?:string};
const dayKey=(iso:string,zone:string)=>new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date(iso)).reduce((a,p)=>({...a,[p.type]:p.value}),{} as Record<string,string>);
const key=(iso:string,zone:string)=>{const p=dayKey(iso,zone);return p.year+"-"+p.month+"-"+p.day};
const clock=(iso:string,zone:string)=>new Intl.DateTimeFormat("en-US",{timeZone:zone,hour:"numeric",minute:"2-digit",timeZoneName:"shortOffset"}).format(new Date(iso));
const monthKey=(d:Date)=>d.getUTCFullYear()+"-"+String(d.getUTCMonth()+1).padStart(2,"0");
const monthShift=(d:Date,n:number)=>new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+n,1));
const zoneDefault=()=>Intl.DateTimeFormat().resolvedOptions().timeZone;
export function Scheduler({endpoint,mode="booking",headers={},title="Schedule a consultation"}:SchedulerProps){
 const [resources,setResources]=useState<Resource[]>([]),[resource,setResource]=useState("");
 const [month,setMonth]=useState(()=>new Date()),[selected,setSelected]=useState(""),[times,setTimes]=useState<string[]>([]),[time,setTime]=useState("");
 const [name,setName]=useState(""),[email,setEmail]=useState(""),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
 const pending=useRef<BookingRequest|null>(null);
 const [uncertain,setUncertain]=useState(false);
 const current=resources.find(r=>r.id===resource),zone=current?.timeZone||zoneDefault();
 const api=async(path:string,method="GET",body?:unknown)=>{
  const r=await fetch(endpoint+path,{method,credentials:"include",headers:{"Content-Type":"application/json",...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const data=await r.json();if(!r.ok)throw new ApiError(r.status,data.message||"Request failed");return data;
 };
 const refresh=async()=>{const r:Resource[]=await api("/resources");setResources(r);setResource(old=>r.some(x=>x.id===old)?old:r[0]?.id||"")};
 useEffect(()=>{void refresh().catch(e=>setMessage(e.message))},[endpoint]);
 const [revision,setRevision]=useState(0);
 useEffect(()=>{
  if(!resource||mode!=="booking")return;
  let active=true;setTimes([]);setSelected("");setTime("");
  // UTC padding covers the entire local month in any IANA timezone.
  const start=new Date(Date.UTC(month.getUTCFullYear(),month.getUTCMonth(),1)-86400000);
  const end=new Date(Date.UTC(month.getUTCFullYear(),month.getUTCMonth()+1,1)+86400000);
  // API limits each range to 31 days.
  const ranges:string[]=[];for(let t=start.getTime();t<end.getTime();t+=28*86400000)ranges.push(new Date(t).toISOString());
  void Promise.all(ranges.map((from,i)=>api("/availability?"+new URLSearchParams({resourceId:resource,from,to:new Date(Math.min(Date.parse(from)+28*86400000,end.getTime())).toISOString()}))))
   .then(parts=>{if(active)setTimes(parts.flat())}).catch(e=>{if(active)setMessage(e.message)});
  return ()=>{active=false};
 },[endpoint,resource,month,mode,revision]);
 const byDay=useMemo(()=>{const m=new Map<string,string[]>();for(const t of times){const k=key(t,zone);m.set(k,[...(m.get(k)||[]),t])}return m},[times,zone]);
 const first=new Date(Date.UTC(month.getUTCFullYear(),month.getUTCMonth(),1));
 const count=new Date(Date.UTC(month.getUTCFullYear(),month.getUTCMonth()+1,0)).getUTCDate();
 const send=async(payload:BookingRequest)=>{
  setBusy(true);setMessage("");
  try{
   const r=await api("/bookings","POST",payload);
   pending.current=null;setUncertain(false);
   setMessage("Booking confirmed. Reference: "+r.id);setTime("");setSelected("");setName("");setEmail("");setRevision(n=>n+1);
  }catch(err){
   if(err instanceof ApiError && err.status>=400 && err.status<500 && err.status!==429){
    pending.current=null;setUncertain(false);setMessage(err.message);setRevision(n=>n+1);
   }else{
    setUncertain(true);setMessage("Confirmation is uncertain. Retry the same request to safely check its status.");
   }
  }finally{setBusy(false)}
 };
 const submit=async(e:React.FormEvent)=>{
  e.preventDefault();if(!time||pending.current)return;
  const payload={resourceId:resource,start:time,name,email,requestKey:crypto.randomUUID()};
  pending.current=payload;await send(payload);
 };
 return <section className="sw-scheduler">
  <header><div className="sw-kicker">Scheduling</div><h2>{mode==="manage"?"Manage scheduling":title}</h2></header>
  {message&&<p role="status" className="sw-notice">{message}</p>}
  {uncertain&&pending.current&&<button type="button" disabled={busy} onClick={()=>void send(pending.current!)}>Retry confirmation</button>}
  {mode==="manage"?<SchedulerManager api={api} resources={resources} refresh={refresh} notify={setMessage}/>:<>
   {uncertain?<p>Resolve the pending confirmation before choosing another time.</p>:resources.length===0?<p>No scheduling resources are available yet.</p>:<>
    <label>Appointment type<select value={resource} onChange={e=>{setResource(e.target.value);}}>{resources.map(r=><option key={r.id} value={r.id}>{r.label} · {r.durationMinutes} min</option>)}</select></label>
    <div className="sw-layout"><div>
     <div className="sw-month"><button type="button" aria-label="Previous month" onClick={()=>setMonth(monthShift(month,-1))}>‹</button>
      <strong>{new Intl.DateTimeFormat("en-US",{month:"long",year:"numeric",timeZone:"UTC"}).format(first)}</strong>
      <button type="button" aria-label="Next month" onClick={()=>setMonth(monthShift(month,1))}>›</button></div>
     <div className="sw-grid">{["Su","Mo","Tu","We","Th","Fr","Sa"].map(d=><span key={d}>{d}</span>)}
      {Array.from({length:first.getUTCDay()},(_,i)=><i key={"blank"+i}/>)}
      {Array.from({length:count},(_,i)=>{const k=monthKey(month)+"-"+String(i+1).padStart(2,"0");return <button type="button" key={k} disabled={!byDay.has(k)} aria-pressed={selected===k} onClick={()=>{setSelected(k);setTime("");}}>{i+1}</button>})}
     </div>
    </div><div className="sw-times"><h3>Available times</h3><p>{zone}</p>
      {!selected?<p>Select a highlighted date.</p>:(byDay.get(selected)||[]).map(t=><button type="button" key={t} aria-pressed={time===t} onClick={()=>{setTime(t);}}>{clock(t,zone)}</button>)}
    </div></div>
    {time&&<form onSubmit={submit}><h3>Confirm your appointment</h3><p>{selected} at {clock(time,zone)} · {zone}</p>
     <label>Name<input required maxLength={120} value={name} onChange={e=>setName(e.target.value)}/></label>
     <label>Email<input required type="email" maxLength={254} value={email} onChange={e=>setEmail(e.target.value)}/></label>
     <button className="sw-primary" disabled={busy}>{busy?"Booking…":"Confirm appointment"}</button>
    </form>}
   </>}
  </>}
 </section>;
}
type ManagerProps={api:(p:string,m?:string,b?:unknown)=>Promise<any>;resources:Resource[];refresh:()=>Promise<void>;notify:(s:string)=>void};
function SchedulerManager({api,resources,refresh,notify}:ManagerProps){
 const [label,setLabel]=useState(""),[duration,setDuration]=useState(30),[zone,setZone]=useState(zoneDefault);
 const [resource,setResource]=useState(""),[start,setStart]=useState(""),[end,setEnd]=useState("");
 const [windows,setWindows]=useState<Window[]>([]),[bookings,setBookings]=useState<Booking[]>([]);
 const [page,setPage]=useState(1),[total,setTotal]=useState(0);
 const reload=async()=>{const [w,b]=await Promise.all([api("/manage/windows"),api("/manage/bookings?page="+page+"&pageSize=50")]);setWindows(w);setBookings(b.items);setTotal(b.total);if(page>1&&(page-1)*50>=b.total)setPage(Math.max(1,Math.ceil(b.total/50)))};
 useEffect(()=>{void reload().catch(e=>notify(e.message))},[page]);
 const run=async(fn:()=>Promise<void>)=>{try{await fn();await reload();notify("Schedule updated.")}catch(e){notify((e as Error).message)}};
 return <>
 <form onSubmit={e=>{e.preventDefault();void run(async()=>{await api("/manage/resources","POST",{id:crypto.randomUUID(),label,durationMinutes:duration,timeZone:zone});setLabel("");await refresh()})}}>
  <h3>Add appointment type</h3><label>Name<input required value={label} onChange={e=>setLabel(e.target.value)}/></label>
  <label>Duration in minutes<input type="number" min={5} max={480} value={duration} onChange={e=>setDuration(Number(e.target.value))}/></label>
  <label>IANA timezone<input required value={zone} onChange={e=>setZone(e.target.value)}/></label><button className="sw-primary">Add type</button>
 </form>
 <form onSubmit={e=>{e.preventDefault();void run(async()=>{await api("/manage/windows","POST",{resourceId:resource,start:new Date(start).toISOString(),end:new Date(end).toISOString()});setStart("");setEnd("")})}}>
  <h3>Publish availability</h3><p>Times use your device timezone ({zoneDefault()}).</p>
  <label>Appointment type<select required value={resource} onChange={e=>setResource(e.target.value)}><option value="">Select type</option>{resources.map(r=><option key={r.id} value={r.id}>{r.label}</option>)}</select></label>
  <label>Start<input required type="datetime-local" value={start} onChange={e=>setStart(e.target.value)}/></label>
  <label>End<input required type="datetime-local" value={end} onChange={e=>setEnd(e.target.value)}/></label>
  <button className="sw-primary">Publish window</button>
 </form>
 <h3>Published windows</h3>{windows.map(w=><div className="sw-line" key={w.id}><span>{resources.find(r=>r.id===w.resourceId)?.label} · {new Date(w.start).toLocaleString()} – {new Date(w.end).toLocaleString()}</span><button onClick={()=>void run(async()=>{await api("/manage/windows/"+w.id,"DELETE")})}>Remove</button></div>)}
 <h3>Appointments</h3><p>Page {page} · {total} appointments</p><button disabled={page===1} onClick={()=>setPage(p=>p-1)}>Previous</button><button disabled={page*50>=total} onClick={()=>setPage(p=>p+1)}>Next</button>{bookings.map(b=><div className="sw-line" key={b.id}><span>{b.name} · {new Date(b.start).toLocaleString()} · {b.status}</span>{b.status==="confirmed"&&<button onClick={()=>{if(window.confirm("Cancel "+b.name+" · "+(resources.find(r=>r.id===b.resourceId)?.label||b.resourceId)+" · "+new Date(b.start).toLocaleString()+" · "+b.id+"?"))void run(async()=>{await api("/manage/bookings/"+b.id+"/cancel","POST",{})})}}>Cancel</button>}</div>)}
 </>;
}
