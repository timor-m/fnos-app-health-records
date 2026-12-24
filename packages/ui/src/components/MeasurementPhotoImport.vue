<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue';
import DateTimePicker from './DateTimePicker.vue';
import { requestUpload } from '../utils/api';
import { useAppContext } from '../composables/useAppContext';
import {
  photoBatchWarnings,
  photoKeys, photoTimeLabels, type PhotoTimeSource,
  type PhotoPreview,
  type PhotoValues,
} from '../../../shared/measurement-photo';
import type { HealthRecordRef } from '../../../shared/health-record-associations';

const emit = defineEmits<{ saved: []; close: []; report: [File, PhotoPreview | undefined] }>();
const props = defineProps<{ initialFile?: File; initialPreview?: PhotoPreview; classifying?: boolean; memberId: string; processId?: string; relatedRecords: HealthRecordRef[] }>();
const app = useAppContext();
type Row = {
  file: File;
  url: string;
  preview?: PhotoPreview;
  values: PhotoValues;
  recordedAt: string;
  timeSource: PhotoTimeSource;
  error: string;
  duplicate: boolean;
  busy: boolean;
  saved: boolean;
  checked: boolean;
};
const rows = ref<Row[]>([]);
const labels = ['收缩压', '舒张压', '脉搏'];
let disposed = false;
function clear() {
  for (const row of rows.value) URL.revokeObjectURL(row.url);
  rows.value = [];
}
onBeforeUnmount(() => {
  disposed = true;
  clear();
});

function send<T>(row: Row, confirmation?: unknown) {
  const body = new FormData();
  body.set('memberId', props.memberId);
  body.set('files', row.file);
  body.set('action', confirmation ? 'confirm' : 'preview');
  if (confirmation) body.set('confirmation', JSON.stringify(confirmation));
  return requestUpload<T>('measurements/photo', body);
}
const batching = ref(false);
const confirmed = ref(false);
const busy = computed(() => batching.value || rows.value.some(row => row.busy));
const remaining = computed(() => rows.value.filter(row => row.preview && !row.saved && !row.duplicate));
const canBatch = computed(() => !busy.value && confirmed.value && remaining.value.length > 0 &&
  remaining.value.every(row => !invalid(row)));
async function saveBatch() {
  if (!canBatch.value) return;
  batching.value = true;
  try {
    for (const row of remaining.value) {
      if (disposed) break;
      await save(row);
    }
  } finally {
    batching.value = false;
    confirmed.value = false;
  }
}
onMounted(() => { if (props.initialFile) void append([props.initialFile], props.initialPreview); });
defineExpose({ append, busy });
async function append(files: File[], preview?: PhotoPreview) {
  if (!files.length) return;
  resetChecks();
  const start = rows.value.length;
  rows.value.push(...files.map((file) => ({
    file,
    url: URL.createObjectURL(file),
    values: {},
    recordedAt: '',
    timeSource: 'upload' as const,
    error: '',
    duplicate: false,
    busy: true,
    saved: false,
    checked: false,
  })));
  for (const row of rows.value.slice(start)) {
    if (disposed) break;
    try {
      const result = preview ?? await send<PhotoPreview>(row);
      row.duplicate = result.duplicate || rows.value.some((other) => other.preview?.digest === result.digest);
      row.preview = result;
      row.values = { ...result.values };
      const date = result.uploadedAt ? new Date(result.uploadedAt) : new Date();
      const local = new Date(date.valueOf() - date.getTimezoneOffset() * 60000).toISOString().slice(0,16);
      row.timeSource = result.time ? 'device' : result.metadata.taken ? 'taken' : 'upload';
      row.recordedAt = result.time || result.metadata.taken || local;
    } catch {
      row.error = '无法读取照片，请检查图片或本地识别服务。';
    } finally {
      row.busy = false;
    }
  }
}
const pending = computed(() => rows.value.some((r) => r.busy && !r.preview));
const warnings = computed(() => rows.value.map((_, i) => photoBatchWarnings(rows.value, i)));
function moveToReport(row: Row) {
  emit('report', row.file, row.preview);
  URL.revokeObjectURL(row.url);
  rows.value.splice(rows.value.indexOf(row), 1);
  rows.value.forEach((item,i) => {
    item.duplicate = !!item.preview && (item.preview.duplicate || rows.value.slice(0,i).some(other => other.preview?.digest === item.preview?.digest));
  });
  resetChecks();
}
function resetChecks() {
  confirmed.value = false;
  for (const row of rows.value) row.checked = false;
}
function invalid(row: Row) {
  if (props.classifying || pending.value) return '等待整批照片识别完成';
  if (!row.checked && warnings.value[rows.value.indexOf(row)]?.length) return '请先核对照片对应关系';
  const [high, low, pulse] = photoKeys.map((k) => Number(row.values[k]));
  if (!row.recordedAt) return '请补充测量时间';
  if (Object.values(row.values).some((v) => String(v) !== '' && (!Number.isInteger(v) || v <= 0)))
    return '请输入正整数读数';
  if (!high && !low && !pulse) return '请对照原图补充读数';
  if ((high || low) && (!high || !low)) return '请同时核对高压和低压';
  if (
    (high && (high < 60 || high > 250 || low < 40 || low > 150 || high <= low)) ||
    (pulse && (pulse < 20 || pulse > 250))
  )
    return '数值异常，请核对读数和单位';
  return '';
}
function conflict(row: Row) {
  const dates = [
    row.recordedAt,
    row.preview?.time,
    row.preview?.referenceTime,
    row.preview?.metadata.taken,
    row.preview?.metadata.modified,
  ];
  return new Set(dates.filter(Boolean).map((d) => d!.slice(0, 10))).size > 1;
}
async function save(row: Row) {
  if (!row.preview || row.busy || row.saved || row.duplicate || invalid(row)) return;
  row.busy = true;
  row.error = '';
  const { token, ...preview } = row.preview;
  try {
    await send(row, {
      token,
      preview,
      values: row.values,
      recordedAt: row.recordedAt,
      timeSource: row.timeSource,
      processId: props.processId,
      relatedRecords: props.relatedRecords,
    });
    row.saved = true;
    app.notifyDataChanged();
    emit("saved");
  } catch (error) {
    row.error = error instanceof Error ? error.message : '保存失败，请核对后重试';
  } finally {
    row.busy = false;
  }
}
</script>

<template>
  <section v-if="rows.length" class="photo-import">
    <h3>测量照片 <span class="count-label">{{ rows.length }} 张</span></h3>
    <p>点击原图放大核对。保存后会关联原图（可能含定位）并保留修改历史。</p>
    <article v-for="(row, i) in rows" :key="row.url">
      <a class="photo-thumb" :href="row.url" target="_blank" rel="noopener"
        ><img :src="row.url" loading="lazy" alt="查看测量原图"
      /></a>
      <header>
        <strong>第 {{ i + 1 }} 张 · {{ row.file.name }}</strong>
        <details v-if="row.preview">
          <summary>识别详情{{ row.preview.metadata.gps ? '' : ' · 缺少定位' }}</summary>
          <p>拍摄 {{ row.preview.metadata.taken || '未知' }} · 修改 {{ row.preview.metadata.modified || '未知' }}</p>
          <p>{{ row.preview.metadata.device || '未知设备' }} · {{ row.preview.metadata.gps || '缺少定位' }}</p>
          <p>设备时间 {{ row.preview.time || '未知' }} · 高压 / 低压 / 脉搏
            {{ photoKeys.map((k) => row.preview?.values[k] ?? '—').join(' / ') }}</p>
        </details>
      </header>
      <div class="review-fields">
      <p v-if="row.busy">{{ row.preview ? '保存中' : '等待识别或正在识别' }}</p>
      <p v-if="row.error" role="alert">{{ row.error }}</p>
      <template v-if="row.preview">
        <p v-if="row.preview.referenceTime">
          图片时间（可能为水印，仅供参考） {{ row.preview.referenceTime }}
        </p>
        <strong v-if="row.saved">已保存</strong>
        <strong v-else-if="row.duplicate">图片重复，请核对已有记录或本批照片</strong>
        <fieldset v-else :disabled="row.busy || batching">
          <div class="measurement-grid">
            <label class="measurement-field is-full">
              <span>测量时间</span>
              <DateTimePicker :model-value="row.recordedAt" show-time aria-label="测量时间"
                :disabled="row.busy || batching"
                @update:model-value="row.recordedAt = $event || ''; row.timeSource = 'manual'; resetChecks()" />
              <span :role="row.timeSource === 'upload' ? 'alert' : undefined">时间来源 {{ photoTimeLabels[row.timeSource] }}</span>
            </label>
            <label v-for="(key, index) in photoKeys" :key="key" class="measurement-field">
              <span>{{ labels[index] }} <strong v-if="row.preview.review?.includes(key)" role="alert">请对照原图核实</strong></span>
              <div class="measurement-value">
                <input @input="resetChecks" v-model.number="row.values[key]" type="number" inputmode="numeric"
                  :aria-label="labels[index]" :placeholder="['高压','低压','选填'][index]" />
                <span>{{ index === 2 ? '次/分' : 'mmHg' }}</span>
              </div>
            </label>
          </div>
          <span v-if="conflict(row)" role="alert">日期不一致，请核实测量时间</span>
          <span v-if="row.preview.ambiguous && !row.preview.review?.length" role="alert">识别结果不确定，请核对原图</span>
          <template v-if="!pending && warnings[i]?.length">
            <span v-for="warning in warnings[i]" :key="warning" role="alert">{{ warning }}</span>
            <label class="photo-check"><input type="checkbox" v-model="row.checked" />已对照原图，确认没有串图或重复录入</label>
          </template>
          <span v-if="invalid(row)" class="preview-hint">{{ invalid(row) }}</span>
        </fieldset>
      </template>
      <div v-if="!row.saved" class="form-actions record-form-actions">
        <button v-if="row.preview && !row.duplicate" type="button" class="primary-button"
          :disabled="row.busy || batching || !!invalid(row)" @click="save(row)">
          确认并保存第 {{ i + 1 }} 张
        </button>
        <button class="soft-action-button" type="button" :disabled="busy || classifying" @click="moveToReport(row)">改为报告资料</button>
      </div>
      </div>
    </article>
      <fieldset v-if="!initialFile && rows.length > 1 && remaining.length" :disabled="busy || classifying">
        <p>批量保存 {{ remaining.length }} 张，跳过重复、已保存或识别失败的照片。请先处理逐张核对提示。</p>
        <label class="photo-check"><input type="checkbox" v-model="confirmed" />已核对全部读数和时间，接受未修改的替代时间</label>
        <button type="button" class="primary-button batch-save" :disabled="!canBatch" @click="saveBatch">
          {{ batching ? '正在保存…' : '批量确认保存' }}
        </button>
      </fieldset>
      <div class="form-actions record-form-actions">
      <button v-if="initialFile" class="soft-action-button" type="button" :disabled="busy" @click="emit('close')">关闭核对</button>
      <button v-else type="button" class="soft-action-button" :disabled="busy || classifying" @click="clear">清空本批预览</button>
      </div>
  </section>
</template>

<style scoped src="./MeasurementFields.css"></style>
<style scoped>
.photo-import {
  container-type: inline-size;
  margin-top: 16px;
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 14px;
  line-height: 1.5;
}
h3 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 16px; }
p, summary, .photo-check, fieldset > span { margin: 0; color: var(--muted); font-size: 12px; }
h3 + p { margin: 4px 0 10px; }
article {
  display: grid;
  grid-template-columns: clamp(136px, 20%, 210px) minmax(0, 1fr);
  grid-template-rows: auto 1fr;
  gap: 6px 16px;
  padding: 14px 0;
  border-top: 1px solid var(--line);
}
.photo-thumb {
  grid-row: 1 / 3;
  display: grid;
  place-items: center;
  align-self: start;
  background: var(--fill-3);
  border-radius: var(--radius-s);
  overflow: hidden;
  cursor: zoom-in;
}
img { width: 100%; height: 180px; object-fit: contain; }
header { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 2px 12px; }
details[open] { flex-basis: 100%; }
summary { cursor: pointer; color: var(--brand-strong); }
.review-fields { min-width: 0; container-type: inline-size; }
fieldset { display: grid; gap: 6px; margin: 0; min-width: 0; padding: 0; border: 0; }
.measurement-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px 10px; }
.measurement-field { gap: 3px; }
.measurement-field.is-full { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; }
.measurement-field.is-full :deep(.datetime-picker) { flex: 1 1 200px; max-width: 260px; min-width: 0; }
.measurement-field strong { font-size: 11px; font-weight: 500; }
.photo-import .form-actions { margin: 8px 0 0; padding: 0; }
.photo-import > fieldset { border-top: 1px solid var(--line); padding: 12px 0; }
.photo-check { display: flex; align-items: flex-start; gap: 8px; color: var(--ink-2); }
.photo-check input { flex: none; width: 16px; height: 16px; margin: 1px 0; accent-color: var(--brand); }
.photo-import [role="alert"] { color: var(--danger); }
@container (max-width: 620px) {
  article { grid-template-columns: 84px minmax(0, 1fr); gap: 8px 12px; padding: 12px 0; }
  .photo-thumb { grid-row: 1; }
  img { height: 76px; }
  header { display: grid; align-content: center; }
  .review-fields { grid-column: 1 / -1; }
}
@container (max-width: 450px) {
  .measurement-grid { gap: 6px; }
  .measurement-value > input { padding: 0 5px; appearance: textfield; }
  .measurement-value > input::-webkit-inner-spin-button { appearance: none; }
  .measurement-value > span { padding-right: 5px; font-size: 11px; }
  .measurement-field strong { display: block; }
  .measurement-grid { align-items: end; }
}
@container (max-width: 305px) {
  .measurement-grid { grid-template-columns: 1fr; }
}
</style>
