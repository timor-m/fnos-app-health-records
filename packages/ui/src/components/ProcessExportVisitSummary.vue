<script setup lang="ts">
import {formatProcessPrintDate} from '../utils/process-export-date';
import {computed,ref,watch,onBeforeUnmount,nextTick} from 'vue';
import {RouterLink,useRoute} from 'vue-router';
import {Copy,Pencil} from '@lucide/vue';
import type {ProcessExport} from '../../../shared/health-process-export';
import {useAppContext} from '../composables/useAppContext';
import {useUnsavedRecord} from '../composables/useUnsavedRecord';
import {copyTextToClipboard} from '../utils/clipboard';
import {processExportSummarySections,processExportSummaryText} from '../utils/process-export-summary';
import {createSubmissionKey} from '../utils/submission-key';
import {request} from '../utils/api';
const props=defineProps<{data:ProcessExport;range:string}>(),emit=defineEmits<{updated:[];editing:[value:boolean]}>();
const app=useAppContext(),route=useRoute();
const editing=ref(false),busy=ref(false),draft=ref(''),error=ref(''),copyStatus=ref(''),copying=ref(false),input=ref<HTMLTextAreaElement|null>(null),editButton=ref<HTMLButtonElement|null>(null);
const visible=computed(()=>props.data.memberId===app.selectedMemberId.value);
const allowed=computed(()=>visible.value&&app.selectedMember?.value?.permission==='manager');
const sections=computed(()=>processExportSummarySections(props.data,formatProcessPrintDate));
const leave=useUnsavedRecord(()=>draft.value,busy,()=>editing.value),key=createSubmissionKey();
let active=true,generation=0,version='';
watch(editing,value=>emit('editing',value),{flush:'sync'});
watch(()=>[props.data.memberId,props.data.processId,app.selectedMemberId.value],()=>{generation++;editing.value=false;busy.value=false;copyStatus.value='';copying.value=false;error.value='';draft.value='';key.reset();leave.reset();});
watch(allowed,value=>{if(!value){generation++;editing.value=false;busy.value=false;leave.reset();}});
onBeforeUnmount(()=>{active=false;generation++;emit('editing',false);});
async function edit(){if(!allowed.value)return;draft.value=props.data.context.concern;version=props.data.context.version;editing.value=true;error.value='';leave.reset();await nextTick();input.value?.focus();}
async function cancel(){if(await leave.confirmLeave()){editing.value=false;leave.reset();await nextTick();editButton.value?.focus();}}
async function save(){
 if(!allowed.value||busy.value)return;const token=generation,snapshot=props.data;busy.value=true;error.value='';
 const body={memberId:snapshot.memberId,version,concern:draft.value};
 try{await request(`health-processes/${encodeURIComponent(snapshot.processId)}/doctor-context`,{method:'PATCH',body:JSON.stringify({...body,requestKey:key.forRequest('visit-concern',body)})});
 if(!active||token!==generation||!allowed.value)return;
 editing.value=false;leave.reset();emit('updated');
 }catch(cause){if(active&&token===generation)error.value=(cause as Error).message;}
 finally{if(active&&token===generation)busy.value=false;}
}
async function copy(){if(!visible.value||copying.value||editing.value)return;const snapshot=props.data,token=generation,text=processExportSummaryText(snapshot,props.range);copying.value=true;copyStatus.value='';try{const success=await copyTextToClipboard(text);if(active&&token===generation&&props.data===snapshot)copyStatus.value=success?'摘要已复制':'复制失败，请重试';}catch{if(active&&token===generation)copyStatus.value='复制失败，请重试';}finally{if(active&&token===generation)copying.value=false;}}
</script>
<template>
<section v-if="visible" class="export-visit-summary">
 <div class="visit-summary-heading"><h3>就诊摘要</h3><div class="visit-summary-actions"><button type="button" class="soft-action-button" :disabled="editing||copying" @click="copy"><Copy :size="14" aria-hidden="true"/>{{copying?'正在复制…':'复制摘要'}}</button><button v-if="allowed&&!editing" ref="editButton" type="button" class="soft-action-button visit-context-edit" @click="edit"><Pencil :size="14" aria-hidden="true"/>编辑诉求</button></div></div>
 <p v-if="copyStatus" role="status" class="visit-summary-status">{{copyStatus}}</p>
 <form v-if="editing" @submit.prevent="save" class="visit-concern-form"><label>本次诉求<textarea ref="input" v-model="draft" maxlength="2000" rows="3" :disabled="busy"/></label><p v-if="error" role="alert" class="inline-panel-error">{{error}}</p><footer><button type="button" class="soft-action-button" :disabled="busy" @click="cancel">取消</button><button type="submit" class="primary-button" :disabled="busy">{{busy?'正在保存…':'保存'}}</button></footer></form>
 <template v-else><dl class="export-background"><div><dt>本次诉求</dt><dd>{{data.context.concern||'未填写'}}</dd></div><div><dt>过敏及不良反应</dt><dd>{{data.context.allergies||'未填写'}}</dd></div><div><dt>重要病史</dt><dd>{{data.context.history||'未填写'}}</dd></div><div><dt>长期用药（自述）</dt><dd>{{data.context.medications||'未填写'}}</dd></div></dl><dl class="visit-summary-sections"><div v-for="section in sections" :key="section.title" class="visit-summary-item"><dt>{{section.title}}</dt><dd>{{section.content}}</dd></div></dl><p class="visit-summary-note">摘要为所选资料的简要汇总，完整记录与来源见下方。</p><RouterLink v-if="allowed" class="visit-background-edit" :to="{path:'/me/members',query:{editMember:data.memberId,returnTo:route.fullPath}}">编辑健康背景</RouterLink></template>
</section>
</template>
<style scoped>
.visit-summary-sections{margin:14px 0 0}.visit-summary-item{padding:10px 0}.visit-summary-item+.visit-summary-item{border-top:1px solid var(--line)}.visit-summary-item dt{font-size:13px;font-weight:600;line-height:20px;color:var(--ink);margin-bottom:4px}.visit-summary-item dd{font-size:13px;font-weight:400;line-height:1.7;color:var(--ink-2);margin:0;white-space:pre-wrap;overflow-wrap:anywhere}.export-background>div:first-child{grid-column:1/-1}.export-background dt{font-weight:600}.export-background dd{font-size:13px;line-height:1.65;color:var(--ink)}

.visit-summary-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}.visit-summary-heading h3{font-size:15px;margin:0}.visit-summary-actions{display:flex;gap:6px;flex-wrap:wrap}.visit-summary-actions button{min-height:30px}.export-background{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 20px;margin:12px 0}.export-background dt,.visit-summary-note,.visit-summary-status{font-size:12px;color:var(--muted)}.export-background dd{margin:3px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}.visit-summary-line{font-size:13px;line-height:1.7;margin:8px 0;white-space:pre-wrap;overflow-wrap:anywhere}.visit-background-edit{font-size:12px;color:var(--brand-strong)}.visit-concern-form{display:grid;gap:10px;margin-top:12px}.visit-concern-form label{display:grid;gap:6px;font-size:12px;color:var(--muted)}.visit-concern-form textarea{width:100%;box-sizing:border-box;padding:8px 10px;resize:vertical;border:1px solid var(--line-strong);border-radius:var(--radius-s);background:var(--surface);color:var(--ink);font:inherit;min-height:80px}.visit-concern-form footer{display:flex;justify-content:flex-end;gap:8px}.visit-concern-form footer button{height:34px;min-height:34px;min-width:72px;padding:0 12px;font-size:13px;display:inline-flex;align-items:center;justify-content:center}
@media(max-width:760px){.export-background{grid-template-columns:minmax(0,1fr);gap:8px}}
</style>
