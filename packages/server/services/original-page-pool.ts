// Limits apply to pages. A page's two bands / extra verification never run concurrently.
export function pageDeadline(maxSeconds:number, rows:number, characters:number, pressure:number) {
  const estimate=240+Math.min(240,rows*8+Math.ceil(characters/20))+pressure*90;
  return Math.min(maxSeconds,estimate)*1000;
}

export async function runPagePool<T>(pages:T[], maximum:number,
  read:(page:T, pressure:number)=>Promise<void>,
  failed:(page:T,error:unknown)=>void) {
  const ceiling=Math.max(1,Math.min(3,Math.floor(maximum)||1));
  let limit=Math.min(2,ceiling), cursor=0, streak=0, pressure=0;
  let fatal:unknown;
  const active=new Set<Promise<void>>();
  async function processPage(page:T){
    try{
      await read(page,pressure);
      if(++streak>=3){
        streak=0;
        pressure=Math.max(0,pressure-1);
        limit=Math.min(ceiling,limit+1);
      }
    }catch(error){
      const code=(error as {code?:string})?.code;
      if(code!=='DIRECT_PAGE_ERROR') { fatal=error;return; }
      try{failed(page,error);}catch(e){fatal=e;return;}
      streak=0;
      limit=Math.max(1,Math.floor(limit/2));
      pressure=Math.min(4,pressure+1);
    }
  }
  while(active.size || (!fatal && cursor<pages.length)){
    while(!fatal && active.size<limit && cursor<pages.length){
      const task=processPage(pages[cursor++]).finally(()=>active.delete(task));
      active.add(task);
    }
    if(active.size)await Promise.race(active);
  }
  if(fatal)throw fatal;
}
