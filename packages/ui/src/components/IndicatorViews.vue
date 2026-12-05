<script setup lang="ts">
import {computed,ref,watch,onBeforeUnmount,nextTick} from 'vue';
import {RouterLink,useRouter} from 'vue-router';
import {useAppContext} from '../composables/useAppContext';
import {useUnsavedRecord} from '../composables/useUnsavedRecord';
import {request} from '../utils/api';
import {createUuid} from '../utils/uuid';
import {useScrollLock} from '../composables/useScrollLock';
import {useConfirm} from '../composables/useConfirm';
import {ChevronDown,Search} from '@lucide/vue';
import IndicatorViewTrends from "./IndicatorViewTrends.vue";
import IndicatorViewIcon from './IndicatorViewIcon.vue';
import FormSelect from './FormSelect.vue';
import {createSubmissionKey} from '../utils/submission-key';
import IndicatorResultPickerDialog,{type PickedIndicatorResult} from './IndicatorResultPickerDialog.vue';
import type {IndicatorView} from '../../../shared/indicator-views';
import {formatMedicationDate} from '../utils/medication-date';
import type {TrendSeries} from '../types/api';
const emit=defineEmits<{select:[id:string];loaded:[views:IndicatorView[]];linked:[];changed:[]}>();
const props=defineProps<{processId?:string;processToken?:string;reportId?:string;trendFilterOnly?:boolean;linkOnly?:boolean;hideRecords?:boolean;treeMode?:boolean}>();
const app=useAppContext(),router=useRouter(),confirmation=useConfirm();
const member=computed(()=>app.selectedMemberId.value||'');
const canManage=computed(()=>app.selectedMember.value?.permission==='manager');
const treeSearch=ref(''),expandedViews=ref(new Set<string>());
const treeQuery=computed(()=>treeSearch.value.trim().toLocaleLowerCase());
function toggleView(id:string){const next=new Set(expandedViews.value);if(next.has(id))next.delete(id);else next.add(id);expandedViews.value=next;}
const views=ref<IndicatorView[]>([]),error=ref(''),busy=ref(false),loading=ref(false);
const editRange=ref('specified'),sourceIds=ref<string[]>([]),rangeLoading=ref(false),rangeReady=ref(true);
let rangeSequence=0;
const editing=ref(false),editingId=ref(''),name=ref(''),version=ref<number>();
const addingResults=ref(false),addedResults=ref<Record<string,PickedIndicatorResult>>({});
const selectedResults=computed(()=>Object.keys(selected.value).map(id=>{
 const prior=views.value.find(view=>view.id===editingId.value)?.results.find(item=>item.id===id);
 const item=addedResults.value[id]||prior;
 return {id,reportId:item?.reportId||null,reportTitle:item?.reportTitle||null,name:item?.name||null,result:item?.result||null,unit:item?.unit||null,
 recordedAt:item?.recordedAt||(item&&'date' in item?item.date:null)||null};

}));
const selectedGroups=computed(()=>{
 const groups=new Map<string,{key:string;name:string;items:typeof selectedResults.value}>();
 for(const item of selectedResults.value){
  const key=item.name?JSON.stringify([item.name.normalize('NFKC').trim(),item.unit]):item.id;
  if(!groups.has(key))groups.set(key,{key,name:item.name||'来源不可用',items:[]});
  groups.get(key)!.items.push(item);
 }
 return [...groups.values()];
});
const pendingAdditions=ref<PickedIndicatorResult[]>([]);
async function addResults(results:PickedIndicatorResult[]){
 addingResults.value=false;pendingAdditions.value=results;
 const rangeToken=++rangeSequence,token=generation;
 rangeLoading.value=true;rangeReady.value=false;error.value='';
 try{
 const rows=editRange.value==='history'?await request<PickedIndicatorResult[]>('indicator-views/history',{method:'POST',body:JSON.stringify({memberId:member.value,observationIds:results.map(item=>item.id),includeHistory:true})}):results;
 if(!active||token!==generation||rangeToken!==rangeSequence)return;
 const next={...selected.value},metadata={...addedResults.value};
 const excluded=new Set((views.value.find(view=>view.id===editingId.value)?.results||[]).filter(item=>!selected.value[item.id]).map(item=>item.id));
 const explicit=new Set(results.map(item=>item.id));
 // Expand only newly added indicators, preserving exclusions in the existing draft.
 for(const item of rows){if(excluded.has(item.id)&&!explicit.has(item.id))continue;next[item.id]={id:item.id,reportVersion:item.reportVersion};metadata[item.id]=item;}
 selected.value=next;addedResults.value=metadata;
 sourceIds.value=[...new Set([...sourceIds.value,...results.map(item=>item.id)])];
 pendingAdditions.value=[];rangeReady.value=true;
 }catch(e){if(active&&token===generation&&rangeToken===rangeSequence)error.value=(e as Error).message;}
 finally{if(active&&token===generation&&rangeToken===rangeSequence)rangeLoading.value=false;}
}
function retryRange(){return pendingAdditions.value.length?addResults(pendingAdditions.value):changeDataRange();}
const selected=ref<Record<string,{id:string;reportVersion:number|null}>>({});
const openedView=ref<IndicatorView|null>(null);
const viewDialog=ref<HTMLElement|null>(null);
defineExpose({confirmClose:async()=>{if(!await leave.confirmLeave())return false;rangeSequence++;editing.value=false;leave.reset();return true;},openView:(view:IndicatorView)=>{openedView.value=view;}});
let returnFocus:HTMLElement|null=null;
useScrollLock(computed(()=>Boolean(openedView.value)||editing.value));
const editDialog=ref<HTMLElement|null>(null);
let editReturnFocus:HTMLElement|null=null;
watch(editing,async open=>{
 if(open){editReturnFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;await nextTick();editDialog.value?.querySelector<HTMLInputElement>('input')?.focus();}
 else editReturnFocus?.focus();
});
watch(openedView,async view=>{
 if(view){returnFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;await nextTick();viewDialog.value?.focus();}
 else returnFocus?.focus();
});
const pendingLink=ref('');
const linkPreview=computed(()=>available.value.find(view=>view.id===pendingLink.value));
const selectedView=ref(''),series=ref<TrendSeries[]>([]),trendBusy=ref(false),showTrash=ref(false);
const leave=useUnsavedRecord(()=>JSON.stringify([name.value,selected.value,editRange.value,sourceIds.value]),busy,()=>editing.value);
const operation=createSubmissionKey();
let generation=0,readSequence=0,trendSequence=0,active=true;
onBeforeUnmount(()=>{active=false;generation++;readSequence++;trendSequence++;});
const visible=computed(()=>views.value.filter(view=>Boolean(view.deletedAt)===showTrash.value&&(!props.processId||view.processIds.includes(props.processId))&&(props.treeMode||!selectedView.value||view.id===selectedView.value)&&(!props.treeMode||!treeQuery.value||[view.name,...view.results.map(item=>item.name||'')].join(' ').toLocaleLowerCase().includes(treeQuery.value))));
const available=computed(()=>views.value.filter(view=>!view.deletedAt&&!view.processIds.includes(props.processId||'')));
async function load(){
 const seq=++readSequence,owner=member.value;loading.value=true;
 try{const result=await request<IndicatorView[]>('indicator-views?'+new URLSearchParams({memberId:owner}));if(!Array.isArray(result))throw new Error('指标视图响应异常，请重试');if(active&&seq===readSequence&&owner===member.value){views.value=result;emit('loaded',result);}}
 catch(e){if(active&&seq===readSequence)error.value=(e as Error).message;}
 finally{if(active&&seq===readSequence)loading.value=false;}
}
watch([member,()=>props.processId,()=>props.reportId],()=>{
 generation++;readSequence++;trendSequence++;busy.value=false;trendBusy.value=false;
 editing.value=false;editingId.value='';name.value='';selected.value={};addingResults.value=false;addedResults.value={};
 treeSearch.value='';expandedViews.value=new Set();openedView.value=null;pendingLink.value='';selectedView.value='';showTrash.value=false;views.value=[];series.value=[];error.value='';
 operation.reset();leave.reset();if(member.value)void load();
},{immediate:true});
watch(selectedView,async id=>{
 emit('select',id);
 const token=++trendSequence;series.value=[];if(!id||props.trendFilterOnly)return;trendBusy.value=true;
 try{const result=await request<TrendSeries[]>('indicator-views/'+encodeURIComponent(id)+'?trends=true');if(active&&token===trendSequence)series.value=result;}
 catch(e){if(active&&token===trendSequence)error.value=(e as Error).message;}
 finally{if(active&&token===trendSequence)trendBusy.value=false;}
});
async function edit(view?:IndicatorView){
 if(editing.value&&!await leave.confirmLeave())return;
 rangeSequence++;rangeLoading.value=false;rangeReady.value=true;pendingAdditions.value=[];
 editRange.value=view?(view.rangeMode||'specified'):'history';sourceIds.value=view?.sourceIds?.length?[...view.sourceIds]:(view?.results||[]).map(item=>item.id);
 editingId.value=view?.id||'';name.value=view?.name||'';version.value=view?.version;
 selected.value=Object.fromEntries((view?.results||[]).map(item=>[item.id,{id:item.id,reportVersion:item.reportVersion}]));
 addingResults.value=false;addedResults.value={};
 operation.reset();editing.value=true;leave.reset();error.value='';
}
async function changeDataRange(){
 const rangeToken=++rangeSequence;rangeReady.value=editRange.value==='specified';
 pendingAdditions.value=[];
 if(editRange.value==='specified'){rangeLoading.value=false;return;}
 const token=generation;rangeLoading.value=true;error.value='';
 try{
 const rows=await request<Array<PickedIndicatorResult>>('indicator-views/history',{method:'POST',body:JSON.stringify({memberId:member.value,observationIds:sourceIds.value,includeHistory:editRange.value==='history'})});
 if(!active||token!==generation||rangeToken!==rangeSequence)return;
 rangeReady.value=true;
 const preserved=views.value.find(view=>view.id===editingId.value)?.results.filter(item=>item.status==='unavailable')||[];
 selected.value=Object.fromEntries([...rows.map(item=>[item.id,{id:item.id,reportVersion:item.reportVersion}]),...preserved.map(item=>[item.id,{id:item.id,reportVersion:item.reportVersion}])]);
 addedResults.value=Object.fromEntries(rows.map(item=>[item.id,item]));
 }catch(e){if(active&&token===generation)error.value=(e as Error).message;}
 finally{if(active&&token===generation&&rangeToken===rangeSequence)rangeLoading.value=false;}
}
async function close(){if(await leave.confirmLeave()){rangeSequence++;editing.value=false;leave.reset();}}
function choose(id:string,reportVersion:number,checked:boolean){
 const next={...selected.value};
 if(checked)next[id]={id,reportVersion};else delete next[id];
 selected.value=next;
}
async function mutate(body:Record<string,unknown>,endpoint='indicator-views'){
 if(busy.value)return;
 const owner=member.value,token=generation;busy.value=true;error.value='';
 try{
 await request(endpoint,{method:'POST',body:JSON.stringify({...body,requestKey:operation.forRequest(endpoint,{...body,requestKey:undefined,memberId:owner}),memberId:owner})});
 if(!active||owner!==member.value||token!==generation)return;
 editing.value=false;leave.reset();await load();emit("changed");
 if(endpoint.endsWith("/link"))emit("linked");
 pendingLink.value='';
 if(selectedView.value){selectedView.value='';series.value=[];}
 }catch(e){if(active&&owner===member.value&&token===generation)error.value=(e as Error).message;}
 finally{if(active&&owner===member.value&&token===generation)busy.value=false;}
}
function trash(view:IndicatorView){
 confirmation.ask({title:'将指标视图移入回收站？',message: view.processIds.length
  ? '此视图被 '+view.processIds.length+' 个健程引用，移入回收站后这些健程将暂停展示。' : '可在回收站恢复此视图。',
 confirmText:'移入回收站',run:()=>mutate({id:view.id,action:'trash',expectedVersion:view.version})});
}
function save(){
 if(rangeLoading.value||!rangeReady.value)return;
 return mutate({id:editingId.value||undefined,name:name.value,expectedVersion:version.value,...(sourceIds.value.length?{rangeMode:editRange.value,sourceIds:sourceIds.value}:{}),results:Object.values(selected.value),
 ...(!editingId.value&&props.processId?{processId:props.processId,expectedProcessToken:props.processToken}:{})});
}
function link(view:IndicatorView,remove=false){
 return mutate({id:view.id,processId:props.processId,expectedVersion:view.version,expectedProcessToken:props.processToken,remove,requestKey:createUuid()},'indicator-views/link');
}
</script>
<template>
<IndicatorResultPickerDialog v-if="addingResults" :member-id="member" :existing-ids="Object.keys(selected)" :initial-report-id="reportId" @close="addingResults=false" @confirm="addResults"/>
<Teleport to="body"><div v-if="editing&&!processId" class="modal-backdrop view-edit-backdrop" @click.self="close">
 <section ref="editDialog" tabindex="-1" class="modal-panel record-sheet view-edit-modal" role="dialog" aria-modal="true" :aria-label="editingId?'编辑指标视图':'新建指标视图'" :inert="addingResults||undefined" @keydown.esc.stop="!addingResults&&close()">
  <header><h3>{{editingId?'编辑指标视图':'新建指标视图'}}</h3><button type="button" class="plain-icon-button" aria-label="关闭视图编辑" :disabled="busy" @click="close">×</button></header>
 <form @submit.prevent="save">
  <div class="view-edit-body"><p v-if="error" class="inline-panel-error" role="alert">{{error}}<button v-if="!rangeReady" class="soft-action-button" type="button" :disabled="rangeLoading" @click="retryRange">重试</button></p>
  <div class="view-edit-name-row"><label>视图名称<input v-model.trim="name" maxlength="80" required :disabled="busy"/></label><button type="button" class="soft-action-button" :disabled="busy||rangeLoading||!rangeReady" @click="addingResults=true">添加指标</button></div>
  <label>数据范围<FormSelect v-model="editRange" :disabled="busy||rangeLoading||!sourceIds.length" :options="[{value:'specified',label:'保留当前所选结果'},{value:'current',label:'仅所选报告数据'},{value:'history',label:'包含历史数据'}]" aria-label="编辑指标数据范围" @update:model-value="changeDataRange"/></label>
  <p v-if="rangeLoading" class="muted" role="status">正在更新结果预览…</p>
  <p class="muted">调整范围后请核对下方结果，保存后生效。</p>
  <div class="view-result-groups">
   <component :is="group.items.length>1?'details':'div'" v-for="group in selectedGroups" :key="group.key" class="view-result-group">
    <summary v-if="group.items.length>1"><strong>{{group.name}}</strong><small>{{group.items.length}} 条结果</small></summary>
    <strong v-else class="view-single-indicator">{{group.name}}</strong>
    <ul class="view-selected-results"><li v-for="item in group.items" :key="item.id"><span><span>{{[item.result,item.unit].filter(Boolean).join(' ')||'来源不可用'}}</span><small class="view-result-date">{{formatMedicationDate(item.recordedAt)||'日期未记录'}}<RouterLink v-if="item.reportId" :to="{path:'/events',query:{recordKind:'report',recordId:item.reportId}}" class="view-source-link" target="_blank" rel="noopener noreferrer">{{item.reportTitle||'未命名报告'}}</RouterLink></small></span><button type="button" class="soft-action-button" :disabled="busy||rangeLoading" @click="choose(item.id,0,false)">移除</button></li></ul>
   </component>
  </div>
  <p v-if="editingId">{{views.find(view=>view.id===editingId)?.processIds.length||0}} 个健程使用此视图，保存后同步更新。</p>

  </div><footer class="view-edit-actions"><span>已选 {{Object.keys(selected).length}} 项</span><button class="soft-action-button" type="button" :disabled="busy" @click="close">取消</button><button class="primary-button" type="submit" :disabled="busy||rangeLoading||!rangeReady||!name||!Object.keys(selected).length||Object.keys(selected).length>500">保存{{processId&&!editingId?'并关联':''}}</button></footer>
 </form>
 </section></div></Teleport>
<section v-if="!processId||linkOnly||visible.length||error" class="indicator-views" :style="hideRecords?{display:'contents'}:undefined" :class="{'settings-band':!processId}" :aria-label="linkOnly?'关联指标视图':'关联指标结果'">
 <header v-if="!processId"><h3>指标视图</h3><button class="soft-action-button" v-if="canManage" type="button" :disabled="busy" @click="edit()">{{processId?'新建并关联':'新建视图'}}</button><button class="soft-action-button" type="button" @click="showTrash=!showTrash">{{showTrash?'返回视图':'回收站'}}</button></header>
 <label v-if="treeMode" class="view-tree-search"><Search :size="16"/><input v-model="treeSearch" type="search" placeholder="搜索视图名称或指标" aria-label="搜索指标视图"/></label>
 <label v-if="!processId&&!trendFilterOnly">筛选视图<FormSelect v-model="selectedView" :options="[{value:'',label:'全部视图'},...views.filter(item=>!item.deletedAt).map(view=>({value:view.id,label:view.name}))]" aria-label="筛选指标视图" /></label>
 <p v-if="error" class="inline-panel-error" role="alert">{{error}}</p><p v-if="loading" role="status">正在读取视图…</p>

 <div v-if="processId&&linkOnly&&canManage&&!showTrash" class="view-existing">
  <label>关联已有视图<FormSelect v-model="pendingLink" :options="[{value:'',label:'请选择'},...available.map(view=>({value:view.id,label:view.name+' · '+view.results.length+' 项结果'}))]" :disabled="busy" aria-label="关联已有指标视图" /></label>
  <div v-if="linkPreview" class="view-link-preview">
   <strong>{{linkPreview.name}}</strong><p>指定结果 · {{linkPreview.results.length}} 项</p>
   <ul><li v-for="item in linkPreview.results" :key="item.id">{{item.status==='available'?[item.name,item.result,item.unit].filter(Boolean).join(' · '):'来源不可用'}}</li></ul>
   <button class="primary-button" type="button" :disabled="busy" @click="link(linkPreview)">关联到本健程</button>
  </div>
 </div>
 <button v-for="view in processId&&!linkOnly&&!hideRecords?visible:[]" :key="'record:'+view.id" type="button" class="process-view-record" @click="openedView=view">
  <IndicatorViewIcon :size="40" class="process-view-icon"/>
  <span><strong>{{view.name}}</strong><small>指标视图 · {{view.results.length}} 条结果</small></span><span class="process-view-open">查看</span>
 </button>
 <Teleport to="body"><div v-if="openedView" class="modal-backdrop view-detail-backdrop" @click.self="openedView=null"><section ref="viewDialog" tabindex="-1" class="modal-panel record-sheet view-detail-modal" role="dialog" @keydown.esc.stop="openedView=null" aria-modal="true" :aria-label="openedView.name">
  <header><h3>{{openedView.name}}</h3><button class="plain-icon-button" type="button" aria-label="关闭指标视图" @click="openedView=null">×</button></header>
  <div class="view-detail-body"><IndicatorViewTrends :views="[openedView]"/></div>
 </section></div></Teleport>
 <article v-for="view in processId||linkOnly?[]:visible" :key="view.id" :class="{'view-tree-node':treeMode}">
  <div v-if="treeMode" class="view-tree-row"><button type="button" class="view-tree-heading" :aria-expanded="expandedViews.has(view.id)||!!treeQuery" @click="toggleView(view.id)"><ChevronDown :size="16" :class="{collapsed:!expandedViews.has(view.id)&&!treeQuery}"/><IndicatorViewIcon :size="20"/><strong>{{view.name}}</strong><small>{{view.results.length}} 条结果</small></button><button v-if="canManage&&!view.deletedAt" class="soft-action-button" type="button" :disabled="busy" @click="edit(view)">编辑</button><button v-if="canManage&&!view.deletedAt" class="soft-action-button" type="button" :disabled="busy" @click="trash(view)">移入回收站</button></div>
  <header v-else><IndicatorViewIcon :size="processId?40:24" :class="{'process-view-icon':processId}"/><strong>{{view.name}}</strong><span>{{view.results.length}} 项结果</span></header>
  <div v-show="!treeMode||expandedViews.has(view.id)||!!treeQuery" :class="{'view-tree-children':treeMode}">
  <ul :class="{'process-view-results':processId}"><li v-for="item in view.results" :key="item.id"><template v-if="item.status==='available'">{{item.name}} · {{item.result}} {{item.unit}} <button class="soft-action-button" type="button" @click="router.push({path:'/events',query:{recordKind:'report',recordId:item.reportId!}})">原报告</button></template><span v-else>来源不可用，请重新选择指标</span></li></ul>
  <footer v-if="!view.deletedAt" :class="{'process-view-actions':processId}"><button v-if="!treeMode" class="soft-action-button" type="button" @click="selectedView=view.id">查看所选结果趋势</button><button class="soft-action-button" v-if="canManage&&!processId&&!treeMode" :disabled="busy" @click="edit(view)">编辑</button><button class="soft-action-button" v-if="canManage&&processId" :disabled="busy" @click="link(view,true)">取消关联</button>
   <button class="soft-action-button" v-if="canManage&&!processId&&!treeMode" :disabled="busy" @click="trash(view)">移入回收站</button></footer>
  <button class="soft-action-button" v-else-if="canManage" :disabled="busy" @click="mutate({id:view.id,action:'restore',expectedVersion:view.version,requestKey:createUuid()})">恢复</button>
  </div>
 </article>
 <p v-if="!processId&&!loading&&!visible.length">{{treeMode&&treeQuery?'没有匹配的视图或指标':showTrash?'暂无已删除的指标视图':'暂无指标视图'}}</p>
 <section v-if="selectedView&&!trendFilterOnly&&!linkOnly" aria-label="视图结果趋势"><h4>所选结果</h4><p v-if="trendBusy" role="status">正在读取趋势…</p>
  <article v-for="item in series" :key="item.indicatorKey+item.unit"><strong>{{item.name}}</strong><ol><li v-for="point in item.points" :key="point.observationId">{{point.reportIssuedAt||'时间待确认'}} · {{point.resultText}} {{item.unit}}</li></ol><button class="soft-action-button" type="button" @click="router.push({path:'/trends',query:{q:item.name}})">查看全部历史</button></article>
  <p v-if="!trendBusy&&!series.length">所选结果尚无可用于趋势的数据，请核对来源指标和检查时间。</p>
 </section>
</section>
</template>
<style scoped>
.indicator-views{display:grid;gap:12px;min-width:0;padding:12px}
header,footer{display:flex;flex-wrap:wrap;align-items:center;gap:8px}h3,strong{flex:1;overflow-wrap:anywhere}form,fieldset,.view-existing{display:grid;gap:10px;min-width:0}label{display:flex;gap:8px;align-items:center;min-width:0}label span{overflow-wrap:anywhere}input:not([type=checkbox]),:deep(.form-select){min-width:0;max-width:100%;flex:1}input:not([type=checkbox]){padding:8px 10px;border:1px solid var(--line-strong);border-radius:var(--radius-s);background:var(--surface);color:var(--ink);font:inherit}article{padding:10px;border:1px solid var(--line);border-radius:8px}ul,ol{padding-left:20px}li{overflow-wrap:anywhere;margin-block:6px}fieldset{max-height:350px;overflow:auto}p{color:var(--muted);font-size:12px}
</style>

<style scoped>
.process-view-results,.process-view-actions{margin-left:48px}
@media(max-width:760px),(pointer:coarse){
 .process-view-icon{width:24px!important;height:24px!important}
 .process-view-results,.process-view-actions{margin-left:32px}
}
</style>

<style scoped>
.process-view-record{display:flex;align-items:flex-start;gap:8px;padding:12px;border:1px solid var(--line);background:var(--surface);border-radius:var(--radius-s);color:var(--ink);text-align:left;font:inherit;width:100%;min-width:0;cursor:pointer}
.process-view-record>span:first-of-type{flex:1;min-width:0}.process-view-record strong{display:block;font-size:14px;line-height:21px;font-weight:500;overflow-wrap:anywhere}.process-view-record small{display:block;font-size:12px;line-height:19px;color:var(--muted);margin-top:3px}.process-view-open{align-self:center;font-size:12px;color:var(--brand-strong);flex-shrink:0}.view-detail-backdrop{z-index:60}.view-detail-modal{width:min(760px,100%);max-height:88vh;max-height:88dvh;display:flex;flex-direction:column;overflow:hidden}.view-detail-modal>header{display:flex;justify-content:space-between;align-items:center;flex-shrink:0}.view-detail-modal h3{font-size:16px;overflow-wrap:anywhere}.view-detail-body{min-height:0;overflow:auto;padding:12px}
@media(max-width:760px),(pointer:coarse){.process-view-record{padding:10px}}
</style>

<style scoped>
.view-tree-search{display:flex;align-items:center;gap:8px;border:1px solid var(--line-strong);border-radius:var(--radius-s);padding:8px 10px}.view-tree-search input[type=search]{border:0;padding:0;outline:0;background:transparent;min-width:0;width:100%}.view-tree-node{padding:0;border:0;border-bottom:1px solid var(--line);border-radius:0}.view-tree-heading{display:flex;align-items:center;gap:8px;width:100%;padding:10px 0;border:0;background:transparent;color:var(--ink);text-align:left;font:inherit;cursor:pointer}.view-tree-heading strong{font-size:14px;min-width:0}.view-tree-heading small{font-size:12px;color:var(--muted);flex-shrink:0}.view-tree-heading>svg{flex-shrink:0}.view-tree-heading>.collapsed{transform:rotate(-90deg)}.view-tree-children{margin-left:24px;padding:0 0 12px 12px;border-left:1px solid var(--line)}
</style>

<style scoped>
.view-selected-results{list-style:none;margin:0;padding:0}.view-selected-results li{display:flex;align-items:center;gap:8px}.view-selected-results li>span{flex:1;min-width:0;overflow-wrap:anywhere}
</style>

<style scoped>
.view-tree-row{display:flex;align-items:center;gap:8px}.view-tree-row>.view-tree-heading{flex:1;min-width:0}.view-tree-row>.soft-action-button{flex-shrink:0}
.view-edit-backdrop{z-index:140}.view-edit-modal{width:min(640px,100%);max-height:88vh;max-height:88dvh;display:flex;flex-direction:column;overflow:hidden}.view-edit-modal>header{display:flex;align-items:center;justify-content:space-between}.view-edit-modal form{display:flex;flex-direction:column;min-height:0;overflow:hidden}.view-edit-body{display:grid;gap:12px;padding:12px;min-height:0;overflow:auto}.view-edit-body>label{display:grid;gap:6px}.view-edit-actions{display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:12px;border-top:1px solid var(--line);flex-shrink:0}.view-edit-actions>span{margin-right:auto}.view-edit-actions>button{min-width:80px;height:36px;min-height:36px;padding:0 14px;font-size:14px}
</style>

<style scoped>
.view-edit-name-row{display:flex;align-items:flex-end;flex-wrap:wrap;gap:8px}.view-edit-name-row>label{display:grid;gap:6px;flex:1 1 200px;min-width:0}.view-edit-name-row>button{flex-shrink:0;height:38px;min-height:38px}.view-tree-row>.soft-action-button{white-space:nowrap}
</style>

<style scoped>
.view-source-link{display:inline-block;margin-left:6px;font-size:12px;color:var(--brand-strong);text-decoration:underline;text-underline-offset:2px}
</style>

<style scoped>
.view-result-groups{display:grid;gap:8px}.view-result-group{border:1px solid var(--line);border-radius:var(--radius-s);padding:10px 12px;min-width:0}.view-result-group>summary{cursor:pointer;font-size:14px;line-height:22px}.view-result-group>summary strong{font-weight:500;overflow-wrap:anywhere}.view-result-group>summary small{margin-left:8px;font-size:12px;color:var(--muted)}.view-result-date{display:block;font-size:12px;line-height:20px;color:var(--muted)}.view-single-indicator{font-size:14px;font-weight:500}.view-selected-results li{padding-top:8px}.view-result-group[open] .view-selected-results{margin-top:4px}
</style>
