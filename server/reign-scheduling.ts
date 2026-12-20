import type {Express} from "express";
import {pool} from "./db";
import {authMiddleware,requireRole} from "./auth";
import {limiter} from "./reign-agents";
import {SchedulingStore} from "./scheduling/core";
import {schedulingRouter} from "./scheduling/router";
export function registerReignScheduling(app:Express) {
  // Tenant is set by the server, never supplied by the public client.
  app.use("/api/scheduling",schedulingRouter(new SchedulingStore(pool,"reign"),
    [authMiddleware,requireRole("root","admin")],limiter(12,60000)));
}
