<script setup lang="ts">
import {computed,ref} from 'vue';
import {request} from '../utils/api';
type Page={number:number;state:'ready'|'pending'|'skipped';pending:number;summary:string;
  rows:Array<{name:string;value:string;unit:string|null;source:string}>};
const props=defineProps<{jobId:string}>();
const pages=ref<Page[]>([]),busy=ref(false),error=ref(''),open=ref(false);
const ready=computed(()=>pages.value.filter(p=>p.state==='ready'));
const remaining=computed(()=>pages.value.filter(p=>p.state==='pending').map(p=>p.number));
async function toggle(){
  if(open.value){open.value=false;pages.value=[];return;}
  if(busy.value)return;
  busy.value=true;
  error.value='';
  try{
    pages.value=(await request<{pages:Page[]}>(`jobs/${props.jobId}/original-preview`)).pages;
    open.value=true;
  }catch{error.value='无法获取本次预览，请刷新报告后重试。';}
  finally{busy.value=false;}
}
</script>
<template>
  <section class="page-preview" aria-label="原件直读部分结果">
    <header><strong>原件直读未全部完成</strong>
      <button type="button" class="sharing-text-button" :aria-expanded="open" :disabled="busy" @click="toggle">{{busy?'正在读取…':open?'收起预览':'预览已完成页'}}</button>
    </header>
    <p>结果尚未写入报告。重试只发送未完成或已变更的页面，可能产生费用。</p>
    <p v-if="error" role="alert">{{error}}</p>
    <template v-if="open">
      <p>可预览 {{ready.length}} 页 · 本地跳过 {{pages.length-ready.length-remaining.length}} 页</p>
      <p v-if="remaining.length">需重试或重新识别第 {{remaining.join('、')}} 页</p>
      <details v-for="page in ready" :key="page.number">
        <summary>第 {{page.number}} 页 · {{page.rows.length}} 项读数 <span v-if="page.pending"> · {{page.pending}} 处待核对</span></summary>
        <p v-if="page.summary">{{page.summary}}</p>
        <p v-if="!page.rows.length&&!page.summary">本页没有可预览的读数或结论。</p>
        <div v-for="(row,i) in page.rows" :key="i" class="reading">
          <span>{{row.name}}</span><strong>{{row.value}} {{row.unit}}</strong><small>{{row.source}}</small>
        </div>
      </details>
    </template>
  </section>
</template>
<style scoped>
.page-preview{margin:12px 0;padding:14px;border:1px solid var(--border,#d7dedc);border-radius:12px;overflow-wrap:anywhere}
header,.reading{display:flex;align-items:center;gap:10px;justify-content:space-between;flex-wrap:wrap}
p,small{color:var(--text-secondary,inherit);font-size:14px;white-space:pre-line;margin:7px 0}
summary{cursor:pointer;padding:10px 0;font-weight:600}
details,.reading{border-top:1px solid var(--border,#d7dedc)}
.reading{padding:5px 0;font-size:14px}.reading span{flex:1;min-width:90px}
</style>
