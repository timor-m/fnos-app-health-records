export type ExportChartPoint={id:string;date:string;result:string;value:number|null};
const moment=(value:string)=>Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value)?value+'T00:00:00':value);
const calendarLabel=(time:number)=>{const date=new Date(time),pad=(value:number)=>String(value).padStart(2,'0');return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}`;};
const numberLabel=(value:number,step:number)=>{
 if(value===0)return '0';
 const digits=Math.min(14,Math.max(2,Math.floor(Math.log10(Math.abs(value)))-Math.floor(Math.log10(step))+1));
 if(Math.abs(value)>=1e7||Math.abs(value)<0.0001||step<1e-9)return value.toExponential(digits).replace(/(\.\d*?[1-9])0+e/,'$1e').replace(/\.0+e/,'e');
 return Number(value.toFixed(Math.min(14,Math.max(0,-Math.floor(Math.log10(step))+1)))).toString();
};
export function buildExportChart(input:ExportChartPoint[]){
 const points=input.filter(point=>Number.isFinite(moment(point.date))).map(point=>({...point,time:moment(point.date),value:point.value!==null&&Number.isFinite(point.value)?point.value:null})).sort((a,b)=>a.time-b.time||a.id.localeCompare(b.id));
 const values=points.flatMap(point=>point.value===null?[]:[point.value]);
 if(!values.length)return null;
 let low=Math.min(...values),high=Math.max(...values);
 if(low===high){const padding=Math.abs(low)*0.05||1;low-=padding;high+=padding;}
 const span=high-low;if(!Number.isFinite(span)||span<=0)return null;
 const raw=span/4,power=10**Math.floor(Math.log10(raw)),step=([1,2,2.5,5,10].find(value=>value>=raw/power)||10)*power;
 const minimum=Math.floor(low/step)*step,maximum=Math.ceil(high/step)*step;
 if(!Number.isFinite(minimum)||!Number.isFinite(maximum)||maximum<=minimum)return null;
 const tickValues=Array.from({length:Math.round((maximum-minimum)/step)+1},(_,index)=>minimum+index*step);
 const left=Math.max(48,Math.min(180,...tickValues.map(value=>numberLabel(value,step).length*8+12))),right=608,top=24,bottom=166;
 const y=(value:number)=>bottom-(value-minimum)/(maximum-minimum)*(bottom-top);
 const ticks=Array.from({length:Math.round((maximum-minimum)/step)+1},(_,index)=>{const value=minimum+index*step;return {value,label:numberLabel(Math.abs(value)<step*1e-8?0:value,step),y:y(value)};});
 const first=points[0].time,last=points[points.length-1].time;
 const x=(time:number)=>first===last?(left+right)/2:left+(time-first)/(last-first)*(right-left);
 const nodes=points.filter(point=>point.value!==null).map(point=>({...point,x:x(point.time),y:y(point.value!)}));
 // Stagger nearby labels above/below their points while keeping them inside the plot.
 const labelsPlaced:Array<{x:number;y:number}>=[];
 const labeledNodes=nodes.map(node=>{
  const candidates=[node.y-10,node.y+20,node.y-28,node.y+38].filter(value=>value>=34&&value<=bottom-2);
  const labelY=candidates.find(value=>!labelsPlaced.some(label=>Math.abs(label.x-node.x)<70&&Math.abs(label.y-value)<18))??candidates[0]??node.y-10;
  labelsPlaced.push({x:node.x,y:labelY});
  return {...node,labelY};
 });
 const paths:string[][]=[[]];for(const point of points){if(point.value===null){paths.push([]);continue;}paths[paths.length-1].push(`${x(point.time)},${y(point.value)}`);}
 const sameDay=new Date(first).toDateString()===new Date(last).toDateString();
 const dateLabel=(time:number)=>{const date=new Date(time),pad=(value:number)=>String(value).padStart(2,'0');return sameDay&&first!==last?`${pad(date.getHours())}:${pad(date.getMinutes())}${last-first<60000?':'+pad(date.getSeconds()):''}`:`${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}`;};
 const count=first===last?1:3;
 const dates=Array.from({length:count},(_,index)=>{const time=count===1?first:first+(last-first)*index/(count-1);return {time,x:x(time),label:dateLabel(time),anchor:count===1?'middle':index===0?'start':index===count-1?'end':'middle'};});
 // Short histories may span less than a day: omit an interpolated duplicate calendar label.
 const labels=new Set<string>(),dateTicks=dates.filter(tick=>{if(labels.has(tick.label))return false;labels.add(tick.label);return true;});
 const hasTrend=points.some((point,index)=>index>0&&point.value!==null&&points[index-1].value!==null&&point.time!==points[index-1].time);
 return {hasTrend,left,right,top,bottom,ticks,dateTicks,nodes:labeledNodes,segments:paths.filter(path=>path.length>1).map(path=>path.join(' ')),sameDayCaption:sameDay&&first!==last?calendarLabel(first):null};
}

export function canFormExportTrend(points:ExportChartPoint[]){return buildExportChart(points)?.hasTrend===true;}
