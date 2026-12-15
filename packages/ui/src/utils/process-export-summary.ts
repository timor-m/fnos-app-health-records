import {isProcessExportConclusion} from '../../../shared/process-export-conclusions';
import type {ProcessExport} from '../../../shared/health-process-export';
export function generatedAge(birth:string|null,generatedAt:string){
 const date=new Date(generatedAt);
 if(!birth||!/^\d{4}-\d{2}-\d{2}$/.test(birth)||!Number.isFinite(date.getTime()))return '未填写';
 const parsed=new Date(birth+'T00:00:00Z');
 if(!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==birth)return '未填写';
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
 if(birth>today)return '未填写';
 const [y,m,d]=birth.split('-').map(Number),[ty,tm,td]=today.split('-').map(Number);
 const months=(ty-y)*12+tm-m-(td<d?1:0);
 return months<1?'未满1个月':months<24?months+'个月':Math.floor(months/12)+'岁';
}
export function processExportMemberFields(member:ProcessExport['member']|undefined,generatedAt:string){
 if(!member)return [];
 const blood=member.bloodTypeAbo||member.bloodTypeRh?[(member.bloodTypeAbo?member.bloodTypeAbo+' 型':'ABO 未填写'),member.bloodTypeRh==='positive'?'Rh 阳性':member.bloodTypeRh==='negative'?'Rh 阴性':'Rh 未填写'].join(' · '):'未填写';
 return [{label:'成员',value:member.displayName||'未填写'},{label:'性别',value:member.sex==='male'?'男':member.sex==='female'?'女':member.sex==='unknown'?'未注明':'未填写'},{label:'出生日期',value:member.birthDate||'未填写'},{label:'年龄',value:generatedAge(member.birthDate,generatedAt)},{label:'血型',value:blood}];
}
const excerpt=(value:string,max=140)=>value.length>max?value.slice(0,max)+'…（节选）':value;
export function processExportSummaryLines(data:ProcessExport,formatDate:(value:string)=>string=value=>value){
 const lines:string[]=[];
 for(const [category,label] of [['symptom','症状与变化'],['medication','用药记录'],['vaccination','接种'],['measurement','日常测量']] as const){
 const details=(data.details||[]).filter(detail=>detail.category===category);if(!details.length)continue;
 const selected=details.slice(0,3);lines.push(label+'：'+selected.map(detail=>{
  const entries=[...detail.entries].sort((a,b)=>(a.date||'').localeCompare(b.date||'')||a.id.localeCompare(b.id));
  const plans=entries.filter(entry=>entry.title.startsWith('用药方案')),intakes=entries.filter(entry=>entry.title==='实际用药记录');
  const last=entries[entries.length-1],chosen=category==='medication'&&(plans.length||intakes.length)?[plans[plans.length-1],intakes[intakes.length-1]].filter(Boolean):last?[last]:[];
  const nature=detail.key.startsWith('prescription:')?'【处方方案，不代表实际使用】':'';
  const temperatures=detail.temperature.filter(point=>point.value!==null&&Number.isFinite(point.value));
  const temperatureText=temperatures.length?'；所选体温记录最高 '+Math.max(...temperatures.map(point=>point.value!))+' ℃':'';
  return detail.title+nature+(chosen.length?'（'+chosen.map(entry=>(entry.date?formatDate(entry.date):'时间待确认')+'，'+entry.title+'：'+excerpt(entry.fields.map(field=>field.label+' '+field.value).join('；'))).join('；')+'）':'（'+excerpt(detail.fields.map(field=>field.label+' '+field.value).join('；'))+'）')+temperatureText;
 }).join('；')+(details.length>selected.length?`；其余 ${details.length-selected.length} 项见明细`:''));
 }
 if(data.reports.length)lines.push('相关报告：'+data.reports.slice(0,3).map(report=>{const conclusion=report.sections.find(section=>isProcessExportConclusion(section.title));return report.title+(report.date?'（'+formatDate(report.date)+'）':'（时间待确认）')+(conclusion?'，'+conclusion.title+'：'+excerpt(conclusion.text,100):'');}).join('；')+(data.reports.length>3?`；其余 ${data.reports.length-3} 份见下方资料`:''));
 if(data.results.length)lines.push(`所选资料含 ${data.results.length} 条指标结果，具体数值与趋势见下方。`);
 if(!lines.length)lines.push('当前范围暂无可汇总的过程或检查记录。');
 return lines;
}
export function processExportSummaryText(data:ProcessExport,range:string){
 return [data.title,...(data.member?processExportMemberFields(data.member,data.generatedAt).map(field=>field.label+'：'+field.value):['成员信息：未加载，请更新预览']),'资料范围：'+range,'本次诉求：'+(data.context.concern||'未填写'),'过敏及不良反应：'+(data.context.allergies||'未填写'),'重要病史：'+(data.context.history||'未填写'),'长期用药（自述）：'+(data.context.medications||'未填写'),'',...processExportSummaryLines(data),'','摘要为所选资料的简要汇总，详细记录、指标及来源见就诊资料。'].join('\n');
}

/** Split only generated section prefixes; colons inside source text remain untouched. */
export function processExportSummarySections(data:ProcessExport,formatDate?:(value:string)=>string){
 const titles=['症状与变化','用药记录','接种','日常测量','相关报告'];
 return processExportSummaryLines(data,formatDate).map(line=>{
  const title=titles.find(value=>line.startsWith(value+'：'));
  return title?{title,content:line.slice(title.length+1)}:{title:data.results.length?'指标概况':'资料概况',content:line};
 });
}
