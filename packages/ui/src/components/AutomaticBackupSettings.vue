<script setup lang="ts">
import FormSelect from './FormSelect.vue';
import { computed, onMounted, onBeforeUnmount, onActivated, onDeactivated, ref } from 'vue';
import { DatabaseBackup, LoaderCircle } from '@lucide/vue';
import { request } from '../utils/api';
import { formatDatabaseTime } from '../utils/time';

type Settings={enabled:boolean;frequency:'daily'|'weekly';weekday:number;time:string;timeZone:string;retain:number;rootId:string};
type Task={id:string;status:string;phase:string;createdAt:number;finishedAt:number|null;errorCode:string|null;sizeBytes:number|null};
type State={settings:Settings;nextAt:number|null;directory:string;roots:{id:string;label:string;path:string}[];deployment:string;latest:Task|null;lastSuccess:Task|null;busy:boolean};
const emit=defineEmits<{completed:[]}>();
const state=ref<State|null>(null),settings=ref<Settings|null>(null),error=ref(''),message=ref('');
const frequencyOptions = [{ value: 'daily', label: '每天' }, { value: 'weekly', label: '每周' }];
const weekdayOptions = ['周日','周一','周二','周三','周四','周五','周六'].map((label, index) => ({ value: String(index), label }));
const retainOptions = [3, 7, 14, 30].map(count => ({ value: String(count), label: `最近 ${count} 份` }));
const rootOptions = computed(() => (state.value?.roots ?? []).map(root => ({
  value: root.id, label: `${root.label} · ${root.path}`
})));
const loading=ref(false),saving=ref(false),running=ref(false);
let timer:ReturnType<typeof setInterval>|undefined,disposed=false,loaded=false,lastCompleted:string|null=null;
const phaseText:Record<string,string>={waiting:'等待执行',snapshot:'准备数据库快照',copying:'复制档案快照，写入暂时受限',checksumming:'校验快照文件',compressing:'压缩备份',verifying:'校验完整备份',publishing:'保存备份记录',completed:'备份成功',failed:'备份失败',interrupted:'备份已中断',skipped:'本次已跳过',retrying:'等待重试',plan_changed:'计划已更新，本次取消',superseded:'已合并至最近一次补跑'};
const errorText:Record<string,string>={ENOSPC:'备份空间不足，请释放空间或选择其他目录。',EACCES:'目录或原件不可访问，请检查权限。',EPERM:'目录或原件不可访问，请检查权限。',EROFS:'备份目录只读，请检查挂载状态。',ENOENT:'备份目录或原件不可用，请检查挂载状态。',EIO:'存储读写失败，请检查磁盘。',BACKUP_DESTINATION_UNAVAILABLE:'备份目录不可用或已变化，请重新选择目录并保存。',BACKUP_INTERRUPTED:'上次备份被中断，可以重新运行。',BACKUP_BUSY_TIMEOUT:'等待现有任务超过六小时，本次已跳过。'};
function time(value:number|null|undefined){return value?formatDatabaseTime(new Date(value).toISOString()):'暂无';}
function size(bytes:number|null){return bytes===null?'':bytes<1048576?`${(bytes/1024).toFixed(1)} KB`:`${(bytes/1048576).toFixed(1)} MB`;}
async function load(initial=false){
  if(loading.value)return;loading.value=true;
  try{
    const result=await request<State>('backups/schedule');if(disposed)return;
    state.value=result;
    if(initial||!loaded){settings.value={...result.settings};if(!result.nextAt&&!result.latest&&!result.settings.enabled)settings.value.timeZone=Intl.DateTimeFormat().resolvedOptions().timeZone;loaded=true;}
    if(result.latest?.status==='succeeded'&&lastCompleted!==result.latest.id){if(lastCompleted!==null||!initial)emit('completed');lastCompleted=result.latest.id;}
    if(initial)error.value='';
  }catch(cause){if(!disposed)error.value=cause instanceof Error?cause.message:'自动备份设置加载失败';}
  finally{loading.value=false;}
}
async function save(){
  if(!settings.value||saving.value)return;saving.value=true;error.value='';message.value='';
  try{const result=await request<State>('backups/schedule',{method:'PUT',body:JSON.stringify(settings.value)});if(disposed)return;state.value=result;settings.value={...result.settings};message.value='自动备份设置已保存';}
  catch(cause){error.value=cause instanceof Error?cause.message:'设置保存失败';}finally{saving.value=false;}
}
async function run(){
  if(running.value)return;running.value=true;error.value='';message.value='';
  try{await request('backups/schedule/run',{method:'POST'});message.value='已提交备份任务，关闭页面后仍会继续执行。';await load();}
  catch(cause){error.value=cause instanceof Error?cause.message:'备份任务提交失败';}finally{running.value=false;}
}
function startPolling(){disposed=false;if(timer)return;void load(!loaded);timer=setInterval(()=>void load(),5000);}
function stopPolling(){disposed=true;if(timer)clearInterval(timer);timer=undefined;}
onMounted(startPolling);onActivated(startPolling);onDeactivated(stopPolling);onBeforeUnmount(stopPolling);
</script>
<template>
  <section class="settings-band automatic-backup-card">
    <header><DatabaseBackup :size="20"/><div><h3>自动备份</h3><p>按计划保存全部档案、报告原件、附件、配置和密钥，每份备份均可独立恢复。</p></div></header>
    <form v-if="settings && state" class="settings-form automatic-backup-form" @submit.prevent="save">
      <label class="toggle-row"><div><strong>启用定时完整备份</strong><span>保存后按计划运行</span></div><input v-model="settings.enabled" class="switch" type="checkbox"/></label>
      <div class="automatic-backup-fields">
        <label>备份频率
          <FormSelect aria-label="备份频率" v-model="settings.frequency" :options="frequencyOptions" />
        </label>
        <label v-if="settings.frequency==='weekly'">星期
          <FormSelect aria-label="星期" :model-value="String(settings.weekday)" :options="weekdayOptions" @update:model-value="settings.weekday = Number($event)" />
        </label>
        <label>执行时间<input v-model="settings.time" type="time" required/></label>
        <label>固定时区<input v-model.trim="settings.timeZone" aria-label="固定时区" placeholder="Asia/Shanghai" required/><small>使用 IANA 时区名称，不随访问设备变化。</small></label>
        <label>保留成功备份
          <FormSelect aria-label="保留成功备份" :model-value="String(settings.retain)" :options="retainOptions" @update:model-value="settings.retain = Number($event)" />
        </label>
        <label class="automatic-backup-directory">保存位置
          <FormSelect aria-label="保存位置" v-model="settings.rootId" :options="rootOptions" placeholder="原目录当前不可用，请重新选择" />
        </label>
      </div>
      <p class="preview-hint">{{ state.deployment==='fnos'?'独立目录需先授予应用读写权限。':'独立目录可挂载到 /backups，或通过 IMPORT_ROOTS 配置可写挂载。' }} 备份会存入专用子目录，目录失效时不会自动改存其他位置。</p>
      <p class="preview-hint">只在新备份成功后清理超出份数的自动备份，保留手动备份和恢复前安全备份。同一磁盘上的备份不能防止整盘损坏。备份包未加密，请仅保存在可信目录。</p>
      <div class="form-actions"><button class="primary-button" type="submit" :disabled="saving"><LoaderCircle v-if="saving" class="spin-icon" :size="16"/>{{ saving?'保存中':'保存设置' }}</button><button class="secondary-button" type="button" :disabled="running || saving || state.busy || ['waiting','running'].includes(state.latest?.status||'')" @click="run">{{ running?'提交中':'立即运行一次' }}</button></div>
      <dl class="automatic-backup-status" aria-live="polite">
        <div><dt>实际保存目录</dt><dd>{{ state.directory }}</dd></div>
        <div><dt>下次执行</dt><dd>{{ state.settings.enabled?time(state.nextAt):'未启用' }}</dd></div>
        <div><dt>最近成功</dt><dd>{{ time(state.lastSuccess?.finishedAt) }}<template v-if="state.lastSuccess"> · {{ size(state.lastSuccess.sizeBytes) }}</template></dd></div>
        <div v-if="state.latest"><dt>最近尝试</dt><dd>{{ time(state.latest.createdAt) }} · {{ phaseText[state.latest.phase]||'等待执行' }}</dd></div>
      </dl>
      <p v-if="state.latest?.errorCode" class="inline-panel-error">{{ errorText[state.latest.errorCode]||'备份未完成，请检查存储状态后重试。' }}</p>
    </form>
    <div v-else class="settings-form"><p class="preview-hint">{{ loading?'正在加载自动备份设置…':'自动备份设置尚未加载' }}</p><button v-if="!loading" class="secondary-button" @click="load(true)">重新加载</button></div>
    <p v-if="error" class="inline-panel-error" role="alert">{{ error }}</p><p v-if="message" class="preview-hint" role="status">{{ message }}</p>
  </section>
</template>
<style scoped>
.automatic-backup-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.automatic-backup-fields label{display:flex;flex-direction:column;gap:6px;min-width:0}.automatic-backup-fields input{width:100%;min-width:0;box-sizing:border-box}.automatic-backup-fields small{color:var(--muted);font-size:12px}.automatic-backup-directory{grid-column:1/-1}.automatic-backup-status{margin:0;display:grid;gap:10px}.automatic-backup-status div{display:grid;grid-template-columns:100px minmax(0,1fr);gap:12px}.automatic-backup-status dt{color:var(--muted)}.automatic-backup-status dd{margin:0;overflow-wrap:anywhere}.automatic-backup-card>.preview-hint,.automatic-backup-card>.inline-panel-error{margin:0 20px 16px}@media(max-width:600px){.automatic-backup-fields{grid-template-columns:minmax(0,1fr)}.automatic-backup-status div{grid-template-columns:1fr;gap:4px}.automatic-backup-form .form-actions{flex-wrap:wrap}}
</style>
