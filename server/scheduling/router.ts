import {Router,type Request,type RequestHandler} from "express";
import {z,ZodError} from "zod";
import {SchedulingStore,SchedulingError} from "./core";

export function schedulingRouter(store:SchedulingStore,authorize:RequestHandler[],limitBooking:RequestHandler) {
  const router=Router();
  const handle=(fn:(req:Request)=>Promise<unknown>):RequestHandler=>async(req,res)=>{
    res.set("Cache-Control","no-store");
    try{res.json(await fn(req))}
    catch(e){
      if(e instanceof ZodError)res.status(400).json({message:"Invalid scheduling input"});
      else if(e instanceof SchedulingError)res.status(e.status).json({message:e.message});
      else {console.error("Scheduling request failed",e instanceof Error?e.message:"unknown");res.status(500).json({message:"Scheduling unavailable"})}
    }
  };
  router.get("/resources",handle(()=>store.resources()));
  router.get("/availability",handle(req=>store.availability(z.string().parse(req.query.resourceId),z.string().parse(req.query.from),z.string().parse(req.query.to))));
  router.post("/bookings",limitBooking,handle(req=>store.book(req.body)));
  router.get("/manage/windows",authorize,handle(()=>store.windows()));
  router.post("/manage/resources",authorize,handle(req=>store.saveResource(req.body)));
  router.post("/manage/windows",authorize,handle(req=>store.addWindow(req.body)));
  router.delete("/manage/windows/:id",authorize,handle(async req=>{await store.removeWindow(z.string().uuid().parse(req.params.id));return {removed:true}}));
  router.get("/manage/bookings",authorize,handle(req=>store.bookings(z.coerce.number().int().min(1).max(100000).parse(req.query.page??1),z.coerce.number().int().min(1).max(100).parse(req.query.pageSize??50))));
  router.post("/manage/bookings/:id/cancel",authorize,handle(async req=>{await store.cancel(z.string().uuid().parse(req.params.id));return {cancelled:true}}));
  return router;
}
