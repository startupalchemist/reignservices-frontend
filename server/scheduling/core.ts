import {z} from "zod";
import type {Pool} from "pg";

const identifier=z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
export const instant=z.string().datetime({offset:true});
export const resourceInput=z.object({id:identifier,label:z.string().trim().min(1).max(120),durationMinutes:z.number().int().min(5).max(480),timeZone:z.string().max(80)}).strict().refine(v=>{try{new Intl.DateTimeFormat("en",{timeZone:v.timeZone});return true}catch{return false}},"Invalid IANA timezone");
export const windowInput=z.object({resourceId:identifier,start:instant,end:instant}).strict().refine(v=>Date.parse(v.end)>Date.parse(v.start),"End must follow start");
export const bookingInput=z.object({resourceId:identifier,start:instant,requestKey:z.string().uuid(),name:z.string().trim().min(1).max(120),email:z.string().email().max(254)}).strict();
export class SchedulingError extends Error {constructor(public status:number,message:string){super(message)}}
export type Window={start:string;end:string};
export function slots(windows:Window[],busy:Window[],duration:number,from:number,to:number,now=Date.now()):string[] {
  const step=duration*60000;
  if(!Number.isSafeInteger(step)||step<=0||!Number.isFinite(from)||!Number.isFinite(to)||to<=from||to-from>31*86400000) throw new SchedulingError(400,"Invalid range");
  const result=new Set<string>();
  for(const w of windows){
    const start=Date.parse(w.start),end=Date.parse(w.end);
    if(!Number.isFinite(start)||!Number.isFinite(end)) continue;
    // Anchor slots to the published window, keeping the same grid for every query.
    const first=start+Math.max(0,Math.ceil((Math.max(from,now+1)-start)/step))*step;
    for(let t=first;t<to&&t+step<=end;t+=step){
      if(!busy.some(b=>Date.parse(b.start)<t+step&&Date.parse(b.end)>t)) result.add(new Date(t).toISOString());
    }
  }
  return [...result].sort();
}
type Queryable={query:(sql:string,values?:any[])=>Promise<{rows:any[];rowCount:number|null}>};
export class SchedulingStore {
  constructor(private pool:Pool,private tenant:string){if(!tenant)throw Error("Tenant required")}
  async resources(){return (await this.pool.query("SELECT id,label,duration_minutes AS \"durationMinutes\",time_zone AS \"timeZone\" FROM scheduling_resources WHERE tenant=$1 ORDER BY label",[this.tenant])).rows}
  async saveResource(raw:unknown){
    const v=resourceInput.parse(raw);
    await this.pool.query(`INSERT INTO scheduling_resources(tenant,id,label,duration_minutes,time_zone) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(tenant,id) DO NOTHING`,[this.tenant,v.id,v.label,v.durationMinutes,v.timeZone]);
    // Duration is fixed after creation, so existing bookings retain their meaning.
    return (await this.resources()).find(r=>r.id===v.id);
  }
  private async lock(c:Queryable,id:string){await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[JSON.stringify([this.tenant,id])])}
  private async transaction<T>(fn:(c:Queryable)=>Promise<T>):Promise<T>{
    const c=await this.pool.connect();
    try{await c.query("BEGIN");const r=await fn(c);await c.query("COMMIT");return r}
    catch(e){await c.query("ROLLBACK");throw e}finally{c.release()}
  }
  async addWindow(raw:unknown){
    const v=windowInput.parse(raw);
    if(Date.parse(v.end)-Date.parse(v.start)>31*86400000) throw new SchedulingError(400,"Window exceeds 31 days");
    return this.transaction(async c=>{
      await this.lock(c,v.resourceId);
      const r=await c.query(`INSERT INTO scheduling_windows(tenant,resource_id,starts_at,ends_at)
        SELECT $1,$2,$3,$4 WHERE EXISTS(SELECT 1 FROM scheduling_resources WHERE tenant=$1 AND id=$2)
        AND NOT EXISTS(SELECT 1 FROM scheduling_windows WHERE tenant=$1 AND resource_id=$2 AND starts_at<$4 AND ends_at>$3)
        RETURNING id`,[this.tenant,v.resourceId,v.start,v.end]);
      if(!r.rowCount)throw new SchedulingError(409,"Resource missing or window overlaps");
      return r.rows[0];
    });
  }
  async removeWindow(id:string){
    return this.transaction(async c=>{
      const r=await c.query("SELECT resource_id FROM scheduling_windows WHERE tenant=$1 AND id=$2",[this.tenant,id]);
      if(!r.rowCount)throw new SchedulingError(404,"Window not found");
      await this.lock(c,r.rows[0].resource_id);
      await c.query("DELETE FROM scheduling_windows WHERE tenant=$1 AND id=$2",[this.tenant,id]);
    });
  }
  async windows(){return (await this.pool.query("SELECT id,resource_id AS \"resourceId\",starts_at AS start,ends_at AS \"end\" FROM scheduling_windows WHERE tenant=$1 ORDER BY starts_at",[this.tenant])).rows}
  private async available(c:Queryable,id:string,from:string,to:string){
    const res=await c.query("SELECT duration_minutes FROM scheduling_resources WHERE tenant=$1 AND id=$2",[this.tenant,id]);
    if(!res.rowCount)throw new SchedulingError(404,"Resource not found");
    const w=await c.query("SELECT starts_at AS start,ends_at AS \"end\" FROM scheduling_windows WHERE tenant=$1 AND resource_id=$2 AND starts_at<$4 AND ends_at>$3",[this.tenant,id,from,to]);
    const b=await c.query("SELECT starts_at AS start,ends_at AS \"end\" FROM scheduling_bookings WHERE tenant=$1 AND resource_id=$2 AND status='confirmed' AND starts_at<$4 AND ends_at>$3",[this.tenant,id,from,to]);
    const normalize=(rows:any[])=>rows.map(r=>({start:new Date(r.start).toISOString(),end:new Date(r.end).toISOString()}));
    return slots(normalize(w.rows),normalize(b.rows),res.rows[0].duration_minutes,Date.parse(from),Date.parse(to));
  }
  async availability(id:string,from:string,to:string){identifier.parse(id);instant.parse(from);instant.parse(to);return this.available(this.pool,id,from,to)}
  async book(raw:unknown){
    const v=bookingInput.parse(raw);
    return this.transaction(async c=>{
      await this.lock(c,v.resourceId);
      const existing=await c.query("SELECT id,resource_id,starts_at,contact_name,contact_email,status FROM scheduling_bookings WHERE tenant=$1 AND request_key=$2",[this.tenant,v.requestKey]);
      if(existing.rowCount){
        const e=existing.rows[0];
        if(e.resource_id!==v.resourceId||new Date(e.starts_at).getTime()!==Date.parse(v.start)||e.contact_name!==v.name||e.contact_email!==v.email)throw new SchedulingError(409,"Request key already used");
        return {id:e.id,status:e.status};
      }
      const from=new Date(v.start).toISOString(),to=new Date(Date.parse(from)+86400000).toISOString();
      if(!(await this.available(c,v.resourceId,from,to)).includes(from))throw new SchedulingError(409,"Time is no longer available");
      const r=await c.query(`INSERT INTO scheduling_bookings(tenant,resource_id,starts_at,ends_at,contact_name,contact_email,request_key,status)
        SELECT $1,$2,$3,$3::timestamptz+duration_minutes*interval '1 minute',$4,$5,$6,'confirmed'
        FROM scheduling_resources WHERE tenant=$1 AND id=$2 RETURNING id,status`,[this.tenant,v.resourceId,from,v.name,v.email,v.requestKey]);
      return r.rows[0];
    });
  }
  async bookings(){return (await this.pool.query("SELECT id,resource_id AS \"resourceId\",starts_at AS start,ends_at AS \"end\",contact_name AS name,contact_email AS email,status FROM scheduling_bookings WHERE tenant=$1 ORDER BY starts_at DESC LIMIT 200",[this.tenant])).rows}
  async cancel(id:string){
    return this.transaction(async c=>{
      const r=await c.query("SELECT resource_id FROM scheduling_bookings WHERE tenant=$1 AND id=$2",[this.tenant,id]);
      if(!r.rowCount)throw new SchedulingError(404,"Booking not found");
      await this.lock(c,r.rows[0].resource_id);
      await c.query("UPDATE scheduling_bookings SET status='cancelled',updated_at=now() WHERE tenant=$1 AND id=$2",[this.tenant,id]);
    });
  }
}
