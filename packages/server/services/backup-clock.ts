export type BackupTiming = {frequency:'daily'|'weekly';weekday:number;time:string;timeZone:string};
const formatters=new Map<string,Intl.DateTimeFormat>();
const occurrences=new Map<string,number>();
function localParts(at:number,zone:string) {
  let formatter=formatters.get(zone);
  if(!formatter) {formatter=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});formatters.set(zone,formatter);}
  return Object.fromEntries(formatter.formatToParts(at).map(p=>[p.type,p.value]));
}
function localDate(at:number,zone:string) {const p=localParts(at,zone);return `${p.year}-${p.month}-${p.day}`;}
function occurrence(date:string,timing:BackupTiming) {
  const key=JSON.stringify([date,timing.timeZone,timing.time]);
  const cached=occurrences.get(key);if(cached!==undefined)return cached;
  const midnight=Date.parse(`${date}T00:00:00Z`);
  // Scan civil minutes: first occurrence wins on autumn repeats; a missing
  // spring time advances to the first valid civil minute on the same day.
  let result=NaN;
  for(let at=midnight-15*3600000;at<=midnight+39*3600000;at+=60000) {
    const p=localParts(at,timing.timeZone);
    if(`${p.year}-${p.month}-${p.day}`===date && `${p.hour}:${p.minute}`>=timing.time) { result=at;break; }
  }
  if(occurrences.size>256)occurrences.clear();occurrences.set(key,result);return result;
}
export function backupScheduleTime(timing:BackupTiming,now:number,direction:'next'|'latest'='next') {
  const date=localDate(now,timing.timeZone),base=Date.parse(`${date}T12:00:00Z`);
  for(let day=0;day<=8;day++) {
    const value=new Date(base+(direction==='next'?day:-day)*86400000);
    if(timing.frequency==='weekly' && value.getUTCDay()!==timing.weekday)continue;
    const date=value.toISOString().slice(0,10),at=occurrence(date,timing);
    if(Number.isFinite(at) && (direction==='next'?at>now:at<=now)) return {at,key:date};
  }
  throw new Error('BACKUP_SCHEDULE_TIME_INVALID');
}
