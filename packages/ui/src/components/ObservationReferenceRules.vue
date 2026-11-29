<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue';
import FormSelect from './FormSelect.vue';
import {request} from '../utils/api';
import {useUnsavedRecord} from '../composables/useUnsavedRecord';
import type {Observation} from '../types/api';
import {parseReferenceRules} from '../../../shared/reference-rule-parser';
import {referenceConditionLabel as conditionLabel,referenceValueLabel,referenceFactLabel,referenceFactValueLabel} from '../utils/reference-rule-labels';
import {referenceFactDefinitions} from '../../../shared/reference-rules';
const props=defineProps<{reportId:string;observationId:string;sourceVersion:number;assessment:NonNullable<Observation['referenceRules']>;referenceText:string|null;unit:string|null;canManage:boolean;busy?:boolean;reportedFlag?:Observation['reportedAbnormalFlag']}>();
const emit=defineEmits<{updated:[]}>();
const editing=ref(false),saving=ref(false),error=ref(''),ruleId=ref(''),custom=ref(false),text=ref('');
const facts=ref<Record<string,string>>({}),staleDraft=ref(false),originalText=ref('');
let baseline:{sourceVersion:number;revision:string|null;fingerprint:string}|null=null;
let active=true,sequence=0;
onBeforeUnmount(()=>{active=false;sequence++;});
const disabled=computed(()=>Boolean(saving.value||props.busy));
const leave=useUnsavedRecord(()=>editing.value?JSON.stringify([ruleId.value,custom.value,text.value,facts.value]):'',saving,()=>editing.value);
watch(()=>[props.reportId,props.observationId,props.canManage],()=>{
 sequence++;editing.value=false;saving.value=false;error.value='';baseline=null;staleDraft.value=false;leave.reset();
});
defineExpose({ confirmLeave: leave.confirmLeave });
watch([() => props.sourceVersion, () => props.assessment.fingerprint, () => props.assessment.revision], () => {
 if(editing.value){staleDraft.value=true;error.value='报告或参考规则已变化，已保留当前草稿，请重新读取规则后核对。';}
});
const choices=computed(()=>parseReferenceRules({text:custom.value?text.value:originalText.value,unit:props.unit,verified:true}));
const status=computed(()=>props.assessment.reviewStatus==='stale'?'原文或适用信息已变化，请重新确认':props.assessment.reviewStatus==='confirmed'?'本次参考范围已确认':({selected:'已匹配适用范围',missing_context:'适用信息不足，参考范围待确认',ambiguous:'有多组可能适用的范围',no_match:'未匹配到适用范围',needs_review:'参考范围待核对'}[props.assessment.selection.status]));
const flagLabels:Record<string,string>={normal:'正常',high:'偏高',low:'偏低',abnormal:'异常',unresolved:'无法判断'};
const appliedRule = computed(() => props.assessment.selection.status === 'selected'
  ? props.assessment.rules.find(rule => rule.id === props.assessment.selection.ruleId)
  : undefined);
const selected=computed(()=>choices.value.find(rule=>rule.id===ruleId.value));
const canSave=computed(()=>Boolean(selected.value&&selected.value.purpose==='normal'&&selected.value.source.status==='verified'&&!disabled.value&&!staleDraft.value));
const factFields=computed(()=>referenceFactDefinitions(choices.value).map(field=>({...field,label:referenceFactLabel(field.key),options:[{value:'',label:'未确认'},...field.values.map(value=>({value,label:referenceFactValueLabel(field.key,value)}))]})));

function edit(){
 if(!props.canManage||disabled.value)return;
 originalText.value=props.referenceText||'';
 ruleId.value=props.assessment.selection.ruleId||'';custom.value=props.assessment.reviewText!=null;text.value=props.assessment.reviewText??props.referenceText??'';
 facts.value={...props.assessment.context.facts} as Record<string,string>;
 baseline={sourceVersion:props.sourceVersion,revision:props.assessment.revision,fingerprint:props.assessment.fingerprint};
 staleDraft.value=false;editing.value=true;error.value='';leave.reset();
}
async function cancel(){if(await leave.confirmLeave()){editing.value=false;error.value='';leave.reset();}}
async function refresh(){if(await leave.confirmLeave()){editing.value=false;staleDraft.value=false;error.value='';baseline=null;leave.reset();emit('updated');}}
async function submit(action:'confirm'|'revoke'){
 if(disabled.value||staleDraft.value||!baseline||!props.canManage||action==='confirm'&&!canSave.value)return;
 const current=++sequence;saving.value=true;error.value='';
 const submittedFacts=Object.fromEntries(factFields.value.map(field=>[field.key,facts.value[field.key]]).filter(([,value])=>value));
 try{
  await request(`reports/${encodeURIComponent(props.reportId)}/observations/${encodeURIComponent(props.observationId)}/reference`,{method:'PUT',body:JSON.stringify({action,
   expectedSourceVersion:baseline.sourceVersion,expectedReferenceRevision:baseline.revision,expectedFingerprint:baseline.fingerprint,
   ...(action==='confirm'?{ruleId:ruleId.value,facts:submittedFacts,...(custom.value?{referenceText:text.value}:{})}:{})})});
  if(!active||sequence!==current)return;editing.value=false;leave.reset();emit('updated');
 }catch(cause){if(active&&sequence===current)error.value=cause instanceof Error?cause.message:'参考范围保存失败';}
 finally{if(active&&sequence===current)saving.value=false;}
}
</script>
<template>
 <details class="reference-rules-panel" @click.stop @keydown.stop>
  <summary>参考范围与判断 <span>{{ status }}<template v-if="appliedRule"> · {{ referenceValueLabel(appliedRule) }}</template></span></summary>
  <div class="reference-rules-content">
   <p v-if="reportedFlag && reportedFlag!==assessment.computed">系统计算：{{ flagLabels[assessment.computed] }}<template v-if="reportedFlag"> · 原报告提示：{{ flagLabels[reportedFlag] }}</template></p>
   <p v-if="assessment.calculationReason && assessment.calculationReason!=='尚未确定本次适用参考范围'" class="reference-rules-note">{{ assessment.calculationReason }}</p>
   <p v-if="assessment.confirmedAt" class="reference-rules-note">本次确认时间：{{ new Date(assessment.confirmedAt).toLocaleString() }}</p>
   <ul v-if="!editing" class="reference-rule-list"><li v-for="rule in assessment.rules" :key="rule.id"><strong>{{ rule.condition.kind==='unknown'?'原文待核对':conditionLabel(rule.condition) }}</strong><span>{{ referenceValueLabel(rule) }}</span></li></ul>
   <details v-if="referenceText || assessment.reviewText" class="reference-rule-source"><summary>参考原文</summary><p>{{ referenceText }}</p><template v-if="assessment.reviewText!=null"><strong>本次修订</strong><p>{{ assessment.reviewText }}</p></template></details>
   <details v-if="assessment.history?.length" class="reference-rule-history"><summary>确认历史</summary><ol><li v-for="(entry,index) in assessment.history" :key="index">{{ new Date(entry.at).toLocaleString() }} · {{ entry.action==='confirm'?'确认本次范围':'撤销本次确认' }}<p v-if="entry.ruleText">{{ entry.ruleText }}</p></li></ol></details>
   <p v-if="!assessment.rules.length">原文没有可用参考规则，无法据此计算正常或异常。</p>
   <button v-if="canManage&&!editing" type="button" :disabled="disabled" @click="edit">核对本次适用范围</button>
   <div v-if="editing" class="reference-rules-form">
    <p class="reference-rules-note">先对照原件核对，再选择本次适用范围。适用条件按当前规则生成，仅用于本次指标，不修改成员资料；未提供的信息不作推断。</p>
    <div v-if="factFields.length" class="reference-rule-facts">
     <label v-for="field in factFields" :key="field.key"><span>本次{{ field.label }}</span><FormSelect v-model="facts[field.key]" :options="field.options" :aria-label="`本次${field.label}`" :disabled="disabled" /></label>
    </div>
    <label class="reference-rule-custom"><input v-model="custom" type="checkbox" :disabled="disabled" @change="ruleId=''" />修订本次参考规则（保留原始识别文本）</label>
    <label v-if="custom"><span>参考规则原文</span><textarea v-model="text" rows="3" :disabled="disabled" @input="ruleId=''" /></label>
    <fieldset :disabled="disabled"><legend>选择本次适用范围</legend><label v-for="rule in choices" :key="rule.id" class="reference-rule-choice"><input v-model="ruleId" type="radio" :value="rule.id" :name="`reference-${observationId}`" :disabled="rule.source.status!=='verified'||rule.purpose!=='normal'" /><span>{{ conditionLabel(rule.condition) }}<br />{{ referenceValueLabel(rule) }}<small v-if="rule.source.status!=='verified'||rule.purpose!=='normal'">此规则尚不能用于正常／异常判断</small></span></label></fieldset>
    <div class="reference-rule-actions"><button type="button" :disabled="!canSave" @click="submit('confirm')">{{ saving?'正在保存…':'确认本次范围' }}</button><button type="button" :disabled="disabled" @click="cancel">取消</button><button v-if="assessment.reviewStatus==='confirmed'||assessment.reviewStatus==='stale'" type="button" :disabled="disabled || staleDraft" @click="submit('revoke')">撤销本次确认</button></div>
   </div>
   <p v-if="error" role="alert" class="inline-panel-error">{{ error }}</p><button v-if="error" type="button" :disabled="disabled" @click="refresh">重新读取规则</button>
  </div>
 </details>
</template>
<style scoped>
.reference-rules-panel{grid-column:1 / -1;min-width:0;font-size:12px;border-top:1px solid var(--line);padding-top:8px;}
.reference-rules-panel summary{cursor:pointer;color:var(--ink);font-size:14px;}
.reference-rules-panel summary span{overflow-wrap:anywhere;color:var(--muted);font-size:12px;}
.reference-rules-content,.reference-rules-form{display:grid;gap:10px;margin-top:10px;}
.reference-rules-note,.reference-rule-list li>span{color:var(--muted);line-height:1.6;}
.reference-rule-list{list-style:none;display:grid;gap:8px;margin:0;padding:0;}
.reference-rule-list li{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:4px 10px;line-height:1.6;overflow-wrap:anywhere;}
.reference-rule-source p{white-space:pre-wrap;overflow-wrap:anywhere;}
.reference-rule-list p{margin-top:4px;}
.reference-rule-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px;}
.reference-rules-form label{display:grid;gap:6px;min-width:0;}
.reference-rules-form textarea{width:100%;min-height:80px;resize:vertical;}
.reference-rules-form fieldset{min-width:0;border:1px solid var(--line);border-radius:8px;padding:8px;display:grid;gap:8px;}
.reference-rules-form .reference-rule-choice,.reference-rules-form .reference-rule-custom{display:flex;align-items:flex-start;gap:8px;}
.reference-rule-choice input,.reference-rule-custom input{flex:0 0 auto;width:16px;height:16px;margin-top:2px;accent-color:var(--brand);}
.reference-rule-choice span{min-width:0;overflow-wrap:anywhere;line-height:1.6;}
.reference-rule-choice small{display:block;color:var(--muted);font-size:12px;}
.reference-rule-actions{display:flex;flex-wrap:wrap;gap:8px;}
.reference-rules-content button{justify-self:start;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--ink);padding:6px 10px;white-space:nowrap;cursor:pointer;}
</style>
