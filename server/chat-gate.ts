// Bound work for the shared single-slot model. Requests that cannot be
// served promptly fall back to verified records in the application.
export function createChatGate(maxWaiting=4,waitMs=8000) {
  let active=false;
  const waiting:Array<{start:()=>void;timer:ReturnType<typeof setTimeout>}>=[];
  const release=()=>{
    const next=waiting.shift();
    if(next){clearTimeout(next.timer);next.start();}
    else active=false;
  };
  return async function run<T>(work:()=>Promise<T>):Promise<T>{
    if(active) await new Promise<void>((resolve,reject)=>{
      if(waiting.length>=maxWaiting){reject(new Error("Chat queue full"));return;}
      const entry={start:resolve,timer:setTimeout(()=>{
        const i=waiting.indexOf(entry);
        if(i>=0) waiting.splice(i,1);
        reject(new Error("Chat queue timed out"));
      },waitMs)};
      waiting.push(entry);
    });
    else active=true;
    try{return await work();}finally{release();}
  };
}
