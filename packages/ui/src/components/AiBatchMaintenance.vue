<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, ref, watch } from 'vue';
import { Bot, RefreshCw } from '@lucide/vue';
import { useAppContext } from '../composables/useAppContext';
import { useConfirm } from '../composables/useConfirm';
import { request } from '../utils/api';
import { createSubmissionKey } from '../utils/submission-key';

type Preview = { originalReadTarget?: string; memberId: string; mode: 'failed' | 'all'; scanned: number; eligible: number; reportIds: string[] };
type Result = { queued: number; skipped: number };
const app = useAppContext();
const confirm = useConfirm();
const submission = createSubmissionKey();
const mode = ref<'failed' | 'all'>('failed');
const busy = ref(false);
const error = ref('');
const result = ref<Result | null>(null);
let pending: { preview: Preview; requestKey: string } | null = null;
const writable = computed(() => Boolean(app.session.value?.isAdmin && app.selectedMemberId.value && app.selectedMember.value?.permission === 'manager'));
let generation = 0;
let active = true;
let confirmationRun: (() => Promise<void>) | null = null;
function reset() {
  generation++; busy.value = false; error.value = ''; result.value = null; pending = null; submission.reset();
  if (confirm.state.value?.run === confirmationRun) confirm.cancel();
  confirmationRun = null;
}
watch([app.selectedMemberId, mode, writable], reset, { flush: 'sync' });
onActivated(() => { active = true; });
onDeactivated(() => { active = false; reset(); });
onBeforeUnmount(() => { active = false; reset(); });

async function preview() {
  if (busy.value || !writable.value) return;
  const token = ++generation;
  const memberId = app.selectedMemberId.value;
  const selectedMode = mode.value;
  const current = () => active && token === generation && writable.value && memberId === app.selectedMemberId.value;
  busy.value = true; error.value = ''; result.value = null;
  try {
    const value = pending?.preview || await request<Preview>('maintenance/ai-batch/preview', { method: 'POST', body: JSON.stringify({ memberId, mode: selectedMode }) });
    if (!current()) return;
    if (value.memberId !== memberId || value.mode !== selectedMode) throw Error('整理范围已变化，请重新预览');
    if (!value.eligible) { error.value = '当前范围没有可整理的报告。正在处理、缺少识别文字或需要先处理其他问题的报告会跳过。'; busy.value = false; return; }
    const body = { memberId, mode: selectedMode, reportIds: value.reportIds, originalReadTarget: value.originalReadTarget };
    const requestKey = pending?.requestKey || submission.forRequest('maintenance.ai-batch', body);
    const confirmation = {
      title: selectedMode === 'failed' ? '批量重试失败的 AI 整理' : '全部重新 AI 整理',
      message: [
        `确认批量处理「${app.selectedMember.value?.displayName || '当前成员'}」的报告？`,
        '',
        `· 处理范围：${selectedMode === 'failed' ? '仅重试失败的 AI 整理' : '全部重新整理，包括已成功的报告'}。`,
        `· 本次数量：扫描 ${value.scanned} 份，预计整理 ${value.eligible} 份报告，跳过 ${value.scanned - value.eligible} 份。`,
        value.originalReadTarget
          ? `· 原件直读将向 ${value.originalReadTarget} 发送上述报告的待识别页面图片，可能包含姓名、证件号等未脱敏信息。请确认已获授权并接受逐页计费风险。`
          : '· 处理方式：复用已有 OCR 文字，不重新识别原件。',
        '· 模型费用：使用当前 AI 配置，可能产生模型费用。',
        '· 已有结果：新结果完整成功前继续保留，整理失败不会覆盖旧结果。',
        '· 人工校对：手工修改的内容保留，不会被 AI 自动覆盖。',
        '· 跳过条件：正在处理、缺少文字、本地识别失败、补页或重复核对未完成的报告不进入队列。',
        '· 后台执行：提交时再次核对状态，加入队列后可离开页面，在报告处理进度和 AI 审计查看结果。'
      ].join('\n'),
      confirmText: '加入后台队列',
      onCancel: () => { if (current()) busy.value = false; },
      run: async () => {
        if (!current()) return;
        pending = { preview: value, requestKey };
        try {
          const next = await request<Result>('maintenance/ai-batch', { method: 'POST', body: JSON.stringify({ ...body, requestKey }) });
          if (!current()) return;
          result.value = next; pending = null; submission.reset(); app.notifyDataChanged();
        } catch (cause) {
          if (current()) {
            error.value = cause instanceof Error ? cause.message : '批量整理提交失败';
            if (error.value.includes('重新预览')) { pending = null; submission.reset(); }
          }
        }
        finally { if (current()) busy.value = false; }
      }
    };
    confirmationRun = confirmation.run;
    confirm.ask(confirmation);
  } catch (cause) {
    if (current()) { error.value = cause instanceof Error ? cause.message : '无法预览整理范围'; busy.value = false; }
  }
}
</script>

<template>
  <section class="maintenance-tool ai-batch-maintenance">
    <header><div><Bot :size="20" /><div><h4>批量 AI 整理</h4><p>为当前成员批量重试失败报告，或重新整理全部报告</p></div></div></header>
    <p>当前成员：{{ app.selectedMember.value?.displayName || '尚未选择' }}</p>
    <p v-if="!writable" class="preview-hint">请选择有管理权限的成员。</p>
    <fieldset :disabled="busy || !writable" class="ai-batch-options">
      <legend>整理范围</legend>
      <label><input v-model="mode" type="radio" value="failed" />仅重试失败</label>
      <label><input v-model="mode" type="radio" value="all" />全部重新整理（包括成功报告）</label>
    </fieldset>
    <p class="preview-hint">使用当前 AI 配置，可能产生模型费用。开启原件直读时将发送所有入选报告的页面图片。任务在后台继续，可在报告处理进度和 AI 审计查看。</p>
    <button class="maintenance-action" type="button" :disabled="busy || !writable" :aria-busy="busy" @click="preview"><RefreshCw :size="16" :class="{ 'spin-icon': busy }" />{{ busy ? '正在核对…' : pending ? '重试提交' : '预览整理范围' }}</button>
    <p v-if="error" role="alert" class="inline-panel-error">{{ error }}</p>
    <p v-if="result" role="status">已加入队列 {{ result.queued }} 份，因状态变化跳过 {{ result.skipped }} 份。可离开页面，任务将在后台继续。</p>
  </section>
</template>

<style scoped>
.ai-batch-maintenance { padding-bottom: 18px; }
.ai-batch-maintenance header { padding: 19px 2px 8px; }
.ai-batch-maintenance header > div { display: flex; align-items: center; gap: 14px; min-width: 0; }
.ai-batch-maintenance header svg { box-sizing: content-box; flex-shrink: 0; padding: 11px; border-radius: 13px; background: var(--brand-softer); color: var(--brand); }
.ai-batch-maintenance h4 { margin: 0; font-size: 16px; font-weight: 600; line-height: 1.6; }
.ai-batch-maintenance p { margin: 8px 0; color: var(--muted); font-size: 12px; line-height: 1.6; }
.ai-batch-maintenance .inline-panel-error { color: var(--danger); }
.ai-batch-maintenance .maintenance-action { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 36px; padding: 0 12px; border: 0; border-radius: 9px; background: var(--brand-soft); color: var(--brand-strong); font-size: 12px; font-weight: 600; cursor: pointer; }
.ai-batch-maintenance .maintenance-action:hover:not(:disabled) { background: var(--brand-soft-hover); }
.ai-batch-maintenance .maintenance-action:focus-visible { outline: 2px solid var(--brand); outline-offset: 3px; }
.ai-batch-maintenance .maintenance-action:disabled { opacity: .55; cursor: wait; }
.ai-batch-options { display: flex; flex-wrap: wrap; gap: 12px 20px; border: 0; padding: 0; margin: 12px 0; }
.ai-batch-options legend { margin-bottom: 8px; }
.ai-batch-options label { display: flex; align-items: center; gap: 6px; }
.ai-batch-options input { accent-color: var(--brand); }
@media (max-width: 760px) { .ai-batch-maintenance header svg { padding: 8px; border-radius: 11px; } }
</style>
