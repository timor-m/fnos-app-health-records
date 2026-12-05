export function formatProcessPrintDate(value:string){
 const match=/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(value);
 if(!match)return value;
 if(match[6]){
  const date=new Date(value);if(!Number.isFinite(date.getTime()))return value;
  const parts=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date);
  const part=(type:string)=>parts.find(item=>item.type===type)?.value;
  return part('year')+'年'+part('month')+'月'+part('day')+'日 '+part('hour')+':'+part('minute');
 }
 return match[1]+'年'+match[2]+'月'+match[3]+'日'+(match[4]?' '+match[4]+':'+match[5]:'');
}
