<script setup lang="ts">
import {ref,watch,onBeforeUnmount,computed} from 'vue';
import HealthRecordPicker from './HealthRecordPicker.vue';
import {request} from '../utils/api';
import {useScrollLock} from '../composables/useScrollLock';
import {useUnsavedRecord} from '../composables/useUnsavedRecord';
import type {ReportDetail} from '../types/api';
import type {HealthRecordRef} from '../../../shared/health-record-associations';
export type PickedIndicatorResult={reportId?:string;reportTitle?:string|null;recordedAt?:string|null;date?:string|null;id:string;reportVersion:number;name:string;result:string;unit:string|null};
const props=defineProps<{memberId:string;existingIds:string[];initialReportId?:string}>();
const emit=defineEmits<{close:[];confirm:[results:PickedIndicatorResult[]]}>();
const reports=ref<HealthRecordRef[]>(props.initialReportId?[{kind:'report',id:props.initialReportId}]:[]);
const candidates=ref<ReportDetail[]>([]),chosen=ref<Record<string,PickedIndicatorResult>>({});
const loading=ref(false),error=ref('');let sequence=0;
useScrollLock(ref(true));
const leave=useUnsavedRecord(()=>JSON.stringify([reports.value,chosen.value]),loading);
const count=computed(()=>Object.keys(chosen.value).length);
onBeforeUnmount(()=>sequence++);
watch(reports,async refs=>{
 const token=++sequence;loading.value=true;error.value='';candidates.value=[];
 try{
 const result=await Promise.all(refs.map(ref=>request<ReportDetail>('reports/'+encodeURIComponent(ref.id)+'?includeDuplicateCandidates=false')));
 if(token!==sequence)return;
 if(result.some(report=>report.memberId!==props.memberId))throw Error('报告所属成员已变化');
 candidates.value=result;
 }catch(e){if(token===sequence)error.value=(e as Error).message;}
 finally{if(token===sequence)loading.value=false;}
},{deep:true,immediate:true});
function choose(reportId:string,item:ReportDetail['observations'][number],version:number,checked:boolean){
 const next={...chosen.value};if(checked)next[item.id]={reportId,reportTitle:candidates.value.find(report=>report.id===reportId)?.title,id:item.id,reportVersion:version,name:item.itemName,result:item.resultText,unit:item.unit};else delete next[item.id];chosen.value=next;
}
async function close(){if(await leave.confirmLeave())emit('close');}
function confirm(){if(loading.value||!count.value||count.value+props.existingIds.length>500)return;leave.reset();emit('confirm',Object.values(chosen.value));}
</script>
<template>
<Teleport to="body"><div class="modal-backdrop result-picker-backdrop" @click.self="close"><section class="modal-panel record-sheet result-picker-dialog" role="dialog" aria-modal="true" aria-label="添加指标">
<header><h3>添加指标</h3><button class="plain-icon-button" type="button" aria-label="关闭添加指标" @click="close">×</button></header>
<div class="result-picker-body">
 <HealthRecordPicker v-model="reports" :member-id="memberId" report-only :disabled="loading" :max-selections="20"/>
 <p v-if="loading" class="muted" role="status">正在读取报告指标…</p>
 <p v-if="error" class="inline-panel-error" role="alert">{{error}}</p>
 <fieldset v-for="report in candidates" :key="report.id"><legend>{{report.title}}</legend><label v-for="item in report.observations" :key="item.id"><input type="checkbox" :checked="existingIds.includes(item.id)||Boolean(chosen[item.id])" :disabled="existingIds.includes(item.id)" @change="choose(report.id,item,report.sourceVersion,($event.target as HTMLInputElement).checked)"/><span>{{item.itemName}} · {{item.resultText}} {{item.unit}}<small v-if="existingIds.includes(item.id)">已在视图中</small></span></label></fieldset>
</div>
<footer><span class="muted">已选 {{count}} 项</span><button class="soft-action-button" type="button" @click="close">取消</button><button class="primary-button" type="button" :disabled="loading||!count||count+existingIds.length>500" @click="confirm">添加到编辑中</button></footer>
</section></div></Teleport>
</template>
<style scoped>
.result-picker-backdrop{z-index:150}.result-picker-dialog{width:min(720px,100%);max-height:88vh;max-height:88dvh;display:flex;flex-direction:column;overflow:hidden}.result-picker-dialog>header{display:flex;align-items:center;justify-content:space-between}.result-picker-body{display:grid;gap:12px;min-height:0;overflow:auto;padding:12px}fieldset{min-width:0;border:1px solid var(--line);border-radius:var(--radius-s);display:grid;gap:8px}label{display:flex;align-items:flex-start;gap:8px;font-size:14px}span{overflow-wrap:anywhere}small{display:block;color:var(--muted)}footer{display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:12px;border-top:1px solid var(--line)}footer>span{margin-right:auto}footer>button{height:36px;min-height:36px;padding:0 14px;font-size:14px}
</style>
