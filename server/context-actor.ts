import {AsyncLocalStorage} from "node:async_hooks";
import {sql} from "drizzle-orm";
import {db} from "./db";

type Actor={id:number;role:string};
const actors=new AsyncLocalStorage<Actor>();
export function withContextActor<T>(actor:Actor,fn:()=>T):T {
  return actors.run(actor,fn);
}
type Tx=Parameters<Parameters<typeof db.transaction>[0]>[0];
// Apply authenticated identity only inside this mutation's database transaction.
// Never use request-body identity; transaction-local settings cannot leak to another pooled request.
export async function contextMutation<T>(fn:(tx:Tx)=>Promise<T>):Promise<T> {
  const actor=actors.getStore();
  return db.transaction(async tx=>{
    if(actor) await tx.execute(sql`SELECT set_config('reign.context_actor_id',${String(actor.id)},true),
      set_config('reign.context_actor_role',${actor.role},true)`);
    return fn(tx);
  });
}
