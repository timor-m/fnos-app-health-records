<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onDeactivated,ref,watch} from 'vue';
import {RouterLink} from 'vue-router';
import {ChevronRight,Eye,EyeOff,UserRound,X} from '@lucide/vue';
import type {HealthMember} from '../types/api';
import {useScrollLock} from '../composables/useScrollLock';
import {generatedAge} from '../utils/process-export-summary';
import {readStorage,writeStorage} from '../utils/storage';

const props=defineProps<{member:HealthMember}>();
const privacyStorageKey='health-records:member-profile-hidden';
const hidden=ref(readStorage(privacyStorageKey)==='true'),open=ref(false);
watch(hidden,value=>writeStorage(privacyStorageKey,String(value)),{flush:'sync'});
const panel=ref<HTMLElement|null>(null),opener=ref<HTMLButtonElement|null>(null);
const relationshipLabels:Record<string,string>={self:'本人',spouse:'配偶',child:'子女',parent:'父母',sibling:'兄弟姐妹',other:'其他',shared:'共享档案'};
const sexLabels:Record<string,string>={male:'男',female:'女',unknown:'未知'};
const relationship=computed(()=>relationshipLabels[props.member.relationship]||'其他');
const sex=computed(()=>sexLabels[props.member.sex||'']||'性别未填写');
const age=computed(()=>generatedAge(props.member.birthDate,new Date().toISOString()));
const bloodType=computed(()=>{
  const abo=props.member.bloodTypeAbo,rh=props.member.bloodTypeRh;
  if(!abo&&!rh)return '血型未填写';
  return [abo?`${abo} 型`:'ABO 未填写',rh==='positive'?'Rh 阳性':rh==='negative'?'Rh 阴性':'Rh 未填写'].join(' · ');
});
const privacyLabel=computed(()=>hidden.value?'显示成员资料':'隐藏成员资料');
const fields=computed(()=>[
  {label:'姓名',value:props.member.displayName},
  {label:'家庭关系',value:relationship.value},
  {label:'出生日期',value:props.member.birthDate},
  {label:'年龄',value:age.value},
  {label:'性别',value:sexLabels[props.member.sex||'']},
  {label:'ABO 血型',value:props.member.bloodTypeAbo?`${props.member.bloodTypeAbo} 型`:null},
  {label:'Rh 血型',value:props.member.bloodTypeRh==='positive'?'阳性':props.member.bloodTypeRh==='negative'?'阴性':null},
  {label:'过敏及不良反应',value:props.member.careAllergies},
  {label:'重要病史',value:props.member.careHistory},
  {label:'长期用药',value:props.member.careMedications},
  {label:'备注',value:props.member.notes},
]);
const editTarget=computed(()=>({path:'/me/members',query:{editMember:props.member.id,returnTo:'/overview'}}));
useScrollLock(open);
function close(){open.value=false;}
function keydown(event:KeyboardEvent){
  if(event.key==='Escape'){event.preventDefault();close();return;}
  if(event.key!=='Tab'||!panel.value)return;
  const items=[...panel.value.querySelectorAll<HTMLElement>('button,a[href]')];
  const first=items[0],last=items[items.length - 1];
  if(event.shiftKey&&(document.activeElement===first||document.activeElement===panel.value)){event.preventDefault();last?.focus();}
  else if(!event.shiftKey&&(document.activeElement===last||document.activeElement===panel.value)){event.preventDefault();first?.focus();}
}
watch(open,async visible=>{await nextTick();if(visible&&open.value)panel.value?.focus({preventScroll:true});else if(!visible&&opener.value?.isConnected)opener.value.focus({preventScroll:true});});
watch(()=>props.member.id,close,{flush:'sync'});
onDeactivated(close);
onBeforeUnmount(close);
</script>

<template>
  <section class="member-profile-card" aria-label="当前成员资料">
    <button ref="opener" type="button" class="member-profile-open" aria-label="查看成员资料" aria-haspopup="dialog" :aria-expanded="open" @click="open=true">
      <span class="member-profile-avatar" aria-hidden="true"><UserRound :size="24" /></span>
      <span class="member-profile-summary"><span class="member-profile-label">成员资料</span><strong>{{hidden?'••••':member.displayName}}</strong><span>{{hidden?'•••• · •••• · ••••':`${sex} · ${age==='未填写'?'年龄未填写':age} · ${bloodType}`}}</span></span>
      <ChevronRight :size="18" aria-hidden="true" />
    </button>
    <button class="plain-icon-button member-profile-privacy" type="button" :title="privacyLabel" :aria-label="privacyLabel" :aria-pressed="hidden" @click="hidden=!hidden"><EyeOff v-if="hidden" :size="20" /><Eye v-else :size="20" /></button>
  </section>
  <Teleport to="body">
    <div v-if="open" class="modal-backdrop" @click.self="close">
      <section ref="panel" class="modal-panel record-sheet member-profile-modal" role="dialog" aria-modal="true" aria-label="成员资料" tabindex="-1" @keydown="keydown">
        <span class="sheet-grabber" aria-hidden="true" />
        <header><div><UserRound :size="20" /><h3>成员资料</h3></div><div><button type="button" class="plain-icon-button" :title="privacyLabel" :aria-label="privacyLabel" :aria-pressed="hidden" @click="hidden=!hidden"><EyeOff v-if="hidden" :size="20" /><Eye v-else :size="20" /></button><button type="button" class="plain-icon-button" aria-label="关闭成员资料" @click="close"><X :size="20" /></button></div></header>
        <div class="member-profile-body">
          <p v-if="hidden" class="member-profile-hint">成员资料已隐藏，点击眼睛图标可显示。</p>
          <dl><div v-for="field in fields" :key="field.label"><dt>{{field.label}}</dt><dd>{{hidden?'••••':field.value||'未填写'}}</dd></div></dl>
          <p v-if="!hidden" class="member-profile-hint">过敏信息留空表示未填写，不代表无已知过敏。</p>
        </div>
        <footer v-if="member.permission==='manager'"><span>需要补充或修改？</span><RouterLink :to="editTarget" @click="close">前往编辑成员资料<ChevronRight :size="16" /></RouterLink></footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.member-profile-card { display:flex; align-items:center; min-width:0; padding:6px; border:1px solid var(--line); border-radius:var(--radius-m); background:var(--surface); }
.member-profile-open { display:flex; align-items:center; flex:1; min-width:0; gap:12px; padding:10px; border:0; border-radius:8px; background:transparent; color:var(--ink); text-align:left; font:inherit; cursor:pointer; }
.member-profile-avatar { display:flex; align-items:center; justify-content:center; flex:0 0 44px; height:44px; border-radius:12px; background:var(--brand-soft); color:var(--brand-strong); }
.member-profile-summary { display:grid; flex:1; gap:3px; min-width:0; overflow-wrap:anywhere; }
.member-profile-summary strong { font-size:17px; line-height:24px; font-weight:600; }
.member-profile-summary > span { color:var(--muted); font-size:12px; line-height:18px; }
.member-profile-summary .member-profile-label { color:var(--ink-2); }
.member-profile-open > svg { flex-shrink:0; color:var(--muted); }
.member-profile-privacy { flex:0 0 44px; min-height:44px; margin-right:4px; }
.member-profile-card button:focus-visible { outline:2px solid var(--brand); outline-offset:-2px; }
.member-profile-modal { display:flex; flex-direction:column; width:min(560px,100%); max-height:85vh; overflow:hidden; outline:none; }
.member-profile-modal > header { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-shrink:0; padding:12px 16px; }
.member-profile-modal > header > div { display:flex; align-items:center; gap:8px; }
.member-profile-modal h3 { margin:0; font-size:17px; }
.member-profile-body { padding:4px 16px 16px; min-height:0; overflow-y:auto; overscroll-behavior:contain; }
.member-profile-body dl { margin:0; }
.member-profile-body dl > div { display:grid; grid-template-columns:100px minmax(0,1fr); gap:12px; padding:10px 0; border-bottom:1px solid var(--line); }
.member-profile-body dt { color:var(--muted); font-size:12px; line-height:22px; }
.member-profile-body dd { margin:0; color:var(--ink); font-size:14px; line-height:22px; white-space:pre-wrap; overflow-wrap:anywhere; }
.member-profile-hint { margin:10px 0 0; color:var(--muted); font-size:12px; line-height:20px; }
.member-profile-modal footer { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:4px 12px; flex-shrink:0; padding:10px 16px; border-top:1px solid var(--line); }
.member-profile-modal footer span { color:var(--muted); font-size:12px; }
.member-profile-modal footer a { display:inline-flex; align-items:center; min-height:44px; gap:4px; color:var(--brand-strong); font-size:14px; }
@media(max-width:760px),(pointer:coarse) { .member-profile-open { gap:10px; padding:8px; }.member-profile-summary strong { font-size:16px; }.member-profile-body dl > div { grid-template-columns:84px minmax(0,1fr); }.member-profile-modal { width:100%; } }
</style>
