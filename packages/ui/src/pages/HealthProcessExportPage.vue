<script setup lang="ts">
import {computed,ref,watch,onBeforeUnmount} from 'vue';
import {RouterLink,useRoute} from 'vue-router';
import {useAppContext} from '../composables/useAppContext';
import {request} from '../utils/api';
import {healthRecordPath} from '../utils/health-record-navigation';
import SubPageHeader from '../components/SubPageHeader.vue';
import DateTimePicker from '../components/DateTimePicker.vue';
import {Printer,Stethoscope,Users,RefreshCw,ChevronDown} from '@lucide/vue';
import ProcessExportVisitSummary from '../components/ProcessExportVisitSummary.vue';
import ProcessExportChart from '../components/ProcessExportChart.vue';
import RecordLoading from '../components/RecordLoading.vue';
import type {ProcessExport} from '../../../shared/health-process-export';
import {canFormExportTrend} from '../utils/process-export-chart';
import {processExportMemberFields} from '../utils/process-export-summary';
import {isProcessExportConclusion} from '../../../shared/process-export-conclusions';
import {formatProcessPrintDate} from '../utils/process-export-date';
import {prepareProcessPrintDocument} from '../utils/process-export-print';
const app=useAppContext(),route=useRoute();
const data=ref<ProcessExport|null>(null),mode=ref('doctor'),from=ref(''),to=ref(''),excluded=ref<string[]>([]),loading=ref(false),error=ref(''),applied=ref('');
const visitEditing=ref(false);
let sequence=0,alive=true;
const signature=computed(()=>JSON.stringify([from.value,to.value,[...excluded.value].sort()]));
const current=computed(()=>signature.value===applied.value?data.value:null);
const trendSeries=computed(()=>(current.value?.trends||[]).filter(series=>canFormExportTrend(series.points)));
function seriesContext(ids:string[]){const selected=new Set(ids);return [...new Set((current.value?.results||[]).filter(result=>selected.has(result.id)).map(result=>result.context).filter(Boolean))].join('；');}
const chartResultIds=computed(()=>new Set(trendSeries.value.flatMap(series=>series.points.filter(point=>point.value!==null&&Number.isFinite(point.value)&&Number.isFinite(Date.parse(point.date))).map(point=>point.id))));
const groups=computed(()=>{const map=new Map<string,ProcessExport['results']>();for(const result of current.value?.results||[]){if(chartResultIds.value.has(result.id))continue;if(!map.has(result.group))map.set(result.group,[]);map.get(result.group)!.push(result);}return [...map].map(([name,results])=>({name,results}));});
const documentElement=ref<HTMLElement|null>(null),printing=ref(false),printError=ref('');
const sourceDirectory=computed(()=>{
 const entries=new Map<string,{key:string;title:string;date:string|null}>();
 for(const result of current.value?.results||[])entries.set('report:'+result.reportId,{key:'report:'+result.reportId,title:result.reportTitle,date:null});
 for(const report of current.value?.reports||[])entries.set('report:'+report.id,{key:'report:'+report.id,title:report.title,date:report.date});
 for(const record of current.value?.records||[]){const key=['report','medication_document'].includes(record.ref.kind)?'report:'+record.ref.id:'record:'+record.ref.kind+':'+record.ref.id;if(!entries.has(key))entries.set(key,{key,title:record.title,date:record.date});}
 return [...entries.values()].map((entry,index)=>({...entry,number:index+1,anchor:'source-'+(index+1)}));
});
const sourceReference=(key:string)=>sourceDirectory.value.find(entry=>entry.key===key);
async function printDocument(){
 if(!current.value||loading.value||printing.value||visitEditing.value||!documentElement.value)return;
 const snapshot=current.value,token=sequence;
 printError.value='';
 const output=window.open('','_blank');
 if(!output){printError.value='打印窗口未能打开，请允许此站点打开弹出窗口后重试。';return;}
 printing.value=true;
 try{
 prepareProcessPrintDocument(documentElement.value,output.document,{title:snapshot.title,generatedAt:snapshot.generatedAt,memberName:snapshot.member?.displayName});
 await output.document.fonts?.ready;
 if(!alive||token!==sequence||current.value!==snapshot){output.close();return;}
 output.addEventListener('afterprint',()=>output.close(),{once:true});
 output.focus();output.print();
 }catch{output.close();if(alive)printError.value='打印准备失败，请重试。';}
 finally{if(alive)printing.value=false;}
}
const detailGroups=computed(()=>[
 {key:'symptom',title:'症状与体温记录'}, {key:'medication',title:'用药方案与实际用药'}, {key:'vaccination',title:'接种记录'}, {key:'measurement',title:'日常测量记录'}
].map(group=>({...group,items:(current.value?.details||[]).filter(detail=>detail.category===group.key)})).filter(group=>group.items.length));
const detailSourceKey=(ref:NonNullable<ProcessExport['details']>[number]['ref'])=>['report','medication_document'].includes(ref.kind)?'report:'+ref.id:'record:'+ref.kind+':'+ref.id;
function matrices(results:ProcessExport['results']){
 const columns=[...new Map(results.map(result=>[JSON.stringify([result.reportId,result.date]),{key:JSON.stringify([result.reportId,result.date]),reportId:result.reportId,title:result.reportTitle,date:result.date}])).values()];
 const rows=[...new Map(results.map(result=>[result.identity||JSON.stringify([result.name,result.unit,result.context]),result])).values()];
 const tables=[];for(let offset=0;offset<columns.length;offset+=4)tables.push({columns:columns.slice(offset,offset+4),rows});return tables;
}
function cell(results:ProcessExport['results'],row:ProcessExport['results'][number],key:string){return results.filter(result=>(result.identity||JSON.stringify([result.name,result.unit,result.context]))===(row.identity||JSON.stringify([row.name,row.unit,row.context]))&&JSON.stringify([result.reportId,result.date])===key);}
const sourcePath=(id:string)=>healthRecordPath('report',id);
async function load(){
 if(visitEditing.value)return;
 const token=++sequence,memberId=app.selectedMemberId.value,id=String(route.params.id),scope=signature.value;loading.value=true;error.value='';
 try{const query=new URLSearchParams({excluded:JSON.stringify(excluded.value)});if(from.value)query.set('from',from.value);if(to.value)query.set('to',to.value);
 const result=await request<ProcessExport>(`health-processes/${encodeURIComponent(id)}/export?${query}`);
 if(!alive||token!==sequence||scope!==signature.value||memberId!==app.selectedMemberId.value)return;
 if(result.memberId!==memberId||result.processId!==id)throw Error('资料所属健程已变化，请返回重新选择');
 data.value=result;applied.value=scope;
 }catch(e){if(alive&&token===sequence){data.value=null;error.value=(e as Error).message;}}
 finally{if(alive&&token===sequence)loading.value=false;}
}
watch(()=>[route.params.id,app.selectedMemberId.value,app.dataVersion.value],(value,previous)=>{if(previous&&value[0]===previous[0]&&value[1]===previous[1]){if(!visitEditing.value)void load();return;}visitEditing.value=false;sequence++;data.value=null;excluded.value=[];from.value='';to.value='';void load();},{immediate:true});
onBeforeUnmount(()=>{alive=false;sequence++;});
</script>
<template>
<section class="plain-page process-export-page">
 <SubPageHeader title="就诊资料" :back-to="'/health-processes/'+encodeURIComponent(String(route.params.id))" back-label="返回健程"><template #title-suffix><span class="export-beta-badge" title="功能仍在完善，提供给医生前请核对关键内容">Beta 版</span></template><button type="button" class="soft-action-button export-print-button" :disabled="!current||loading||printing||visitEditing" @click="printDocument"><Printer :size="16" aria-hidden="true"/>{{printing?'正在准备…':'打印／保存 PDF'}}</button></SubPageHeader>
 <section class="settings-band export-options">
  <div class="export-mode" role="group" aria-label="输出版本"><button class="soft-action-button" :disabled="visitEditing" :aria-pressed="mode==='doctor'" @click="mode='doctor'"><Stethoscope :size="16" aria-hidden="true"/>医生版</button><button class="soft-action-button" :disabled="visitEditing" :aria-pressed="mode==='family'" @click="mode='family'"><Users :size="16" aria-hidden="true"/>家庭版</button></div>
  <div class="export-dates"><label>开始日期<DateTimePicker class="compact-filter" :disabled="visitEditing" :model-value="from" :show-time="false" aria-label="开始日期" @update:model-value="from=$event||''"/></label><label>结束日期<DateTimePicker class="compact-filter" :disabled="visitEditing" :model-value="to" :show-time="false" aria-label="结束日期" @update:model-value="to=$event||''"/></label><button class="soft-action-button" :disabled="visitEditing||loading||Boolean(from&&to&&from>to)" @click="load"><RefreshCw :size="14" :class="{'spin-icon':loading}" aria-hidden="true"/>{{loading?'正在生成…':'更新预览'}}</button></div>
  <details v-if="data"><summary><span>资料范围 <small>报告、指标视图与过程记录</small></span><ChevronDown :size="16" aria-hidden="true"/></summary><label v-for="source in data.sources" :key="source.key" class="export-source"><input type="checkbox" :disabled="visitEditing" :checked="!excluded.includes(source.key)" @change="excluded=excluded.includes(source.key)?excluded.filter(key=>key!==source.key):[...excluded,source.key]"/>{{source.kind==='view'?'指标视图':source.kind==='record'?'过程记录':'报告'}} · {{source.title}}</label></details>
  <p class="muted">同一数据点自动去重，时间待确认的结果保留。筛选仅影响本次预览。</p>
 </section>
 <p v-if="printError" class="inline-panel-error" role="alert">{{printError}}</p>
 <p class="export-print-hint">打印时选择“另存为 PDF”，边距保持“默认”；选择“无”会导致内容贴边、页眉页码缺失。</p>
 <RecordLoading v-if="loading" label="正在汇总健程资料…"/>
 <p v-if="error" role="alert" class="inline-panel-error">{{error}} <button class="soft-action-button" @click="load">重试</button></p>
 <p v-if="data&&!current" role="status">资料范围已调整，请更新预览。</p>
 <article ref="documentElement" v-if="current&&!loading" class="export-document">
  <header class="export-document-header"><h2>{{current.title}} · {{mode==='doctor'?'就诊资料':'家庭趋势'}}</h2><dl v-if="current.member" class="export-member-info"><div v-for="field in processExportMemberFields(current.member,current.generatedAt)" :key="field.label"><dt>{{field.label}}</dt><dd><time v-if="field.label==='开始时间'||field.label.endsWith('日期')" :datetime="field.value">{{formatProcessPrintDate(field.value)}}</time><template v-else>{{field.value}}</template></dd></div></dl><p v-else class="muted">成员信息尚未加载，请更新预览。</p><p><time v-if="from" :datetime="from">{{formatProcessPrintDate(from)}}</time><span v-else>不限开始日期</span> ～ <time v-if="to" :datetime="to">{{formatProcessPrintDate(to)}}</time><span v-else>不限结束日期</span> · {{current.results.length}} 条指标结果 · {{(current.details||[]).reduce((sum,detail)=>sum+detail.entries.length,0)}} 条过程明细</p><p class="muted">生成于 <time :datetime="current.generatedAt">{{formatProcessPrintDate(current.generatedAt)}}</time>；内容为本次生成快照，修改原记录后请重新生成。</p></header>
  <ProcessExportVisitSummary v-if="mode==='doctor'" :data="current" :range="(from||'不限开始日期')+' ～ '+(to||'不限结束日期')" @editing="visitEditing=$event" @updated="app.notifyDataChanged()"/>

  <aside v-if="current.warnings.length" class="export-notice"><p v-for="warning in current.warnings" :key="warning">{{warning}}</p></aside>
  <section class="export-charts"><h3>指标趋势</h3><p v-if="!trendSeries.length">暂无可形成趋势的多次数值记录，相关结果见下方表格。</p><section v-for="series in trendSeries" :key="series.key" class="export-chart"><h4>{{series.name}} <small>{{series.unit}}</small></h4><p v-if="seriesContext(series.points.map(point=>point.id))" class="export-chart-context">{{seriesContext(series.points.map(point=>point.id))}}</p><ProcessExportChart :points="series.points" :name="series.name" :unit="series.unit"/><div class="export-chart-sources"><RouterLink v-for="reportId in [...new Set(series.points.map(point=>point.reportId))]" :key="reportId" :data-source="sourceReference('report:'+reportId)?.anchor" :to="sourcePath(reportId)" :title="sourceReference('report:'+reportId)?.title">[{{sourceReference('report:'+reportId)?.number}}]</RouterLink></div></section></section>
  <section v-for="group in detailGroups" :key="group.key" class="export-detail-section"><h3>{{group.title}}</h3>
   <section v-for="detail in group.items" :key="detail.key" class="export-detail"><h4><RouterLink :data-source="sourceReference(detailSourceKey(detail.ref))?.anchor" :to="healthRecordPath(detail.ref.kind,detail.ref.id)">[{{sourceReference(detailSourceKey(detail.ref))?.number}}] {{detail.title}}</RouterLink></h4>
    <dl v-if="detail.fields.length" class="export-detail-fields"><div v-for="(field,index) in detail.fields" :key="index"><dt>{{field.label}}</dt><dd><time v-if="field.label==='开始时间'||field.label.endsWith('日期')" :datetime="field.value">{{formatProcessPrintDate(field.value)}}</time><template v-else>{{field.value}}</template></dd></div></dl>
    <div v-if="canFormExportTrend(detail.temperature)" class="export-chart"><h4>体温变化 · ℃</h4><ProcessExportChart :points="detail.temperature" name="体温变化" unit="℃"/></div>
    <div v-if="detail.entries.length" class="export-table-scroll"><table class="export-event-table"><thead><tr><th>实际记录时间</th><th>记录类型</th><th>记录内容</th></tr></thead><tbody><tr v-for="entry in detail.entries" :key="entry.id"><td><time v-if="entry.date" :datetime="entry.date">{{formatProcessPrintDate(entry.date)}}</time><span v-else>时间待确认</span></td><td>{{entry.title}}</td><td><p v-for="(field,index) in entry.fields" :key="index"><span class="export-field-label">{{field.label}}：</span><time v-if="field.label.endsWith('时间')||field.label.endsWith('日期')" :datetime="field.value">{{formatProcessPrintDate(field.value)}}</time><template v-else>{{field.value}}</template></p><span v-if="!entry.fields.length">未填写详细内容</span></td></tr></tbody></table></div>
    <p v-else class="muted">所选日期范围没有后续记录；以上为原记录的起始信息。</p>
   </section>
  </section>
  <section v-if="groups.length" class="export-other-results"><h3>其他指标结果</h3><p class="muted">单次、定性、限值及暂不能形成趋势的结果集中列于下表。</p><section v-for="group in groups" :key="group.name"><h4>{{group.name}}</h4><div v-for="(matrix,index) in matrices(group.results)" :key="index" class="export-table-scroll"><table><thead><tr><th>指标／单位</th><th v-for="column in matrix.columns" :key="column.key"><time v-if="column.date" :datetime="column.date">{{formatProcessPrintDate(column.date)}}</time><span v-else>时间待确认</span><br/><RouterLink :data-source="sourceReference('report:'+column.reportId)?.anchor" :to="sourcePath(column.reportId)">[{{sourceReference('report:'+column.reportId)?.number}}] {{column.title}}</RouterLink></th></tr></thead><tbody><tr v-for="(row,rowIndex) in matrix.rows" :key="rowIndex"><th>{{row.name}} <small>{{row.unit}}</small><p>{{row.context}}</p></th><td v-for="column in matrix.columns" :key="column.key"><p v-for="result in cell(group.results,row,column.key)" :key="result.id">{{result.result}} <small v-if="result.review!=='confirmed'">{{result.review==='excluded'?'未纳入趋势':'待核对'}}</small></p><span v-if="!cell(group.results,row,column.key).length">—</span></td></tr></tbody></table></div></section></section>
  <section><h3>检查结论</h3><p v-if="!current.reports.length">当前范围没有整份关联报告；指标视图仅包含所选结果。</p><section v-for="report in current.reports" :key="report.id" class="export-report"><h4><RouterLink :data-source="sourceReference('report:'+report.id)?.anchor" :to="sourcePath(report.id)">[{{sourceReference('report:'+report.id)?.number}}] {{report.title}}</RouterLink> · <time v-if="report.date" :datetime="report.date">{{formatProcessPrintDate(report.date)}}</time><span v-else>时间待确认</span></h4><p v-if="!report.sections.some(section=>isProcessExportConclusion(section.title))" class="muted">未提取到明确检查结论，请查看原报告。</p><section v-for="(section,index) in report.sections" :key="index"><strong>{{section.title}}</strong><p class="export-narrative">{{section.text}}</p></section></section></section>
  <section class="export-records"><h3>相关过程记录</h3><p v-if="!current.records.length">暂无相关记录。</p><ul><li v-for="record in current.records" :key="record.ref.kind+record.ref.id"><RouterLink :data-source="sourceReference(['report','medication_document'].includes(record.ref.kind)?'report:'+record.ref.id:'record:'+record.ref.kind+':'+record.ref.id)?.anchor" :to="healthRecordPath(record.ref.kind,record.ref.id)">[{{sourceReference(['report','medication_document'].includes(record.ref.kind)?'report:'+record.ref.id:'record:'+record.ref.kind+':'+record.ref.id)?.number}}] <time v-if="record.date" :datetime="record.date">{{formatProcessPrintDate(record.date)}}</time><span v-else>时间待确认</span> · {{record.title}}</RouterLink><p>{{record.description}}</p></li></ul></section>
  <section class="export-source-directory"><h3>来源目录</h3><p v-if="!sourceDirectory.length">当前范围没有可用来源。</p><ol><li v-for="source in sourceDirectory" :id="source.anchor" :key="source.key"><strong>{{source.title}}</strong><span v-if="source.date"> · <time :datetime="source.date">{{formatProcessPrintDate(source.date)}}</time></span></li></ol><p class="muted">编号对应原始记录。指标视图带入的历史来源仅包含选中的结果，未自动纳入整份报告。</p></section>
 </article>
</section>
</template>
<style scoped>
.export-member-info{display:flex;flex-wrap:wrap;gap:8px 24px;margin:10px 0 12px;padding:10px 0;border-bottom:1px solid var(--line)}.export-member-info>div{display:flex;align-items:baseline;gap:8px;min-width:0}.export-member-info dt{font-size:12px;color:var(--muted);flex-shrink:0}.export-member-info dd{margin:0;font-size:14px;font-weight:600;color:var(--ink);overflow-wrap:anywhere}

.export-charts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;align-items:start}.export-charts>h3,.export-charts>p{grid-column:1/-1}.export-charts>.export-chart{margin:0;padding:5px}.export-chart-results summary{font-size:11px;color:var(--brand-strong);cursor:pointer;margin-top:3px}.export-chart-results[open] summary{margin-bottom:6px}.export-chart-context{font-size:11px;color:var(--muted);margin:2px 0}.export-charts .export-chart h4{font-size:12px;margin:0 0 3px}.export-charts .export-chart ul{margin-top:4px;gap:4px 10px;font-size:11px}
@container(max-width:600px){.export-charts{grid-template-columns:minmax(0,1fr)}}

.export-detail+.export-detail{margin-top:16px;padding-top:12px;border-top:1px solid var(--line)}.export-detail-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 16px;margin:8px 0}.export-detail-fields dt,.export-field-label{color:var(--muted);font-size:12px}.export-detail-fields dd{margin:0;white-space:pre-wrap}.export-event-table td p{white-space:pre-wrap}.export-event-table th:first-child{width:22%}.export-event-table th:nth-child(2){width:20%}.export-event-table th:last-child{width:58%}.export-event-table td{max-width:none}
@media(max-width:760px){.export-detail-fields{grid-template-columns:minmax(0,1fr)}}


.export-print-button{margin-left:auto;white-space:nowrap;flex-shrink:0}.export-print-hint{margin:0;color:var(--muted);font-size:12px}.export-source-directory ol{padding-left:24px;margin:0}.export-source-directory li{padding:4px 0;font-size:12px}
@media(max-width:760px){.process-export-page :deep(.subpage-header){flex-wrap:wrap}.export-print-button{min-height:34px;font-size:12px}}

.process-export-page{display:grid;gap:16px;min-width:0}.process-export-page :deep(.subpage-header){margin-bottom:0}.process-export-page :deep(.subpage-header h2){font-size:16px;line-height:24px}
.export-options{padding:16px;display:grid;grid-template-columns:auto minmax(0,1fr);gap:12px 20px;align-items:end;min-width:0}.export-mode{display:flex;align-self:center;gap:4px;background:var(--fill-2);border:1px solid var(--line);border-radius:999px;padding:3px;width:fit-content}.export-mode button{background:transparent;color:var(--muted);min-height:32px;white-space:nowrap;font-weight:500}.export-mode button[aria-pressed=true]{background:var(--brand-softer);color:var(--brand-strong)}
.export-dates{--export-control-height:38px;display:flex;gap:8px;align-items:flex-end;justify-content:flex-end;min-width:0}.export-dates label{display:grid;gap:5px;min-width:0;flex:0 1 180px;font-size:12px;color:var(--muted)}.export-dates :deep(.datetime-picker.compact-filter){min-width:0;height:var(--export-control-height);min-height:var(--export-control-height)}.export-dates>button{height:var(--export-control-height);min-height:var(--export-control-height);align-self:flex-end;display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;margin:0;padding:0 12px;line-height:20px;white-space:nowrap;flex-shrink:0}
.export-dates :deep(.datetime-picker.compact-filter .datetime-picker-field),.export-dates :deep(.datetime-picker.compact-filter input),.export-dates :deep(.datetime-picker.compact-filter .datetime-picker-trigger){height:var(--export-control-height);min-height:var(--export-control-height);box-sizing:border-box}.export-options>details,.export-options>p{grid-column:1/-1}.export-options>p{margin:0;font-size:12px;line-height:1.6}.export-options details{min-width:0;border-top:1px solid var(--line);padding-top:10px}.export-options summary{display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;list-style:none;font-size:12px;min-height:30px}.export-options summary::-webkit-details-marker{display:none}.export-options summary small{font-size:12px;color:var(--muted);margin-left:6px}.export-options details[open] summary>svg{transform:rotate(180deg)}.export-source{display:flex;align-items:flex-start;gap:8px;padding:8px 0;font-size:12px;line-height:20px;overflow-wrap:anywhere}.export-source input{flex-shrink:0;margin-top:3px;accent-color:var(--brand)}
.export-document{container-type:inline-size;display:grid;gap:0;padding:14px;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius-l);box-shadow:var(--shadow-s);min-width:0;font-size:14px;line-height:1.65;overflow-wrap:anywhere}.export-document>header,.export-document>section,.export-document>aside{min-width:0}.export-document>section{padding-top:14px;margin-top:14px;border-top:1px solid var(--line)}.export-document-header h2{font-size:18px;line-height:1.45;font-weight:600;margin:0 0 3px}.export-document-header p{margin:4px 0;color:var(--muted);font-size:12px}.export-document h3{font-size:16px;line-height:22px;font-weight:600;margin:0 0 12px}.export-document h3 small{font-size:12px;color:var(--muted);font-weight:400;margin-left:6px}.export-document h4{margin:14px 0 8px;font-size:12px;font-weight:600}.export-document p{margin:6px 0}.export-document a{color:var(--brand-strong);text-decoration:none}.export-document a:hover{text-decoration:underline}.export-background{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 20px;margin:0}.export-background dt{font-size:12px;color:var(--muted);margin-bottom:3px}.export-background dd{margin:0;white-space:pre-wrap}.export-summary small{display:block;color:var(--muted);font-size:12px}
.export-table-scroll{overflow-x:auto;max-width:100%;border:1px solid var(--line);border-radius:var(--radius-s);margin-top:8px;overscroll-behavior-x:contain}table{border-collapse:separate;border-spacing:0;width:100%;font-size:12px;line-height:1.5}th,td{padding:10px 12px;text-align:left;border-bottom:1px solid var(--line);border-right:1px solid var(--line);vertical-align:top;min-width:120px;max-width:240px;overflow-wrap:anywhere}thead th{background:var(--fill-2);font-size:12px;font-weight:500}tbody th{font-weight:500;background:var(--surface);position:sticky;left:0;z-index:1;min-width:140px}tbody th p,td small{color:var(--muted);font-size:11px;font-weight:400}td small{display:block}th:last-child,td:last-child{border-right:0}tbody tr:last-child>*{border-bottom:0}.export-notice{margin-top:16px;padding:10px 12px;border:1px solid var(--line);background:var(--fill-2);border-radius:var(--radius-s);color:var(--muted);font-size:12px}.export-notice p{margin:2px 0}.export-narrative{white-space:pre-wrap;overflow-wrap:anywhere}.export-report+.export-report{margin-top:16px;padding-top:12px;border-top:1px solid var(--line)}.export-report strong{font-size:12px;color:var(--muted);font-weight:500}.export-records ul{list-style:none;padding:0;margin:0}.export-records li+li{border-top:1px solid var(--line);margin-top:10px;padding-top:10px}.export-records li p{color:var(--muted);white-space:pre-wrap}
.export-chart{border:1px solid var(--line);border-radius:var(--radius-s);padding:12px;margin-top:12px;min-width:0}.export-chart h4{margin:0 0 8px}.export-chart svg{display:block;width:100%;max-height:180px;color:var(--brand-strong)}.export-chart ul{display:flex;gap:6px 16px;flex-wrap:wrap;list-style:none;padding:0;margin:8px 0 0}.export-chart li{font-size:12px}
@media(max-width:1000px){.export-options{grid-template-columns:minmax(0,1fr)}.export-dates{justify-content:flex-start}.export-dates label{flex:1}}
@media(max-width:760px),(pointer:coarse){.process-export-page{gap:12px}.export-options,.export-document{padding:12px}.export-dates{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}.export-dates>button{grid-column:1/-1;justify-self:end}.export-background{grid-template-columns:minmax(0,1fr);gap:10px}.export-document-header h2{font-size:16px}.export-document>section{padding-top:16px;margin-top:16px}th,td{padding:8px 10px;min-width:112px}tbody th{min-width:112px}}
</style>

<style scoped>
.export-chart-sources{display:flex;flex-wrap:wrap;gap:2px 8px;font-size:11px;line-height:16px;margin-top:2px}
</style>

<style scoped>
.process-export-page :deep(.subpage-header h2){display:flex;align-items:center;gap:8px;flex-wrap:wrap}.export-beta-badge{display:inline-flex;align-items:center;flex-shrink:0;padding:1px 6px;border:1px solid var(--line);border-radius:var(--radius-s);background:var(--fill-2);color:var(--muted);font-size:11px;font-weight:500;line-height:18px;white-space:nowrap}
</style>
