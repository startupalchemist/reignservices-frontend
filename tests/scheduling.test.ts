import {test} from "node:test";
import assert from "node:assert/strict";
import {slots,resourceInput,windowInput} from "../server/scheduling/core";
const start="2027-01-04T15:00:00.000Z",end="2027-01-04T17:00:00.000Z";
test("Scheduling slots exclude overlaps and respect the published grid",()=>{
 const r=slots([{start,end}],[{start:"2027-01-04T15:30:00Z",end:"2027-01-04T16:15:00Z"}],30,Date.parse(start),Date.parse(end),0);
 assert.deepEqual(r,["2027-01-04T15:00:00.000Z","2027-01-04T16:30:00.000Z"]);
});
test("Scheduling slots exclude past times and incomplete windows",()=>{
 const r=slots([{start,end:"2027-01-04T16:10:00Z"}],[],30,Date.parse(start),Date.parse(end),Date.parse("2027-01-04T15:01:00Z"));
 assert.deepEqual(r,["2027-01-04T15:30:00.000Z"]);
 assert.throws(()=>slots([],[],30,0,32*86400000,0));
});
test("Scheduling validates timezone and window ordering",()=>{
 assert.ok(resourceInput.safeParse({id:"demo",label:"Consultation",durationMinutes:30,timeZone:"America/Chicago"}).success);
 assert.ok(!resourceInput.safeParse({id:"demo",label:"Consultation",durationMinutes:30,timeZone:"Mars/Base"}).success);
 assert.ok(!windowInput.safeParse({resourceId:"demo",start:end,end:start}).success);
});
