<script setup lang="ts">
import {computed,ref,onMounted,onBeforeUnmount,watch} from 'vue';
import {useToast} from '../composables/useToast';
import type {HealthProcessSummary,HealthProcessDetail} from '../../../shared/health-process';
import {CircleCheck} from '@lucide/vue';
import {RouterLink} from 'vue-router';
import FormSelect from './FormSelect.vue';
import {request} from '../utils/api';
import {createSubmissionKey} from '../utils/submission-key';
import {useUnsavedRecord} from '../composables/useUnsavedRecord';
import {useScrollLock} from '../composables/useScrollLock';
import type {IndicatorView} from '../../../shared/indicator-views';
const props=defineProps<{memberId:string;reportId:string;reportVersion:number;reportTitle:string;observations:Array<{id:string;itemName:string;resultText:string;unit:string|null}>}>();
const emit=defineEmits<{close:[];saved:[]}>();
type Candidate={reportTitle?:string|null;id:string;reportId:string;reportVersion:number;name:string;result:string;unit:string|null;date?:string|null};
const initial:Candidate[]=props.observations.map(item=>({id:item.id,reportId:props.reportId,reportTitle:props.reportTitle,reportVersion:props.reportVersion,name:item.itemName,result:item.resultText,unit:item.unit}));
const name=ref(props.reportTitle.slice(0,70)+'指标'),target=ref(''),range=ref('history');
const rows=ref(initial),selected=ref(initial.map(item=>item.id)),views=ref<IndicatorView[]>([]);
const busy=ref(false),loading=ref(false),error=ref(''),ready=ref(false);
const toast=useToast();
const receipt=ref<IndicatorView|null>(null),processes=ref<HealthProcessSummary[]>([]),processId=ref(''),linked=ref(false),linkLoading=ref(false);
const key=createSubmissionKey();let active=true,sequence=0;
const leave=useUnsavedRecord(()=>JSON.stringify([name.value,target.value,range.value,selected.value]),busy);
useScrollLock(ref(true));
const targetView=computed(()=>views.value.find(view=>view.id===target.value));
watch(target,()=>{const view=targetView.value;range.value=!view||view.rangeMode==='history'?'history':'current';void changeRange();});
onBeforeUnmount(()=>{active=false;sequence++;});
onMounted(async()=>{
 void changeRange();
 try{const result=await request<IndicatorView[]>('indicator-views?'+new URLSearchParams({memberId:props.memberId}));if(active&&Array.isArray(result))views.value=result.filter(view=>!view.deletedAt);}
 catch(e){if(active)error.value=(e as Error).message;}
});
async function close(){if(receipt.value&&!busy.value||await leave.confirmLeave())emit('close');}
async function changeRange(){
 const token=++sequence;error.value='';ready.value=range.value==='current';
 rows.value=initial;selected.value=initial.map(item=>item.id);
 if(range.value==='current'){loading.value=false;return;}
 loading.value=true;
 try{
 const candidates=await request<Candidate[]>('indicator-views/history',{method:'POST',body:JSON.stringify({memberId:props.memberId,observationIds:initial.map(item=>item.id)})});
 if(active&&token===sequence){rows.value=candidates;selected.value=candidates.map(item=>item.id);ready.value=true;}
 }catch(e){if(active&&token===sequence)error.value=(e as Error).message;}
 finally{if(active&&token===sequence)loading.value=false;}
}
async function save(){
 if(busy.value||!ready.value||!selected.value.length)return;
 busy.value=true;error.value='';
 const prior=targetView.value;
 const results=new Map((prior?.results||[]).map(item=>[item.id,{id:item.id,reportVersion:item.reportVersion}]));
 for(const item of rows.value)if(selected.value.includes(item.id))results.set(item.id,{id:item.id,reportVersion:item.reportVersion});
 const body={memberId:props.memberId,id:prior?.id,expectedVersion:prior?.version,name:prior?.name||name.value.trim(),rangeMode:prior?.rangeMode||range.value,sourceIds:[...new Set([...(prior?(prior.sourceIds?.length?prior.sourceIds:prior.results.map(item=>item.id)):[]),...initial.map(item=>item.id)])],results:[...results.values()]};
 try{
 const saved=await request<{id:string}>('indicator-views',{method:'POST',body:JSON.stringify({...body,requestKey:key.forRequest('save',body)})});
 if(!active)return;
 leave.reset();toast.show(prior?'已添加到指标视图':'指标视图已创建');emit('saved');
 receipt.value={id:saved.id,memberId:props.memberId,name:body.name,version:0,deletedAt:null,processIds:[],results:[]};
 linkLoading.value=true;
 try{
 const [view,page]=await Promise.all([request<IndicatorView>('indicator-views/'+encodeURIComponent(saved.id)),request<HealthProcessSummary[]>('health-processes?'+new URLSearchParams({memberId:props.memberId}))]);
 if(active){if(!view||typeof view.id!=='string'||!Array.isArray(view.processIds)||!Array.isArray(page))throw Error('关联信息无效');receipt.value=view;processes.value=page;}
 }catch(e){if(active)error.value='已保存，健程列表暂时无法读取，可稍后在健程中关联。';}
 finally{if(active)linkLoading.value=false;}
 }catch(e){if(active)error.value=(e as Error).message;}
 finally{if(active)busy.value=false;}
}
async function associate(){
 if(!receipt.value||!processId.value||busy.value)return;
 busy.value=true;error.value='';
 try{
 const process=await request<HealthProcessDetail>('health-processes/'+encodeURIComponent(processId.value));
 const view=await request<IndicatorView>('indicator-views/'+encodeURIComponent(receipt.value.id));
 if(!active)return;
 const body={memberId:props.memberId,id:view.id,expectedVersion:view.version,processId:process.id,expectedProcessToken:process.editToken,remove:false};
 await request('indicator-views/link',{method:'POST',body:JSON.stringify({...body,requestKey:key.forRequest('link',body)})});
 if(active){linked.value=true;toast.show('已关联到健程');}
 }catch(e){if(active)error.value=(e as Error).message;}
 finally{if(active)busy.value=false;}
}
</script>
<template>
<Teleport to="body"><div class="modal-backdrop indicator-view-backdrop" @click.self="close"><section class="modal-panel record-sheet indicator-view-dialog" role="dialog" aria-modal="true" aria-label="创建指标视图">
 <header><h3>{{receipt?(linked?'关联成功':target?'添加成功':'创建成功'):target?'添加到已有视图':'创建指标视图'}}</h3><button class="plain-icon-button" type="button" aria-label="关闭" :disabled="busy" @click="close">×</button></header>
 <section v-if="receipt" class="view-dialog-body">
  <div class="view-success" role="status">
   <CircleCheck :size="28" aria-hidden="true"/>
   <div><h4>{{linked?'已关联到健程':target?'已添加到指标视图':'指标视图已创建'}}</h4><p>{{receipt.name}} · 已保存</p></div>
  </div>
  <template v-if="!linked"><p class="muted">可选择关联一个健程，也可以直接完成。</p><p v-if="linkLoading">正在读取健程…</p>
   <label v-else-if="processes.length">关联健程<FormSelect v-model="processId" :disabled="busy" :options="[{value:'',label:'暂不关联'},...processes.filter(process=>!receipt!.processIds.includes(process.id)).map(process=>({value:process.id,label:process.title}))]" aria-label="创建后关联健程"/></label>
   <p v-else class="muted">暂无可关联健程，稍后可在健程中添加。</p>
  </template>
  <p v-if="error" class="inline-panel-error" role="alert">{{error}}</p>
  <footer class="modal-actions"><button class="soft-action-button" type="button" :disabled="busy" @click="emit('close')">完成</button><button v-if="processId&&!linked" class="primary-button" type="button" :disabled="busy||linkLoading" @click="associate">{{busy?'正在关联…':'关联健程'}}</button></footer>
 </section>
 <form v-else @submit.prevent="save">
  <div class="view-dialog-body">
   <label>保存到<FormSelect v-model="target" :disabled="busy" :options="[{value:'',label:'新建指标视图'},...views.map(view=>({value:view.id,label:view.name}))]" aria-label="保存到指标视图"/></label>
   <label v-if="!target">视图名称<input v-model.trim="name" maxlength="80" required :disabled="busy"/></label>
   <label>数据范围<FormSelect v-model="range" :disabled="busy||Boolean(target)" :options="[{value:'current',label:'仅当前报告'},{value:'history',label:'包含历史结果'}]" aria-label="指标数据范围" @update:model-value="changeRange"/></label>
   <p class="muted">保存选中的具体结果，后续报告可继续添加。</p>
   <p v-if="loading" role="status">正在查找可比较的历史结果…</p>
   <p v-if="error" class="inline-panel-error" role="alert">{{error}}<button v-if="!ready" class="soft-action-button" type="button" @click="changeRange">重试</button></p>
   <fieldset :disabled="busy||loading"><legend>已选 {{selected.length}} 条结果</legend><label v-for="item in rows" :key="item.id"><input v-model="selected" type="checkbox" :value="item.id"/><span>{{item.name}} · {{item.result}} {{item.unit}}<small>{{item.reportId===reportId?'本次报告':item.date||'历史报告 · 时间待确认'}} <RouterLink :to="{path:'/events',query:{recordKind:'report',recordId:item.reportId}}" target="_blank" rel="noopener noreferrer" @click.stop>{{item.reportTitle||'未命名报告'}}</RouterLink></small></span></label></fieldset>
   <p v-if="targetView" class="muted">已有结果自动去重。此视图被 {{targetView.processIds.length}} 个健程引用，保存后同步更新。</p>
  </div>
  <footer class="modal-actions"><button class="soft-action-button" type="button" :disabled="busy" @click="close">取消</button><button class="primary-button" type="submit" :disabled="busy||loading||!ready||!selected.length||(!target&&!name.trim())">{{busy?'正在保存…':target?'添加':'创建'}}</button></footer>
 </form>
</section></div></Teleport>
</template>
<style scoped>
.view-success{display:flex;align-items:center;gap:12px;padding:16px;border:1px solid var(--brand);border-radius:var(--radius-s);background:var(--brand-softer);color:var(--brand-strong)}.view-success>svg{flex-shrink:0}.view-success h4{margin:0;font-size:18px;font-weight:700;line-height:26px}.view-success p{margin:4px 0 0;font-size:14px;overflow-wrap:anywhere}
.indicator-view-backdrop{z-index:140}.indicator-view-dialog{max-width:620px;max-height:88vh;max-height:88dvh;display:flex;flex-direction:column;overflow:hidden}.indicator-view-dialog>header{display:flex;align-items:center;justify-content:space-between}form{display:flex;flex:1;flex-direction:column;min-height:0}.view-dialog-body{padding:12px;overflow:auto;display:grid;gap:12px;min-height:0}label{display:grid;gap:6px;min-width:0;font-size:14px}input:not([type=checkbox]){padding:8px 10px;border:1px solid var(--line-strong);border-radius:var(--radius-s);background:var(--surface);color:var(--ink);font:inherit}fieldset{min-width:0;border:1px solid var(--line);border-radius:var(--radius-s);display:grid;gap:10px}fieldset label{display:flex;align-items:flex-start;gap:8px}small{display:block;color:var(--muted);font-size:12px}span{overflow-wrap:anywhere}footer.modal-actions{display:flex;justify-content:flex-end;align-items:center;gap:8px;width:100%;margin:0;margin-top:auto;padding:12px;border-top:1px solid var(--line);flex-shrink:0}
footer.modal-actions>button{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;min-width:80px;height:36px;min-height:36px;padding:0 14px;border-radius:999px;font-size:14px;font-weight:600;line-height:20px}
</style>

<style scoped>
small a{color:var(--brand-strong);margin-left:6px;text-decoration:underline;text-underline-offset:2px}
</style>
