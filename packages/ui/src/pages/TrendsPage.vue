<script setup lang="ts">
import {useScrollLock} from "../composables/useScrollLock";
import IndicatorViewIcon from "../components/IndicatorViewIcon.vue";
import IndicatorViews from "../components/IndicatorViews.vue";
import {trendCardKey} from "../../../shared/trend-card";
import ReportDetail from "../components/ReportDetail.vue";
import {parseMeasurementSeriesKey} from "../../../shared/measurement-trend-identity";
import {cardiacContextLabel,cardiacSites,cardiacMethod} from "../../../shared/cardiac-measurements";
import {boneMetrics,parseBoneSeriesKey} from "../../../shared/bone-density";
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch, type Directive } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  Activity,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  FileText,
  FolderTree,
  History,
  LoaderCircle,
  Pin,
  Search,
  X
} from "@lucide/vue";
import BackToTop from "../components/BackToTop.vue";
import EmptyState from "../components/EmptyState.vue";
import FormSelect from "../components/FormSelect.vue";
import { healthSubtypeOptions } from "../../../shared/health-categories";
import TrendGroupFilter from '../components/TrendGroupFilter.vue';
import TrendGroupManager from '../components/TrendGroupManager.vue';
import { flattenTrendGroups } from '../../../shared/trend-groups';
import IndicatorHint from "../components/IndicatorHint.vue";
import ImageViewer, { type ImageViewerPage } from "../components/ImageViewer.vue";
import PullIndicator from "../components/PullIndicator.vue";
import ReportDetailModal from "../components/ReportDetailModal.vue";
import { apiUrl, request } from "../utils/api";
import { matchTrendSearch, trendMeasurementTime, trendPointSessionId, trendTimeSource } from "../utils/trends";
import { healthRecordPath } from "../utils/health-record-navigation";
import { splitMeasurementBound } from '../../../shared/measurement-result';
import { describeObservationAbnormal, formatReferenceRange } from "../utils/indicator-display";
import {
  canonicalNotation,
  convertScaledValue,
  formatScaledValue,
  notationTitle,
  scaledDeltaPrecision
} from "../utils/value-scale";
import { useAppContext } from "../composables/useAppContext";
import { usePullRefresh } from "../composables/usePullRefresh";
import { useTrendSnapshots } from "../composables/useTrendSnapshots";
import type { TrendSnapshotItem } from "../types/trend-snapshot";
import { useToast } from "../composables/useToast";
import type { IndicatorNormalizationMetrics, OcrPageDetail, TrendExcludedPoint, TrendPoint, TrendSeries, TrendValueScale } from "../types/api";

const props=defineProps<{embedded?:boolean;fixedViewId?:string;focusedIndicatorKey?:string}>();
const app = useAppContext();
const route = useRoute();
const router = useRouter();
const query = ref(typeof route.query.q === "string" ? route.query.q : "");
watch(()=>route.query.q,value=>{if(typeof value==="string")query.value=value;});
const indicatorViewId=ref(props.fixedViewId||"");
const indicatorViewOptions=ref<Array<{value:string;label:string}>>([{value:"",label:"全部指标视图"}]);
const groupFilter = ref('');
const groupSelection=computed({
 get:()=>indicatorViewId.value?'view:'+indicatorViewId.value:groupFilter.value,
 set:(value:string)=>{if(value.startsWith('view:')){groupFilter.value='';indicatorViewId.value=value.slice(5);}else{indicatorViewId.value='';groupFilter.value=value;}}
});
const reportTypeFilter = ref('all');
const sourceOptions = [
  {value:'all', label:'全部来源'},
  ...healthSubtypeOptions.report.map(([value,label]) => ({
    value, label: value === 'laboratory' ? '检验（化验单）' : value === 'checkup' ? '体检报告' : label
  })),
  {value:'imaging', label:'影像报告'},
  {value:'prescription', label:'用药单'},
  {value:'vaccination', label:'接种'},
  {value:'measurement', label:'日常监测'}
];
const groupManagerOpen = ref(false);
const viewManagerOpen=ref(false);
const viewManager=ref<InstanceType<typeof IndicatorViews>|null>(null);
useScrollLock(viewManagerOpen);
async function closeViewManager(){if(await viewManager.value?.confirmClose())viewManagerOpen.value=false;}

async function personalGroupChanged(key: string, removed: boolean) {
  indicatorViewId.value="";
  const next=removed ? (groupFilter.value===key?'':groupFilter.value) : key;
  if(next!==groupFilter.value)groupFilter.value=next;
  else if(app.selectedMemberId.value)await load(app.selectedMemberId.value,true);
}
const attentionFilter = ref<"all" | "attention" | "abnormal" | "near_boundary" | "unflagged">("all");
const snapshots = useTrendSnapshots(() => app.selectedMemberId.value, () => ({
  query: query.value, group: groupFilter.value, attention: attentionFilter.value,viewId:indicatorViewId.value,indicatorKey:props.focusedIndicatorKey,
  ...(reportTypeFilter.value === 'all' ? {} : {reportType:reportTypeFilter.value})
}));
const {series, reviewRefreshing, groups: groupTree, loading, error: loadError, filtering} = snapshots;
let filterTimer: ReturnType<typeof setTimeout> | null = null;
let filterSequence=0;
const filterMaskVisible=ref(false);
const filterMaskTop=ref(0);
function updateFilterMaskBounds() {
  const header=document.querySelector('.mobile-topbar')?.getBoundingClientRect();
  filterMaskTop.value=header && header.height>0 ? Math.max(0,header.bottom) : 0;
}
function clearFilterFeedback() {
  filterSequence++;
  if(filterTimer)clearTimeout(filterTimer);filterTimer=null;
  filterMaskVisible.value=false;
}
// 登记了表示法的序列（如视力的小数/五分记录法）可按类型切换显示，选择跨会话保留。
const SCALE_NOTATION_STORAGE_KEY = "health-records:trend-scale-notation";
const LEGACY_VISION_SCALE_STORAGE_KEY = "health-records:trend-vision-scale";
const scaleNotations = ref<Record<string, string>>(loadScaleNotations());

function loadScaleNotations() {
  let stored: Record<string, string> = {};
  try {
    const parsed = JSON.parse(localStorage.getItem(SCALE_NOTATION_STORAGE_KEY) || "{}");
    if (parsed && typeof parsed === "object") stored = parsed;
  } catch { /* 本地偏好损坏时回退默认表示法 */ }
  // 迁移旧版视力记录方式偏好
  const legacyVision = localStorage.getItem(LEGACY_VISION_SCALE_STORAGE_KEY);
  if (legacyVision && !stored.visual_acuity) {
    stored = { ...stored, visual_acuity: legacyVision };
    localStorage.removeItem(LEGACY_VISION_SCALE_STORAGE_KEY);
    localStorage.setItem(SCALE_NOTATION_STORAGE_KEY, JSON.stringify(stored));
  }
  return stored;
}
const detailPopoverStyle = ref<Record<string, string>>({});
const detailPopoverPlacement = ref<"above" | "below">("below");
const previewReportId = ref<string | null>(null);
const activeDetailKey = ref<string | null>(null);
const detailMode = ref<"details" | "review">("details");
const pinPendingKeys = ref(new Set<string>());

const adminIssueCount=ref(0);
let issueSequence=0;
watch([()=>app.session.value?.isAdmin,()=>app.selectedMemberId.value,snapshots.version,loading],async([admin,member,version,pending])=>{
 const token=++issueSequence;adminIssueCount.value=0;
 if(props.embedded||!admin||!member||!version||pending)return;
 try{
 const metrics=await request<IndicatorNormalizationMetrics>('maintenance/indicator-normalization/metrics');
 if(token===issueSequence)adminIssueCount.value=metrics.totals.issueGroups;
 }catch{/* The administrative shortcut does not block the trend list. */}
},{flush:'post'});
onBeforeUnmount(()=>issueSequence++);

const sourcePreview = ref<{
  point: TrendPoint | TrendExcludedPoint;
  seriesName: string;
  unit: string | null;
} | null>(null);
const sourceOcrDetail = ref<OcrPageDetail | null>(null);
let sourceOcrSeq = 0;

// 打开原图时并行拉取该页 OCR 行数据，供叠加层把数据点所在的表格行/结果
// 单元格标记出来；读取失败时静默降级为只看原图。
watch(sourcePreview, async (value) => {
  sourceOcrDetail.value = null;
  const page = value?.point.sourcePage;
  if (!value || !page) return;
  const seq = ++sourceOcrSeq;
  try {
    const detail = await request<OcrPageDetail>(
      `reports/${encodeURIComponent(value.point.reportId)}/pages/${encodeURIComponent(page.id)}/ocr`
    );
    if (seq === sourceOcrSeq) sourceOcrDetail.value = detail;
  } catch {
    if (seq === sourceOcrSeq) sourceOcrDetail.value = null;
  }
});

const sourcePreviewUrl = computed(() => {
  const value = sourcePreview.value;
  if (!value?.point.sourcePage) return "";
  return apiUrl(`reports/${value.point.reportId}/pages/${value.point.sourcePage.id}/preview`);
});
const sourceViewerPages = computed<ImageViewerPage[]>(() => {
  const value = sourcePreview.value;
  if (!value || !sourcePreviewUrl.value) return [];
  return [{
    key: value.point.sourcePage?.id || "source",
    fullUrl: sourcePreviewUrl.value,
    label: `${value.seriesName} · ${trendMeasurementTime(value.point)} · ${'timeKind' in value.point ? trendTimeSource(value.point) : '未进入趋势'} · 第 ${value.point.sourcePage?.pageNumber || 1} 页`,
    downloadUrl: sourcePreviewUrl.value
  }];
});

const selectedGroup = computed(() => flattenTrendGroups(groupTree.value).find(g => groupFilter.value === g.key));
const attentionOptions = [
  { value: "all", label: "全部状态" },
  { value: "attention", label: "需要关注" },
  { value: "abnormal", label: "报告已标异常" },
  { value: "near_boundary", label: "接近参考边界" },
  { value: "unflagged", label: "未列入关注" }
];

function trendPointProcessingHint(point: TrendPoint) {
  if (point.reportStatus === "processing") return "来源报告正在重新识别，此处暂时展示上一次成功结果";
  if (point.reportStatus === "failed") return "来源报告最近一次重新识别失败，此趋势点仍来自上一次成功结果";
  return "";
}

function matchingAlias(item: TrendSeries) {
  return matchTrendSearch(item, query.value).alias;
}

type TrendSection = {
  key: string;
  name: string;
  order: number;
  pinned: boolean;
  count: number;
  items: TrendSnapshotItem[];
  abnormalCount: number;
  subgroups: Array<{ key: string; name: string; order: number; items: TrendSnapshotItem[]; count?: number }>;
};

const trendSections = computed<TrendSection[]>(() => snapshots.sections.value.map(section => {
  const items = snapshots.sectionItems(section.key);
  const subgroups = section.key === 'laboratory' ? section.subgroups.map(group => ({
    key: group.key, name: group.name, order: group.sortOrder,
    items: items.filter(item => (item.subgroupKey || 'laboratory_other') === group.key), count: group.count
  })) : [];
  return {key: section.key, name: section.name, order: section.sortOrder, pinned: section.key==='pinned',
    count: section.count, items, abnormalCount: section.abnormalCount, subgroups};
}));

const hasActiveFilters = computed(() =>
  Boolean(indicatorViewId.value) || Boolean(query.value.trim()) || groupFilter.value.length > 0 || attentionFilter.value !== "all" || reportTypeFilter.value !== "all"
);

const trendCountSubtitle = computed(() => snapshots.version.value
  ? `共 ${snapshots.total.value} 项指标${snapshots.pointCount.value ? ` · ${snapshots.pointCount.value} 个数据点` : ''}` : '');

const filterSummary = computed(() => {
  const group = selectedGroup.value ? ` · ${selectedGroup.value.name}` : '';
  const source = reportTypeFilter.value === 'all' ? '' : ` · ${sourceOptions.find(option => option.value === reportTypeFilter.value)?.label || ''}`;
  const keyword = query.value.trim() ? ` · “${query.value.trim()}”` : "";
  const attention = attentionFilter.value === "abnormal"
    ? " · 报告已标异常"
    : attentionFilter.value === "near_boundary"
      ? " · 接近参考边界"
      : attentionFilter.value === "attention"
        ? " · 需要关注"
        : attentionFilter.value === "unflagged" ? " · 未列入关注" : "";
  return `共 ${snapshots.total.value} 项${source}${group}${attention}${keyword}`;
});

async function load(memberId: string, silent = false) {
  closeDetails();
  await snapshots.load(memberId, silent);
}

function trendPinRequestKey(memberId: string, item: TrendSeries) {
  return `${memberId}\u0000${trendCardKey(item.indicatorKey,item.unit)}`;
}

function pinPending(item: TrendSeries) {
  const memberId = app.selectedMemberId.value;
  return Boolean(memberId && pinPendingKeys.value.has(trendPinRequestKey(memberId, item)));
}

function setPinPending(key: string, pending: boolean) {
  const next = new Set(pinPendingKeys.value);
  if (pending) next.add(key);
  else next.delete(key);
  pinPendingKeys.value = next;
}

async function toggleTrendPin(item: TrendSeries) {
  const memberId = app.selectedMemberId.value;
  if (!memberId) return;
  const requestKey = trendPinRequestKey(memberId, item);
  if (pinPendingKeys.value.has(requestKey)) return;
  setPinPending(requestKey, true);
  try {
    const result = await request<{ pinned: boolean }>("trends/pins", {
      method: item.pinned ? "DELETE" : "POST",
      body: JSON.stringify({
        memberId,
        indicatorKey: item.indicatorKey,
        unit: item.unit
      })
    });
    if (app.selectedMemberId.value !== memberId) return;
    await load(memberId, true);
    toast.show(result.pinned ? `已置顶“${parseBoneSeriesKey(item.indicatorKey)?.name || item.name}”` : `已取消置顶“${parseBoneSeriesKey(item.indicatorKey)?.name || item.name}”`);
  } catch (cause) {
    toast.show(cause instanceof Error ? cause.message : "指标置顶操作失败");
  } finally {
    setPinPending(requestKey, false);
  }
}

function retryLoad() {
  const memberId = app.selectedMemberId.value;
  if (memberId) load(memberId).catch(() => {});
}

function reloadTrends() {
  const memberId = app.selectedMemberId.value;
  if (!memberId) return;
  load(memberId, true).catch((cause) => console.warn("[health-records] 指标趋势后台刷新失败", cause));
}

watch(() => app.dataVersion?.value, () => reloadTrends());

function formatNumber(value: number | null) {
  if (value === null) return "—";
  if (Math.abs(value) >= 100) return value.toFixed(1).replace(/\.0$/, "");
  if (Math.abs(value) >= 10) return value.toFixed(2).replace(/0$/, "").replace(/\.$/, "");
  return value.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
}

function scaleOf(item: TrendSeries) {
  return item.valueScale || null;
}

function notationOf(scale: TrendValueScale) {
  const stored = scaleNotations.value[scale.type];
  return scale.notations.some((entry) => entry.key === stored) ? stored : canonicalNotation(scale);
}

function setScaleNotation(scale: TrendValueScale, notation: string) {
  scaleNotations.value = { ...scaleNotations.value, [scale.type]: notation };
  localStorage.setItem(SCALE_NOTATION_STORAGE_KEY, JSON.stringify(scaleNotations.value));
}

function scaleNotationTitle(item: TrendSeries) {
  const scale = scaleOf(item);
  return scale ? notationTitle(scale, notationOf(scale)) : "";
}

/** 登记了表示法的序列按当前选择换算展示值，其余序列保持原值。 */
function formatSeriesNumber(item: TrendSeries, value: number | null) {
  if (value === null) return "—";
  const scale = scaleOf(item);
  if (scale) return formatScaledValue(scale, value, notationOf(scale));
  return formatNumber(value);
}

/** 非 canonical 表示法下差值也按展示口径换算（如视力五分模式 +0.1 表示提升一行）。 */
function displayDelta(item: TrendSeries) {
  if (item.delta === null) return null;
  const scale = scaleOf(item);
  if (!scale) return item.delta;
  const notation = notationOf(scale);
  if (notation === canonicalNotation(scale) || item.latestValue === null || item.previousValue === null) {
    return item.delta;
  }
  const diff = convertScaledValue(scale, item.latestValue, notation) - convertScaledValue(scale, item.previousValue, notation);
  const precision = scaledDeltaPrecision(scale, notation);
  return precision === null ? diff : Number(diff.toFixed(precision));
}

/** 差值绝对值的格式化：表示法提供精度时按精度，否则通用数字格式。 */
function formatDeltaMagnitude(item: TrendSeries, delta: number) {
  const scale = scaleOf(item);
  const precision = scale ? scaledDeltaPrecision(scale, notationOf(scale)) : null;
  return precision === null ? formatNumber(Math.abs(delta)) : Math.abs(delta).toFixed(precision);
}

function formatDate(value: string | null) {
  if (!value) return "日期待确认";
  return value.slice(0, 10);
}

function pointValue(item: TrendSeries, point: TrendPoint) {
  return [pointNumberText(item, point), item.unit].filter(Boolean).join(" ");
}

function pointComparator(point: TrendPoint) {
  return point.resultComparator ?? splitMeasurementBound(point.resultText).comparator;
}

function pointNumberText(item: TrendSeries, point: TrendPoint) {
  return `${pointComparator(point) || ''}${formatSeriesNumber(item, point.numericValue)}`;
}

function latestNumberText(item: TrendSeries) {
  const point = item.points[item.points.length - 1];
  return point && pointComparator(point) ? pointNumberText(item, point) : formatSeriesNumber(item, item.latestValue);
}

/* 部分报告的 resultText 已包含单位，避免 “89 mmHg mmHg” 重复展示 */
function excludedPointText(point: TrendExcludedPoint) {
  const result = (point.resultText || "").trim();
  const unit = (point.unit || "").trim();
  if (!result) return unit;
  if (!unit) return result;
  return result.toLowerCase().endsWith(unit.toLowerCase()) ? result : `${result} ${unit}`;
}

function pointAbnormalDisplay(point: TrendPoint) {
  return describeObservationAbnormal(point);
}

function pointFlagClass(point: TrendPoint) {
  const display = pointAbnormalDisplay(point);
  const toneClass = {
    high: "up",
    low: "down",
    abnormal: "warn",
    normal: "ok",
    review: "plain",
    plain: "plain",
  }[display.tone];
  return [toneClass, { review: display.isConflict, computed: display.isComputed }];
}

function pointFlagLabel(point: TrendPoint) {
  return pointAbnormalDisplay(point).label;
}

function pointComputedFlagHint(point: TrendPoint) {
  const display = pointAbnormalDisplay(point);
  return display.visible && display.isComputed
    ? display.explanation || "数值超出参考范围（系统推算）"
    : "";
}

function pointFlagVisible(point: TrendPoint) {
  return pointAbnormalDisplay(point).visible;
}

function pointInterpretationLine(point: TrendPoint) {
  return pointAbnormalDisplay(point).explanation;
}

function qualityLabel(value: TrendSeries["quality"]) {
  return {
    high: "高可信",
    medium: "中可信",
    low: "低可信",
    excluded: "未纳入",
    raw: "机构内 · 未标准化"
  }[value] || "原始展示";
}

function latestPoint(item: TrendSeries) {
  const point=item.points[item.points.length - 1];
  return point?.examinationConflict || point?.timeOrderAmbiguous ? null : point || null;
}

function pointReferenceDecision(point:TrendPoint){
 const decision=point.referenceDecision;if(!decision)return null;
 if(decision.reviewStatus==='stale')return '本次参考范围确认已失效，请重新核对';
 if(decision.selection.status!=='selected'||!decision.rule)return '本次参考范围待确认，保留原文';
 return `${decision.reviewStatus==='confirmed'?'本次人工确认':'本次自动匹配'} · ${decision.rule.source.origin==='manual'?'人工修订依据':'原文依据'}：${decision.rule.source.text}`;
}
function referenceSummary(point: TrendPoint | null, unit: string | null) {
  if (!point) return "参考范围待整理";
  return formatReferenceRange({
    referenceLow: point.referenceLow,
    referenceHigh: point.referenceHigh,
    referenceText: point.referenceText,
    unit: point.referenceText ? null : unit,
    formatNumber
  });
}

// 数据点没有整理出任何参考信息时不展示占位文案，减少干扰、不占行高。
function hasReferenceInfo(point: TrendPoint) {
  return Boolean(
    (point.referenceText || "").trim()
    || point.referenceLow !== null
    || point.referenceHigh !== null
  );
}

function trendValueRange(item: TrendSeries) {
  if (item.pointCount < 2 || item.typicalMinValue === null || item.typicalMaxValue === null) return null;
  if (item.typicalMinValue === item.typicalMaxValue) return null;
  return `${formatSeriesNumber(item, item.typicalMinValue)} - ${formatSeriesNumber(item, item.typicalMaxValue)}${item.unit || ""}`;
}

function trendValueRangeLabel(item: TrendSeries) {
  if (item.points.some(pointComparator)) return '精确结果区间';
  return item.outlierCount ? "常见区间" : "变化区间";
}

function trendDateRange(item: TrendSeries) {
  if (item.pointCount < 2 || !item.firstDate || !item.lastDate) return null;
  const first = formatDate(item.firstDate);
  const last = formatDate(item.lastDate);
  return first !== last ? `${first} 至 ${last}` : null;
}

function cardDomId(item: TrendSeries) {
  const value = seriesKey(item);
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `trend-card-${(hash >>> 0).toString(36)}`;
}

const boneSelection=ref<Record<string,string>>({});
const measurementSelection=ref<Record<string,string>>({});
function measurementOptions(item:TrendSeries,section:TrendSection){
 if(parseBoneSeriesKey(item.indicatorKey))return [];
 const key=trendCardKey(item.indicatorKey,item.unit);
 return section.items.filter(candidate=>trendCardKey(candidate.indicatorKey,candidate.unit)===key);
}
function measurementLabel(item:TrendSeries){
 const context=parseMeasurementSeriesKey(item.indicatorKey)?.context;
 return cardiacContextLabel(context?.examinationModality,item.points[0]?.comparisonMethod || context?.method);
}
type MeasurementSwitchDimension='examinationModality'|'method';
function measurementValue(item:TrendSeries,dimension:MeasurementSwitchDimension){
 return parseMeasurementSeriesKey(item.indicatorKey)?.context[dimension] || '';
}
function measurementChoices(item:TrendSeries,section:TrendSection,dimension:MeasurementSwitchDimension){
 const peers=measurementOptions(item,section).filter(candidate=>dimension==='examinationModality'
   || measurementValue(candidate,'examinationModality')===measurementValue(item,'examinationModality'));
 const choices=new Map<string,{value:string;label:string}>();
 for(const candidate of peers){
  const value=measurementValue(candidate,dimension);
  if(!choices.has(value))choices.set(value,{value,label:dimension==='examinationModality'
    ? value || '方式未注明'
    : cardiacMethod(candidate.points[0]?.comparisonMethod) || value || '方法未注明'});
 }
 return [...choices.values()];
}
function selectMeasurement(item:TrendSeries,section:TrendSection,dimension:MeasurementSwitchDimension,value:string){
 const peers=measurementOptions(item,section).filter(candidate=>measurementValue(candidate,dimension)===value
   && (dimension==='examinationModality' || measurementValue(candidate,'examinationModality')===measurementValue(item,'examinationModality')));
 const selected=dimension==='examinationModality'
   ? peers.find(candidate=>measurementValue(candidate,'method')===measurementValue(item,'method')) || peers[0]
   : peers[0];
 if(selected)measurementSelection.value[trendCardKey(item.indicatorKey,item.unit)]=selected.indicatorKey;
}
function cardTitle(item:TrendSeries){
 const bone=parseBoneSeriesKey(item.indicatorKey);if(bone)return bone.name;
 const parsed=parseMeasurementSeriesKey(item.indicatorKey);if(!parsed)return item.name;
 const site=parsed.context.measurementSite;
 const label=cardiacSites.find(([key])=>key===site)?.[1] || site;
 return item.name.split(' · ')[0]+(label?' · '+label:'');
}
function boneOptions(item:TrendSeries,section:TrendSection){
 const bone=parseBoneSeriesKey(item.indicatorKey);
 return bone ? boneMetrics.map(metric=>({metric,item:section.items.find(candidate=>{const other=parseBoneSeriesKey(candidate.indicatorKey);return other?.group===bone.group && other.metric===metric.key;})})).filter(option=>option.item) : [];
}
function visibleCardItems(items:TrendSnapshotItem[]){
 const seen=new Set<string>();
 return items.flatMap(item=>{
  const key=trendCardKey(item.indicatorKey,item.unit);
  if(seen.has(key))return [];seen.add(key);
  const peers=items.filter(candidate=>trendCardKey(candidate.indicatorKey,candidate.unit)===key);
  const bone=parseBoneSeriesKey(item.indicatorKey);
  const selected=bone
    ? peers.find(candidate=>parseBoneSeriesKey(candidate.indicatorKey)?.metric===boneSelection.value[bone.group])
      || peers.find(candidate=>parseBoneSeriesKey(candidate.indicatorKey)?.metric==='dxa_bmd') || peers[0]
    : peers.find(candidate=>candidate.indicatorKey===measurementSelection.value[key]) || peers[0];
  return [selected];
 });
}
function sectionClusters(section: TrendSection) {
  return section.subgroups.length
    ? section.subgroups.filter(group=>group.items.length).map(group=>({...group,items:visibleCardItems(group.items)}))
    : section.items.length ? [{ key: `${section.key}-all`, name: "", order: 0, items: visibleCardItems(section.items), count: section.count }] : [];
}

function groupExpanded(section: TrendSection) { return snapshots.opened.value.has(section.key); }
function toggleGroup(section: TrendSection) { void snapshots.toggleSection(section.key); }
function deltaText(item: TrendSeries) {
  if (item.pointCount <= 1 || item.latestChangeStatus === "baseline") return "基线";
  if (!item.changeAssessmentAllowed && item.pointCount > 1) return "暂不比较";
  if (item.latestChangeStatus === "not_comparable") return "暂不比较";
  if (!item.latestChangeConclusionAllowed || item.latestChangeStatus === "needs_review") return "变化待核验";
  if (item.latestChangeStatus === "unchanged" || item.delta === 0) return "较上次持平";
  if (item.delta === null) return "变化待核验";
  const delta = displayDelta(item);
  if (delta === null) return "变化待核验";
  if (delta === 0) return "较上次持平";
  return `较上次 ${delta > 0 ? "+" : delta < 0 ? "-" : ""}${formatDeltaMagnitude(item, delta)}`;
}

function deltaClass(item: TrendSeries) {
  if (!item.latestChangeConclusionAllowed || item.latestChangeStatus === "unchanged") return "neutral";
  if (item.latestChangeStatus === "increase") return "up";
  if (item.latestChangeStatus === "decrease") return "down";
  return "neutral";
}

function intervalLabel(days: number | null) {
  if (days === null) return "间隔未知";
  if (days === 0) return "同日记录";
  if (days < 30) return `间隔 ${days} 天`;
  if (days < 365) return `间隔约 ${Math.max(1, Math.round(days / 30))} 个月`;
  const years = days / 365;
  return `间隔约 ${Number.isInteger(years) ? years : years.toFixed(1)} 年`;
}

function magnitudeLabel(item: TrendSeries) {
  return {
    unavailable: "幅度暂不判断",
    unchanged: "数值基本持平",
    small: "较小幅度变化",
    moderate: "一般幅度变化",
    large: "较大幅度变化"
  }[item.latestChangeMagnitude];
}

function trendStatusLabel(item: TrendSeries) {
  return {
    baseline: "单次基线",
    stable: "整体稳定",
    sustained_rise: "数值连续上升",
    sustained_fall: "数值连续下降",
    fluctuating: "存在波动",
    insufficient_evidence: "趋势证据不足"
  }[item.trendStatus];
}

function abnormalContinuityLabel(item: TrendSeries) {
  if (item.abnormalContinuityStatus === "latest_abnormal") return "仅本次异常";
  if (item.abnormalContinuityStatus === "persistent_abnormal") return `连续 ${item.consecutiveAbnormalCount} 次异常`;
  if (item.abnormalContinuityStatus === "recovered") return "最新已回到参考范围";
  if (item.abnormalContinuityStatus === "near_boundary") return "最新接近参考边界";
  if (item.abnormalContinuityStatus === "conflict") return "异常标记待核验";
  if (item.abnormalContinuityStatus === "insufficient_evidence") return "异常连续性证据不足";
  return "未见连续异常";
}

function latestChangeDetail(item: TrendSeries) {
  if (item.delta === null) return "目前没有可计算的前次差值";
  const value = displayDelta(item) ?? item.delta;
  const delta = `${value > 0 ? "+" : value < 0 ? "-" : ""}${formatDeltaMagnitude(item, value)}${item.unit || ""}`;
  return `算术差值 ${delta} · ${intervalLabel(item.latestIntervalDays)} · ${magnitudeLabel(item)}`;
}


function comparabilityLabel(item: TrendSeries) {
  if (item.comparabilityStatus === "range_drift") return "参考范围发生变化";
  if (item.comparabilityStatus === "condition_mismatch") return "检测条件可能不同";
  if (item.comparabilityStatus === "insufficient_evidence") return "参考条件信息不完整";
  return "可直接比较";
}

function showTrendChangeSummary(item: TrendSeries) {
  // “趋势证据不足”不构成结论，收进 ! 图标弹层；其余状态是有效结论，直接展示。
  return item.pointCount > 1
    && item.changeAssessmentAllowed
    && item.trendStatus !== "insufficient_evidence";
}

// ! 入口只保留真正需要用户核对的罕见问题：异常标记冲突、检测条件不同
// （标本/方法/年龄阶段变化，数值本身不可比）。参考范围漂移在年度体检间很常见，
// 已由“暂不比较”差值文案表达；证据不足等默认状态不再提示。
function collapsedNotices(item: TrendSeries) {
  const notices: Array<{ cls: string; text: string }> = [];
  if (item.abnormalContinuityStatus === "conflict") {
    notices.push({
      cls: "conflict",
      text: `${abnormalContinuityLabel(item)}${abnormalContinuityDetail(item) ? ` · ${abnormalContinuityDetail(item)}` : ""}`
    });
  }
  if (item.pointCount > 1 && item.comparabilityStatus === "condition_mismatch") {
    notices.push({
      cls: item.comparabilityStatus,
      text: `${comparabilityLabel(item)} · ${item.comparabilityReason || "数值保留，变化结论需谨慎"}`
    });
  }
  return notices;
}

function showMultiPointTrendDetail(item: TrendSeries) {
  return item.pointCount > 1 && (item.changeAssessmentAllowed || item.trendConclusionAllowed);
}

function abnormalContinuityDetail(item: TrendSeries) {
  const parts = [item.abnormalContinuityReason];
  if (item.attentionReason && item.attentionReason !== item.abnormalContinuityReason) parts.push(item.attentionReason);
  return parts.filter(Boolean).join(" · ");
}

function trendChartPoints(item: TrendSeries) {
  const values = item.points.map((point) => point.numericValue);
  if (!values.length) return [];
  const boundaries = item.points.filter(pointComparator).map(point => point.numericValue);
  const min = Math.min(item.typicalMinValue ?? Math.min(...values), ...boundaries);
  const max = Math.max(item.typicalMaxValue ?? Math.max(...values), ...boundaries);
  const span = max - min || 1;
  // Keep edge spacing bounded when complete histories make the canvas wide.
  const inset = Math.min(12, 4400 / Math.max(320, item.pointCount * 88));
  return item.points.map((point, index) => {
    const ratio = Math.max(0, Math.min(1, (point.numericValue - min) / span));
    return {
      point,
      x: values.length === 1 ? 50 : inset + (index / (values.length - 1)) * (100 - inset * 2),
      y: values.length === 1 ? 46 : 62 - ratio * 34
    };
  });
}

function trendChartPolylines(item: TrendSeries) {
  const segments: string[][] = [[]];
  for (const point of trendChartPoints(item)) {
    if (pointComparator(point.point)) segments.push([]);
    else segments[segments.length - 1]!.push(`${point.x.toFixed(1)},${point.y.toFixed(1)}`);
  }
  return segments.filter(segment => segment.length > 1).map(segment => segment.join(' '));
}

function trendChartMinWidth(item: TrendSeries) {
  return `${Math.max(320, item.pointCount * 88)}px`;
}

function trendNodeLabel(point: TrendPoint, item: TrendSeries) {
  const review = point.examinationConflict ? "，同次检查结果冲突，需核对" : point.timeOrderAmbiguous ? "，同日检查先后不明" : point.trendOutlier ? "，该点与其余记录差异较大" : "";
  const limit = pointComparator(point) ? '，限值记录，不参与精确变化计算' : '';
  return `${item.name} ${pointValue(item, point)}，${trendMeasurementTime(point)}，${trendTimeSource(point)}${review}${limit}，点击查看来源`;
}

const expandedRecordKeys=ref<string[]>([]);
async function toggleRecords(item:TrendSnapshotItem) {
  const key=seriesKey(item);
  if(expandedRecordKeys.value.includes(key)){expandedRecordKeys.value=expandedRecordKeys.value.filter(value=>value!==key);return;}
  const memberId=app.selectedMemberId.value, version=snapshots.version.value;
  await snapshots.ensureChart(item);
  if(memberId!==app.selectedMemberId.value || version!==snapshots.version.value)return;
  if(snapshots.itemFor(snapshots.keyOf(item))?.chartLoaded)expandedRecordKeys.value=[...expandedRecordKeys.value,key];
}
function historyPoints(item: TrendSeries) {
  const points=[...item.points].reverse();
  return points;
}

function seriesKey(item: TrendSeries) {
  return `${item.indicatorKey}\u0000${item.unit || ""}`;
}

function detailsOpen(item: TrendSeries) {
  return activeDetailKey.value === seriesKey(item);
}


// Snapshot publication can move the page as chart heights change. The review
// dialog has a fixed backdrop and should stay open through that scroll.
function onDetailScroll() {
  if(detailMode.value !== "review")closeDetails();
}

function closeDetails() {
  activeDetailKey.value = null;
  detailPopoverStyle.value = {};
}

function popoverAnchorFrame(event: MouseEvent, review = false) {
  const anchor = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const mobile = window.matchMedia("(max-width: 760px)").matches;
  const horizontalMargin = mobile ? 12 : 16;
  if (mobile && review) {
    return {placement: 'above' as const, style: {
      left: '12px', width: `${Math.max(0, window.innerWidth - 24)}px`,
      top: 'auto', bottom: '82px', maxHeight: `${Math.max(96, window.innerHeight - 164)}px`
    }};
  }
  const topInset = mobile ? 70 : 12;
  const bottomInset = mobile ? 82 : 12;
  const gap = 8;
  const width = Math.min(360, window.innerWidth - horizontalMargin * 2);
  const preferredHeight = Math.min(mobile ? 560 : 420, window.innerHeight * (mobile ? 0.66 : 0.62));
  const availableBelow = window.innerHeight - bottomInset - anchor.bottom - gap;
  const availableAbove = anchor.top - topInset - gap;
  const placement = availableBelow >= Math.min(preferredHeight, 260) || availableBelow >= availableAbove
    ? "below"
    : "above";
  const availableHeight = placement === "below" ? availableBelow : availableAbove;
  const maxHeight = Math.max(96, Math.min(preferredHeight, availableHeight));
  const left = Math.max(
    horizontalMargin,
    Math.min(anchor.right - width, window.innerWidth - horizontalMargin - width)
  );

  return {
    placement: placement as "above" | "below",
    style: {
      left: `${left}px`,
      width: `${width}px`,
      maxHeight: `${maxHeight}px`,
      ...(placement === "below"
        ? { top: `${anchor.bottom + gap}px`, bottom: "auto" }
        : { top: "auto", bottom: `${window.innerHeight - anchor.top + gap}px` })
    }
  };
}

function toggleDetails(item: TrendSnapshotItem, event: MouseEvent, mode: "details" | "review" = "details") {
  const key = seriesKey(item);
  if (activeDetailKey.value === key && detailMode.value === mode) {
    closeDetails();
    return;
  }

  const frame = popoverAnchorFrame(event, mode === "review");
  closeDetails();
  detailPopoverPlacement.value = frame.placement;
  detailPopoverStyle.value = frame.style;
  detailMode.value = mode;
  activeDetailKey.value = key;
  if (mode === "review" && !reviewRefreshing.value) void snapshots.ensureDetails(item);
}


const excludedReviewTarget = ref<{reportId:string;observationId:string} | null>(null);
function reviewExcludedPoint(point: TrendExcludedPoint) {
  closeDetails();
  if (app.selectedMember?.value?.permission !== "manager") { openReport(point.reportId); return; }
  excludedReviewTarget.value = {reportId:point.reportId,observationId:point.observationId};
}
watch([snapshots.version, () => series.value, activeDetailKey, detailMode, reviewRefreshing], () => {
  if(reviewRefreshing.value)return;
  const item = series.value.find(entry => seriesKey(entry) === activeDetailKey.value);
  if (detailMode.value === "review" && item && !item.detailLoaded && !snapshots.detailPending.value.has(snapshots.keyOf(item)) && !snapshots.detailErrors.value[snapshots.keyOf(item)]) void snapshots.ensureDetails(item);
}, {flush:'post'});


function openReport(reportId: string) {
  closeDetails();
  const sessionId = reportId.startsWith('measurement:') ? reportId.slice('measurement:'.length) : null;
  if (sessionId) {
    void router.push({ path: healthRecordPath('measurement', sessionId), query: { returnTo: route.fullPath } });
    return;
  }
  previewReportId.value = reportId;
}

function openTrendPoint(point: TrendPoint | TrendExcludedPoint) {
  const sessionId = 'sourceKind' in point ? trendPointSessionId(point as TrendPoint) : null;
  if (sessionId) {
    closeDetails();
    void router.push({ path: healthRecordPath('measurement', sessionId), query: { returnTo: route.fullPath } });
    return;
  }
  openReport(point.reportId);
}

function openSourcePage(point: TrendPoint | TrendExcludedPoint, item: TrendSeries) {
  closeDetails();
  if ('sourceKind' in point && (point as TrendPoint).sourceKind === 'measurement') {
    openTrendPoint(point);
    return;
  }
  if (!point.sourcePage) {
    openReport(point.reportId);
    return;
  }
  sourcePreview.value = { point, seriesName: item.name, unit: item.unit };
}

function closeSourcePage() {
  sourcePreview.value = null;
}

function openSourceReport() {
  const reportId = sourcePreview.value?.point.reportId;
  if (!reportId) return;
  closeSourcePage();
  openReport(reportId);
}

const root = ref<HTMLElement | null>(null);
const toast = useToast();
const { pullDistance, refreshing } = usePullRefresh(root, async () => {
  const memberId = app.selectedMemberId.value;
  if (!memberId) return;
  try {
    await load(memberId, true);
    toast.show("已是最新数据");
  } catch {
    toast.show("刷新失败，请稍后重试");
  }
});

let resettingMember=false;
watch(() => app.selectedMemberId.value, memberId => {
  excludedReviewTarget.value = null;viewManagerOpen.value=false;
  resettingMember=true;
  clearFilterFeedback();
  snapshots.reset();
  indicatorViewId.value=props.fixedViewId||'';groupFilter.value='';query.value=!props.embedded&&typeof route.query.q==='string'?route.query.q:'';attentionFilter.value='all';reportTypeFilter.value='all';
  previewReportId.value=null;closeSourcePage();closeDetails();expandedRecordKeys.value=[];
  void nextTick(()=>{
    resettingMember=false;
    if(memberId && app.selectedMemberId.value===memberId)void load(memberId).catch(()=>{});
  });
}, {immediate:true});

watch([query,groupFilter,attentionFilter,reportTypeFilter,indicatorViewId], () => {
  if(resettingMember)return;
  expandedRecordKeys.value=[];
  closeDetails();
  snapshots.invalidate();
  const sequence=++filterSequence;
  filterMaskVisible.value=true;
  updateFilterMaskBounds();
  if(filterTimer)clearTimeout(filterTimer);
  filterTimer=setTimeout(async()=>{
    filterTimer=null;
    const memberId=app.selectedMemberId.value;
    try {
      if(!memberId)return;
      await load(memberId,true);
      if(sequence!==filterSequence || app.selectedMemberId.value!==memberId || loadError.value)return;
      await nextTick();
      if(sequence!==filterSequence)return;
      if(window.scrollY>0)window.scrollTo({top:0,behavior:'instant'});
    }catch { /* The page retains its existing retry/error feedback. */ }
    finally {if(sequence===filterSequence)filterMaskVisible.value=false;}
  },250);
});
watch(trendCountSubtitle, (subtitle) => {if(!props.embedded)app.setTopbarSubtitle("trends", subtitle);}, { immediate: true });

function activateTopbarSearch() {
  if(props.embedded)return;
  app.setTopbarSearch({
    key: "trends",
    model: query,
    placeholder: "搜索指标",
    expandedPlaceholder: "搜索指标名称"
  });
}

function nextRouteUsesTopbarSearch() {
  return route.path === "/records" || route.path === "/trends" || route.path.startsWith("/trends/");
}

type ViewportValue = {kind:'chart';item:TrendSnapshotItem} | {kind:'more'|'next';key:string};
const viewportNodes = new Map<HTMLElement,{value:ViewportValue;visible:boolean}>();
let viewportObserver: IntersectionObserver | null = null;
let viewportActive = true;
let viewportFrame: number | null = null;

async function preserveAnchor(action:()=>Promise<unknown>) {
  const elements=Array.from(root.value?.querySelectorAll<HTMLElement>('[data-trend-anchor]') || []);
  const anchor=elements.find(element=>{const rect=element.getBoundingClientRect();return rect.top>=0 && rect.top<window.innerHeight;});
  const key=anchor?.dataset.trendAnchor, top=anchor?.getBoundingClientRect().top, scroll=window.scrollY;
  await action();await nextTick();
  if(!key || top===undefined || window.scrollY!==scroll)return;
  const current=Array.from(root.value?.querySelectorAll<HTMLElement>('[data-trend-anchor]') || []).find(element=>element.dataset.trendAnchor===key);
  const delta=current ? current.getBoundingClientRect().top-top : 0;
  if(Math.abs(delta)>1)window.scrollBy(0,delta);
}
function visitViewport(element:HTMLElement, visible:boolean) {
  const state=viewportNodes.get(element);if(!state || !viewportActive)return;
  state.visible=visible;
  if(state.value.kind==='chart') {
    snapshots.setChartVisible(state.value.item,visible || element.contains(document.activeElement));
  }else if(visible) {
    const value=state.value;
    void preserveAnchor(()=>value.kind==='more' ? snapshots.loadSection(value.key,true) : snapshots.prefetchNext(value.key)).catch(()=>{});
  }
}
function scanViewport() {
  viewportFrame=null;if(!viewportActive)return;
  for(const [element] of viewportNodes) {
    const rect=element.getBoundingClientRect();
    visitViewport(element,element.isConnected && rect.bottom>=-400 && rect.top<=window.innerHeight+400);
  }
}
function scheduleViewportScan() {
  if(filterMaskVisible.value)updateFilterMaskBounds();
  if(!viewportObserver && viewportFrame===null)viewportFrame=requestAnimationFrame(scanViewport);
}
const vTrendViewport: Directive<HTMLElement,ViewportValue> = {
  mounted(element,binding) {
    viewportNodes.set(element,{value:binding.value,visible:false});
    if(typeof IntersectionObserver!=='undefined') {
      viewportObserver ??= new IntersectionObserver(entries=>{
        for(const entry of entries)visitViewport(entry.target as HTMLElement,entry.isIntersecting);
      },{rootMargin:'400px 0px'});
      if(viewportActive)viewportObserver.observe(element);
    }else scheduleViewportScan();
  },
  updated(element,binding) {
    const state=viewportNodes.get(element);if(!state)return;
    state.value=binding.value;
    if(binding.value.kind==='chart' && state.visible) snapshots.setChartVisible(binding.value.item,true);
    else if(!viewportObserver)scheduleViewportScan();
  },
  unmounted(element) {
    const state=viewportNodes.get(element);
    if(state?.value.kind==='chart') snapshots.setChartVisible(state.value.item,false);
    viewportObserver?.unobserve(element);viewportNodes.delete(element);
  }
};
function refreshChartVisibility(event:FocusEvent) {
  const element=event.currentTarget as HTMLElement;
  void nextTick(()=>{const state=viewportNodes.get(element);if(state)visitViewport(element,state.visible);});
}

onMounted(() => {
  window.addEventListener("resize", closeDetails, { passive: true });
  // 弹层是 fixed 定位，窗口滚动后会与锚点卡片脱离，滚动时直接关闭
  window.addEventListener("scroll", onDetailScroll, { passive: true });
  activateTopbarSearch();
  window.addEventListener("scroll",scheduleViewportScan,{passive:true});
  window.addEventListener("resize",scheduleViewportScan,{passive:true});
});
onBeforeUnmount(() => {
  window.removeEventListener("resize", closeDetails);
  window.removeEventListener("scroll", onDetailScroll);
  clearFilterFeedback();
  viewportObserver?.disconnect();viewportNodes.clear();
  if(viewportFrame!==null)cancelAnimationFrame(viewportFrame);
  window.removeEventListener("scroll",scheduleViewportScan);window.removeEventListener("resize",scheduleViewportScan);
  if(!props.embedded)app.clearTopbarSubtitle("trends");
  if(!props.embedded)app.clearTopbarSearch("trends");
});
onActivated(() => {
  viewportActive=true;
  for(const [element] of viewportNodes)viewportObserver?.observe(element);
  scheduleViewportScan();
  if(!props.embedded)app.setTopbarSubtitle("trends", trendCountSubtitle.value);
  activateTopbarSearch();
});
onDeactivated(() => {
  excludedReviewTarget.value = null;
  clearFilterFeedback();
  viewportActive=false;viewportObserver?.disconnect();
  if (!nextRouteUsesTopbarSearch()) if(!props.embedded)app.clearTopbarSearch("trends");
});
</script>

<template>
  <section ref="root" class="plain-page" :class="{'embedded-view-trends':embedded}">
    <div v-if="!embedded" class="page-intro"><div><h2>指标趋势</h2><p>{{ trendCountSubtitle || "仅比较相同指标和兼容单位" }}</p></div><div class="trend-intro-actions"><button class="soft-action-button" type="button" @click="groupManagerOpen=true"><FolderTree :size="16" aria-hidden="true"/>分组管理</button><button class="soft-action-button" type="button" @click="viewManagerOpen=true"><IndicatorViewIcon :size="16" aria-hidden="true"/>视图管理</button><span class="page-intro-badge"><ChartNoAxesCombined :size="22" /></span></div></div>
    <nav v-if="!embedded" class="trend-view-switch" aria-label="趋势视图">
      <RouterLink to="/trends" aria-current="page">指标趋势</RouterLink>
      <RouterLink to="/trends/morphology">形态变化</RouterLink>
    </nav>
    <PullIndicator :distance="pullDistance" :refreshing="refreshing" />
    <div v-if="loading" class="loading-list"><span v-for="index in (embedded?1:8)" :key="index"></span></div>
    <p v-else-if="loadError && !snapshots.version.value" class="inline-panel-error">
      {{ loadError }}<button class="error-retry" type="button" @click="retryLoad">重试</button>
    </p>
    <p v-else-if="!snapshots.version.value" class="mini-loading trend-building" role="status">{{ snapshots.status.value === 'retrying' ? '趋势准备暂未完成，正在重试…' : '正在准备趋势数据…' }}<button class="soft-action-button" type="button" @click="retryLoad">刷新状态</button></p>
    <EmptyState v-else-if="!snapshots.total.value && !hasActiveFilters && !loadError" title="暂无可比较指标" description="AI 整理出结构化数值后，这里会展示单次基线值和多次趋势。"><button class="soft-action-button" @click="groupManagerOpen=true">管理我的分组</button></EmptyState>
    <template v-else>
      <div v-if="!embedded" class="trend-filter-row">
        <label class="search-field trend-search-field page-search-field">
          <Search :size="18" />
          <input v-model="query" placeholder="搜索指标名" />
        </label>
        <FormSelect v-model="reportTypeFilter" class="trend-source-select records-filter-select" :options="sourceOptions" aria-label="报告来源" />
        <TrendGroupFilter v-model="groupSelection" :groups="groupTree" :indicator-views="indicatorViewOptions" class="trend-group-select" @manage="groupManagerOpen=true" @manage-views="viewManagerOpen=true" />
        <FormSelect v-model="attentionFilter" class="trend-status-select records-filter-select" :options="attentionOptions" aria-label="指标状态" />
      </div>
      <p v-if="loadError" class="inline-panel-error">{{ loadError }}<button class="error-retry" type="button" @click="retryLoad">重试</button></p>
      <p v-if="!filtering && snapshots.status.value !== 'ready'" class="trend-filter-summary" role="status">{{ snapshots.status.value === 'retrying' ? '趋势更新暂未完成，正在重试，当前结果仍可查看。' : '趋势更新中，当前展示上一次完整结果。' }}</p>
      <p v-if="hasActiveFilters && !loadError" class="trend-filter-summary">{{ filterSummary }}</p>
      <RouterLink v-if="!embedded&&adminIssueCount>0" class="trend-admin-issue-entry" to="/me/maintenance/indicator-issues">
        <CircleAlert :size="16"/><span>{{adminIssueCount}} 组指标可核对或补充标准化</span><ChevronRight :size="16"/>
      </RouterLink>
      <EmptyState
        v-if="!snapshots.total.value && !loadError"
        title="没有符合条件的指标"
        description="可以调整报告来源、指标分组、状态或搜索词。"
      />
      <div v-else class="trend-sections">
        <section v-for="section in trendSections" :key="section.key" class="trend-section" :data-trend-anchor="section.key">
          <button
            v-if="!embedded" class="trend-section-header"
            type="button"
            :aria-expanded="groupExpanded(section)"
            @click="toggleGroup(section)"
          >
            <span>
              <Pin v-if="section.pinned" :size="18" fill="currentColor" />
              <strong>{{ section.name }}</strong>
              <small>{{ section.count }} 项</small>
              <em v-if="section.abnormalCount">{{ section.abnormalCount }} 项异常</em>
            </span>
            <ChevronDown :size="19" :class="{ collapsed: !groupExpanded(section) }" />
          </button>
          <div v-if="embedded||groupExpanded(section)" class="trend-section-body">
            <p v-if="snapshots.pages.value[section.key]?.error" class="inline-panel-error">{{ snapshots.pages.value[section.key].error }}<button class="error-retry" type="button" @click="snapshots.loadSection(section.key,Boolean(snapshots.pages.value[section.key]?.cursor))">重试</button></p>
            <div v-else-if="!snapshots.pages.value[section.key]?.started" class="trend-group-loading" role="status"><LoaderCircle class="spin-icon" :size="20" aria-hidden="true" /><span>正在读取分组…</span></div>
            <section v-for="cluster in sectionClusters(section)" :key="cluster.key" class="trend-subsection">
              <h3 v-if="!embedded && cluster.name && cluster.items.length">{{ cluster.name }}<small>{{ cluster.count ?? cluster.items.length }} 项</small></h3>
              <div class="trend-list">
                <article
                  v-for="item in cluster.items"
                  :id="cardDomId(item)"
                  :key="snapshots.keyOf(item)"
                  class="trend-card"
                  :data-trend-anchor="snapshots.keyOf(item)"
                  :class="item.attentionLevel ? ['attention', item.attentionLevel] : item.attentionConflict ? ['attention-conflict'] : []"
                >
          <header class="trend-card-header">
            <span class="item-icon"><Activity :size="19" /></span>
            <div>
              <div class="trend-title-row">
                <strong>{{ cardTitle(item) }}</strong>
                <em class="trend-delta" :class="deltaClass(item)">{{ deltaText(item) }}</em>
              </div>
              <span>{{ item.pointCount }} 个数据点 · {{ item.unit || (scaleOf(item) ? scaleNotationTitle(item) : "无单位") }} · {{ qualityLabel(item.quality) }}</span>
              <span v-if="scaleOf(item)" class="scale-notation-switch" role="group" :aria-label="`${item.name}显示方式切换`">
                <button
                  v-for="notation in scaleOf(item)!.notations"
                  :key="notation.key"
                  type="button"
                  :class="{ active: notationOf(scaleOf(item)!) === notation.key }"
                  :aria-pressed="notationOf(scaleOf(item)!) === notation.key"
                  :title="`按${notation.title || notation.label}显示`"
                  @click="setScaleNotation(scaleOf(item)!, notation.key)"
                >{{ notation.label }}</button>
              </span>
              <span v-if="boneOptions(item,section).length > 1" class="scale-notation-switch" role="group" aria-label="骨密度测量值切换"><button v-for="option in boneOptions(item,section)" :key="option.metric.key" type="button" :title="option.metric.label" :aria-pressed="parseBoneSeriesKey(item.indicatorKey)?.metric===option.metric.key" :class="{active:parseBoneSeriesKey(item.indicatorKey)?.metric===option.metric.key}" @click="boneSelection[parseBoneSeriesKey(item.indicatorKey)!.group]=option.metric.key">{{option.metric.label}}</button></span>
              <div v-if="measurementOptions(item,section).length > 1" class="trend-measurement-switches">
                <div v-for="dimension in (['examinationModality','method'] as const).filter(dimension=>measurementChoices(item,section,dimension).length > 1)" :key="dimension" class="trend-measurement-row">
                  <span>{{ dimension==='examinationModality' ? '方式' : '方法' }}</span>
                  <div class="scale-notation-switch trend-measurement-switch" role="group" :aria-label="dimension==='examinationModality' ? '检查方式切换' : '测量方法切换'">
                    <button v-for="option in measurementChoices(item,section,dimension)" :key="option.value" type="button"
                      :class="{active:measurementValue(item,dimension)===option.value}" :aria-pressed="measurementValue(item,dimension)===option.value"
                      @click="selectMeasurement(item,section,dimension,option.value)"
                    >{{ option.label }}</button>
                  </div>
                </div>
              </div>
              <small v-if="parseMeasurementSeriesKey(item.indicatorKey) && !parseBoneSeriesKey(item.indicatorKey) && measurementOptions(item,section).length === 1" class="trend-match-alias">{{ measurementLabel(item) }}</small>
              <small v-if="item.measurementContextPending" class="trend-match-alias"><span class="chip chip--amber">口径待核对</span> · 原始项目独立展示，不自动判断涨跌</small>
              <small v-if="item.kind === 'institution'" class="trend-match-alias">{{ item.points[0]?.hospitalName }} · {{ item.points[0]?.comparisonMethod || '方法未注明' }} · {{ item.points[0]?.comparisonSpecimen || '标本未注明' }}</small>
              <small v-if="matchingAlias(item)" class="trend-match-alias">匹配名称：{{ matchingAlias(item) }}</small>
            </div>
            <button
              class="trend-pin-button"
              :class="{ active: item.pinned }"
              type="button"
              :disabled="pinPending(item)"
              :title="item.pinned ? '取消置顶' : '置顶指标'"
              :aria-label="`${item.pinned ? '取消置顶' : '置顶'}${item.name}`"
              :aria-pressed="item.pinned"
              @click="toggleTrendPin(item)"
            >
              <Pin :size="17" :fill="item.pinned ? 'currentColor' : 'none'" />
            </button>
          </header>
          <div class="trend-main">
            <div class="trend-latest">
              <span>最新值</span>
              <strong>{{ item.points[item.points.length - 1]?.examinationConflict ? '结果冲突' : item.points[item.points.length - 1]?.timeOrderAmbiguous ? '同日多次检查' : latestNumberText(item) }}<small v-if="item.unit && !item.points[item.points.length - 1]?.examinationConflict && !item.points[item.points.length - 1]?.timeOrderAmbiguous">{{ item.unit }}</small></strong>
              <small v-if="item.points[item.points.length - 1] && pointComparator(item.points[item.points.length - 1]!)">限值记录，不参与精确变化计算</small>
              <p>{{ formatDate(item.lastDate) }}<template v-if="item.pointCount === 1"> · 目前只有一次记录</template></p>
              <small v-if="showTrendChangeSummary(item)" class="trend-change-summary" :class="item.trendStatus">
                {{ trendStatusLabel(item) }}<template v-if="item.latestIntervalDays !== null"> · {{ intervalLabel(item.latestIntervalDays) }}</template>
              </small>
              <div class="trend-detail-popover-wrap">
                <IndicatorHint v-if="collapsedNotices(item).length" :text="collapsedNotices(item).map(notice => notice.text).join('\n')" :label="`${item.name}的指标提示`" />
                <button
                  class="trend-detail-toggle"
                  type="button"
                  :aria-expanded="detailsOpen(item) && detailMode === 'details'"
                  @click="toggleDetails(item, $event)"
                >
                  整理详情
                </button>
                <button v-if="item.excludedPointCount" class="trend-review-toggle" type="button"
                  :aria-expanded="detailsOpen(item) && detailMode === 'review'" @click="toggleDetails(item, $event, 'review')"
                >{{ item.excludedPointCount }} 条未纳入</button>
                <Teleport to="body">
                  <div v-if="detailsOpen(item)" class="trend-detail-popover-backdrop" @click="closeDetails"></div>
                  <section
                    v-if="detailsOpen(item)"
                    class="trend-normalization-popover"
                    :class="[`placement-${detailPopoverPlacement}`, {'trend-review-popover': detailMode === 'review'}]"
                    :style="detailPopoverStyle"
                    role="dialog"
                    :aria-label="detailMode === 'review' ? '未纳入记录' : '指标整理详情'"
                    @click.stop
                  >
                    <header class="trend-normalization-popover-header">
                      <strong>{{ detailMode === 'review' ? '未纳入记录' : '整理详情' }}</strong>
                      <button type="button" title="关闭" :aria-label="detailMode === 'review' ? '关闭未纳入记录' : '关闭整理详情'" @click="closeDetails">
                        <X :size="17" />
                      </button>
                    </header>
                    <template v-if="detailMode === 'review'">
                    <p class="trend-review-target">当前指标：{{ item.name }}</p>
                    <p v-if="reviewRefreshing" class="mini-loading" role="status">
                      {{ loadError || (snapshots.status.value === 'retrying' ? '趋势更新暂未完成，正在重试…' : '正在更新未纳入记录…') }}
                      <button v-if="loadError" type="button" @click="snapshots.refreshAfterReview">重试</button>
                    </p>
                    <p v-else-if="snapshots.detailPending.value.has(snapshots.keyOf(item))" class="mini-loading" role="status">正在读取未纳入记录…</p>
                    <p v-if="!reviewRefreshing && snapshots.detailErrors.value[snapshots.keyOf(item)]" class="inline-panel-error">{{ snapshots.detailErrors.value[snapshots.keyOf(item)] }}<button type="button" @click="snapshots.ensureDetails(item)">重试</button></p>
                    </template>
                    <template v-if="detailMode === 'details'">
                    <div>
                      <span>指标说明</span>
                      <p>{{ item.explanation || "暂未形成可靠说明，可查看原报告或等待指标字典更新。" }}</p>
                    </div>
                    <div>
                      <span>本次结果</span>
                      <p>
                        {{ [latestNumberText(item), item.unit].filter(Boolean).join(" ") }} · {{ referenceSummary(latestPoint(item), item.unit) }}
                      </p>
                    </div>
                    <div v-if="item.abnormalContinuityStatus !== 'none'">
                      <span>异常连续性</span>
                      <p>{{ abnormalContinuityLabel(item) }}<template v-if="abnormalContinuityDetail(item)"> · {{ abnormalContinuityDetail(item) }}</template></p>
                    </div>
                    <div v-if="item.pointCount > 1">
                      <span>最近变化</span>
                      <p>{{ latestChangeDetail(item) }}<template v-if="item.latestChangeReason"> · {{ item.latestChangeReason }}</template></p>
                    </div>
                    <div v-if="showMultiPointTrendDetail(item)">
                      <span>多次趋势</span>
                      <p>{{ trendStatusLabel(item) }} · {{ item.trendReason }}</p>
                    </div>
                    <div v-if="item.pointCount > 1">
                      <span>跨报告比较</span>
                      <p>{{ comparabilityLabel(item) }}<template v-if="item.comparabilityReason"> · {{ item.comparabilityReason }}</template></p>
                    </div>
                    <p class="trend-detail-part-title">系统整理信息</p>
                    <div>
                      <span>整理依据</span>
                      <p v-if="item.matchReasons.length">{{ item.matchReasons.join("；") }}</p>
                      <p v-else>按原始名称和单位展示。</p>
                    </div>
                    <div>
                      <span>已纳入名称</span>
                      <p>{{ item.sourceNames.length ? item.sourceNames.join("、") : "暂无" }}</p>
                    </div>
                    </template>
                    <div v-if="detailMode === 'review' && !reviewRefreshing && item.excludedPoints.length" class="trend-review-list">
                      <article v-for="point in item.excludedPoints" :key="point.observationId" class="trend-excluded-point">
                        <div>
                          <strong>{{ point.itemName }} · {{ excludedPointText(point) }}</strong>
                          <small>{{ formatDate(point.reportIssuedAt) }}<template v-if="point.hospitalName"> · {{ point.hospitalName }}</template></small>
                          <p class="trend-review-reason">{{ point.reason }}</p>
                        </div>
                        <button v-if="point.sourcePage" type="button" @click="openSourcePage(point, item)">原图</button>
                        <button type="button" @click="reviewExcludedPoint(point)">查看指标</button>
                      </article>
                    </div>
                    <p v-if="detailMode === 'review' && !reviewRefreshing && item.detailLoaded && !item.excludedPoints.length" role="status">当前没有未纳入记录</p>
                  </section>
                </Teleport>
              </div>
            </div>
            <div class="trend-chart-scroll" v-trend-viewport="{kind:'chart',item}" @focusin="snapshots.setChartVisible(item,true)" @focusout="refreshChartVisibility($event)">
              <div v-if="snapshots.visibleCharts.value.has(snapshots.keyOf(item)) && item.chartLoaded" class="trend-chart-canvas" :style="{ minWidth: trendChartMinWidth(item) }">
                <svg class="trend-sparkline" viewBox="0 0 100 96" preserveAspectRatio="none" aria-hidden="true">
                  <line x1="4" y1="64" x2="96" y2="64" />
                  <template v-if="item.kind !== 'institution' || item.comparable">
                    <polyline v-for="(segment, index) in trendChartPolylines(item)" :key="index" :points="segment" />
                  </template>
                </svg>
                <button
                  v-for="chartPoint in trendChartPoints(item)"
                  :key="chartPoint.point.observationId"
                  class="trend-chart-node"
                  :class="{ latest: chartPoint.point === item.points[item.points.length - 1], outlier: chartPoint.point.trendOutlier, limited: Boolean(pointComparator(chartPoint.point)) }"
                  type="button"
                  :style="{ left: `${chartPoint.x}%`, '--point-y': `${chartPoint.y}%` }"
                  :aria-label="trendNodeLabel(chartPoint.point, item)"
                  @click="openSourcePage(chartPoint.point, item)"
                >
                  <span class="trend-chart-value">{{ pointNumberText(item, chartPoint.point) }}</span>
                  <i :class="pointFlagClass(chartPoint.point)" :data-direction="['<', '≤'].includes(pointComparator(chartPoint.point) || '') ? '↓' : '↑'"></i>
                  <time>{{ formatDate(chartPoint.point.reportIssuedAt) }}</time>
                </button>
              </div>
              <div v-else class="trend-chart-canvas trend-chart-placeholder" :style="{minWidth:trendChartMinWidth(item)}" :aria-hidden="!snapshots.visibleCharts.value.has(snapshots.keyOf(item))">
                <template v-if="snapshots.visibleCharts.value.has(snapshots.keyOf(item))">
                  <span v-if="snapshots.chartErrors.value[snapshots.keyOf(item)]">{{ snapshots.chartErrors.value[snapshots.keyOf(item)] }}<button class="soft-action-button" type="button" @click="snapshots.retryChart(item)">重试</button></span>
                  <span v-else role="status">正在读取趋势图…</span>
                </template>
              </div>
            </div>
          </div>
          <div v-if="trendValueRange(item) || trendDateRange(item)" class="trend-range">
            <div class="trend-range-copy">
              <span v-if="trendValueRange(item)">{{ trendValueRangeLabel(item) }} {{ trendValueRange(item) }}<template v-if="item.outlierCount"> · {{ item.outlierCount }} 个差异较大点未参与区间计算</template></span>
              <span v-if="trendDateRange(item)">{{ trendDateRange(item) }}</span>
            </div>
          </div>
          <button class="morphology-history-toggle" type="button" :aria-expanded="expandedRecordKeys.includes(seriesKey(item))" @click="toggleRecords(item)"><span><History :size="16" />历次记录 · {{ item.pointCount }} 条</span><ChevronDown :size="17" :class="{ expanded: expandedRecordKeys.includes(seriesKey(item)) }" /></button>
          <div v-if="expandedRecordKeys.includes(seriesKey(item))" class="trend-points">
            <article v-for="point in historyPoints(item)" :key="`${item.name}-${point.reportId}-${point.observationId}`">
              <div>
                <strong>{{ pointValue(item, point) }}<IndicatorHint v-if="pointComputedFlagHint(point)" :text="pointComputedFlagHint(point)" :label="`${item.name}的异常标记说明`"><template #trigger="{ toggle, open, panelId }"><button type="button" class="trend-flag" :class="pointFlagClass(point)" :title="point.abnormalReason || undefined" :aria-expanded="open" :aria-controls="open ? panelId : undefined" @click="toggle">{{ pointFlagLabel(point) }}</button></template></IndicatorHint><em v-else-if="pointFlagVisible(point)" class="trend-flag" :class="pointFlagClass(point)" :title="point.abnormalReason || undefined">{{ pointFlagLabel(point) }}</em></strong>
                <span>{{ trendMeasurementTime(point) }} · {{ point.hospitalName || "医院待整理" }}</span>
                <small>{{ trendTimeSource(point) }}</small>
                <small v-if="point.timeOrderAmbiguous" role="status">同日检查先后不明，已保留全部记录，暂不计算先后变化。</small>
                <small v-if="point.examinationConflict" role="status">同次检查存在不同结果，已全部保留，请核对原件。</small>
                <details v-if="(point.duplicateSources?.length || 0)>1"><summary>{{ point.duplicateSources!.length }} 处相同结果，趋势计一次</summary><div v-for="source in point.duplicateSources" :key="source.observationId"><button type="button" class="soft-action-button" @click="openReport(source.reportId)">{{ source.reportTitle }}<template v-if="source.pageNumber"> · 第 {{ source.pageNumber }} 页</template></button></div></details>
                <small v-if="hasReferenceInfo(point)">{{ referenceSummary(point, item.unit) }}</small>
                <small v-if="pointReferenceDecision(point)">{{ pointReferenceDecision(point) }}</small>
                <small v-if="pointInterpretationLine(point)" class="trend-point-interpretation">{{ pointInterpretationLine(point) }}</small>
                <small v-if="point.trendOutlier" class="trend-point-outlier">{{ point.trendOutlierReason }}</small>
                <small v-if="trendPointProcessingHint(point)" class="trend-point-lifecycle">{{ trendPointProcessingHint(point) }}</small>
              </div>
              <button v-if="point.sourcePage" class="trend-source-button" type="button" title="查看指标所在页高清图" @click="openSourcePage(point, item)">原图</button>
              <button type="button" :title="point.sourceKind==='measurement'?'打开测量记录':'打开来源报告'" @click="openTrendPoint(point)">
                <ChevronRight :size="18" />
              </button>
            </article>
          </div>
                </article>
              </div>
            </section>
            <div v-if="snapshots.pages.value[section.key]?.cursor" class="trend-load-more" v-trend-viewport="{kind:'more',key:section.key}">
              <button class="soft-action-button" type="button" :disabled="snapshots.pages.value[section.key]?.loading" @click="snapshots.loadSection(section.key,true)">{{ snapshots.pages.value[section.key]?.loading ? '正在读取…' : '继续加载本组指标' }}</button>
            </div>
            <div v-if="snapshots.pages.value[section.key]?.started && !snapshots.pages.value[section.key]?.error" v-trend-viewport="{kind:'next',key:section.key}" class="trend-next-group-sentinel" aria-hidden="true"></div>
          </div>
        </section>
      </div>
    </template>
    <ReportDetail v-if="excludedReviewTarget" trend-review :report-id="excludedReviewTarget.reportId" :review-observation-id="excludedReviewTarget.observationId" :expected-member-id="app.selectedMemberId.value || undefined" variant="floating" @close="excludedReviewTarget = null" @updated="snapshots.refreshAfterReview" />
    <ReportDetailModal :open="Boolean(previewReportId)" :report-id="previewReportId" @close="previewReportId = null" @updated="reloadTrends" />
    <ImageViewer
      v-if="sourcePreview"
      :pages="sourceViewerPages"
      :ocr-detail="sourceOcrDetail"
      :highlight-line-ids="sourcePreview.point.sourceLineIds"
      :accent-line-ids="sourcePreview.point.resultLineIds"
      auto-locate
      @close="closeSourcePage"
    >
      <template #actions>
        <button type="button" title="打开来源档案详情" @click="openSourceReport"><FileText :size="18" /></button>
      </template>
    </ImageViewer>
    <Teleport to="body">
      <div v-if="filterMaskVisible" class="trend-filter-mask" :style="{top:`${filterMaskTop}px`}" @wheel.prevent @touchmove.prevent>
        <div class="trend-filter-loading" role="status" aria-live="polite"><LoaderCircle class="spin-icon" :size="24" aria-hidden="true" /><span>正在筛选指标…</span></div>
      </div>
    </Teleport>
    <Teleport to="body"><div v-if="!embedded" v-show="viewManagerOpen" class="modal-backdrop view-manager-backdrop" @click.self="closeViewManager"><section class="modal-panel record-sheet view-manager-modal" role="dialog" aria-modal="true" aria-label="视图管理" @keydown.esc.stop="closeViewManager">
      <header><h3>视图管理</h3><button type="button" class="plain-icon-button" aria-label="关闭视图管理" @click="closeViewManager">×</button></header>
      <div class="view-manager-body"><IndicatorViews ref="viewManager" tree-mode trend-filter-only @changed="reloadTrends" @loaded="indicatorViewOptions=[{value:'',label:'全部指标视图'},...$event.filter(view=>!view.deletedAt).map(view=>({value:view.id,label:view.name}))]" /></div>
    </section></div></Teleport>
    <BackToTop />
    <TrendGroupManager v-if="groupManagerOpen" @close="groupManagerOpen=false" @changed="personalGroupChanged" />
  </section>
</template>

<style scoped>
.trend-intro-actions{display:flex;align-items:center;gap:8px;flex-shrink:0}
.trend-intro-actions>button{display:inline-flex;align-items:center;gap:6px}
.trend-intro-actions>button :deep(svg){flex-shrink:0}

.trend-group-loading { min-height: 144px; display: flex; align-items: center; justify-content: center; gap: 8px; color: var(--muted); font-size: 14px; }
.trend-filter-mask { position: fixed; inset: 0; z-index: 30; display: grid; place-items: center; background: color-mix(in srgb, var(--surface) 62%, transparent); }
.trend-filter-loading { display: flex; align-items: center; gap: 10px; padding: 16px 20px; border-radius: var(--radius-l); background: var(--surface); box-shadow: var(--shadow-s); color: var(--ink); font-size: 14px; }

.trend-chart-placeholder { display: flex; align-items: center; color: var(--muted); font-size: 12px; }
.trend-chart-placeholder > span { position: sticky; left: 12px; }
.trend-load-more { display: flex; justify-content: center; padding: 12px; }
.trend-next-group-sentinel { height: 1px; pointer-events: none; }
.trend-building { display: flex; align-items: center; gap: 12px; }
</style>

<style scoped>
.embedded-view-trends{padding:0;min-width:0}.embedded-view-trends :deep(.trend-list){grid-template-columns:minmax(0,1fr)}
.embedded-view-trends :deep(.trend-card){padding:0;border:0;border-radius:0;box-shadow:none;background:transparent}
.embedded-view-trends :deep(.trend-section-body){padding-bottom:0}
</style>

<style scoped>
.view-manager-backdrop{z-index:75}.view-manager-modal{width:min(720px,100%);max-height:88vh;max-height:88dvh;display:flex;flex-direction:column;overflow:hidden}.view-manager-modal>header{display:flex;justify-content:space-between;align-items:center}.view-manager-body{min-height:0;overflow:auto}
</style>
