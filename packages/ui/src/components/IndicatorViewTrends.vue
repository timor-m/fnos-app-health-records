<script setup lang="ts">
import {computed,defineAsyncComponent,onBeforeUnmount,ref,watch,nextTick} from 'vue';
import IndicatorViewIcon from './IndicatorViewIcon.vue';
import {request} from '../utils/api';
import {useAppContext} from '../composables/useAppContext';
import type {IndicatorView} from '../../../shared/indicator-views';
import type {TrendSeries} from '../types/api';
const TrendsPage=defineAsyncComponent(()=>import('../pages/TrendsPage.vue'));
const props=defineProps<{views:IndicatorView[]}>();
const app=useAppContext();
const tabs=ref<Array<{key:string;viewId:string;indicatorKey:string;label:string}>>([]);
const cardHost=ref<HTMLElement|null>(null),reservedHeight=ref(280);
const viewport=ref<HTMLElement|null>(null),tabBar=ref<HTMLElement|null>(null);
function rememberHeight(){
 reservedHeight.value=Math.max(reservedHeight.value,cardHost.value?.getBoundingClientRect().height||0);
}
function revealTab(index:number){
 const button=tabBar.value?.querySelectorAll('button')[index];
 if(button&&tabBar.value)tabBar.value.scrollTo({left:Math.max(0,button.offsetLeft-tabBar.value.offsetLeft-(tabBar.value.clientWidth-button.clientWidth)/2),behavior:'smooth'});
}
function selectTab(key:string){
 rememberHeight();chosen.value=key;
 const index=tabs.value.findIndex(tab=>tab.key===key),host=viewport.value;
 if(host)host.scrollTo({left:index*host.clientWidth,behavior:'smooth'});
 revealTab(index);
}
function slideChanged(){
 const host=viewport.value;if(!host||!host.clientWidth)return;
 const index=Math.round(host.scrollLeft/host.clientWidth),tab=tabs.value[index];
 if(tab&&tab.key!==chosen.value){rememberHeight();chosen.value=tab.key;revealTab(index);}
}
const chosen=ref(''),loading=ref(false),error=ref('');
let sequence=0;
let resizeObserver:ResizeObserver|undefined;
onBeforeUnmount(()=>{sequence++;resizeObserver?.disconnect();});
watch(viewport,async host=>{
 resizeObserver?.disconnect();if(!host)return;
 await nextTick();
 const align=()=>{host.scrollLeft=Math.max(0,tabs.value.findIndex(tab=>tab.key===chosen.value))*host.clientWidth;};
 align();
 if(typeof ResizeObserver!=='undefined'){resizeObserver=new ResizeObserver(align);resizeObserver.observe(host);}
});
const current=computed(()=>tabs.value.find(tab=>tab.key===chosen.value)||tabs.value[0]);
async function load(){
 const token=++sequence;loading.value=true;error.value='';tabs.value=[];
 try{
 const values=await Promise.all(props.views.map(async view=>{
 const series=await request<TrendSeries[]>('indicator-views/'+encodeURIComponent(view.id)+'?trends=true');
 return series.map(item=>({key:JSON.stringify([view.id,item.indicatorKey,item.unit]),viewId:view.id,indicatorKey:item.indicatorKey,label:item.name}));
 }));
 if(token!==sequence)return;tabs.value=values.flat();if(!tabs.value.some(tab=>tab.key===chosen.value))chosen.value=tabs.value[0]?.key||'';

 }catch(e){if(token===sequence)error.value=(e as Error).message;}
 finally{if(token===sequence)loading.value=false;}
}
watch(()=>[app.selectedMemberId.value,JSON.stringify(props.views.map(view=>[view.id,view.version]))],()=>void load(),{immediate:true});
</script>
<template>
 <section class="indicator-view-trends settings-band" aria-label="指标数据">
  <header><h3><IndicatorViewIcon :size="16"/>指标数据</h3></header>
  <div class="indicator-data-body">
  <p v-if="loading" class="muted" role="status">正在读取指标趋势…</p>
  <p v-else-if="error" class="inline-panel-error" role="alert">{{error}}<button class="soft-action-button" @click="load">重试</button></p>
  <template v-else-if="current">
   <div ref="tabBar" class="indicator-trend-tabs" role="group" aria-label="指标切换"><button v-for="tab in tabs" :key="tab.key" class="soft-action-button" :aria-pressed="current.key===tab.key" @click="selectTab(tab.key)">{{tab.label}}</button></div>
   <div ref="viewport" class="indicator-swiper" aria-label="左右滑动切换指标" @scroll.passive="slideChanged">
    <div v-for="tab in tabs" :key="tab.key" class="indicator-slide" :style="{minHeight:reservedHeight+'px'}" :aria-hidden="current.key!==tab.key" :inert="current.key!==tab.key||undefined">
     <div v-if="current.key===tab.key" :ref="element=>{cardHost=element as HTMLElement|null}" class="indicator-card-slot"><TrendsPage embedded :fixed-view-id="tab.viewId" :focused-indicator-key="tab.indicatorKey"/></div>
     <div v-else class="indicator-slide-placeholder" aria-hidden="true"/>
    </div>
   </div>
  </template>
  <p v-else class="muted">所选结果尚无可用于趋势的数据，请核对来源和检查时间。</p>
  </div>
 </section>
</template>
<style scoped>
.indicator-view-trends{min-width:0;margin:0;box-shadow:none}.indicator-view-trends>header{display:flex;align-items:center;gap:8px;min-height:44px;padding:10px 12px}.indicator-view-trends h3{display:flex;align-items:center;gap:6px;margin:0;font-size:16px;line-height:22px;font-weight:500}.indicator-data-body{display:grid;gap:12px;min-width:0;padding:10px 12px 12px}.indicator-card-slot{min-width:0}.indicator-trend-tabs{display:flex;gap:6px;max-width:100%;flex-wrap:nowrap;overflow-x:auto;overscroll-behavior-x:contain;touch-action:pan-x;padding:2px}.indicator-trend-tabs button{flex-shrink:0}.indicator-trend-tabs button[aria-pressed=true]{background:var(--brand);color:#fff}
</style>

<style scoped>
.indicator-swiper{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;overscroll-behavior-x:contain;scrollbar-width:none;min-width:0;max-width:100%;align-items:flex-start}.indicator-swiper::-webkit-scrollbar{display:none}.indicator-slide{flex:0 0 100%;width:100%;min-width:0;scroll-snap-align:start;scroll-snap-stop:always}.indicator-slide-placeholder{height:260px;background:var(--surface);border-radius:var(--radius-s)}
</style>
