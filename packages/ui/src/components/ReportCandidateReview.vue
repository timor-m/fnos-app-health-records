<script setup lang="ts">
import {ref,watch,onBeforeUnmount,computed,nextTick} from 'vue';
import {ChevronLeft,ChevronRight,X,MoreHorizontal,Check,Link2,Plus,Minus} from '@lucide/vue';
import {request,apiUrl} from '../utils/api';
import {useScrollLock} from '../composables/useScrollLock';
import {useToast} from '../composables/useToast';
import ImageViewer from './ImageViewer.vue';
import type {OcrPageDetail} from '../types/api';
import FormSelect from './FormSelect.vue';
export type ReviewCandidate={visualBox?:number[]|null;localReading?:string|null;proposal?:{itemName:string;resultText:string;unit:string|null}|null;targetId?:string;visionCandidate?:string|null;id:string;pageId:string|null;pageNumber:number;sourceVerified?:boolean;referenceText?:string|null;sourceLineIds?:string[];sourceOcr?:OcrPageDetail|null;text:string|null;kind:string;reason:string;resolution:string|null};
const props=defineProps<{jobId:string;reportId:string;open:boolean;revision:number;canManage:boolean;editing?:boolean;observations:{evidence?:{pageId?:string|null}|null;id:string;itemName:string;resultText?:string;unit?:string|null}[]}>();
const emit=defineEmits<{close:[];cancelEdit:[];pending:[count:number];manual:[item:ReviewCandidate];feedback:[item?:ReviewCandidate]}>();
const panel=ref<HTMLElement|null>(null),items=ref<ReviewCandidate[]>([]),version=ref(0),unavailable=ref(0),error=ref(''),busy=ref(false),loading=ref(false);
const activeId=ref(''),choice=ref<'existing'|'supplement'|'not_indicator'|''>(''),query=ref(''),selectedId=ref(''),more=ref(false);
let sequence=0,disposed=false;
const toast=useToast();
let beforeEdit=new Set<string>();
watch(()=>props.editing,value=>{if(value)beforeEdit=new Set(props.observations.map(item=>item.id));else if(current.value&&!current.value.resolution){const added=props.observations.filter(item=>!beforeEdit.has(item.id));if(added.length===1){choice.value='existing';query.value='';selectedId.value=added[0].id;}}});
const pending=computed(()=>items.value.filter(item=>!item.resolution));
const processed=computed(()=>items.value.filter(item=>item.resolution));
const current=computed(()=>items.value.find(item=>item.id===activeId.value)||null);
const index=computed(()=>pending.value.findIndex(item=>item.id===activeId.value));
const options=computed(()=>props.observations.filter(item=>item.itemName.toLocaleLowerCase().includes(query.value.trim().toLocaleLowerCase())).map(item=>({value:item.id,label:[item.itemName,item.resultText,item.unit].filter(Boolean).join(' · ')})));
const sourcePages=computed(()=>current.value?.pageId?[{key:current.value.pageId,label:`第 ${current.value.pageNumber} 页`,fullUrl:apiUrl(`reports/${props.reportId}/pages/${current.value.pageId}/preview`)}]:[]);
const hasSourceMarker=computed(()=>Boolean(current.value?.sourceOcr?.coordWidth&&current.value?.sourceOcr?.coordHeight&&current.value.sourceOcr.lines.some(line=>current.value?.sourceLineIds?.includes(line.id)&&line.box?.length===4)));
const identifiable=computed(()=>Boolean(current.value?.text||current.value?.referenceText||current.value?.proposal&&current.value.pageId));
const selected=ref<string[]>([]);
const reviewing=ref(false);
function existing(item:ReviewCandidate){
 const rows=props.observations.filter(o=>o.itemName===item.proposal?.itemName);
 return rows.length===1 && rows[0].evidence?.pageId===item.pageId && item.pageId ? rows[0] : null;
}
const previous=computed(()=>current.value && existing(current.value));
const picked=computed(()=>pending.value.filter(item=>selected.value.includes(item.id)));
watch(()=>[props.jobId,props.revision,props.open],()=>{selected.value=[];reviewing.value=false;});
async function keepSelected(){
 if(!props.canManage||busy.value||!picked.value.length)return;
 const job=props.jobId, expectedVersion=version.value;
 busy.value=true;
 let count=0;
 try{
  for(const item of picked.value){
   if(disposed||props.jobId!==job||!props.open||version.value!==expectedVersion)break;
   const saved=existing(item);
   await request(`jobs/${job}/candidates/${item.id}`,{method:'PUT',body:JSON.stringify({
    action:saved?'existing':'not_indicator',observationId:saved?.id,expectedVersion
   })});
   count++;
   selected.value=selected.value.filter(id=>id!==item.id);
  }
  if(!disposed){await load();toast.show(`已处理 ${count} 项，保留当前档案内容`);}
 }catch{if(!disposed){await load();error.value=`已处理 ${count} 项，其余项目请重新核对`;}}
 finally{reviewing.value=false;busy.value=false;}
}
const editorTarget=computed(()=>`candidate-editor-${props.reportId}`);
watch(query,()=>{selectedId.value='';},{flush:'sync'});
watch(activeId,()=>{choice.value='';query.value='';selectedId.value='';more.value=false;error.value='';});
watch(()=>props.open,async value=>{if(value){await nextTick();panel.value?.focus();void load();}});
useScrollLock(computed(()=>props.open));
async function load(){const token=++sequence;loading.value=true;error.value='';try{
 const result=await request<{version:number;items:ReviewCandidate[];pending:number;unavailable:number}>(`jobs/${props.jobId}/candidates`);
 if(token!==sequence)return;if(!Array.isArray(result.items)||!Number.isFinite(result.pending))throw new Error('待核对内容读取失败');
 items.value=result.items;version.value=result.version;unavailable.value=result.unavailable;
 if(!items.value.some(item=>item.id===activeId.value&&!item.resolution))activeId.value=pending.value[0]?.id||'';
 emit('pending',result.pending);
}catch(cause){if(token===sequence)error.value=cause instanceof Error?cause.message:'待核对内容读取失败';}finally{if(token===sequence)loading.value=false;}}
watch(()=>[props.jobId,props.revision],()=>void load(),{immediate:true});
function move(direction:number){if(!pending.value.length||props.editing||busy.value)return;activeId.value=pending.value[((index.value<0?(direction>0?-1:0):index.value)+direction+pending.value.length)%pending.value.length].id;}
async function resolve(item:ReviewCandidate,action:string){if(busy.value||!props.canManage||disposed)return;busy.value=true;error.value='';try{
 await request(`jobs/${props.jobId}/candidates/${item.id}`,{method:'PUT',body:JSON.stringify({action,observationId:selectedId.value,expectedVersion:version.value})});
 await load();
 if(action==='undo')activeId.value=item.id;
 else toast.show(pending.value.length?`已处理，还有 ${pending.value.length} 项待核对`:'已处理',4000,{label:'撤销',run:()=>{if(!disposed)void resolve(item,'undo');}});
}catch(cause){error.value=cause instanceof Error?cause.message:'处理未保存，请重试';}finally{busy.value=false;}}
function confirm(){if(!current.value||!choice.value)return;if(choice.value==='supplement')emit('manual',current.value);else void resolve(current.value,choice.value);}
onBeforeUnmount(()=>{disposed=true;sequence++;});
</script>
<template>
 <Teleport to="body"><div v-if="open" class="candidate-review-backdrop" @click.self="emit('close')" @keydown.esc.stop="emit('close')">
 <section ref="panel" class="candidate-review-panel" role="dialog" aria-modal="true" aria-label="识别核对" tabindex="-1">
  <header class="candidate-review-header">
   <button v-if="editing" class="plain-icon-button" type="button" aria-label="返回核对" @click="emit('cancelEdit')"><ChevronLeft :size="20"/></button>
   <div><h3>{{editing?'补充指标':'识别核对'}}</h3><span v-if="!editing">{{current?.resolution ? '已处理' : pending.length ? `待核对 ${Math.max(0,index)+1} / ${pending.length}` : unavailable ? '历史内容待核对' : '核对完成'}}</span></div>
   <nav v-if="!editing&&pending.length>1" aria-label="切换待核对项"><button class="plain-icon-button" type="button" aria-label="上一项" :disabled="busy" @click="move(-1)"><ChevronLeft :size="18"/></button><button class="plain-icon-button" type="button" aria-label="下一项" :disabled="busy" @click="move(1)"><ChevronRight :size="18"/></button></nav>
   <button class="plain-icon-button" type="button" aria-label="关闭识别核对" @click="emit('close')"><X :size="20"/></button>
  </header>
  <div v-if="error" class="candidate-review-error" role="alert">{{error}} <button class="sharing-text-button" :disabled="busy||loading" @click="load">重试</button></div>
  <div v-if="loading&&!items.length" class="candidate-review-empty" role="status">正在读取…</div>
  <div v-if="!editing&&current" class="candidate-review-content" :class="{'is-source-missing':!sourcePages.length}">
   <section class="candidate-review-source" aria-label="原件对照"><ImageViewer v-if="sourcePages.length" :key="current.id" :pages="sourcePages" :visual-box="current.visualBox" :ocr-detail="current.sourceOcr" :highlight-line-ids="current.sourceLineIds" auto-locate embedded @close="emit('close')"/><p v-else class="candidate-review-empty">原件暂不可定位</p></section>
   <section class="candidate-review-decision">
    <div class="candidate-review-excerpt"><span>第 {{current.pageNumber}} 页 · 当前待核对内容</span><p v-if="current.localReading">本地 OCR · {{current.localReading}}</p>
    <small v-if="current.visualBox">虚线框为 AI 估计位置，请核对原件</small>
    <div v-if="current.proposal" class="reading-diff">
      <div><small>当前记录</small><strong>{{previous?[previous.itemName,previous.resultText,previous.unit].filter(Boolean).join(' '):'没有唯一对应项'}}</strong></div>
      <div><small>AI 建议 · 未核实</small><strong>{{current.visionCandidate}}</strong></div>
      <button v-if="canManage&&!current.resolution&&current.pageId" type="button" class="soft-action-button" :disabled="busy" @click="emit('manual',{...current,targetId:previous?.id})">{{previous?'采纳并校对':'填写为新指标'}}</button>
      <label v-if="canManage&&!current.resolution"><input v-model="selected" type="checkbox" :value="current.id" :disabled="busy||reviewing"/>选入批量处理</label>
      <template v-if="picked.length&&canManage">
       <button type="button" class="soft-action-button" :disabled="busy" @click="reviewing=!reviewing">{{reviewing?'取消':'批量核对'}}（{{picked.length}}）</button>
       <div v-if="reviewing"><p v-for="entry in picked" :key="entry.id">第 {{entry.pageNumber}} 页 · {{entry.visionCandidate}} · {{existing(entry)?'保留已有':'忽略'}}</p>
        <button type="button" class="primary-button" :disabled="busy" @click="keepSelected">确认保留现有内容并忽略所选建议</button></div>
      </template>
    </div><p v-else-if="current.visionCandidate">视觉候选（未核实） · {{ current.visionCandidate }}</p><p v-if="current.visionCandidate">{{ current.reason }}</p><h4>{{current.proposal&&!current.text&&!current.referenceText?'请直接核对左侧原件':identifiable?'请核对这段原文':'这条记录没有保留具体原文'}}</h4><blockquote v-if="identifiable&&(current.text||current.referenceText)" class="candidate-review-quote">{{current.text||current.referenceText}}</blockquote><p v-else-if="!identifiable">无法确定具体是哪一项，请反馈此问题，不必猜测或补录。</p><small v-if="identifiable&&!current.sourceVerified">{{hasSourceMarker ? "当前原文参考，请对照原件高亮处。" : "当前原文参考，请对照本页原件。"}}</small><p v-if="identifiable" class="candidate-review-task">这项是否已保存在本报告中？</p></div>
    <template v-if="canManage&&!current.resolution&&identifiable">
     <div class="candidate-review-choices" role="group" aria-label="选择处理方式">
      <strong class="candidate-review-choice-heading">请选择处理方式</strong>
      <button v-if="current.kind==='scalar'" class="soft-action-button" type="button" :aria-pressed="choice==='existing'" :disabled="busy" @click="choice='existing'"><span class="candidate-review-choice-icon"><Link2 :size="20"/></span><span>已有结果</span><span class="candidate-review-choice-indicator" aria-hidden="true"><Check v-if="choice==='existing'" :size="16"/></span></button>
      <button v-if="current.kind==='scalar'" class="soft-action-button" type="button" :aria-pressed="choice==='supplement'" :disabled="busy" @click="choice='supplement'"><span class="candidate-review-choice-icon"><Plus :size="20"/></span><span>补充指标</span><span class="candidate-review-choice-indicator" aria-hidden="true"><Check v-if="choice==='supplement'" :size="16"/></span></button>
      <button class="soft-action-button" type="button" :aria-pressed="choice==='not_indicator'" :disabled="busy" @click="choice='not_indicator'"><span class="candidate-review-choice-icon"><Minus :size="20"/></span><span>无需补充</span><span class="candidate-review-choice-indicator" aria-hidden="true"><Check v-if="choice==='not_indicator'" :size="16"/></span></button>
     </div>
     <div v-if="choice==='existing'" class="candidate-review-existing"><input v-model="query" type="search" aria-label="搜索已有指标" placeholder="搜索本报告指标"/><FormSelect v-model="selectedId" :options="options" :disabled="busy" aria-label="选择对应指标" placeholder="选择对应指标" empty-text="没有匹配指标"/></div>
    </template>
    <div v-else-if="current.resolution" class="candidate-review-resolved"><Check :size="18"/>已处理 <button v-if="canManage" class="sharing-text-button" :disabled="busy" @click="resolve(current,'undo')">撤销</button></div>
   </section>
  </div>
  <div v-else-if="!editing&&!loading" class="candidate-review-empty"><Check v-if="!unavailable" :size="28"/><strong>{{unavailable?'部分历史记录不可读取':'本轮核对已完成'}}</strong><span v-if="unavailable">{{unavailable}} 处内容需对照原件或反馈处理</span></div>
  <div v-show="editing" :id="editorTarget" class="candidate-review-editor"></div>
  <details v-if="!editing&&processed.length" class="candidate-review-history"><summary>已处理 {{processed.length}} 项</summary><button v-for="item in processed" :key="item.id" class="sharing-text-button" @click="activeId=item.id">第 {{item.pageNumber}} 页 · 查看记录</button></details>
  <footer v-if="!editing" class="candidate-review-footer">
   <div class="candidate-review-more"><button class="plain-icon-button" type="button" aria-label="更多操作" :aria-expanded="more" @click="more=!more"><MoreHorizontal :size="20"/></button><div v-if="more" class="candidate-review-menu"><button v-if="canManage" class="soft-action-button" type="button" @click="emit('feedback',current||undefined)">反馈问题</button><button class="soft-action-button" type="button" @click="emit('close')">关闭核对</button></div></div>
   <button class="soft-action-button" type="button" :disabled="busy" @click="pending.length>1?move(1):emit('close')">稍后处理</button>
   <button v-if="current&&!current.resolution&&canManage&&identifiable" class="primary-button" type="button" :disabled="busy||!choice||(choice==='existing'&&!selectedId)" @click="confirm">{{busy?'保存中':choice==='existing'?'确认关联':choice==='supplement'?'继续填写':'确认'}}</button>
   <button v-else-if="current&&!current.resolution&&canManage" class="primary-button" type="button" @click="emit('feedback',current)">反馈此问题</button>
   <button v-else class="primary-button" type="button" @click="emit('close')">完成</button>
  </footer>
 </section></div></Teleport>
</template>
<style scoped>
.candidate-review-backdrop{position:fixed;inset:0;z-index:110;background:var(--overlay);display:flex;justify-content:center;align-items:center;padding:24px}.candidate-review-panel{width:min(1100px,100%);height:min(800px,92vh);height:min(800px,92dvh);border-radius:16px;overflow:hidden;background:var(--surface);color:var(--ink);display:flex;flex-direction:column;min-width:0;outline:none}.candidate-review-header{display:flex;gap:12px;align-items:center;padding:14px 20px;border-bottom:1px solid var(--line);flex-shrink:0}.candidate-review-header>div{flex:1;min-width:0}.candidate-review-header h3{font-size:16px;margin:0}.candidate-review-header span{font-size:12px;color:var(--muted)}.candidate-review-header nav{display:flex}.candidate-review-content{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1.3fr) minmax(260px,1fr);gap:20px;padding:20px;overflow:auto}.candidate-review-source{min-height:260px;min-width:0;overflow:hidden}.candidate-review-decision{min-width:0;display:flex;flex-direction:column;gap:12px;overflow:auto}.candidate-review-excerpt>span,.candidate-review-excerpt small{font-size:12px;color:var(--muted)}.candidate-review-excerpt p{font-size:14px;line-height:1.7;white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0}.candidate-review-choices{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}.candidate-review-choices>button{display:flex;align-items:center;gap:10px;min-height:48px;padding:12px;border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:10px;text-align:left;font:inherit}.candidate-review-choices>button[aria-pressed=true]{border-color:var(--brand);background:var(--brand-softer);color:var(--brand-strong)}.candidate-review-existing{display:grid;gap:10px}.candidate-review-existing input{width:100%;min-width:0;height:44px;border:1px solid var(--line);border-radius:10px;padding:0 12px;background:var(--surface);color:var(--ink)}.candidate-review-empty{flex:1;min-height:120px;display:flex;flex-direction:column;gap:10px;align-items:center;justify-content:center;padding:24px;color:var(--muted);text-align:center}.candidate-review-history{padding:10px 20px;border-top:1px solid var(--line);max-height:120px;overflow:auto;font-size:12px;color:var(--muted)}.candidate-review-history button{display:block;margin-top:8px}.candidate-review-footer{display:flex;align-items:center;gap:10px;padding:12px 20px calc(12px + var(--safe-bottom,0px));border-top:1px solid var(--line);flex-shrink:0}.candidate-review-more{position:relative;margin-right:auto}.candidate-review-menu{position:absolute;bottom:calc(100% + 8px);left:0;display:grid;min-width:130px;padding:6px;border:1px solid var(--line);border-radius:10px;background:var(--surface);box-shadow:var(--shadow-s)}.candidate-review-menu button{min-height:40px;padding:8px;border:0;background:none;color:var(--ink);text-align:left;white-space:nowrap}.candidate-review-error{padding:10px 20px;background:var(--danger-soft);color:var(--danger);font-size:12px}.candidate-review-editor{flex:1;min-height:0;overflow:auto}.candidate-review-resolved{display:flex;align-items:center;gap:8px;color:var(--green-ok)}@media(max-width:760px),(hover:none) and (pointer:coarse){.candidate-review-backdrop{padding:0}.candidate-review-panel{width:100%;height:100%;border-radius:0}.candidate-review-header{padding:10px 12px}.candidate-review-content{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(280px,52vh) auto;gap:16px;padding:12px}.candidate-review-decision{overflow:visible}.candidate-review-footer{padding:10px 12px calc(10px + var(--safe-bottom,0px))}.candidate-review-history{padding:10px 12px}}
.candidate-review-content.is-source-missing{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr)}.is-source-missing .candidate-review-source{min-height:0}.is-source-missing .candidate-review-empty{min-height:0;padding:8px}.is-source-missing .candidate-review-decision{width:100%;max-width:640px;justify-self:center;align-self:start}
.candidate-review-excerpt h4{font-size:16px;line-height:1.5;margin:8px 0}.candidate-review-excerpt .candidate-review-task{font-weight:600;margin-top:16px}
.candidate-review-quote{margin:12px 0;padding:12px 14px;border-left:3px solid var(--brand);border-radius:0 10px 10px 0;background:var(--fill-2);color:var(--ink);font-size:14px;line-height:1.75;white-space:pre-wrap;overflow-wrap:anywhere}
.candidate-review-choices>.soft-action-button{justify-content:flex-start;min-height:44px;padding:0 14px;border:1px solid transparent;border-radius:999px;background:var(--brand-softer);font-size:12px;font-weight:700}
.candidate-review-choices>.soft-action-button[aria-pressed=true]{border-color:var(--brand);background:var(--brand-soft);color:var(--brand-strong)}
.candidate-review-footer>.soft-action-button{min-height:40px;padding-inline:18px;justify-content:center}
.candidate-review-menu .soft-action-button{background:transparent;border-radius:8px;font:inherit}
.candidate-review-content{gap:16px;padding:12px}.candidate-review-source{border:1px solid var(--line);border-radius:12px;background:var(--fill-2)}.is-source-missing .candidate-review-source{border:0}
.candidate-review-choice-heading{grid-column:1/-1;font-size:12px;font-weight:600;color:var(--ink);margin-bottom:2px}
.candidate-review-choices>.soft-action-button{position:relative;flex-direction:column;justify-content:center;min-width:0;min-height:64px;padding:6px 4px;border:1px solid var(--line-strong);border-radius:var(--radius-m);background:var(--surface);color:var(--ink);font-size:12px;gap:4px;white-space:nowrap;text-align:center;transition:background .15s,border-color .15s,box-shadow .15s}
.candidate-review-choices>.soft-action-button:hover:not(:disabled){border-color:var(--brand);background:var(--brand-softer)}
.candidate-review-choices>.soft-action-button[aria-pressed=true]{border-color:var(--brand);background:var(--brand-soft);box-shadow:inset 0 0 0 1px var(--brand);color:var(--brand-strong)}
.candidate-review-choice-icon{display:grid;place-items:center;flex:0 0 24px;width:24px;height:24px;border-radius:6px;background:var(--brand-softer);color:var(--brand-strong)}
.candidate-review-choice-indicator{position:absolute;top:5px;right:5px;display:grid;place-items:center;width:16px;height:16px;border:1px solid transparent;border-radius:50%;background:transparent}
[aria-pressed=true]>.candidate-review-choice-indicator{background:var(--brand);border-color:var(--brand);color:var(--surface)}
</style>

<style scoped>
.reading-diff{display:grid;gap:10px;margin:12px 0;overflow-wrap:anywhere}
.reading-diff>div{display:grid;gap:5px;border-left:3px solid currentColor;padding:6px 12px}
.reading-diff>div:nth-child(2){border-color:var(--primary,#16836d);background:rgba(22,131,109,.07)}
.reading-diff label{display:flex;align-items:center;gap:8px;font-size:14px}
.reading-diff button{white-space:normal;height:auto;min-height:36px}
</style>
