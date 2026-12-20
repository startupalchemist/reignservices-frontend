import {Scheduler} from "@/components/scheduling/Scheduler";
export default function Schedule(){
 return <div className="min-h-screen px-4 py-20"><Scheduler endpoint="/api/scheduling" title="Schedule a Reign consultation"/></div>;
}
