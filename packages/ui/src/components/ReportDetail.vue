<script setup lang="ts">
import { reviewLabels, unitSourceLabels } from "../../../shared/observation-review";
import OriginalPagePreview from "./OriginalPagePreview.vue";
import ReportCandidateReview, {type ReviewCandidate} from "./ReportCandidateReview.vue";
import ReportIndicatorViewDialog from "./ReportIndicatorViewDialog.vue";
const indicatorViewCreating=ref(false);
import {hasReferenceGroups} from "../utils/reference-rule-labels";
import ReferenceRuleSummary from "./ReferenceRuleSummary.vue";
import {parseReferenceRules} from "../../../shared/reference-rule-parser";
import ObservationReferenceRules from "./ObservationReferenceRules.vue";
import { parseReferenceAgeConditions } from "../../../shared/reference-age-conditions";
import ReportOriginalText from './ReportOriginalText.vue';
import {cardiacSites,cardiacModalities,isCardiacMeasurement,cardiacContextLabel,cardiacMethod} from "../../../shared/cardiac-measurements";
import BoneDensityEditor from "./BoneDensityEditor.vue";
import {boneSites} from "../../../shared/bone-density";
import MedicationFormulaPanel from './MedicationFormulaPanel.vue';
import SourceRegionPicker from "./SourceRegionPicker.vue";
import type {SourceRegion} from "../../../shared/source-region";
import { observationSourceSections } from "../utils/observation-source-order";
import {parseReferenceBounds,type ReferenceBounds} from '../../../shared/reference-bounds';
import HealthProcessEditorDialog from './HealthProcessEditorDialog.vue';
import { formatMedicationFrequency } from '../../../shared/medication-frequency';
import type {HealthRecordRef} from '../../../shared/health-record-associations';
import HealthRecordTrashAction from './HealthRecordTrashAction.vue';
import { useUnsavedRecord } from '../composables/useUnsavedRecord';
import RecordLoading from './RecordLoading.vue';
import { documentStatusMeta as statusMeta, type HealthRecordHeading } from '../utils/health-record-presentation';
import { computed, inject, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";
import {
  ArrowDown, ArrowUp, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, Clock3, Download,
  CircleStop, FileImage, FileText, LoaderCircle, Maximize2, Pencil, Plus, RefreshCw, RotateCcw, RotateCw, ScrollText, Search,
  Sparkles, Trash2, X
} from "@lucide/vue";
import ClinicalFactEditor from "./ClinicalFactEditor.vue";
import {routerKey} from "vue-router";
import type {FeedbackDraft} from "../utils/feedback-service";
import FeedbackSettingsPage from "../pages/settings/FeedbackSettingsPage.vue";
import {reportFeedbackTitle,reportFailureFeedbackTitle,hasReportRecognitionFailure,buildReportFeedbackDescription} from "../utils/report-feedback";
import ReportCombineDialog from "./ReportCombineDialog.vue";
import ReportNotesPanel from './ReportNotesPanel.vue';
import ReportProcessAssociation from './ReportProcessAssociation.vue';
import ReportMedicationUseButton from './ReportMedicationUseButton.vue';
import ObservationTimeEditor from './ObservationTimeEditor.vue';
import ReportScrollingTitle from "./ReportScrollingTitle.vue";
import ReportPageAppend from './ReportPageAppend.vue';
import DateTimePicker from "./DateTimePicker.vue";
import OcrTextOverlay from "./OcrTextOverlay.vue";
import OriginalOrientation from "./OriginalOrientation.vue";
import ReportStructuredSectionEditor from "./ReportStructuredSectionEditor.vue";
import FormSelect from "./FormSelect.vue";
import IndicatorHint from "./IndicatorHint.vue";
import ImageViewer, { type ImageViewerPage } from "./ImageViewer.vue";
import MorphologyFindingEditor from "./MorphologyFindingEditor.vue";
import { request, apiUrl } from "../utils/api";
import { downloadDirectUrl, downloadStreamedFile } from "../utils/download";
import { describeObservationAbnormal, observationAttentionHint, observationDetailGroup, formatRawIndicatorResult, formatReferenceRange } from "../utils/indicator-display";
import { formatDatabaseTime, formatDatabaseTimeWithYear } from "../utils/time";
import { hasEmptyCompletedOcr, resolveAiTriggerState } from "../utils/ai-trigger-state";
import { resolveClinicalEvidenceNavigation } from "../utils/clinical-evidence-navigation";
import { resolveReportReprocessNotice } from "../utils/report-reprocess-state";
import { resolveProcessingDelayNotice, resolveProcessingRecoveryState } from "../utils/processing-recovery-state";
import { processingCodeLabel } from "../utils/processing-code-labels";
import { getDeploymentCopy } from "../utils/deployment-copy";
import {
  calculateProcessingJobProgress, groupProcessingJobBatches, isProcessingJobBatchSettled,
  processingJobBatchLabel, type ProcessingJobBatch
} from "../utils/processing-job-batches";
import type {
  AiExtractionUnitProgress, ClinicalEvidence, ClinicalFactType, OcrPageDetail, OcrPageText, ProcessingJob, ProcessingJobEvent,
  ProcessingDiagnosticReviewItem, ProcessingJobEventDetail,
  IndicatorCatalogOption, ReportDetail, ReportPage, ReportSummary
} from "../types/api";
import { useAppContext } from "../composables/useAppContext";
import { useConfirm } from "../composables/useConfirm";
import { useScrollLock } from "../composables/useScrollLock";
import { useToast } from "../composables/useToast";

type DuplicateCandidate = ReportDetail["duplicateCandidates"][number];
type DisplayAiUnit = AiExtractionUnitProgress & { displayLabel: string };

const props = defineProps<{
  reportId: string;
  openRelatedInPlace?:boolean;
  expectedMemberId?: string;
  hideVaccinationConfirmation?: boolean;
  hideTitle?: boolean;
  hideTrashAction?: boolean;
  originalsOnly?: boolean;
  returnTo?: string;
  reviewObservationId?: string;
  trendReview?: boolean;
  summary?: ReportSummary | null;
  initialDetail?: ReportDetail | null;
  variant: "panel" | "floating";
}>();
const emit = defineEmits<{
  heading: [value: HealthRecordHeading];
  close: [];
  updated: [];
  loaded: [value: ReportDetail];
  openCandidate: [candidate: DuplicateCandidate];
  openRecord:[record:HealthRecordRef];
}>();

const app = useAppContext();
const deploymentCopy = computed(() => getDeploymentCopy(app.session.value?.authMode));
const toast = useToast();
const confirmDialog = useConfirm();
const detail = ref<ReportDetail | null>(null);
const canManageReport=computed(()=>app.allMembers.value.some(member=>member.id===detail.value?.memberId && member.permission==='manager'));
const combineOpen = ref(false);
const feedbackRouter=inject(routerKey,undefined);
const reportFeedbackDraft=ref<FeedbackDraft|null>(null);
watch(()=>[props.reportId,app.selectedMemberId.value,canManageReport.value,app.session.value?.authenticated],()=>{reportFeedbackDraft.value=null;});
onDeactivated(()=>{reportFeedbackDraft.value=null;});
function openFeedbackProgress(number:string){reportFeedbackDraft.value=null;void feedbackRouter?.push({path:'/me/feedback',query:{feedback:number}});}
async function openReportFeedback(){
  if(reportFeedbackDraft.value||!detail.value||!canManageReport.value||detail.value.status==='trashed')return;
  const description=buildReportFeedbackDescription({pageCount:detail.value.pages.length,reportStatus:detail.value.status,savedIndicators:detail.value.observations.length,trendIndicators:primaryObservations.value.length,reviewIndicators:pendingReviewObservations.value.length,jobsLoaded:!jobsLoading.value&&!jobsError.value,jobs:currentJobs.value});
  reportFeedbackDraft.value={category:'problem',title:recognitionFailed.value?reportFailureFeedbackTitle:reportFeedbackTitle,description,attachments:[],reportSource:detail.value.pages.length?{reportId:detail.value.id,pages:detail.value.pages.map(({id,pageNumber,rotation,mimeType})=>({id,pageNumber,rotation,mimeType}))}:undefined};
}
const notesRevision = ref(0);
const undoCombinationLoading=ref(false);
const pendingUndo=ref<(()=>Promise<void>)|null>(null);
function cancelPendingUndo() {
  if(pendingUndo.value && confirmDialog.state?.value?.run===pendingUndo.value)confirmDialog.cancel();
  pendingUndo.value=null;
}
async function askUndoCombination() {
  const combination=detail.value?.combinationUndo,targetId=props.reportId;
  if(!combination||!canManageReport.value||undoCombinationLoading.value)return;
  undoCombinationLoading.value=true;
  try {
    const preview=await request<import('../../../shared/report-combination').ReportCombinationUndoPreview>(`reports/${targetId}/undo-combine-preview?combinationId=${encodeURIComponent(combination.id)}`);
    if(!detailActive || props.reportId!==targetId)return;
    const run=async()=>{
      if(!detailActive || props.reportId!==targetId||pendingUndo.value!==run)return;
      try {
        await request(`reports/${targetId}/undo-combine`,{method:'POST',body:JSON.stringify({combinationId:preview.combinationId,fingerprint:preview.fingerprint})});
        if(!detailActive || props.reportId!==targetId||pendingUndo.value!==run)return;
        await loadDetail(targetId,true);await refreshJobs();notesRevision.value++;emit('updated');
        toast.show('已撤销合并，两份报告已恢复');
      } catch(error) {toast.show((error as Error).message);}
    };
    pendingUndo.value=run;
    confirmDialog.ask({title:'撤销这次合并？',message:`将恢复「${preview.target.title}」和「${preview.source.title}」两份报告，以及合并前的原件、指标、人工校对和检查时间。`,confirmText:'撤销合并',run});
  }catch(error){toast.show((error as Error).message,6000);}
  finally{undoCombinationLoading.value=false;}
}

async function onReportsCombined() {
  combineOpen.value=false;
  await loadDetail(props.reportId,true);
  await refreshJobs();
  notesRevision.value++;
  emit("updated");
  toast.show("报告已合并，请核对后确认归档");
}
const detailLoading = ref(false);
const detailError = ref("");
const duplicateCandidatesError = ref("");
const memberMismatch = ref(false);
const selectedJobs = ref<ProcessingJob[]>([]);
const jobsLoading = ref(false);
const jobsError = ref("");
const jobsPollingStopped = ref(false);
const processingExpanded = ref(false);
const runtimeAvailable = ref(true);
const eventSheetOpen = ref(false);
const eventLoading = ref(false);
const eventPolling = ref(false);
const eventError = ref("");
const eventJob = ref<ProcessingJob | null>(null);
const jobEvents = ref<ProcessingJobEvent[]>([]);
const jobEventDetail = ref<ProcessingJobEventDetail | null>(null);
const viewerOpen = ref(false);
const viewerIndex = ref(0);
const pdfViewerOpen = ref(false);
const pdfViewerPage = ref<ReportPage | null>(null);
const ocrSheetOpen = ref(false);
const ocrLoading = ref(false);
const ocrError = ref("");
const ocrPages = ref<OcrPageText[]>([]);
const ocrReportId = ref<string | null>(null);
const ocrDetailPage = ref<OcrPageDetail | null>(null);
const ocrDetailLoading = ref(false);
const ocrDetailError = ref("");
const showOcrOverlay = ref(false);
const editOriginalImage = ref<HTMLImageElement | null>(null);
const observationOriginalImage = ref<HTMLImageElement | null>(null);
const observationSourceStage = ref<HTMLElement | null>(null);
// 记录已完成加载的图片页 id：翻页后图片未就绪前不渲染 OCR 标记，避免标记先出现、
// 图片后撑开造成的抖动。
const loadedOriginalImagePageId = ref("");
const loadedOcrCompareImagePageId = ref("");
const diagnosticReviewItem = ref<ProcessingDiagnosticReviewItem | null>(null);
const ocrComparePageNumber = ref<number | null>(null);
const ocrCompareImage = ref<HTMLImageElement | null>(null);
const confirming = ref(false);
const triggeringAi = ref(false);
const reprocessingReport = ref(false);
const refreshingOriginalText=ref(false);
const originalGroupingError=ref("");
const originalGroupingHint = computed(() => {
  if (!detail.value) return '';
  const status = detail.value.originalNarrativeSourceStatus;
  if (status === 'no_pages' || !detail.value.pages.length) return '缺少报告原件，无法更新原文分组。';
  if (status === 'missing_ocr') return '部分页面缺少识别文字，请先完成本地识别。';
  return '';
});
watch(()=>props.reportId,()=>{refreshingOriginalText.value=false;originalGroupingError.value="";});
const cancellingJobs = ref(false);
const trashingReport = ref(false);
const editOpen = ref(false);
const morphologyAddOpen = ref(false);
const morphologyEditItem = ref<ReportDetail["morphologyFindings"][number] | null>(null);
const clinicalFactEditor = ref<{
  type: ClinicalFactType;
  fact: (Record<string, unknown> & { id?: string }) | null;
} | null>(null);
const structuredSectionEditor = ref<ReportDetail["structuredSections"][number] | null | "create">(null);
const allObservationsOpen = ref(false);
const referencePanels = ref<InstanceType<typeof ObservationReferenceRules>[]>([]);
const observationEditorOpen = ref(false);
const editingObservationId = ref<string | null>(null);
const isAddingObservation = computed(() => observationEditorOpen.value && !editingObservationId.value);
const observationEditorPanel = ref<HTMLElement | null>(null);
const observationAddTrigger = ref<HTMLButtonElement | null>(null);
const selectedObservationId = ref<string | null>(null);
const observationSourcePageIndex = ref(0);
const observationViewMode = ref('category');
const reviewSelectionMode=ref(false),reviewBusy=ref(false),reviewError=ref('');
const reviewedSelection=ref<string[]>([]);
let reviewSelectionVersion=0;
const orderEditing=ref(false),orderSaving=ref(false),orderError=ref('');
const orderDraft=ref<Record<string,string[]>>({});
let orderSourceVersion=0,orderRevision:string|null=null;
const orderLeave=useUnsavedRecord(()=>orderEditing.value?JSON.stringify(orderDraft.value):'',orderSaving);
const sourceOrderOcrPages = ref<Record<string, OcrPageDetail>>({});
const sourceOrderLoading = ref(false);
const sourceOrderError = ref('');
let sourceOrderSequence = 0;
watch(() => [props.reportId, detail.value?.sourceVersion, observationViewMode.value, allObservationsOpen.value], async () => {
  const seq = ++sourceOrderSequence;
  sourceOrderOcrPages.value = {};
  sourceOrderError.value = '';
  sourceOrderLoading.value = false;
  if (!detail.value || observationViewMode.value !== 'source' || (!allObservationsOpen.value && !props.reviewObservationId)) return;
  sourceOrderLoading.value = true;
  const reportId = props.reportId;
  const results = await Promise.allSettled(detail.value.pages.filter(page => detail.value!.observations.some(item => item.evidence?.pageId === page.id && item.evidence.lineIds.length)).map(async page => {
    const ocr = await request<OcrPageDetail>(`reports/${encodeURIComponent(reportId)}/pages/${encodeURIComponent(page.id)}/ocr`);
    return [page.id,ocr] as const;
  }));
  if (seq !== sourceOrderSequence) return;
  sourceOrderOcrPages.value = Object.fromEntries(results.flatMap(result => result.status === 'fulfilled' && result.value[1] ? [result.value] : []));
  if (results.some(result => result.status === 'rejected')) sourceOrderError.value = '部分页面位置读取失败，相关指标暂列为位置待确认。可切换查看方式重试。';
  sourceOrderLoading.value = false;
});
const loadedObservationOriginalPageId = ref("");
const savingObservation = ref(false);
const observationEditorError = ref("");
const boneDensityOpen = ref(false);
function closeBoneDensityEditor() {
  boneDensityOpen.value = false;
  void nextTick(() => observationAddTrigger.value?.focus());
}
async function referenceRulesUpdated(){await loadDetail(props.reportId,true);emit('updated');}
async function boneDensitySaved(){boneDensityOpen.value=false;await loadDetail(props.reportId,true);emit("updated");}
const observationCatalogQuery = ref("");
const observationCatalogOptions = ref<IndicatorCatalogOption[]>([]);
const observationCatalogLoading = ref(false);
const observationForm = ref({
  sectionName: "", itemCode: "", itemName: "", resultText: "", numericValue: null as number | null,
  unit: "", referenceLow: null as number | null, referenceHigh: null as number | null,
  referenceText: "", abnormalFlag: "" as "" | "high" | "low" | "abnormal" | "normal",
  examinationModality:"",method:"", measurementSite:"", measurementLaterality:"unspecified",
  canonicalKey: "", sourcePageId: "", sourceRegion: null as SourceRegion | null
});
const referenceBoundsEdited=ref({low:false,high:false});
const autoReferenceBounds=ref<ReferenceBounds>({low:null,high:null});
function applyReferenceSuggestion(bounds:ReferenceBounds|null) {
  for(const key of ['low','high'] as const){
    const field=key==='low'?'referenceLow':'referenceHigh';
    const value=observationForm.value[field];
    if(!referenceBoundsEdited.value[key]&&(value==null||String(value)===''||autoReferenceBounds.value[key]!==null&&value===autoReferenceBounds.value[key])){
      observationForm.value[field]=bounds?.[key]??null;
      autoReferenceBounds.value[key]=bounds?.[key]??null;
    }
  }
}
function referenceTextChanged(event:Event) {
  applyReferenceSuggestion(parseReferenceBounds((event.target as HTMLInputElement).value));
}
const showCardiacFields=computed(()=>isCardiacMeasurement(observationForm.value.canonicalKey) || cardiacModalities.includes(observationForm.value.examinationModality as typeof cardiacModalities[number]) || cardiacSites.some(site=>site[0]===observationForm.value.measurementSite));
const showBoneSiteFields=computed(()=>!['hip_axis_length_left','hip_axis_length_right'].includes(observationForm.value.canonicalKey) && (observationForm.value.method==='DXA' || observationForm.value.canonicalKey.startsWith('dxa_')));
const observationSourceTouched = ref(false);
watch(() => observationForm.value.sourcePageId, pageId => {
  if (!observationEditorOpen.value) return;
  observationForm.value.sourceRegion = null;
  observationSourceTouched.value = true;
  const index = detail.value?.pages.findIndex(page => page.id === pageId) ?? -1;
  if (index >= 0) observationSourcePageIndex.value = index;
}, {flush:"sync"});
const editOriginalIndex = ref(0);
const savingReport = ref(false);
const savingPages = ref(false);
const exportingOriginal = ref(false);
const originalExportStatus = ref<"ready" | "generating" | "available">("available");
let originalExportStatusTimer: ReturnType<typeof setInterval> | null = null;
const pageRefreshAwaitingJobs = ref(false);
const editForm = ref({
  title: "", reportType: "other", hospitalName: "", hospitalBranch: "", city: "",
  departmentName: "", orderingDepartment: "", performingDepartment: "", reportingDepartment: "",
  bodyPart: "", reportIssuedAt: "", examinedAt: "", inheritExaminedAt:false, clinicalDiagnosis: "", purpose: "",
  findings: "", impression: "", summary: "", recommendation: ""
});
const reportEditLeave=useUnsavedRecord(()=>editOpen.value?JSON.stringify(editForm.value):'',savingReport);
const observationLeave=useUnsavedRecord(()=>observationEditorOpen.value?JSON.stringify(observationForm.value):'',savingObservation);
async function closeEditReport(){if(await reportEditLeave.confirmLeave()){editOpen.value=false;reportEditLeave.reset();}}
let jobsTimer: ReturnType<typeof setInterval> | null = null;
let eventTimer: ReturnType<typeof setInterval> | null = null;
let detailSeq = 0;
let reportContextSeq = 0;
let detailActive = true;
let jobsSeq = 0;
let jobsSnapshotLoaded = false;
let jobsLoadingSeq = 0;
let ocrSeq = 0;
let jobsPollFailures = 0;
let eventSeq = 0;
let eventRequestPending = false;
const OBSERVATION_PREVIEW_LIMIT = 10;

/* 处理进度区默认折叠：任何写入 jobsError 的失败都要同时展开该区并 toast，否则按钮停了用户却看不到原因 */
function failJobsAction(cause: unknown, fallback: string) {
  jobsError.value = cause instanceof Error ? cause.message : fallback;
  processingExpanded.value = true;
  toast.show(jobsError.value, 3600);
}

const currentDetail = computed(() =>
  !memberMismatch.value && detail.value?.id === props.reportId
    && (props.expectedMemberId === undefined || detail.value.memberId === props.expectedMemberId) ? detail.value : null
);
const currentSummary = computed(() =>
  !memberMismatch.value && props.summary?.id === props.reportId
    && (props.expectedMemberId === undefined || props.summary.memberId === props.expectedMemberId) ? props.summary : null
);
const source = computed(() => currentDetail.value || currentSummary.value || null);
watch(() => [source.value?.title, source.value?.reportType] as const, () => {
  const item = source.value;
  if (item) emit('heading', { title: item.title, category: item.reportType === 'imaging' ? 'imaging' : item.reportType === 'prescription' ? 'medication' : item.reportType === 'vaccination' ? 'vaccination' : 'report' });
}, { immediate: true });
const isAiEventLog = computed(() => eventJob.value?.jobType === "ai_extract");
const orderedAiUnits = computed<DisplayAiUnit[]>(() => {
  const units = [...(jobEventDetail.value?.units || [])].sort((left, right) => {
    const leftSupplement = left.unitType === "supplement" ? 1 : 0;
    const rightSupplement = right.unitType === "supplement" ? 1 : 0;
    return leftSupplement - rightSupplement
      || (left.pageNumbers[0] ?? Number.MAX_SAFE_INTEGER) - (right.pageNumbers[0] ?? Number.MAX_SAFE_INTEGER)
      || left.unitIndex - right.unitIndex
      || left.id.localeCompare(right.id);
  });
  let mainSequence = 0;
  let supplementSequence = 0;
  return units.map((unit) => ({
    ...unit,
    displayLabel: unit.unitType === "supplement"
      ? `遗漏补提取 ${++supplementSequence}`
      : `解析单元 ${++mainSequence}`
  }));
});
const completedAiUnits = computed(() => orderedAiUnits.value.filter((unit) =>
  unit.status === "completed" || unit.status === "warning"
).length);
const aiUnitProgressPercent = computed(() => orderedAiUnits.value.length
  ? Math.round(completedAiUnits.value / orderedAiUnits.value.length * 100)
  : 0
);
const processingDiagnostics = computed(() => jobEventDetail.value?.diagnostics || null);
const diagnosticSourceLineIds = computed(() => diagnosticReviewItem.value?.sourceLineIds || []);
const diagnosticRepairMode = (item: ProcessingDiagnosticReviewItem) =>
  item.issueType === "ocr_content" ? "ocr_ai" : "ai";
const diagnosticRepairLabel = (item: ProcessingDiagnosticReviewItem) =>
  diagnosticRepairMode(item) === "ocr_ai" ? "重新 OCR + AI" : "重新 AI 整理";
const diagnosticRepairDescription = (item: ProcessingDiagnosticReviewItem) =>
  diagnosticRepairMode(item) === "ocr_ai"
    ? "将基于原件重新识别全部页面，再自动进行 AI 整理。"
    : currentDetail.value?.originalReadEnabled ? "原件直读会向视觉模型发送待识别页面图片，可能包含身份信息并产生额外费用。" : "将复用当前 OCR 文本重新进行 AI 整理。";
const diagnosticMetrics = computed(() => {
  const diagnostics = processingDiagnostics.value;
  if (!diagnostics) return [];
  const metrics = diagnostics.metrics;
  if (jobEventDetail.value?.job.jobType === "ai_extract") {
    return [
      { label: "OCR 有效页", value: `${Math.max(0, metrics.ocrCompletedPages - metrics.ocrEmptyPages)}/${metrics.pageCount}` },
      { label: "解析单元", value: `${metrics.completedUnits + metrics.warningUnits}/${metrics.plannedUnits}` },
      { label: "补提取", value: String(metrics.supplementUnits) },
      { label: "AI 请求", value: metrics.aiFailureCount ? `${metrics.aiRequestCount}（失败 ${metrics.aiFailureCount}）` : String(metrics.aiRequestCount) },
      { label: "测量候选", value: String(metrics.candidateCount) },
      { label: "候选闭环", value: `${metrics.resolvedCandidateCount}/${metrics.candidateCount}（${metrics.candidateClosurePercent}%）` },
      { label: "有效提取", value: String(metrics.localExtractedCount + metrics.aiExtractedCount) },
      { label: "重复合并", value: String(metrics.redundantCount) },
      { label: "待核对", value: String(metrics.unresolvedCount) },
      { label: "证据拒绝", value: String(metrics.postprocessRejectedCount) },
      { label: "落库指标", value: String(metrics.persistedObservationCount) },
      { label: "趋势可用", value: `${metrics.trendReadyObservationCount} 项 / ${metrics.trendSeriesCount} 类` }
    ];
  }
  if (jobEventDetail.value?.job.jobType === "ocr") {
    return [
      { label: "报告页数", value: String(metrics.pageCount) },
      { label: "OCR 完成", value: String(metrics.ocrCompletedPages) },
      { label: "空内容页", value: String(metrics.ocrEmptyPages) },
      { label: "低质量页", value: String(metrics.ocrWeakPages) },
      { label: "失败页", value: String(metrics.ocrFailedPages) }
    ];
  }
  return [{ label: "报告页数", value: String(metrics.pageCount) }];
});
const eventLogHasContent = computed(() => isAiEventLog.value
  ? Boolean(jobEventDetail.value)
  : jobEvents.value.length > 0
);
/* 视觉复核是补充指标的关键阶段：任务记录默认折叠，含复核事件时自动展开 */
const generalEventsHaveVisionReview = computed(() =>
  Boolean(jobEventDetail.value?.generalEvents.some((event) =>
    String(event.detail?.stage || "").startsWith("vision_review_")
  ))
);
const processingJobGroups = computed(() => groupProcessingJobBatches(selectedJobs.value));
const currentBatch = computed(() => processingJobGroups.value.currentBatch);
const currentJobs = computed(() => processingJobGroups.value.currentJobs);
const historicalBatches = computed(() => processingJobGroups.value.historicalBatches);
/* OCR 全部完成但没有任何文字：只判断当前批次，避免历史空 OCR 覆盖后续成功结果。 */
const ocrEmptyNotice = computed(() => hasEmptyCompletedOcr(currentJobs.value));
const completedJobs = computed(() => currentJobs.value.filter((job) => job.status === "completed").length);
const failedJobs = computed(() => currentJobs.value.filter((job) => job.status === "failed"));
const progressPercent = computed(() => calculateProcessingJobProgress(currentJobs.value));
const hasRunningJobs = computed(() => currentJobs.value.some((job) => ["queued", "processing"].includes(job.status)));
const processingRecoveryState = computed(() => resolveProcessingRecoveryState({
  reprocessingReport: reprocessingReport.value,
  jobsLoading: jobsLoading.value,
  jobsPollingStopped: jobsPollingStopped.value,
  pageRefreshAwaitingJobs: pageRefreshAwaitingJobs.value,
  hasRunningJobs: hasRunningJobs.value,
  reportStatus: source.value?.status
}));
const processingDelayNotice = computed(() => resolveProcessingDelayNotice(currentJobs.value));
const needsOcrRuntime = computed(() =>
  !runtimeAvailable.value && currentJobs.value.some((job) => job.jobType === "ocr" && job.status !== "completed")
);
const viewerImagePages = computed<ImageViewerPage[]>(() =>
  (detail.value?.pages || []).map((page) => ({
    key: page.id,
    fullUrl: viewerFullUrl(page),
    previewUrl: page.hasThumbnail ? thumbnailUrl(page) : undefined,
    label: `第 ${page.pageNumber} 页`,
    downloadUrl: originalUrl(page),
    downloadName: page.originalName,
    rotation: page.mimeType === "application/pdf" ? 0 : page.rotation,
    previewRotation: page.mimeType === "application/pdf" ? 0 : page.rotation
  }))
);
const firstPdfPage = computed(() => detail.value?.pages.find((page) => page.mimeType === "application/pdf") || null);
const currentOriginalPage = computed(() => detail.value?.pages[editOriginalIndex.value] || null);
const pdfViewerSrc = computed(() => {
  const page = pdfViewerPage.value;
  if (!page) return "";
  return `${originalUrl(page)}#page=${page.sourcePageNumber || page.pageNumber}`;
});
const hasAiContent = computed(() => Boolean(
  detail.value && (
    detail.value.summary || detail.value.findings || detail.value.impression || detail.value.recommendation
    || detail.value.clinicalDiagnosis || detail.value.purpose || detail.value.chiefComplaint
    || detail.value.observations.length || detail.value.morphologyFindings.length
    || detail.value.diagnoses.length || detail.value.medications.length || detail.value.procedures.length
    || detail.value.vaccinations.length || detail.value.billingSummary || detail.value.billingItems.length
    || detail.value.structuredSections.length
  )
));
const primaryObservations = computed(() => detail.value?.observations.filter((item) => item.displayTier === "primary") || []);
const secondaryObservations = computed(() => detail.value?.observations.filter((item) => item.displayTier === "secondary") || []);
const medicalCandidateObservations = computed(() => secondaryObservations.value.filter((item) => item.displayCategory === "medical_candidate"));
const qualitativeObservations = computed(() => secondaryObservations.value.filter((item) => item.displayCategory === "qualitative_finding"));
const technicalObservations = computed(() => secondaryObservations.value.filter((item) => item.displayCategory === "technical_measurement"));
const governanceObservations = computed(() => detail.value?.observations.filter((item) => item.displayTier === "governance_only") || []);
const nonTrendObservations = computed(() => [...secondaryObservations.value, ...governanceObservations.value]);
const pendingReviewObservations = computed(() => nonTrendObservations.value.filter(item => observationDetailGroup(item) === 'review'));
const nonTrendSections = computed(() => [
  { key: 'qualitative', title: '定性结果', description: '阴性、阳性等定性记录，保留完整结果，不绘制数值趋势' },
  { key: 'technical', title: '其他检查记录', description: '专业技术参数，保留在报告中，不默认进入趋势' },
  { key: 'review', title: '待核对指标', description: '存在识别、标准化或参考信息待核对事项，请查看具体提示' },
].map(section => ({ ...section, items: nonTrendObservations.value.filter(item => observationDetailGroup(item) === section.key) })).filter(section => section.items.length));
const displayObservationSections = computed(() => observationViewMode.value === 'source' && detail.value
  ? observationSourceSections(detail.value.observations, detail.value.pages, sourceOrderOcrPages.value,orderEditing.value?orderDraft.value:detail.value.observationDisplayOrder?.pages)
  : [
    {key:'primary',title:'可用于趋势的指标',description:`${primaryObservations.value.length} 项，包含标准指标与可靠的机构内指标`,items:primaryObservations.value},
    ...nonTrendSections.value.map(section => ({...section,description:`${section.items.length} 项，${section.description}`}))
  ].filter(section => section.items.length).map(section => ({...section,manualOrder:false,unpositionedIds:new Set<string>()})));
const selectedObservation = computed(() => detail.value?.observations.find((item) => item.id === selectedObservationId.value) || null);
const observationSourcePage = computed(() => detail.value?.pages[observationSourcePageIndex.value] || null);
const observationEvidenceLineIds = computed(() => {
  const observation = selectedObservation.value;
  const page = observationSourcePage.value;
  if (!observation || !page || observation.evidence?.pageId !== page.id) return [];
  return observation.evidence.lineIds;
});
const prioritizedSecondaryObservations = computed(() => [
  ...medicalCandidateObservations.value,
  ...qualitativeObservations.value,
  ...technicalObservations.value
]);
const readableObservations = computed(() => [...primaryObservations.value, ...prioritizedSecondaryObservations.value]);
const abnormalObservations = computed(() => readableObservations.value.filter((item) =>
  !item.abnormalConflict && ["high", "low", "abnormal"].includes(String(item.displayAbnormalFlag))
));
const conflictingObservations = computed(() => readableObservations.value.filter((item) => item.abnormalConflict));
const previewSourceObservations = computed(() => primaryObservations.value.length ? primaryObservations.value : prioritizedSecondaryObservations.value);
const visibleObservations = computed(() => previewSourceObservations.value.slice(0, OBSERVATION_PREVIEW_LIMIT));
/* 重复匹配是双向的，但确认提示只属于尚未归档的新报告，避免打开已有报告时反向显示同一警告。 */
const duplicateCandidates = computed(() =>
  source.value?.status === "needs_review"
    ? currentDetail.value?.duplicateCandidates || []
    : []
);
const duplicateCandidatesPending = computed(() => currentDetail.value?.duplicateCandidatesPending === true);
const duplicatePause = computed(() => currentDetail.value?.duplicatePause);
async function retryDuplicateVerification() {
  if (!canManageReport.value || triggeringAi.value) return;
  triggeringAi.value = true;
  try { await request(`reports/${encodeURIComponent(props.reportId)}/duplicate-recheck`, {method:"POST"}); await loadDetail(props.reportId,true); }
  catch(cause) { failJobsAction(cause,"重复核验重试失败"); }
  finally { triggeringAi.value=false; }
}
async function continueDuplicate(distinctTarget?: string) {
  if (!canManageReport.value || triggeringAi.value) return;
  triggeringAi.value = true;
  try {
    await request(`reports/${encodeURIComponent(props.reportId)}/duplicate-continue`, { method: "POST", body: JSON.stringify({ distinctTarget }) });
    await Promise.all([loadDetail(props.reportId, true), refreshJobs()]);
    toast.show("AI 整理任务已加入队列");
  } catch (cause) { failJobsAction(cause, "继续整理失败"); }
  finally { triggeringAi.value = false; }
}
const aiJobs = computed(() => currentJobs.value.filter((job) => job.jobType === "ai_extract"));
const incompleteAiJob = computed(() => !hasRunningJobs.value
  ? aiJobs.value.find(job => job.status === 'completed' && Number(job.unmatchedCandidates) > 0) || null : null);
const candidateEditorActive=ref(false);
const candidateReviewOpen=ref(false),candidateReviewRevision=ref(0),candidatePending=ref<number|null>(null);
watch(()=>detail.value?.sourceVersion,()=>{candidateReviewRevision.value++;});
let supplementCandidate:{targetId?:string;jobId:string;id:string;previousIds:Set<string>}|null=null;
watch(()=>incompleteAiJob.value?.id,()=>{candidateReviewOpen.value=false;candidateEditorActive.value=false;candidatePending.value=null;supplementCandidate=null;});
async function closeCandidateReview(){
 if(candidateEditorActive.value&&!await closeObservationEditor())return;
 candidateReviewOpen.value=false;
}
async function supplementReviewCandidate(item:ReviewCandidate){
 if(!incompleteAiJob.value||!canManageReport.value)return;
 const jobId=incompleteAiJob.value.id;candidateEditorActive.value=true;allObservationsOpen.value=true;
 const target=item.targetId?detail.value?.observations.find(o=>o.id===item.targetId):undefined;
 if(item.targetId&&!target){candidateEditorActive.value=false;allObservationsOpen.value=false;return;}
 await openObservationEditor(target);
 if(!observationEditorOpen.value){candidateEditorActive.value=false;allObservationsOpen.value=false;return;}
 if(item.proposal&&item.pageId){
   const {itemName,resultText,unit}=item.proposal;
   Object.assign(observationForm.value,{itemName,resultText,unit:unit||target?.unit||'',
     numericValue:/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(resultText)?Number(resultText):null});
   observationCatalogQuery.value=itemName;
 }
 supplementCandidate={jobId,targetId:target?.id,id:item.id,previousIds:new Set(detail.value?.observations.map(value=>value.id)||[])};
 if((item.sourceVerified||item.proposal)&&item.pageId){observationForm.value.sourcePageId=item.pageId;const index=detail.value?.pages.findIndex(page=>page.id===item.pageId)??-1;if(index>=0)observationSourcePageIndex.value=index;}
}
async function feedbackReviewCandidate(item?:ReviewCandidate){
 candidateReviewOpen.value=false;await openReportFeedback();
 const draft=reportFeedbackDraft.value;
 if(item&&draft?.category==='problem'){
  draft.description+=`\n本次需核对整理记录中第 ${item.pageNumber} 页的原文候选；页码如有调整请核实，并在附件中打码标注具体位置。`;
  if(draft.reportSource&&item.sourceVerified&&item.pageId)draft.reportSource.pages.sort((a,b)=>Number(b.id===item.pageId)-Number(a.id===item.pageId));
 }
}
const runningAiJobs = computed(() => aiJobs.value.filter((job) => ["queued", "processing"].includes(job.status)));
const failedAiJobs = computed(() => aiJobs.value.filter((job) => job.status === "failed"));
const completedAiJobs = computed(() => aiJobs.value.filter((job) => job.status === "completed"));
const extractionNoticeText = computed(() => {
  // Job diagnostics describe the extraction at that time; later review and
  // corrections do not update those counters. Only current observations can
  // support a report-level warning.
  const pendingVisual = (detail.value?.observations || []).filter(item => item.requiresVisualReview).length;
  return pendingVisual ? `${pendingVisual} 个指标需对照原图核对后进入趋势` : "";
});
const aiTriggerState = computed(() => resolveAiTriggerState({
  originalReadEnabled: currentDetail.value?.originalReadEnabled,
  triggeringAi: triggeringAi.value,
  pageMutationPending: savingPages.value || pageRefreshAwaitingJobs.value,
  jobsLoading: jobsLoading.value,
  reportStatus: source.value?.status,
  jobs: currentJobs.value
}));
const recognitionFailed = computed(() => hasReportRecognitionFailure(source.value?.status || "",currentJobs.value));
const reprocessNotice = computed(() => resolveReportReprocessNotice(
  currentJobs.value,
  hasAiContent.value,
  pageRefreshAwaitingJobs.value
) || (recognitionFailed.value ? {
  tone:'warning' as const,title:'报告识别未完成',
  message:'可查看处理日志，或反馈识别问题并附上原件，协助排查。',
  action:null,actionLabel:null
} : null));
const canTriggerAi = computed(() => !hasAiContent.value);
const aiEmptyHint = computed(() => {
  if (runningAiJobs.value.length) return "AI 整理任务已在队列中，请稍候；处理进度里可以查看当前状态和详细日志。";
  if (failedAiJobs.value.length) return "AI 整理失败，可在处理进度里查看日志，也可以点击“重新整理”再次尝试。";
  if (completedAiJobs.value.length) return "上次 AI 整理没有得到结构化内容，可点击“重新整理”再试一次。";
  if (currentDetail.value?.originalReadEnabled) return "原件直读已开启，整理时会向视觉模型发送待识别页面图片。已有指标会保留，新增和差异项需核对。";
  return "已有 OCR 文本后可手动触发 AI 整理；如果提示 AI 未启用，请让管理员先配置模型。";
});

const typeLabels: Record<string, string> = {
  checkup: "体检", laboratory: "检验", imaging: "影像", ultrasound: "超声检查", functional: "功能检查", pathology: "病理",
  outpatient: "门诊", inpatient: "住院", prescription: "处方", billing: "票据", vaccination: "疫苗", other: "其他"
};

const typeOptions = [
  { value: "all", label: "全部类型" },
  ...Object.entries(typeLabels).map(([value, label]) => ({ value, label }))
];
const jobStatusMeta: Record<ProcessingJob["status"], { label: string; chip: string }> = {
  queued: { label: "排队中", chip: "chip--info" },
  processing: { label: "处理中", chip: "chip--info" },
  completed: { label: "完成", chip: "chip--green" },
  failed: { label: "失败", chip: "chip--red" },
  cancelled: { label: "已取消", chip: "chip--plain" }
};
const eventTypeLabels: Record<ProcessingJobEvent["eventType"], string> = {
  queued: "进入队列",
  started: "开始处理",
  completed: "处理完成",
  retry_scheduled: "自动重试",
  failed: "最终失败",
  manual_retry: "手动重试",
  cancelled: "已取消"
};

function typeLabel(reportType: string) {
  return typeLabels[reportType] || "其他";
}

function isManualField(fieldKey: string) {
  return Boolean(detail.value?.manualFieldKeys?.includes(fieldKey));
}

function toDateTimeLocalValue(value: string | null | undefined) {
  if (!value) return "";
  const match = value.trim().match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?$/);
  if (match) return `${match[1]}T${match[2]}:${match[3] || "00"}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : "";
}

function jobLabel(jobType: ProcessingJob["jobType"]) {
  return { pdf_extract: "PDF 拆页", thumbnail: "生成缩略图", ocr: "文字识别", ai_extract: "AI 整理" }[jobType];
}

function batchSummary(batch: ProcessingJobBatch) {
  const completed = batch.jobs.filter((job) => job.status === "completed").length;
  const failed = batch.jobs.filter((job) => job.status === "failed").length;
  const cancelled = batch.jobs.filter((job) => job.status === "cancelled").length;
  return [
    `${batch.jobs.length} 个任务`,
    completed ? `完成 ${completed}` : "",
    failed ? `失败 ${failed}` : "",
    cancelled ? `取消 ${cancelled}` : ""
  ].filter(Boolean).join(" · ");
}

function formatMs(value: number | null) {
  if (value == null) return "";
  if (value < 1000) return `${value}ms`;
  return `${(value / 1000).toFixed(1)}s`;
}

function jobMeta(job: ProcessingJob) {
  const parts = [
    job.pageNumber ? `第 ${job.pageNumber} 页${job.originalName ? ` · ${job.originalName}` : ""}` : "整份报告",
    job.startedAt ? `开始 ${formatDatabaseTime(job.startedAt)}` : `创建 ${formatDatabaseTime(job.createdAt)}`
  ];
  if (job.finishedAt) parts.push(`结束 ${formatDatabaseTime(job.finishedAt)}`);
  if (job.jobType === "ai_extract" && job.aiRequestCount) {
    parts.push(`调用 ${job.aiRequestCount} 次（成功 ${job.aiSuccessCount || 0} / 失败 ${job.aiFailureCount || 0}）`);
  } else if (job.attempts > 0) {
    parts.push(`尝试 ${job.attempts} 次`);
  }
  return parts.join(" · ");
}

function jobDetail(job: ProcessingJob) {
  if (job.errorMessage) return job.errorMessage;
  if (job.jobType === "ocr" && job.ocrEngine) {
    return [job.ocrEngine, job.ocrModelVersion, formatMs(job.ocrElapsedMs)].filter(Boolean).join(" · ");
  }
  if (
    job.jobType === "ai_extract"
    && (
      job.aiModel
      || job.aiElapsedMs != null
      || job.promptTokens != null
      || job.completionTokens != null
    )
  ) {
    const tokens = [job.promptTokens, job.completionTokens].some((value) => value != null)
      ? `${job.promptTokens || 0}/${job.completionTokens || 0} tokens`
      : "";
    return [job.aiModel, formatMs(job.aiElapsedMs), tokens].filter(Boolean).join(" · ");
  }
  if (job.jobType === "ai_extract" && job.plannedUnits) {
    const pages = job.currentPages?.length ? `当前第 ${job.currentPages.join("、")} 页` : "";
    return [`解析单元 ${job.completedUnits || 0}/${job.plannedUnits}`, pages].filter(Boolean).join(" · ");
  }
  return job.status === "processing" ? "任务正在后台执行" : job.status === "queued" ? "等待后台队列处理" : "任务已完成";
}

function eventTitle(event: ProcessingJobEvent) {
  if (event.detail?.stage === "duplicate_precheck") return "发现重复报告";
  if (event.detail?.stage === "vision_review_started") return "视觉复核";
  if (event.detail?.stage === "vision_review_completed") return "视觉复核完成";
  if (event.detail?.stage === "vision_review_failed") return "视觉复核未完成";
  const prefix = eventTypeLabels[event.eventType] || event.eventType;
  return event.attempt > 0 ? `${prefix} · 第 ${event.attempt} 次尝试` : prefix;
}

function eventDetail(event: ProcessingJobEvent) {
  const payload = event.detail || {};
  const ocrSourceText = {
    pdf_text: "PDF 文字层",
    pdf_render: "PDF 高清渲染 OCR",
    pdf_text_plus_render: "PDF 文字层+高清 OCR 合并"
  }[typeof payload.ocrSource === "string" ? payload.ocrSource : ""] || "";
  const parts = [
    typeof payload.code === "string" ? `错误码 ${payload.code}` : "",
    typeof payload.elapsedMs === "number" ? `耗时 ${formatMs(payload.elapsedMs)}` : "",
    typeof payload.retryDelaySeconds === "number" ? `${payload.retryDelaySeconds} 秒后自动重试` : "",
    typeof payload.model === "string" ? String(payload.model) : "",
    typeof payload.engine === "string" ? `OCR ${payload.engine}` : "",
    typeof payload.modelVersion === "string" ? String(payload.modelVersion) : "",
    ocrSourceText,
    typeof payload.renderScale === "number" ? `${payload.renderScale}x 渲染` : "",
    typeof payload.mergedLines === "number" ? `合并 ${payload.mergedLines} 行` : "",
    typeof payload.ocrLines === "number" && typeof payload.mergedLines !== "number" ? `OCR ${payload.ocrLines} 行` : "",
    typeof payload.pdfTextLines === "number" ? `文字层 ${payload.pdfTextLines} 行` : "",
    typeof payload.imageCoverage === "number" && payload.imageCoverage > 0
      ? `图片覆盖 ${Math.round(payload.imageCoverage * 100)}%`
      : "",
    typeof payload.promptTokens === "number" || typeof payload.completionTokens === "number"
      ? `${Number(payload.promptTokens || 0)}/${Number(payload.completionTokens || 0)} tokens`
      : "",
    Array.isArray(payload.pageNumbers) && payload.pageNumbers.length
      ? `第 ${payload.pageNumbers.join("、")} 页`
      : "",
    typeof payload.unitIndex === "number" ? `单元 ${payload.unitIndex + 1}` : "",
    typeof payload.characterCount === "number" ? `${payload.characterCount} 字符` : "",
    typeof payload.candidateCount === "number" ? `${payload.candidateCount} 个候选行` : "",
    typeof payload.unmatchedCandidates === "number" && payload.unmatchedCandidates > 0
      ? `整理时 ${payload.unmatchedCandidates} 个原文候选未闭环`
      : ""
  ].filter(Boolean);
  return parts.join(" · ");
}

function aiUnitStatusLabel(status: AiExtractionUnitProgress["status"]) {
  return {
    planned: "等待处理",
    processing: "处理中",
    completed: "已完成",
    warning: "已完成，有待核对",
    failed: "处理失败"
  }[status];
}

function aiJobStatusLabel(status: string) {
  return {
    queued: "等待开始",
    processing: "处理中",
    completed: "全部完成",
    failed: "任务失败",
    cancelled: "已取消"
  }[status] || status;
}

function diagnosticStageLabel(stage: ProcessingJobEventDetail["diagnostics"]["stage"]) {
  return {
    local_processing: "文件处理",
    ocr: "OCR 识别",
    ai_planning: "AI 规划",
    ai_call: "AI 解析",
    supplement: "遗漏补提取",
    post_processing: "结果校验",
    completed: "处理完成"
  }[stage];
}

function aiUnitTypeLabel(type: AiExtractionUnitProgress["unitType"]) {
  return type === "page_chunk" ? "页内分块" : type === "supplement" ? "遗漏补提取" : "完整页面";
}


function formatPageNumbers(pages: number[]) {
  if (!pages.length) return "页码待规划";
  const sorted = [...new Set(pages)].sort((left, right) => left - right);
  const ranges: string[] = [];
  let start = sorted[0]!;
  let end = start;
  for (const page of sorted.slice(1)) {
    if (page === end + 1) {
      end = page;
      continue;
    }
    ranges.push(start === end ? String(start) : `${start}-${end}`);
    start = page;
    end = page;
  }
  ranges.push(start === end ? String(start) : `${start}-${end}`);
  return `第 ${ranges.join("、")} 页`;
}

function aiUnitMeta(unit: AiExtractionUnitProgress) {
  const tokens = unit.promptTokens != null || unit.completionTokens != null
    ? `${unit.promptTokens || 0}/${unit.completionTokens || 0} tokens`
    : "";
  const candidateProgress = unit.candidateCount > 0
    ? `候选 ${unit.candidateCount} · 匹配 ${unit.matchedCount}`
    : "";
  return [
    aiUnitTypeLabel(unit.unitType),
    unit.characterCount > 0 ? `${unit.characterCount} 字符` : "",
    candidateProgress,
    unit.attempts > 1 ? `${unit.attempts} 次调用` : unit.attempts === 1 ? "1 次调用" : "",
    formatMs(unit.elapsedMs),
    tokens,
    unit.model
  ].filter(Boolean).join(" · ");
}

function originalUrl(page: ReportPage) {
  return apiUrl(`reports/${page.reportId}/pages/${page.id}/original`);
}

async function downloadReportOriginal() {
  if (exportingOriginal.value) return;
  exportingOriginal.value = true;
  try {
    if (originalExportStatus.value !== "ready") {
      originalExportStatus.value = "generating";
      await request(`reports/${encodeURIComponent(props.reportId)}/original`, { method: "POST" });
      for (let attempt = 0; attempt < 300; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const status = await request<{ status: "ready" | "generating" | "available" }>(`reports/${encodeURIComponent(props.reportId)}/original/status`);
        originalExportStatus.value = status.status;
        if (status.status === "ready") break;
      }
      if (originalExportStatus.value !== "ready") throw new Error("PDF 生成超时，请稍后再试");
    }
    await downloadStreamedFile(`reports/${encodeURIComponent(props.reportId)}/original`, "健康报告.pdf");
  } catch (cause) {
    toast.show(cause instanceof Error ? cause.message : "报告原件导出失败");
  } finally {
    exportingOriginal.value = false;
  }
}

function stopOriginalExportStatusPolling() {
  if (originalExportStatusTimer) clearInterval(originalExportStatusTimer);
  originalExportStatusTimer = null;
}

function startOriginalExportStatusPolling(reportId: string) {
  stopOriginalExportStatusPolling();
  originalExportStatusTimer = setInterval(() => {
    void request<{ status: "ready" | "generating" | "available" }>(`reports/${encodeURIComponent(reportId)}/original/status`)
      .then((status) => {
        if (props.reportId !== reportId) return;
        originalExportStatus.value = status.status;
        if (status.status !== "generating") stopOriginalExportStatusPolling();
      })
      .catch(() => undefined);
  }, 1500);
}

function thumbnailUrl(page: ReportPage) {
  return apiUrl(`reports/${page.reportId}/pages/${page.id}/thumbnail`);
}

function previewUrl(page: ReportPage) {
  return apiUrl(`reports/${page.reportId}/pages/${page.id}/preview`);
}

function viewerFullUrl(page: ReportPage) {
  return page.mimeType === "application/pdf" ? previewUrl(page) : originalUrl(page);
}

function savedViewRotation(page: ReportPage | null | undefined) {
  return page && page.mimeType !== "application/pdf" ? page.rotation : 0;
}

function handleOriginalClick(index: number) {
  const selection = window.getSelection()?.toString() || "";
  if (selection.trim()) return;
  openOriginalViewer(index);
}

function openOriginalViewer(index: number) {
  if (!viewerImagePages.value[index]) return;
  viewerIndex.value = index;
  viewerOpen.value = true;
}

function openPdfOriginalViewer(page: ReportPage) {
  pdfViewerPage.value = page;
  pdfViewerOpen.value = true;
}

function closePdfOriginalViewer() {
  pdfViewerOpen.value = false;
  pdfViewerPage.value = null;
}

async function downloadPdfOriginal() {
  const page = pdfViewerPage.value;
  if (!page) return;
  await downloadDirectUrl(originalUrl(page), page.originalName || `第 ${page.pageNumber} 页.pdf`);
}

/* 弹层打开期间锁定背景滚动（页面缩放已全局禁用） */
useScrollLock(computed(() =>
  pdfViewerOpen.value || editOpen.value || (morphologyAddOpen.value || Boolean(morphologyEditItem.value))
  || Boolean(clinicalFactEditor.value) || ocrSheetOpen.value || eventSheetOpen.value
  || Boolean(structuredSectionEditor.value) || allObservationsOpen.value || observationEditorOpen.value
));

const observationFlagOptions = [
  { value: "", label: "未标记" },
  { value: "normal", label: "正常" },
  { value: "high", label: "偏高" },
  { value: "low", label: "偏低" },
  { value: "abnormal", label: "异常" }
];
const observationCatalogSelectOptions = computed(() => [
  { value: "", label: "不指定标准指标" },
  ...observationCatalogOptions.value.map((item) => ({
    value: item.canonicalKey,
    label: `${item.displayName} · ${item.category}${item.defaultUnit ? ` · ${item.defaultUnit}` : ""}`
  }))
]);

async function searchObservationCatalog() {
  observationCatalogLoading.value = true;
  observationEditorError.value = "";
  try {
    const options = await request<IndicatorCatalogOption[]>(
      `reports/${encodeURIComponent(props.reportId)}/indicator-catalog?q=${encodeURIComponent(observationCatalogQuery.value.trim())}`
    );
    observationCatalogOptions.value = [...new Map(
      [...observationCatalogOptions.value, ...options].map((item) => [item.canonicalKey, item])
    ).values()];
  } catch (cause) {
    observationEditorError.value = cause instanceof Error ? cause.message : "本地指标字典查询失败";
  } finally {
    observationCatalogLoading.value = false;
  }
}

const observationFormPage = computed(() => detail.value?.pages.find(page => page.id===observationForm.value.sourcePageId));
function regionStyle(box: number[]) { return {left:`${box[0]*100}%`,top:`${box[1]*100}%`,width:`${(box[2]-box[0])*100}%`,height:`${(box[3]-box[1])*100}%`}; }
function observationSourceLabel(item: ReportDetail["observations"][number]) {
  const page = detail.value?.pages.find((page) => page.id === item.evidence?.pageId);
  const time = item.examinationId ? item.examinationTime : detail.value?.reportIssuedAt;
  const date = time?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] || (item.examinationId ? "时间待确认" : "日期未注明");
  const review=item.agentReview;
  const proof=review ? [reviewLabels[review.disposition],review.unitSource?unitSourceLabels[review.unitSource]:''].filter(Boolean).join(' · ') : '';
  return [page ? 'P'+page.pageNumber : 'P?',date,proof].filter(Boolean).join('·');
}
async function selectObservation(item: ReportDetail["observations"][number]) {
  if(observationEditorOpen.value&&!await observationLeave.confirmLeave())return;
  selectedObservationId.value=item.id;
  const pageIndex=detail.value?.pages.findIndex(page=>page.id===item.evidence?.pageId) ?? -1;
  observationSourcePageIndex.value=pageIndex>=0?pageIndex:0;
  observationEditorOpen.value=false;observationLeave.reset();
}
const observationEditVersion = ref<number>();
async function openObservationEditor(item?: ReportDetail["observations"][number]) {
  if(observationEditorOpen.value&&!await observationLeave.confirmLeave())return;
  supplementCandidate=null;
  observationEditorOpen.value = false;
  selectedObservationId.value = item?.id || null;
  const evidencePageIndex = item?.evidence?.pageId
    ? detail.value?.pages.findIndex((page) => page.id === item.evidence?.pageId) ?? -1
    : -1;
  if (item) observationSourcePageIndex.value = evidencePageIndex >= 0 ? evidencePageIndex : 0;
  editingObservationId.value = item?.id || null;
  observationEditVersion.value = detail.value?.sourceVersion;
  observationEditorError.value = "";
  observationCatalogQuery.value = item?.itemName || "";
  observationCatalogOptions.value = item?.canonicalKey && item.canonicalName ? [{
    canonicalKey: item.canonicalKey,
    displayName: item.canonicalName,
    category: "当前指标",
    defaultUnit: item.canonicalUnit,
    aliases: []
  }] : [];
  observationForm.value = {
    examinationModality:item?.examinationModality || "",method:(isCardiacMeasurement(item?.canonicalKey || "") || item?.examinationModality?cardiacMethod(item?.method):item?.method) || "",measurementSite:item?.measurementSite || "",measurementLaterality:item?.measurementLaterality || "unspecified",
    sectionName: item?.sectionName || "",
    itemCode: item?.itemCode || "",
    itemName: item?.itemName || "",
    resultText: item?.resultText || "",
    numericValue: item?.numericValue ?? null,
    unit: item?.unit || "",
    referenceLow: item?.referenceLow ?? null,
    referenceHigh: item?.referenceHigh ?? null,
    referenceText: item?.referenceText || "",
    abnormalFlag: item?.abnormalFlag || "",
    canonicalKey: item?.manualCanonicalKey || item?.canonicalKey || "",
    sourcePageId: item ? item.evidence?.pageId || "" : observationSourcePage.value?.id || "",
    sourceRegion: item?.evidence?.region ? {box:item.evidence.region,rotation:observationSourcePage.value?.mimeType==='application/pdf' ? observationSourcePage.value.rotation : 0} : null
  };
  observationSourceTouched.value = false;
  referenceBoundsEdited.value={low:false,high:false};
  autoReferenceBounds.value={low:null,high:null};
  if(item?.referenceSuggestion)applyReferenceSuggestion(item.referenceSuggestion);
  observationEditorOpen.value = true;
  observationLeave.reset();
  if (item?.itemName) void searchObservationCatalog();
  else void nextTick(() => observationEditorPanel.value?.querySelector<HTMLInputElement>("input")?.focus());
}

async function closeObservationEditor() {
  if(!await observationLeave.confirmLeave())return false;
  const adding = isAddingObservation.value;
  if (props.reviewObservationId && editingObservationId.value) emit("close");
  observationEditorOpen.value = false;
  editingObservationId.value = null;
  observationLeave.reset();
  if(candidateEditorActive.value){candidateEditorActive.value=false;supplementCandidate=null;allObservationsOpen.value=false;return true;}
  if (adding) void nextTick(() => observationAddTrigger.value?.focus());
  return true;
}

async function chooseObservationAddType(value: string) {
  if (value !== 'bone_density' || !canManageReport.value || hasRunningJobs.value || savingObservation.value) return;
  if (!await closeObservationEditor()) return;
  await nextTick();
  boneDensityOpen.value = true;
}

async function closeAllObservations() {
  if(reviewBusy.value||orderSaving.value)return;
  for (const panel of referencePanels.value) {
    if (!await panel.confirmLeave()) return;
  }
  if(orderEditing.value&&!await orderLeave.confirmLeave())return;
  if(!await closeObservationEditor())return;
  orderEditing.value=false;orderLeave.reset();reviewSelectionMode.value=false;reviewedSelection.value=[];
  allObservationsOpen.value = false;
  selectedObservationId.value = null;
}

function setReviewSelected(id:string,selected:boolean) {
  if(reviewBusy.value)return;
  const ids=new Set(reviewedSelection.value);
  if(selected)ids.add(id);else ids.delete(id);
  if(ids.size>500){reviewError.value='每次最多核对 500 项，请分批选择';return;}
  reviewedSelection.value=[...ids];reviewError.value='';
}
function selectUnreviewed(items=detail.value?.observations||[]) {
  const ids=[...new Set([...reviewedSelection.value,...items.filter(item=>!item.manualReviewed&&!item.manualExcluded).map(item=>item.id)])];
  if(ids.length>500){reviewError.value='每次最多核对 500 项，请按页或分组选择';return;}
  reviewedSelection.value=ids;reviewError.value='';
}
async function startIndicatorViewCreation() {
  if(!detail.value||!canManageReport.value||hasRunningJobs.value||orderEditing.value||!await closeObservationEditor())return;
  reviewedSelection.value=detail.value.observations.filter(item=>!item.manualExcluded).slice(0,500).map(item=>item.id);
  indicatorViewCreating.value=true;
}
async function startReviewSelection() {
  if(!canManageReport.value||hasRunningJobs.value||orderEditing.value||!await closeObservationEditor())return;
  reviewSelectionVersion=detail.value!.sourceVersion;
  reviewedSelection.value=[];reviewError.value='';reviewSelectionMode.value=true;
}
function confirmSelectedObservations() {
  if(!detail.value||!reviewedSelection.value.length||reviewBusy.value||hasRunningJobs.value)return;
  const ids=[...reviewedSelection.value],id=props.reportId,context=reportContextSeq,version=reviewSelectionVersion;
  confirmDialog.ask({title:`确认已核对 ${ids.length} 项指标？`,
    message:'· 请先逐项对照报告原件，核对所选指标的名称、结果、单位和参考范围。\n· 仅保存所选项目的当前内容，明确且可信的参考范围会补齐空缺上下限。\n· 不补造结果、单位或检查时间；保存后仍有缺失或冲突的项目会继续提示核对。',
    confirmText:'确认所选',run:async()=>{
      if(context!==reportContextSeq||id!==props.reportId||!canManageReport.value)return;
      reviewBusy.value=true;reviewError.value='';
      try{
        if(!await updateDetail(`reports/${encodeURIComponent(id)}/observations/review`,{method:'POST',body:JSON.stringify({observationIds:ids,expectedSourceVersion:version})}))return;
        const remaining=detail.value?.observations.filter(item=>ids.includes(item.id)&&observationDetailGroup(item)==='review').length||0;
        reviewedSelection.value=[];reviewSelectionMode.value=false;emit('updated');
        toast.show(`已核对 ${ids.length} 项${remaining?`，其中 ${remaining} 项仍需补充信息`:''}`);
      }catch(cause){if(context===reportContextSeq)reviewError.value=cause instanceof Error?cause.message:'核对保存失败';}
      finally{if(context===reportContextSeq)reviewBusy.value=false;}
    }});
}
async function startObservationOrder() {
  if(!detail.value||!canManageReport.value||hasRunningJobs.value||reviewSelectionMode.value||!await closeObservationEditor())return;
  orderSourceVersion=detail.value.sourceVersion;orderRevision=detail.value.observationDisplayOrder?.revision||null;
  orderDraft.value=Object.fromEntries(displayObservationSections.value.filter(section=>detail.value?.observationDisplayOrder?.pages[section.key]?.length)
    .map(section=>[section.key,section.items.map(item=>item.id)]));
  orderEditing.value=true;orderError.value='';orderLeave.reset();
}
function moveObservation(section:typeof displayObservationSections.value[number],id:string,delta:number) {
  const ids=section.items.map(item=>item.id),index=ids.indexOf(id),target=index+delta;
  if(index<0||target<0||target>=ids.length||orderSaving.value)return;
  [ids[index],ids[target]]=[ids[target],ids[index]];orderDraft.value={...orderDraft.value,[section.key]:ids};
}
async function cancelObservationOrder() {
  if(!await orderLeave.confirmLeave())return;
  orderEditing.value=false;orderLeave.reset();orderError.value='';
}
async function saveObservationOrder() {
  if(orderSaving.value||hasRunningJobs.value)return;
  const id=props.reportId,context=reportContextSeq;
  orderSaving.value=true;orderError.value='';
  try{
    if(!await updateDetail(`reports/${encodeURIComponent(id)}/observations/order`,{method:'PUT',body:JSON.stringify({pages:orderDraft.value,expectedSourceVersion:orderSourceVersion,expectedOrderRevision:orderRevision})}))return;
    orderEditing.value=false;orderLeave.reset();emit('updated');toast.show('已保存页内显示顺序');
  }catch(cause){if(context===reportContextSeq)orderError.value=cause instanceof Error?cause.message:'保存顺序失败';}
  finally{if(context===reportContextSeq)orderSaving.value=false;}
}

async function saveObservation() {
  if(savingObservation.value)return;
  if (!observationForm.value.itemName.trim()) {
    observationEditorError.value = "请填写指标名称";
    return;
  }
  savingObservation.value = true;
  observationEditorError.value = "";
  try {
    const path = editingObservationId.value
      ? `reports/${encodeURIComponent(props.reportId)}/observations/${encodeURIComponent(editingObservationId.value)}`
      : `reports/${encodeURIComponent(props.reportId)}/observations`;
    const options = {
      method: editingObservationId.value ? "PUT" : "POST",
      body: JSON.stringify({ ...observationForm.value, ...(!showBoneSiteFields.value && !showCardiacFields.value ? {measurementSite:undefined,measurementLaterality:undefined} : {}), method:observationForm.value.canonicalKey.startsWith('dxa_')?observationForm.value.method || 'DXA':showCardiacFields.value?observationForm.value.method || null:observationForm.value.method || undefined, sourcePageId: editingObservationId.value && !observationSourceTouched.value ? undefined : observationForm.value.sourcePageId, sourceRegion: editingObservationId.value && !observationSourceTouched.value ? undefined : observationForm.value.sourceRegion, expectedSourceVersion: observationEditVersion.value })
    };
    if (props.trendReview && props.reviewObservationId && editingObservationId.value === props.reviewObservationId) {
      const context = reportContextSeq;
      await request(path + '?response=ack', options);
      if (!detailActive || context !== reportContextSeq) return;
      observationEditorOpen.value = false;
      observationLeave.reset();
      toast.show("指标校对已保存，正在更新趋势");
      emit("updated");
      emit("close");
      return;
    }
    if (!await updateDetail(path, options)) return;
    observationEditorOpen.value = false;observationLeave.reset();
    emit("updated");
    const saved = editingObservationId.value
      ? detail.value?.observations.find(item => item.id === editingObservationId.value)
      : undefined;
    let candidateResolutionFailed=false;
    if(supplementCandidate&&(!editingObservationId.value||editingObservationId.value===supplementCandidate.targetId)){
      const pending=supplementCandidate;supplementCandidate=null;
      const added=detail.value?.observations.filter(item=>pending.targetId?item.id===pending.targetId:!pending.previousIds.has(item.id))||[];
      if(added.length===1){
        try{await request(`jobs/${pending.jobId}/candidates/${pending.id}`,{method:'PUT',body:JSON.stringify({action:'supplemented',observationId:added[0].id,expectedVersion:detail.value?.sourceVersion})});}
        catch{candidateResolutionFailed=true;toast.show('指标已保存，请选择已有指标确认核对状态',6000);}
      }
      candidateEditorActive.value=false;candidateReviewRevision.value++;allObservationsOpen.value=false;candidateReviewOpen.value=true;
    }
    if(!candidateResolutionFailed)toast.show(saved
      ? saved.displayTier === "primary"
        ? `指标校对已保存，已纳入${saved.canonicalKey ? "标准" : "机构内"}趋势`
        : `指标校对已保存：${saved.displayReason || "仍需核对趋势准入条件"}`
      : "指标已添加");
    if (props.reviewObservationId && editingObservationId.value) emit("close");
  } catch (cause) {
    observationEditorError.value = cause instanceof Error ? cause.message : "指标保存失败";
  } finally {
    savingObservation.value = false;
  }
}

function observationAbnormalDisplay(item: ReportDetail["observations"][number]) {
  return describeObservationAbnormal(item);
}

function observationFlagVisible(item: ReportDetail["observations"][number]) {
  return observationAbnormalDisplay(item).visible;
}

function observationFlagLabel(item: ReportDetail["observations"][number]) {
  return observationAbnormalDisplay(item).label;
}

function observationComputedFlagHint(item: ReportDetail["observations"][number]) {
  const display = observationAbnormalDisplay(item);
  return display.visible && display.isComputed
    ? display.explanation || "数值超出参考范围（系统推算）"
    : "";
}

function observationFlagClass(item: ReportDetail["observations"][number]) {
  const display = observationAbnormalDisplay(item);
  return {
    abnormal: display.isAbnormal,
    review: display.isConflict,
    computed: display.isComputed,
  };
}

function observationSectionLabel(item: ReportDetail["observations"][number]) {
  const candidate=(item.sectionName || '').trim();
  const section=[item.itemName,item.normalizedName].some(name=>name?.trim()===candidate)?'':candidate;
  return isCardiacMeasurement(item.canonicalKey || '') || item.examinationModality ? [section,cardiacSites.find(site=>site[0]===item.measurementSite)?.[1],cardiacContextLabel(item.examinationModality,item.method)].filter(Boolean).join(' · ') : section;
}

function observationValueLine(item: ReportDetail["observations"][number]) {
  return formatRawIndicatorResult(item.resultText, item.unit);
}

function observationHasReferencePanel(item: ReportDetail["observations"][number]) {
  return Boolean(item.referenceRules && (hasReferenceGroups(item.referenceRules.rules) || item.referenceRules.reviewStatus!=='unconfirmed'));
}

function observationReferenceLine(item: ReportDetail["observations"][number]) {
  const state=item.referenceRules;
  const selected=state?.selection.status==='selected'?state.rules.find(rule=>rule.id===state.selection.ruleId):null;
  const text=selected?.source.text||item.referenceText;
  return formatReferenceRange({
    referenceLow: item.referenceLow,
    referenceHigh: item.referenceHigh,
    referenceText: text,
    unit: text ? null : item.unit,
  }, "");
}

function medicationDetail(item: ReportDetail["medications"][number]) {
  return [
    item.specification,
    [item.dose, item.doseUnit].filter(Boolean).join(" "),
    formatMedicationFrequency(item.frequency),
    item.route,
    item.duration,
    item.quantity ? `数量 ${item.quantity}${item.quantityUnit || ""}` : null
  ].filter(Boolean).join(" · ");
}

function procedureDetail(item: ReportDetail["procedures"][number]) {
  return [item.performedAt, item.bodyPart, item.resultText].filter(Boolean).join(" · ");
}

function billingMoney(value: number | null, currency = "CNY") {
  if (value === null || value === undefined) return "";
  return `${currency === "CNY" ? "¥" : `${currency} `}${value.toFixed(2)}`;
}

const clinicalFactTypeLabels: Record<ClinicalFactType, string> = {
  diagnosis: "诊断",
  medication: "用药",
  procedure: "操作",
  vaccination: "疫苗",
  billingSummary: "费用汇总",
  billingItem: "费用明细"
};

const structuredSectionLabels: Record<ReportDetail["structuredSections"][number]["sectionKey"], string> = {
  checkup_package: "体检套餐", checkup_positive_findings: "阳性发现",
  checkup_abnormal_summary: "异常汇总", checkup_final_conclusion: "总检结论",
  checkup_original_recommendation: "原报告建议", laboratory_specimen: "检验标本",
  laboratory_method: "检验方法", imaging_modality: "检查方式", imaging_contrast: "增强信息",
  functional_method: "检查方法", functional_description: "检查描述",
  pathology_specimen: "病理标本", pathology_gross_findings: "肉眼所见",
  pathology_microscopic_findings: "镜下所见", pathology_immunohistochemistry: "免疫组化",
  pathology_grade: "病理分级", pathology_stage: "病理分期", outpatient_history: "病史",
  outpatient_physical_examination: "体格检查", outpatient_disposition: "处置",
  outpatient_advice: "医嘱", inpatient_course: "住院经过",
  inpatient_discharge_instructions: "出院医嘱"
};

const clinicalFactAddTypes = computed<ClinicalFactType[]>(() => {
  const type = detail.value?.reportType;
  if (type === "outpatient") return ["diagnosis", "medication", "procedure"];
  if (type === "inpatient") return ["diagnosis", "medication", "procedure"];
  if (type === "prescription") return ["medication"];
  if (type === "billing") return ["billingSummary", "billingItem"];
  if (type === "vaccination") return ["vaccination"];
  if (type === "pathology") return ["diagnosis", "procedure"];
  return [];
});

function editClinicalFact(type: ClinicalFactType, fact: object | null = null) {
  clinicalFactEditor.value = {
    type,
    fact: fact ? fact as Record<string, unknown> & { id?: string } : null
  };
}

async function clinicalFactSaved() {
  await loadDetail(props.reportId, true);
  emit("updated");
}

function openClinicalEvidence(evidence: ClinicalEvidence) {
  const navigation = resolveClinicalEvidenceNavigation(
    evidence,
    detail.value?.pages || [],
    savingPages.value
  );
  if (navigation.status === "pending") {
    toast.show("报告页面正在更新，请稍候再查看原页");
    return;
  }
  if (navigation.status === "missing_evidence") {
    toast.show("这条记录没有可定位的原页证据");
    return;
  }
  if (navigation.status === "page_not_found") {
    toast.show(`未找到第 ${navigation.pageNumber} 页原件，请刷新报告后重试`);
    return;
  }
  openOriginalViewer(navigation.pageIndex);
}

function removeObservation(item: ReportDetail['observations'][number]) {
  confirmDialog.ask({
    title: '删除指标',
    message: '删除这条结构化指标及其人工修改，原件不受影响。此操作无法直接撤销；重新解析报告时可能再次提取该指标。',
    confirmText: '删除', danger: true,
    run: async () => {
      try {
        if (!await updateDetail(`reports/${encodeURIComponent(props.reportId)}/observations/${encodeURIComponent(item.id)}`, { method: 'DELETE' })) return;
        if (editingObservationId.value === item.id) {
          editingObservationId.value = null;
          observationEditorOpen.value = false;
        }
        emit('updated');
        toast.show('指标已删除');
      } catch (cause) {
        toast.show(cause instanceof Error ? cause.message : '删除失败');
      }
    },
  });
}

function removeClinicalFact(type: ClinicalFactType, fact: { id: string }) {
  confirmDialog.ask({
    title: `删除${clinicalFactTypeLabels[type]}`,
    message: "删除后，后续 AI 重跑也不会自动恢复同一条原文记录。",
    confirmText: "删除",
    danger: true,
    run: async () => {
      try {
        if (!await updateDetail(
          `clinical-facts/${type}/${encodeURIComponent(fact.id)}`,
          { method: "DELETE" }
        )) return;
        emit("updated");
        toast.show(`${clinicalFactTypeLabels[type]}已删除`);
      } catch (cause) {
        detailError.value = cause instanceof Error ? cause.message : "删除失败";
        toast.show(detailError.value);
      }
    }
  });
}

async function structuredSectionSaved() {
  await loadDetail(props.reportId, true);
  emit("updated");
}

function removeStructuredSection(section: ReportDetail["structuredSections"][number]) {
  confirmDialog.ask({
    title: `删除${section.title}`,
    message: "删除后，后续 AI 重跑也不会自动恢复同一类原文内容。",
    confirmText: "删除",
    danger: true,
    run: async () => {
      try {
        if (!await updateDetail(
          `report-structured-sections/${encodeURIComponent(section.id)}`,
          { method: "DELETE" }
        )) return;
        emit("updated");
        toast.show(`${section.title}已删除`);
      } catch (cause) {
        detailError.value = cause instanceof Error ? cause.message : "删除失败";
        toast.show(detailError.value);
      }
    }
  });
}

const morphologyLateralityLabels: Record<ReportDetail["morphologyFindings"][number]["laterality"], string> = {
  left: "左侧",
  right: "右侧",
  bilateral: "双侧",
  midline: "正中",
  unspecified: ""
};

function morphologySizeLine(item: ReportDetail["morphologyFindings"][number]) {
  const dimensions = [item.size.length, item.size.width, item.size.height]
    .filter((value): value is number => value !== null && value !== undefined);
  if (!dimensions.length) return "";
  return `${dimensions.join(" × ")}${item.size.unit ? ` ${item.size.unit}` : ""}`;
}

function morphologyLocationLine(item: ReportDetail["morphologyFindings"][number]) {
  return [
    morphologyLateralityLabels[item.laterality],
    item.organ,
    item.region
  ].filter(Boolean).join(" · ") || item.sectionName || "部位未明确";
}

function morphologySourceLabel(item: ReportDetail["morphologyFindings"][number]) {
  const page = morphologyEvidenceItems(item)[0]?.pageNumber;
  const date = item.examinationId ? item.examinationTime : item.examDate;
  const dateLabel = item.examinationId
    ? date?.slice(0, 10) || "时间待确认"
    : date ? `${date.slice(0, 10)}·报告日期` : "时间待确认";
  return `${page ? `P${page}·` : ""}${dateLabel}`;
}

function morphologyClassificationLine(item: ReportDetail["morphologyFindings"][number]) {
  if (!item.classification) return "";
  return item.classification.text
    || [item.classification.system, item.classification.value].filter(Boolean).join(" ");
}

function morphologyEvidenceItems(item: ReportDetail["morphologyFindings"][number]) {
  const seen = new Set<string>();
  return item.evidence.filter((evidence) => {
    const key = `${evidence.pageNumber}:${evidence.quote.normalize("NFKC").replace(/\s+/g, "")}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function morphologyEvidencePagesLine(item: ReportDetail["morphologyFindings"][number]) {
  const pages = [...new Set(
    morphologyEvidenceItems(item)
      .map((evidence) => evidence.pageNumber)
      .filter((pageNumber) => pageNumber > 0),
  )].sort((left, right) => left - right);
  return pages.length ? `第 ${pages.join("、")} 页` : "";
}

function openMorphologyEvidencePage(pageNumber: number) {
  const index = detail.value?.pages.findIndex((page) => page.pageNumber === pageNumber) ?? -1;
  if (index >= 0) openOriginalViewer(index);
}

function removeMorphology(id: string) {
  confirmDialog.ask({
    title: "删除形态记录", message: "该记录将从报告和形态变化中移除，后续 AI 重跑会保留此处理结果，原件不会删除。",
    confirmText: "确认删除", danger: true,
    run: async () => {
      await request(`morphology-findings/${encodeURIComponent(id)}/ignore`, { method: "POST" });
      toast.show("形态记录已删除");
      await morphologySaved();
    }
  });
}

async function morphologySaved() {
  await loadDetail(props.reportId, true);
  emit("updated");
}

const typeCorrectionOpen=ref(false),correctedType=ref('other'),typeCorrectionError=ref(''),typeCorrectionBusy=ref(false);
const typeCorrectionOpener=ref<HTMLElement|null>(null),typeCorrectionVersion=ref<number|null>(null);
const typeLeave=useUnsavedRecord(()=>typeCorrectionOpen.value?correctedType.value:'',typeCorrectionBusy);
function openTypeCorrection(event:MouseEvent){if(!canManageReport.value||!detail.value)return;correctedType.value=detail.value.reportType;typeCorrectionVersion.value=detail.value.sourceVersion;typeCorrectionOpener.value=event.currentTarget as HTMLElement;typeCorrectionError.value='';typeCorrectionOpen.value=true;typeLeave.reset();}
async function closeTypeCorrection(){if(!typeCorrectionBusy.value&&await typeLeave.confirmLeave()){typeCorrectionOpen.value=false;typeLeave.reset();}}
async function saveTypeCorrection(){
 if(!canManageReport.value||typeCorrectionBusy.value||!detail.value)return;
 const context=reportContextSeq;typeCorrectionBusy.value=true;typeCorrectionError.value='';
 try{if(!await updateDetail('reports/'+encodeURIComponent(props.reportId),{method:'PUT',body:JSON.stringify({reportType:correctedType.value,expectedSourceVersion:typeCorrectionVersion.value})}))return;
 typeCorrectionOpen.value=false;typeLeave.reset();emit('updated');toast.show('资料类型已更新，原件和已提取内容保留');
 }catch(cause){if(context===reportContextSeq)typeCorrectionError.value=cause instanceof Error?cause.message:'分类修改失败';}
 finally{if(context===reportContextSeq)typeCorrectionBusy.value=false;}
}
const reportEditVersion = ref<number | null>(null);
async function openEditReport() {
  const current = source.value;
  if (!current) return;
  const reportId = props.reportId;
  reportEditVersion.value = detail.value?.sourceVersion ?? null;
  editForm.value = {
    title: current.title || "",
    reportType: current.reportType || "other",
    hospitalName: current.hospitalName || "",
    hospitalBranch: current.hospitalBranch || "",
    city: detail.value?.city || "",
    departmentName: detail.value?.visitDepartment || "",
    orderingDepartment: detail.value?.orderingDepartment || "",
    performingDepartment: detail.value?.performingDepartment || "",
    reportingDepartment: detail.value?.reportingDepartment || "",
    bodyPart: current.bodyPart || "",
    reportIssuedAt: toDateTimeLocalValue(current.reportIssuedAt),
    examinedAt: toDateTimeLocalValue(detail.value?.examinedAt),
    inheritExaminedAt:false,
    clinicalDiagnosis: detail.value?.clinicalDiagnosis || "",
    purpose: detail.value?.purpose || "",
    findings: detail.value?.findings || "",
    impression: detail.value?.impression || "",
    summary: detail.value?.summary || "",
    recommendation: detail.value?.recommendation || ""
  };
  editOpen.value = true;reportEditLeave.reset();
  if (
    window.matchMedia("(min-width: 761px)").matches
    && (!ocrPages.value.length || ocrReportId.value !== reportId)
    && !ocrLoading.value
  ) {
    void loadOcrPages(reportId);
  }
  if (currentOriginalPage.value) await loadOcrDetail(currentOriginalPage.value.id);
}

async function saveReportFields() {
  if(savingReport.value)return;
  savingReport.value = true;
  detailError.value = "";
  try {
    if (!await updateDetail(`reports/${encodeURIComponent(props.reportId)}`, {
      method: "PUT",
      body: JSON.stringify({...editForm.value, inheritExaminedAt:!!editForm.value.examinedAt && editForm.value.inheritExaminedAt, expectedSourceVersion:reportEditVersion.value})
    })) return;
    editOpen.value = false;reportEditLeave.reset();
    emit("updated");
    toast.show("校对内容已保存");
  } catch (cause) {
    detailError.value = cause instanceof Error ? cause.message : "保存失败";
  } finally {
    savingReport.value = false;
  }
}

async function savePageLayout(pages: ReportPage[]) {
  savingPages.value = true;
  detailError.value = "";
  try {
    if (!await updateDetail(`reports/${encodeURIComponent(props.reportId)}/pages`, {
      method: "PUT",
      body: JSON.stringify({ pages: pages.map((page) => ({ id: page.id, rotation: page.rotation })) })
    })) return;
    pageRefreshAwaitingJobs.value = true;
    await refreshJobs(true);
    emit("updated");
    toast.show("页面调整已保存，正在重新生成缩略图/OCR");
  } catch (cause) {
    detailError.value = cause instanceof Error ? cause.message : "页面调整失败";
  } finally {
    savingPages.value = false;
  }
}

async function rotateSavedPage(page: ReportPage) {
  if (!detail.value) return;
  savingPages.value = true;
  detailError.value = "";
  try {
    if (!await updateDetail(`reports/${encodeURIComponent(props.reportId)}/pages/${encodeURIComponent(page.id)}/rotation`, {
      method: "PUT",
      body: JSON.stringify({ expectedRotation: page.rotation, rotation: (page.rotation + 90) % 360 })
    })) return;
    ++ocrDetailSeq;
    ocrDetailLoading.value = false;
    if (ocrDetailPage.value?.pageId === page.id) ocrDetailPage.value = null;
    showOcrOverlay.value = false;
    await refreshJobs(true);
    emit("updated");
    toast.show("页面方向已保存，正在更新预览；原有 OCR 和 AI 结果未改变");
  } catch (cause) {
    detailError.value = cause instanceof Error ? cause.message : "页面旋转失败";
  } finally {
    savingPages.value = false;
  }
}

async function moveSavedPage(page: ReportPage, direction: -1 | 1) {
  if (!detail.value) return;
  const pages = [...detail.value.pages];
  const index = pages.findIndex((item) => item.id === page.id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= pages.length) return;
  [pages[index], pages[target]] = [pages[target], pages[index]];
  await savePageLayout(pages);
}

async function deleteSavedPage(page: ReportPage) {
  confirmDialog.ask({
    title: "删除单页",
    message: `确认删除第 ${page.pageNumber} 页？原文件不会立即物理清理。`,
    confirmText: "删除",
    danger: true,
    run: async () => {
      savingPages.value = true;
      try {
        if (!await updateDetail(`reports/${encodeURIComponent(props.reportId)}/pages/${encodeURIComponent(page.id)}`, { method: "DELETE" })) return;
        pageRefreshAwaitingJobs.value = true;
        await refreshJobs(true);
        emit("updated");
        toast.show("页面已删除，正在重新生成缩略图/OCR");
      } catch (cause) {
        detailError.value = cause instanceof Error ? cause.message : "页面删除失败";
      } finally {
        savingPages.value = false;
      }
    }
  });
}

/* 原件 swiper：触摸滑动翻页 + OCR 栏联动 */
let originalSwipeX = 0;
let originalSwipeY = 0;

function onOriginalSwipeStart(event: TouchEvent) {
  originalSwipeX = event.touches[0].clientX;
  originalSwipeY = event.touches[0].clientY;
}

function onOriginalSwipeEnd(event: TouchEvent) {
  const dx = event.changedTouches[0].clientX - originalSwipeX;
  const dy = event.changedTouches[0].clientY - originalSwipeY;
  const pageCount = detail.value?.pages.length || 0;
  if (Math.abs(dx) < 56 || Math.abs(dx) <= Math.abs(dy) * 1.5) return;
  if (dx < 0 && editOriginalIndex.value < pageCount - 1) editOriginalIndex.value += 1;
  else if (dx > 0 && editOriginalIndex.value > 0) editOriginalIndex.value -= 1;
}

watch(editOriginalIndex, (index) => {
  const page = detail.value?.pages[index];
  if (!page) return;
  document.getElementById(`edit-ocr-page-${page.pageNumber}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  if (editOpen.value) void loadOcrDetail(page.id);
});

async function loadOcrPages(reportId = props.reportId) {
  const seq = ++ocrSeq;
  ocrLoading.value = true;
  ocrError.value = "";
  ocrPages.value = [];
  ocrReportId.value = null;
  try {
    const nextPages = await request<OcrPageText[]>(`reports/${encodeURIComponent(reportId)}/ocr`);
    if (seq !== ocrSeq || props.reportId !== reportId) return;
    ocrPages.value = nextPages;
    ocrReportId.value = reportId;
  } catch (cause) {
    if (seq === ocrSeq && props.reportId === reportId) {
      ocrError.value = cause instanceof Error ? cause.message : "无法读取 OCR 文本";
    }
  } finally {
    if (seq === ocrSeq && props.reportId === reportId) ocrLoading.value = false;
  }
}

let ocrDetailSeq = 0;
async function loadOcrDetail(pageId: string) {
  if (!pageId || ocrDetailPage.value?.pageId === pageId) return;
  ocrDetailLoading.value = true;
  ocrDetailError.value = "";
  ocrDetailPage.value = null;
  const seq = ++ocrDetailSeq;
  const reportId = props.reportId;
  try {
    const result = await request<OcrPageDetail>(`reports/${encodeURIComponent(reportId)}/pages/${encodeURIComponent(pageId)}/ocr`);
    if (seq !== ocrDetailSeq || props.reportId !== reportId) return;
    ocrDetailPage.value = result;
    const page = detail.value?.pages.find(page => page.id === pageId);
    if (page && result) page.ocrStale = result.orientationChanged;
  } catch (cause) {
    if (seq === ocrDetailSeq && props.reportId === reportId) ocrDetailError.value = cause instanceof Error ? cause.message : "无法读取 OCR 详情";
  } finally {
    if (seq === ocrDetailSeq) ocrDetailLoading.value = false;
  }
}

watch([observationSourcePage, allObservationsOpen], ([page, open], [previous]) => {
  if (page?.id !== previous?.id) { observationOriginalImage.value = null; loadedObservationOriginalPageId.value = ""; }
  if ((open || props.reviewObservationId) && page) void loadOcrDetail(page.id);
});

function reviewIssueLabel(issueType: ProcessingDiagnosticReviewItem["issueType"]) {
  return {
    ocr_content: "OCR 内容问题",
    ai_missing: "AI 未提取",
    layout_ambiguity: "版面歧义",
    evidence_rejected: "证据校验拒绝"
  }[issueType];
}

function reportPageByNumber(pageNumber: number) {
  return detail.value?.pages.find((page) => page.pageNumber === pageNumber) || null;
}

function reviewOriginalUrl(pageNumber: number) {
  const page = reportPageByNumber(pageNumber);
  return page ? viewerFullUrl(page) : "";
}

function isDiagnosticSourceLine(lineId: string) {
  return diagnosticSourceLineIds.value.includes(lineId);
}

function setOcrCompareImage(element: unknown) {
  ocrCompareImage.value = element instanceof HTMLImageElement ? element : null;
}

function onOriginalImageLoad(pageId: string) {
  loadedOriginalImagePageId.value = pageId;
}

function onObservationOriginalImageLoad(pageId: string, event: Event) {
  if (event.target instanceof HTMLImageElement) observationOriginalImage.value = event.target;
  loadedObservationOriginalPageId.value = pageId;
}

function onOcrCompareImageLoad(pageId: string) {
  loadedOcrCompareImagePageId.value = pageId;
}

// 用已知的页面宽高比给图片占位，翻页时先撑出高度，避免图片加载完成后布局跳动。
// auto 关键字让加载完成的图片回退到真实比例，占位比例只在加载前生效。
function originalImageAspectStyle(page: { width: number | null; height: number | null }) {
  if (!page.width || !page.height) return undefined;
  return { aspectRatio: `auto ${page.width} / ${page.height}` };
}

async function toggleOcrPageCompare(pageNumber: number) {
  if (ocrComparePageNumber.value === pageNumber) {
    ocrComparePageNumber.value = null;
    ocrCompareImage.value = null;
    ocrDetailPage.value = null;
    ocrDetailError.value = "";
    return;
  }
  ocrComparePageNumber.value = pageNumber;
  ocrCompareImage.value = null;
  const page = ocrPages.value.find((item) => item.pageNumber === pageNumber);
  if (page) await loadOcrDetail(page.pageId);
}

function closeOcrText() {
  ocrSheetOpen.value = false;
  diagnosticReviewItem.value = null;
  ocrComparePageNumber.value = null;
  ocrCompareImage.value = null;
  ocrDetailPage.value = null;
  ocrDetailError.value = "";
}

async function openOcrText() {
  diagnosticReviewItem.value = null;
  ocrComparePageNumber.value = null;
  ocrCompareImage.value = null;
  ocrDetailPage.value = null;
  ocrSheetOpen.value = true;
  await loadOcrPages(props.reportId);
}

async function openDiagnosticReview(item: ProcessingDiagnosticReviewItem) {
  diagnosticReviewItem.value = item;
  const pageNumber = item.pages[0] ?? null;
  ocrComparePageNumber.value = null;
  ocrCompareImage.value = null;
  ocrDetailPage.value = null;
  closeJobEvents();
  ocrSheetOpen.value = true;
  await loadOcrPages(props.reportId);
  if (pageNumber != null) {
    await toggleOcrPageCompare(pageNumber);
    await nextTick();
    document.getElementById(`ocr-review-page-${pageNumber}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function askManualArchive() {
  confirmDialog.ask({
    title: "手动确认归档",
    message: "请先对照原件核对报告字段和需要保留的内容。归档会保留原件、已保存的校对及补录指标，识别失败记录仍会保留。是否确认归档？",
    confirmText: "确认归档",
    run: confirmReady
  });
}

async function confirmReady() {
  if (duplicateCandidatesPending.value || memberIdentityBusy.value || !canManageReport.value) return;
  const reportId = props.reportId;
  const context = reportContextSeq;
  confirming.value = true;
  jobsError.value = "";
  try {
    await request(`reports/${encodeURIComponent(reportId)}/confirm`, { method: "POST" });
    if (!detailActive || context !== reportContextSeq) return;
    await loadDetail(reportId);
    if (!detailActive || context !== reportContextSeq) return;
    emit("updated");
    toast.show("已确认归档");
  } catch (cause) {
    if (detailActive && context === reportContextSeq) failJobsAction(cause, "确认归档失败");
  } finally {
    if (context === reportContextSeq) confirming.value = false;
  }
}

function askTrash() {
  const id=props.reportId; const member=app.selectedMemberId.value;
  confirmDialog.ask({
    title: "移入回收站",
    message: `确认将「${source.value?.title || "当前报告"}」移入回收站？未完成的识别和补页任务会同时停止。原件会保留 30 天，不会立刻删除。`,
    confirmText: "移入回收站",
    danger: true,
    run: async()=>{if(id===props.reportId&&member===app.selectedMemberId.value&&canManageReport.value)await trashCurrentReport();}
  });
}

async function trashCurrentReport() {
  if (trashingReport.value) return;
  const id=props.reportId;const member=app.selectedMemberId.value;
  trashingReport.value = true;
  jobsError.value = "";
  try {
    await request(`reports/${encodeURIComponent(id)}`, { method: "DELETE" });
    if(id!==props.reportId||member!==app.selectedMemberId.value||!detailActive)return;
    stopJobsPolling();
    detail.value = null;
    selectedJobs.value = [];
    emit("updated");
    emit("close");
    toast.show("已移入回收站，原件将保留 30 天");
  } catch (cause) {
    if(id===props.reportId&&member===app.selectedMemberId.value&&detailActive)failJobsAction(cause, "移入回收站失败");
  } finally {
    trashingReport.value = false;
  }
}

async function focusQueuedProcessing(closeDiagnosticReview: boolean) {
  if (closeDiagnosticReview) closeOcrText();
  processingExpanded.value = true;
  await nextTick();
  document.getElementById("report-processing-section")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function queueAiExtraction(closeDiagnosticReview: boolean) {
  if (triggeringAi.value || aiTriggerState.value.disabled) return;
  triggeringAi.value = true;
  jobsError.value = "";
  try {
    await request(`reports/${encodeURIComponent(props.reportId)}/ai`, { method: "POST" });
    await refreshJobs();
    await focusQueuedProcessing(closeDiagnosticReview);
    toast.show("AI 整理任务已加入队列");
  } catch (cause) {
    failJobsAction(cause, "AI 整理触发失败");
  } finally {
    triggeringAi.value = false;
  }
}

function requestAiExtraction(closeDiagnosticReview = false) {
  if (triggeringAi.value || aiTriggerState.value.disabled) return;
  const title = source.value?.title || "当前报告";
  const isRetry = closeDiagnosticReview || aiJobs.value.length > 0 || hasAiContent.value;
  confirmDialog.ask({
    title: isRetry ? "重新 AI 整理" : "开始 AI 整理",
    message: `确认${isRetry ? "重新" : "开始"}整理「${title}」？\n\n${currentDetail.value?.originalReadEnabled ? "已开启 AI 原件直读，待识别页面图片将发送至视觉模型。已有指标会保留，新增和差异项需核对。图片可能包含身份信息，并产生额外费用，请确认已获授权。" : "系统会复用当前 OCR 文本生成 AI 整理结果和指标。"}在新结果完整成功前，当前已保存的报告数据和趋势会继续显示；本次失败也不会覆盖旧结果。已人工校对的字段会保留且不会被 AI 自动覆盖。`,
    confirmText: isRetry ? "重新整理" : "开始整理",
    run: () => queueAiExtraction(closeDiagnosticReview)
  });
}

function triggerAiExtraction() {
  requestAiExtraction(false);
}

async function queueCancelProcessing() {
  if (cancellingJobs.value || !hasRunningJobs.value) return;
  cancellingJobs.value = true;
  jobsError.value = "";
  try {
    await request(`reports/${encodeURIComponent(props.reportId)}/cancel-processing`, { method: "POST" });
    await refreshJobs();
    toast.show("已中断，正在执行的任务会在当前步骤结束后停止");
  } catch (cause) {
    failJobsAction(cause, "中断任务失败");
  } finally {
    cancellingJobs.value = false;
  }
}

function requestCancelProcessing() {
  if (cancellingJobs.value || !hasRunningJobs.value) return;
  const title = source.value?.title || "当前报告";
  confirmDialog.ask({
    title: "中断处理",
    message: `确认中断「${title}」的当前处理任务？\n\n排队中的任务会立即停止；正在执行的任务会在当前步骤结束后停止，不会发起新的 AI 请求。已保存的报告数据和趋势不受影响，之后可以随时重新整理。`,
    confirmText: "中断任务",
    run: queueCancelProcessing
  });
}

const memberIdentityAssessment = computed(() => currentDetail.value?.memberIdentityAssessment || null);
const mismatchRelationshipLabels: Record<string, string> = {
  self: "本人", spouse: "配偶", child: "子女", parent: "父母", sibling: "兄弟姐妹", other: "其他"
};
const memberPatientInfo = computed(() => {
  const assessment = memberIdentityAssessment.value;
  if (!assessment) return "";
  const parts: string[] = [];
  if (assessment.patientName) parts.push(assessment.patientName);
  if (assessment.patientSex) parts.push(assessment.patientSex === "male" ? "男" : "女");
  if (assessment.patientBirthDate) parts.push(`出生于 ${assessment.patientBirthDate}`);
  else if (assessment.patientAgeText) parts.push(`年龄 ${assessment.patientAgeText}`);
  return parts.join(" · ") || "未识别";
});
const memberMismatchFieldLabels = computed(() =>
  (memberIdentityAssessment.value?.mismatchedFields || [])
    .map((field) => (field === "name" ? "姓名/称呼" : field === "sex" ? "性别" : "出生日期/年龄"))
    .join("和")
);
const assigningMember = ref(false);
const dismissingMismatch = ref(false);
const memberCreateOpen = ref(false);
const memberCreateSaving = ref(false);
const memberCreateError = ref("");
const memberIdentityBusy = computed(() => assigningMember.value || memberCreateSaving.value || dismissingMismatch.value || confirming.value);
const memberPickerOpen = ref(false);
const memberPickerId = ref("");
const assignableMembers = computed(() => app.allMembers.value.filter(member =>
  member.permission === "manager" && member.id !== currentDetail.value?.memberId));
const memberPickerOptions = computed(() => [{ value: "", label: "请选择成员" }, ...assignableMembers.value.map(member => ({
  value: member.id, label: `${member.displayName}（${mismatchRelationshipLabels[member.relationship] || "其他"}）`
}))]);
const memberCreateForm = ref({ displayName: "", relationship: "other", sex: "", birthDate: "" });
const memberCreateMaxYear = new Date().getFullYear();
const memberCreateRelationshipOptions = computed(() =>
  Object.entries(mismatchRelationshipLabels).map(([value, label]) => ({ value, label }))
);
const memberCreateSexOptions = [
  { value: "", label: "性别未知" },
  { value: "male", label: "男" },
  { value: "female", label: "女" }
];

async function postMemberAssignment(body: Record<string, unknown>, successMessage: string) {
  const reportId = props.reportId;
  const context = reportContextSeq;
  await request(`reports/${encodeURIComponent(reportId)}/assign-member`, {
    method: "POST",
    body: JSON.stringify(body)
  });
  app.notifyDataChanged();
  toast.show(`${successMessage}，切换到该成员即可查看`);
  // The report has left this member's scope; never reload it under the old scope.
  if (detailActive && props.reportId === reportId && context === reportContextSeq) {
    ++reportContextSeq;
    ++detailSeq;
    memberMismatch.value = true;
    clearReportViews();
    emit("close");
    emit("updated");
  }
  if (body.newMember) {
    try { await app.refreshMembers(); }
    catch { toast.show("归属已完成，成员列表刷新失败，请刷新页面后查看"); }
  }
}

function assignToCandidate(candidate: { id: string; displayName: string }) {
  if (memberIdentityBusy.value || !canManageReport.value) return;
  const reportId = props.reportId;
  const context = reportContextSeq;
  const title = source.value?.title || "当前报告";
  confirmDialog.ask({
    title: "归属报告",
    message: `确认把「${title}」归属到成员「${candidate.displayName}」？\n\n报告的指标、趋势和形态发现会一并转移到该成员的档案下。`,
    confirmText: "确认归属",
    run: async () => {
      if (memberIdentityBusy.value) return;
      if (!detailActive || context !== reportContextSeq || props.reportId !== reportId || !canManageReport.value
        || !assignableMembers.value.some(member => member.id === candidate.id)) {
        toast.show("报告或管理权限已变化，请重新选择成员");
        return;
      }
      assigningMember.value = true;
      try {
        await postMemberAssignment({ memberId: candidate.id }, `已归属到「${candidate.displayName}」`);
      } catch (cause) {
        if (detailActive && context === reportContextSeq) failJobsAction(cause, "归属失败");
      } finally {
        if (context === reportContextSeq) assigningMember.value = false;
      }
    }
  });
}

function openMemberPicker() {
  if (memberIdentityBusy.value || !canManageReport.value) return;
  memberPickerId.value = "";
  memberCreateOpen.value = false;
  memberPickerOpen.value = true;
}

function confirmMemberPicker() {
  const member = assignableMembers.value.find(member => member.id === memberPickerId.value);
  if (!member) {
    toast.show("请选择有管理权限的成员");
    return;
  }
  assignToCandidate(member);
}

function openMemberCreate() {
  if (memberIdentityBusy.value || !canManageReport.value) return;
  memberPickerOpen.value = false;
  const assessment = memberIdentityAssessment.value;
  memberCreateForm.value = {
    displayName: assessment?.patientName || "",
    relationship: "other",
    sex: assessment?.patientSex || "",
    birthDate: assessment?.patientBirthDate || assessment?.patientApproxBirthDate || ""
  };
  memberCreateError.value = "";
  memberCreateOpen.value = true;
}

async function submitMemberCreate() {
  if (memberIdentityBusy.value || !canManageReport.value) return;
  const context = reportContextSeq;
  const displayName = memberCreateForm.value.displayName.trim();
  if (!displayName) {
    memberCreateError.value = "请填写成员姓名";
    return;
  }
  memberCreateSaving.value = true;
  memberCreateError.value = "";
  try {
    await postMemberAssignment(
      {
        newMember: {
          displayName,
          relationship: memberCreateForm.value.relationship,
          sex: memberCreateForm.value.sex || null,
          birthDate: memberCreateForm.value.birthDate || null
        }
      },
      `已创建成员「${displayName}」并完成归属`
    );
    if (context === reportContextSeq) memberCreateOpen.value = false;
  } catch (cause) {
    if (detailActive && context === reportContextSeq) memberCreateError.value = cause instanceof Error ? cause.message : "创建成员失败";
  } finally {
    if (context === reportContextSeq) memberCreateSaving.value = false;
  }
}

async function dismissMemberMismatch() {
  if (memberIdentityBusy.value || !canManageReport.value) return;
  const reportId = props.reportId;
  const context = reportContextSeq;
  dismissingMismatch.value = true;
  try {
    await request(`reports/${encodeURIComponent(reportId)}/dismiss-member-mismatch`, { method: "POST" });
    if (!detailActive || context !== reportContextSeq) return;
    await loadDetail(reportId, true);
    if (detailActive && context === reportContextSeq) toast.show("已忽略这份报告的成员提醒");
  } catch (cause) {
    if (detailActive && context === reportContextSeq) failJobsAction(cause, "操作失败");
  } finally {
    if (context === reportContextSeq) dismissingMismatch.value = false;
  }
}

async function refreshOriginalTextGrouping() {
  if(!canManageReport.value || !detail.value || refreshingOriginalText.value || hasRunningJobs.value || originalGroupingHint.value) return;
  const reportId=props.reportId,context=reportContextSeq;
  refreshingOriginalText.value=true;originalGroupingError.value='';
  try {
    const result=await request<{updatedFields:string[];protectedFields:string[];unresolvedFields:string[]}>(
      `reports/${encodeURIComponent(reportId)}/refresh-original-narratives`,
      {method:'POST',body:JSON.stringify({sourceVersion:detail.value.sourceVersion})});
    if(!detailActive || props.reportId!==reportId || context!==reportContextSeq) return;
    await loadDetail(reportId,true);
    if(!detailActive || props.reportId!==reportId) return;
    emit('updated');
    const message=result.updatedFields.length?'已更新原文分组':'原文分组无需更新';
    toast.show(result.unresolvedFields.length?`${message}；无法从原文确认的内容已保留`
      :result.protectedFields.length?`${message}；人工校对内容已保留`:message);
  } catch(cause) {
    if(props.reportId===reportId) originalGroupingError.value=cause instanceof Error?cause.message:'更新原文分组失败';
  } finally {
    if(props.reportId===reportId) refreshingOriginalText.value=false;
  }
}

function runReprocessNoticeAction() {
  if (reprocessNotice.value?.action === "retry_ai") {
    triggerAiExtraction();
    return;
  }
  if (reprocessNotice.value?.action === "retry_ocr_ai") reprocessCurrentReport();
}

function requestReportReprocess(closeDiagnosticReview = false) {
  if (processingRecoveryState.value.reprocessDisabled) return;
  const title = source.value?.title || "当前报告";
  confirmDialog.ask({
    title: "重新识别",
    message: `确认重新识别「${title}」？\n\n· ${currentDetail.value?.originalReadEnabled ? "重新识别后将向视觉模型发送待识别页面图片，可能包含身份信息并产生额外费用，请确认已获授权" : "按原件重新识别文字，并重新生成 AI 整理和指标"}\n· 新结果还没全部完成前，现在的报告和趋势照常显示\n· 这次失败，也不会覆盖原来的结果\n· 你手工改过的内容会保留，AI 不会再自动改掉`,
    confirmText: "重新识别",
    run: async () => {
      reprocessingReport.value = true;
      jobsError.value = "";
      try {
        const result = await request<{ queuedOcr: number; aiWillRun: boolean }>(
          `reports/${encodeURIComponent(props.reportId)}/reprocess`,
          { method: "POST" }
        );
        await refreshJobs();
        await loadDetail(props.reportId, true);
        await focusQueuedProcessing(closeDiagnosticReview);
        emit("updated");
        toast.show(result.aiWillRun
          ? `已重新排队 OCR ${result.queuedOcr} 页，完成后会自动 AI 整理`
          : `已重新排队 OCR ${result.queuedOcr} 页，AI 未配置时需稍后手动整理`);
      } catch (cause) {
        failJobsAction(cause, "重新识别失败");
      } finally {
        reprocessingReport.value = false;
      }
    }
  });
}

function reprocessCurrentReport() {
  requestReportReprocess(false);
}

function repairDiagnosticIssue(item: ProcessingDiagnosticReviewItem) {
  if (diagnosticRepairMode(item) === "ocr_ai") {
    requestReportReprocess(true);
    return;
  }
  requestAiExtraction(true);
}

function handleObservationAddKeydown(event: KeyboardEvent) {
  if (isAddingObservation.value && event.key === "Escape") {
    closeObservationEditor(); event.preventDefault(); event.stopPropagation();
  }
}
function handleViewerKeydown(event: KeyboardEvent) {
  if (pdfViewerOpen.value && event.key === "Escape") {
    closePdfOriginalViewer();
    event.preventDefault();
  }
}

function stopJobsPolling() {
  if (jobsTimer) clearInterval(jobsTimer);
  jobsTimer = null;
}

function stopEventPolling() {
  if (eventTimer) clearInterval(eventTimer);
  eventTimer = null;
  eventPolling.value = false;
}

function eventJobIsRunning(jobId: string) {
  const current = selectedJobs.value.find((job) => job.id === jobId) || eventJob.value;
  return Boolean(current && ["queued", "processing"].includes(current.status));
}

function startEventPolling(jobId: string) {
  stopEventPolling();
  if (!eventSheetOpen.value || !eventJobIsRunning(jobId)) return;
  eventPolling.value = true;
  eventTimer = setInterval(() => { void loadJobEvents(jobId, true); }, 2000);
}

async function syncAppendProcessing() {
  const reportId = props.reportId;
  await Promise.all([refreshJobs(true), loadDetail(reportId, true)]);
}

function maybeStartJobsPolling() {
  stopJobsPolling();
  if (hasRunningJobs.value || source.value?.status === "queued" || source.value?.status === "processing") {
    jobsTimer = setInterval(() => { void refreshJobs(true); }, 2500);
  }
}

/* 详情/列表/提醒级联刷新的节流时间戳：处理中任务状态几乎每轮都变，避免每 2.5 秒拉一整页数据 */
let lastDetailSyncAt = 0;

async function refreshJobs(silent = false) {
  /* 核对指标弹窗不渲染任务进度区，跳过任务查询，避免挂载时级联二次拉详情与列表刷新 */
  if (!props.reportId || props.reviewObservationId) return;
  const reportId = props.reportId;
  const seq = ++jobsSeq;
  const previousStatuses = new Map(selectedJobs.value.map((job) => [job.id, job.status]));
  if (!silent) {
    jobsLoadingSeq = seq;
    jobsLoading.value = true;
  }
  jobsError.value = "";
  try {
    /* OCR 运行状态只在打开报告/手动重试（非轮询）时查询，轮询周期内不再重复请求 */
    const [nextJobs, ocr] = await Promise.all([
      request<ProcessingJob[]>(`jobs?reportId=${encodeURIComponent(reportId)}`),
      !silent && app.session.value?.isAdmin ? request<{ available: boolean }>("ocr/status") : Promise.resolve(null)
    ]);
    if (seq !== jobsSeq || props.reportId !== reportId) return;
    const hadJobsSnapshot = jobsSnapshotLoaded;
    jobsSnapshotLoaded = true;
    // The opening history is a baseline, not a newly completed processing run.
    const jobStatusChanged = hadJobsSnapshot && (nextJobs.length !== previousStatuses.size
      || nextJobs.some((job) => previousStatuses.get(job.id) !== job.status));
    selectedJobs.value = nextJobs;
    jobsPollingStopped.value = false;
    if (eventJob.value) {
      eventJob.value = nextJobs.find((job) => job.id === eventJob.value?.id) || eventJob.value;
    }
    jobsPollFailures = 0;
    if (ocr) runtimeAvailable.value = ocr.available;
    const nextCurrentJobs = groupProcessingJobBatches(nextJobs).currentJobs;
    if (
      pageRefreshAwaitingJobs.value
      && nextCurrentJobs.some((job) => job.pipelineVersion === "manual-page-v1")
    ) {
      pageRefreshAwaitingJobs.value = false;
    }
    const settled = isProcessingJobBatchSettled(nextCurrentJobs);
    const newlyFailed = nextCurrentJobs.some((job) => job.status === "failed" && previousStatuses.get(job.id) !== "failed");
    /* 级联刷新（详情+提醒+列表）节流 10 秒；任务全部结束或出现新失败时立即同步 */
    const syncIntervalElapsed = Date.now() - lastDetailSyncAt > 10000;
    const finalDetailMayBeStale = settled && ["queued", "processing"].includes(source.value?.status || "");
    const shouldSync = (jobStatusChanged && (settled || newlyFailed || syncIntervalElapsed))
      || (finalDetailMayBeStale && syncIntervalElapsed)
      || (finalDetailMayBeStale && !hadJobsSnapshot && !detailLoading.value);
    if (shouldSync && props.reportId === reportId) {
      lastDetailSyncAt = Date.now();
      await loadDetail(reportId, true);
      if (app.selectedMemberId.value) await app.refreshReminderCount(app.selectedMemberId.value);
      emit("updated");
    }
    maybeStartJobsPolling();
  } catch (cause) {
    if (seq !== jobsSeq || props.reportId !== reportId) return;
    jobsPollFailures += 1;
    /* 轮询允许偶发失败（网络抖动），连续 3 次失败才停止并提示，避免进度条假死 */
    if (!silent || jobsPollFailures >= 3) {
      jobsPollingStopped.value = true;
      failJobsAction(cause, "无法读取处理进度");
      stopJobsPolling();
    } else {
      /* 页面保存已经成功时，即使第一次任务读取遇到网络抖动，也继续按报告 processing 状态自动恢复轮询。 */
      maybeStartJobsPolling();
    }
  } finally {
    if (!silent && jobsLoadingSeq === seq && props.reportId === reportId) jobsLoading.value = false;
  }
}

function clearReportViews() {
  confirming.value = false;
  assigningMember.value = false;
  memberCreateSaving.value = false;
  dismissingMismatch.value = false;
  memberCreateError.value = "";
  duplicateCandidatesError.value = "";
  detail.value = null;
  jobsSnapshotLoaded = false;
  ++jobsSeq;
  ++ocrSeq;
  ++ocrDetailSeq;
  selectedJobs.value = [];
  jobsLoading.value = false;
  ocrPages.value = [];
  ocrReportId.value = null;
  viewerOpen.value = false;
  closePdfOriginalViewer();
  closeOcrText();
  editOpen.value = false;
  typeCorrectionOpen.value=false;typeCorrectionBusy.value=false;typeLeave.reset();
  allObservationsOpen.value = false;
  observationEditorOpen.value = false;
  orderEditing.value=false;orderSaving.value=false;orderDraft.value={};orderLeave.reset();orderError.value='';
  indicatorViewCreating.value=false;reviewSelectionMode.value=false;reviewedSelection.value=[];reviewBusy.value=false;reviewError.value='';
  morphologyEditItem.value = null;
  clinicalFactEditor.value = null;
  memberPickerOpen.value = false;
  memberPickerId.value = "";
  memberCreateOpen.value = false;
  structuredSectionEditor.value = null;reportEditLeave.reset();observationLeave.reset();
  closeJobEvents();
  stopOriginalExportStatusPolling();
  stopJobsPolling();
}


async function loadDuplicateCandidates() {
  const target = detail.value;
  if (!target?.duplicateCandidatesPending) return;
  try {
    const next = await request<Pick<ReportDetail, 'id'|'memberId'|'sourceVersion'|'updatedAt'|'duplicateCandidates'|'duplicateSearch'>>(`reports/${encodeURIComponent(target.id)}/duplicate-candidates`);
    if (!detailActive || detail.value !== target) return;
    if (next.id !== target.id || next.memberId !== target.memberId) throw new Error('重复核对结果与当前报告不一致，请重试');
    if (next.sourceVersion !== target.sourceVersion || next.updatedAt !== target.updatedAt) throw new Error('报告内容已更新，请重试读取最新结果');
    detail.value = {...target, duplicateCandidates: next.duplicateCandidates, duplicateSearch: next.duplicateSearch, duplicateCandidatesPending: false};
  } catch (cause) {
    if (detailActive && detail.value === target) duplicateCandidatesError.value = cause instanceof Error ? cause.message : '重复报告核对失败，请重试';
  }
}

function acceptDetail(next: ReportDetail) {
  if (next.id !== props.reportId) return false;
  if (props.expectedMemberId !== undefined && next.memberId !== props.expectedMemberId) {
    memberMismatch.value = true;
    ++reportContextSeq;
    ++detailSeq;
    detailLoading.value = false;
    clearReportViews();
    detailError.value = "此档案不属于当前成员，请返回当前成员的记录列表。";
    return false;
  }
  memberMismatch.value = false;
  detail.value = next;
  duplicateCandidatesError.value = "";
  if (next.duplicateCandidatesPending) void loadDuplicateCandidates();
  emit("loaded", next);
  return true;
}

async function updateDetail(path: string, options: RequestInit) {
  const context = reportContextSeq;
  try {
    const next = await request<ReportDetail>(path, options);
    if (!detailActive || context !== reportContextSeq) return false;
    return acceptDetail(next);
  } catch (cause) {
    if (!detailActive || context !== reportContextSeq) return false;
    throw cause;
  }
}

let initialDetailConsumed = false;
async function loadDetail(reportId: string, preserveCurrent = false) {
  if (!detailActive) return;
  const seq = ++detailSeq;
  detailLoading.value = true;
  detailError.value = "";
  duplicateCandidatesError.value = "";
  if (!preserveCurrent) detail.value = null;
  try {
    const initial = initialDetailConsumed ? null : props.initialDetail;
    initialDetailConsumed = true;
    const next = initial?.id === reportId ? initial : await request<ReportDetail>(`reports/${encodeURIComponent(reportId)}?includeDuplicateCandidates=false`);
    if (seq === detailSeq && props.reportId === reportId && next.id === reportId) {
      if (!acceptDetail(next)) return;
      if (props.reviewObservationId && !preserveCurrent) {
        const target = next.observations.find(item => item.id === props.reviewObservationId);
        if (target) openObservationEditor(target);
        else detailError.value = "该指标已不存在，请关闭后刷新列表";
      }
      void request<{ status: "ready" | "generating" | "available" }>(`reports/${encodeURIComponent(reportId)}/original/status`).then(status => {
        if (seq === detailSeq && props.reportId === reportId) {
          originalExportStatus.value = status.status;
          if (status.status === "generating") startOriginalExportStatusPolling(reportId);
        }
      }).catch(() => { /* 原件状态不影响档案详情显示。 */ });
    }
  } catch (cause) {
    if (seq === detailSeq && props.reportId === reportId) {
      detailError.value = cause instanceof Error ? cause.message : "档案详情读取失败";
    }
  } finally {
    if (seq === detailSeq && props.reportId === reportId) {
      detailLoading.value = false;
      // Jobs may have returned before the report; resume polling if it is still processing.
      maybeStartJobsPolling();
    }
  }
}

async function retryJob(job: ProcessingJob) {
  jobsError.value = "";
  try {
    await request(`jobs/${job.id}/retry`, { method: "POST" });
    await refreshJobs();
  } catch (cause) {
    failJobsAction(cause, "任务重试失败");
  }
}

async function openJobEvents(job: ProcessingJob) {
  const seq = ++eventSeq;
  stopEventPolling();
  eventJob.value = job;
  eventSheetOpen.value = true;
  eventError.value = "";
  jobEvents.value = [];
  jobEventDetail.value = null;
  await loadJobEvents(job.id, false, seq);
  if (seq === eventSeq && eventSheetOpen.value) startEventPolling(job.id);
}

async function loadJobEvents(jobId: string, silent = false, expectedSeq = eventSeq) {
  if (eventRequestPending || !eventSheetOpen.value || eventJob.value?.id !== jobId) return;
  eventRequestPending = true;
  if (!silent) eventLoading.value = true;
  try {
    const nextDetail = await request<ProcessingJobEventDetail>(`jobs/${jobId}/events`);
    if (expectedSeq !== eventSeq || !eventSheetOpen.value || eventJob.value?.id !== jobId) return;
    jobEventDetail.value = nextDetail;
    jobEvents.value = nextDetail.generalEvents;
    eventError.value = "";
    if (!eventJobIsRunning(jobId)) stopEventPolling();
  } catch (cause) {
    if (expectedSeq === eventSeq && eventSheetOpen.value && eventJob.value?.id === jobId) {
      eventError.value = cause instanceof Error ? cause.message : "无法读取详细日志";
    }
  } finally {
    eventRequestPending = false;
    if (!silent && expectedSeq === eventSeq) eventLoading.value = false;
  }
}

function closeJobEvents() {
  eventSeq += 1;
  stopEventPolling();
  eventSheetOpen.value = false;
  eventJob.value = null;
  jobEvents.value = [];
  jobEventDetail.value = null;
  eventError.value = "";
  eventLoading.value = false;
}

watch(() => [props.reportId, props.expectedMemberId] as const, ([reportId]) => {
  ++reportContextSeq;
  ++detailSeq;
  memberMismatch.value = false;
  clearReportViews();
  cancelPendingUndo();
  combineOpen.value = false;
  morphologyAddOpen.value = false; morphologyEditItem.value = null;
  stopJobsPolling();
  closeJobEvents();
  jobsSeq += 1;
  jobsLoadingSeq = 0;
  ocrSeq += 1;
  selectedJobs.value = [];
  jobsSnapshotLoaded = false;
  pageRefreshAwaitingJobs.value = false;
  jobsLoading.value = false;
  jobsPollFailures = 0;
  jobsPollingStopped.value = false;
  jobsError.value = "";
  processingExpanded.value = false;
  closeOcrText();
  ocrPages.value = [];
  ocrReportId.value = null;
  ocrLoading.value = false;
  ocrError.value = "";
  editOpen.value = false;
  typeCorrectionOpen.value=false;typeCorrectionBusy.value=false;typeLeave.reset();
  allObservationsOpen.value = false;
  editOriginalIndex.value = 0;
  if (!reportId) {
    detail.value = null;
    return;
  }
  /* 打开报告时 watch 已拉详情，标记同步时间点避免首轮轮询重复级联 */
  lastDetailSyncAt = Date.now();
  void loadDetail(reportId);
  void refreshJobs();
}, { immediate: true });

function refreshDuplicateOnFocus() {
  if (duplicatePause.value) void loadDetail(props.reportId,true);
}
onMounted(() => {
  window.addEventListener("focus", refreshDuplicateOnFocus);
  window.addEventListener("keydown", handleViewerKeydown);
});
onBeforeUnmount(() => {
  cancelPendingUndo();
  detailActive = false;
  ++detailSeq;
  ++reportContextSeq;
  window.removeEventListener("focus", refreshDuplicateOnFocus);
  stopOriginalExportStatusPolling();
  stopJobsPolling();
  stopEventPolling();
  eventSeq += 1;
  window.removeEventListener("keydown", handleViewerKeydown);
});
/* 随 KeepAlive 页面失活暂停任务轮询，激活时立即刷新一次并按任务状态恢复轮询 */
onDeactivated(() => {
  cancelPendingUndo();
  detailActive = false;
  ++detailSeq;
  ++reportContextSeq;
  clearReportViews();
  stopJobsPolling();
  stopEventPolling();
});
onActivated(() => {
  if (!detailActive) {
    detailActive = true;
    void loadDetail(props.reportId);
  }
  if (hasRunningJobs.value || source.value?.status === "queued" || source.value?.status === "processing") {
    void refreshJobs(true);
  }
  if (eventSheetOpen.value && eventJob.value) {
    void loadJobEvents(eventJob.value.id, true);
    startEventPolling(eventJob.value.id);
  }
});
</script>

<template>
 <ReportIndicatorViewDialog v-if="indicatorViewCreating&&detail&&canManageReport" :key="reportId" :member-id="detail.memberId" :report-id="reportId" :report-title="detail.title" :report-version="detail.sourceVersion" :observations="detail.observations.filter(item=>reviewedSelection.includes(item.id))" @close="indicatorViewCreating=false" />

  <BoneDensityEditor v-if="boneDensityOpen && detail" :report-id="reportId" :source-version="detail.sourceVersion" :pages="detail.pages" @close="closeBoneDensityEditor" @saved="boneDensitySaved"/>
  <ReportCandidateReview v-if="incompleteAiJob" :key="incompleteAiJob.id" :job-id="incompleteAiJob.id" :report-id="reportId" :open="candidateReviewOpen" :editing="candidateEditorActive" :revision="candidateReviewRevision" :can-manage="canManageReport" :observations="detail?.observations||[]" @close="closeCandidateReview" @cancel-edit="closeObservationEditor()" @pending="candidatePending=$event" @manual="supplementReviewCandidate" @feedback="feedbackReviewCandidate" />
  <FeedbackSettingsPage v-if="reportFeedbackDraft" :compose-draft="reportFeedbackDraft" @close="reportFeedbackDraft=null" @progress="openFeedbackProgress" />
  <ReportCombineDialog v-if="combineOpen && detail" :report="detail" @close="combineOpen=false" @combined="onReportsCombined" />
  <template v-if="!reviewObservationId">
  <header v-if="variant === 'floating'" class="sheet-header report-detail-floating-header">
    <ReportScrollingTitle :text="source?.title || '档案详情'" />
    <button class="plain-icon-button" type="button" title="关闭" @click="emit('close')"><X :size="18" /></button>
  </header>
  <p v-if="!source && detailError" class="inline-panel-error" role="alert">{{ detailError }}</p>
  <RecordLoading v-else-if="!source" class="report-detail-loading" label="正在读取档案详情" />
  <div v-else class="preview-stack" :class="{ 'preview-stack--floating': variant === 'floating' }">
    <p v-if="originalsOnly && detailError" class="inline-panel-error" role="alert">{{detailError}}</p>
    <p v-if="detail?.ingestionSource==='mcp_structured'" class="preview-hint">MCP 结构化导入{{detail.pages.length ? "" : "，未附原件"}}。外部提取结果请按需核对。</p>
    <template v-if="!originalsOnly">
    <HealthRecordTrashAction v-if="!hideTrashAction" class="report-detail-toolbar" :delegate="canManageReport" :disabled="trashingReport" @request="askTrash">
      <div class="preview-heading">
        <span class="chip chip--type">{{ typeLabel(source.reportType) }}</span>
        <span v-if="statusMeta[source.status]" class="chip" :class="statusMeta[source.status].chip">{{ statusMeta[source.status].label }}</span>
      </div>
    </HealthRecordTrashAction>
    <article class="preview-card">
      <div v-if="hideTrashAction" class="preview-heading">
        <span class="chip chip--type">{{ typeLabel(source.reportType) }}</span>
        <span v-if="statusMeta[source.status]" class="chip" :class="statusMeta[source.status].chip">
          {{ statusMeta[source.status].label }}
        </span>

      </div>
      <h3 v-if="!hideTitle" class="report-card-title">{{ source.title }}</h3>
      <p v-if="detailError" class="inline-panel-error">{{ detailError }}</p>
      <div v-if="ocrEmptyNotice" class="runtime-warning compact">
        <CircleAlert :size="18" />
        <div><strong>没有识别到文字</strong><span>这份报告的原件上没有识别到任何文字，可能不是有效的体检报告。可重新上传清晰原件，或直接手动校对填写。</span></div>
      </div>
      <dl class="preview-facts">
        <div><dt>报告日期</dt><dd>{{ source.reportIssuedAt || "日期待确认" }}<span v-if="isManualField('reportIssuedAt')" class="manual-field-chip">人工校对</span></dd></div>
        <div><dt>医院</dt><dd>{{ [source.hospitalName, source.hospitalBranch].filter(Boolean).join(" · ") || "待整理" }}<span v-if="isManualField('hospitalName') || isManualField('hospitalBranch')" class="manual-field-chip">人工校对</span></dd></div>
        <div><dt>科室</dt><dd>{{ source.departmentName || "待整理" }}<span v-if="['departmentName', 'performingDepartment', 'reportingDepartment', 'orderingDepartment'].some(isManualField)" class="manual-field-chip">人工校对</span></dd></div>
        <div v-if="source.reportType !== 'prescription'"><dt>部位</dt><dd>{{ source.bodyPart || "待整理" }}<span v-if="isManualField('bodyParts')" class="manual-field-chip">人工校对</span></dd></div>
        <div><dt>页数</dt><dd>{{ source.pageCount || 0 }} 页</dd></div>
        <div><dt>状态</dt><dd>{{ statusMeta[source.status]?.label || source.status }}</dd></div>
        <div v-if="currentDetail?.createdAt"><dt>上传时间</dt><dd>{{ formatDatabaseTimeWithYear(currentDetail.createdAt) }}</dd></div>
      </dl>
      <div v-if="detailLoading" class="mini-loading"><LoaderCircle class="spin-icon" :size="16" />{{ currentDetail ? "正在更新报告内容" : "正在读取档案详情" }}</div>
      <div class="report-action-row">
        <button v-if="canManageReport && (source.status === 'needs_review')" class="primary-button compact-primary" type="button" :disabled="memberIdentityBusy || duplicateCandidatesPending" @click="confirmReady">
          <LoaderCircle v-if="confirming" class="spin-icon" :size="17" />
          <CheckCircle2 v-else :size="17" />
          {{ confirming ? "确认中" : "确认归档" }}
        </button>
        <button v-if="canManageReport && source.status === 'failed'" class="primary-button compact-primary" type="button" :disabled="confirming || jobsLoading || hasRunningJobs" @click="askManualArchive">
          <LoaderCircle v-if="confirming" class="spin-icon" :size="17" />
          <CheckCircle2 v-else :size="17" />
          {{ confirming ? "确认中" : "手动归档" }}
        </button>
        <button v-if="canManageReport" class="soft-action-button" type="button" @click="openTypeCorrection($event)">修改类型</button>
        <button v-if="canManageReport" class="soft-action-button" type="button" @click="openEditReport"><Pencil :size="17" />校对字段</button>
        <button v-if="canManageReport && detail && detail.status !== 'trashed'" class="soft-action-button" type="button" :disabled="jobsLoading || hasRunningJobs" @click="combineOpen=true"><Plus :size="17" />合并报告</button>
        <button class="soft-action-button" type="button" @click="openOcrText"><ScrollText :size="17" />查看 OCR</button>
        <button v-if="firstPdfPage" class="soft-action-button" type="button" @click="openPdfOriginalViewer(firstPdfPage)"><FileText :size="17" />查看 PDF</button>
      </div>
      <p v-if="source.reportType==='other'&&['ready','needs_review'].includes(source.status)" class="report-type-hint">暂归为其他资料。可通过“修改类型”选择正确分类；分类不会删除原件或已提取内容。</p>
      <ReportProcessAssociation :open-in-place="openRelatedInPlace" @open-record="emit('openRecord',$event)" :report-id="reportId" :member-id="source.memberId" :kind="source.reportType==='prescription'?'medication_document':'report'" @updated="emit('updated')" />
      <section v-if="reprocessNotice" class="reprocess-notice" :class="`is-${reprocessNotice.tone}`">
        <LoaderCircle v-if="reprocessNotice.tone === 'info'" class="spin-icon" :size="19" />
        <CircleAlert v-else :size="19" />
        <div>
          <strong>{{ reprocessNotice.title }}</strong>
          <p>{{ reprocessNotice.message }}</p>
        </div>
        <div v-if="canManageReport && (reprocessNotice.action || recognitionFailed)" class="reprocess-notice-actions">
          <button
            v-if="canManageReport && (reprocessNotice.action)"
            type="button"
            :disabled="reprocessingReport || triggeringAi || hasRunningJobs"
            @click="runReprocessNoticeAction"
          >
            <LoaderCircle v-if="reprocessingReport || triggeringAi" class="spin-icon" :size="15" />
            <RefreshCw v-else :size="15" />
            {{ reprocessingReport || triggeringAi ? "提交中" : reprocessNotice.actionLabel }}
          </button>
          <button v-if="recognitionFailed" type="button" title="反馈识别问题" @click="openReportFeedback">反馈识别问题</button>
        </div>
      </section>
      <div v-if="duplicateCandidatesPending" class="preview-hint duplicate-check-state" :role="duplicateCandidatesError ? 'alert' : 'status'">
        <template v-if="duplicateCandidatesError">{{ duplicateCandidatesError }} <button class="soft-action-button" type="button" @click="loadDetail(reportId,true)">重试核对</button></template>
        <template v-else>正在核对是否有重复报告，报告内容已可查看。</template>
      </div>
      <section v-if="['failed','stale'].includes(currentDetail?.duplicateVerification?.status || '')" class="duplicate-warning">
        <CircleAlert :size="18" />
        <div>
          <p>{{currentDetail?.duplicateVerification?.status==='stale'?'报告内容或判重规则已更新，请重新核验是否重复。':'报告整理已完成，重复核验暂未完成，已有结果不受影响。'}}</p>
          <div v-if="canManageReport" class="duplicate-actions">
            <button class="soft-action-button" type="button" :disabled="triggeringAi" @click="retryDuplicateVerification">重新核验</button>
          </div>
        </div>
      </section>
      <section v-if="duplicateCandidates.length || duplicatePause" class="duplicate-warning">
        <CircleAlert :size="18" />
        <div>
          <strong>可能已上传过这份报告</strong>
          <p v-if="duplicatePause?.valid">{{ duplicatePause.reason }}</p>
          <p v-else-if="duplicatePause">原先暂停已失效，请按当前处理状态继续整理。</p>
          <p v-else>{{ hasAiContent ? "整理已完成，请核对是否重复；现有结果已保留。" : "发现可能重复的报告，正常整理不受影响。" }}</p>
          <div v-if="canManageReport && duplicatePause && !hasRunningJobs" class="duplicate-actions">
            <button class="soft-action-button" type="button" :disabled="triggeringAi" @click="continueDuplicate()">仍然继续整理</button>
            <button v-if="duplicatePause.valid" class="soft-action-button" type="button" :disabled="triggeringAi" @click="continueDuplicate(duplicatePause.targetId)">不是重复并继续整理</button>
          </div>
          <small v-if="duplicatePause">继续仅绕过当前原件的暂停；排除仅针对当前暂停所指的一对报告。</small>
          <button
            v-for="candidate in duplicateCandidates"
            :key="candidate.id"
            class="duplicate-candidate-button"
            type="button"
            @click="emit('openCandidate', candidate)"
          >
            查看已有报告 · {{ candidate.evaluation?.classification === "related_variant" ? "内容版本不同" : candidate.confidence === "high" ? "高度重复" : "疑似重复" }} · {{ candidate.title }}
            <span>{{ candidate.reason }} · {{ candidate.matchedFields.join("、") }}</span>
          </button>
          <div v-if="source.status === 'needs_review'" class="duplicate-actions">
            <button v-if="canManageReport" class="duplicate-confirm-button" type="button" :disabled="memberIdentityBusy || duplicateCandidatesPending" @click="confirmReady">
              <CheckCircle2 :size="15" />仍然确认归档
            </button>
          </div>
        </div>
      </section>
      <section v-if="memberIdentityAssessment" class="duplicate-warning member-mismatch-notice">
        <CircleAlert :size="18" />
        <div>
          <strong>{{ memberIdentityAssessment.verificationIncomplete ? '成员归属待核对' : '这份报告可能不属于当前成员' }}</strong>
          <p v-if="memberIdentityAssessment.verificationIncomplete">已识别到患者信息（{{ memberPatientInfo }}），但未能可靠识别姓名，当前成员资料也不足以完成身份比对，请对照原件核对归属。</p>
          <p v-else>报告患者信息（{{ memberPatientInfo }}）与当前成员资料的{{ memberMismatchFieldLabels }}不一致，请核对是否选对成员；成员使用昵称或亲属称呼时，也可以确认属于当前成员。核对后可以一键归属，或创建新成员并归属。</p>
          <div class="duplicate-actions member-mismatch-actions">
            <button v-if="canManageReport" class="duplicate-confirm-button" type="button" :disabled="memberIdentityBusy" @click="openMemberPicker">选择已有成员</button>
            <button v-if="canManageReport"
              v-for="candidate in memberIdentityAssessment.candidates"
              :key="candidate.id"
              class="duplicate-confirm-button"
              type="button"
              :disabled="memberIdentityBusy"
              @click="assignToCandidate(candidate)"
            >
              <LoaderCircle v-if="assigningMember" class="spin-icon" :size="15" />
              <CheckCircle2 v-else :size="15" />
              归属到「{{ candidate.displayName }}」（{{ mismatchRelationshipLabels[candidate.relationship] || "其他" }}）
            </button>
            <button v-if="canManageReport" class="duplicate-confirm-button" type="button" :disabled="memberIdentityBusy" @click="openMemberCreate">
              <Plus :size="15" />创建新成员并归属
            </button>
            <button v-if="canManageReport" class="soft-action-button" type="button" :disabled="memberIdentityBusy" @click="dismissMemberMismatch">
              {{ dismissingMismatch ? "处理中" : "确认属于当前成员" }}
            </button>
          </div>
          <form v-if="memberPickerOpen && canManageReport" class="member-create-form" @submit.prevent="confirmMemberPicker">
            <template v-if="assignableMembers.length">
              <FormSelect v-model="memberPickerId" :options="memberPickerOptions" :disabled="memberIdentityBusy" aria-label="归属到已有成员" />
              <button type="submit" class="duplicate-confirm-button" :disabled="memberIdentityBusy || !memberPickerId">核对并归属</button>
            </template>
            <p v-else>暂无其他可管理的成员，可创建新成员，或由成员管理员授予管理权限后再归属。</p>
            <button type="button" class="soft-action-button" :disabled="memberIdentityBusy" @click="memberPickerOpen=false">取消</button>
          </form>
          <form v-if="memberCreateOpen" class="member-create-form" @submit.prevent="submitMemberCreate">
            <input v-model="memberCreateForm.displayName" type="text" maxlength="40" placeholder="成员姓名（必填）" required />
            <FormSelect v-model="memberCreateForm.relationship" :options="memberCreateRelationshipOptions" aria-label="家庭关系" />
            <FormSelect v-model="memberCreateForm.sex" :options="memberCreateSexOptions" aria-label="性别" />
            <DateTimePicker v-model="memberCreateForm.birthDate" :min-year="1900" :max-year="memberCreateMaxYear" aria-label="出生日期" />
            <p v-if="!memberIdentityAssessment.patientBirthDate && memberIdentityAssessment.patientApproxBirthDate" class="member-create-hint">出生日期按报告年龄推算，请核对后再保存</p>
            <button type="submit" class="duplicate-confirm-button" :disabled="memberIdentityBusy">
              {{ memberCreateSaving ? "创建中" : "创建并归属" }}
            </button>
            <button type="button" class="soft-action-button" @click="memberCreateOpen = false">取消</button>
            <p v-if="memberCreateError" class="inline-panel-error">{{ memberCreateError }}</p>
          </form>
        </div>
      </section>
    </article>

    <article class="preview-card ai-result-card">
      <div class="section-title-row">
        <div><h4>AI 整理结果</h4><p>{{ hasAiContent ? "以下为已整理或人工补充的内容，请核对原件。" : "AI 尚未整理出结构化内容。" }}</p></div>
        <div class="section-title-actions">
          <button v-if="canManageReport && detail && !detail.observations.length" class="soft-action-button" type="button" :disabled="jobsLoading || hasRunningJobs" @click="allObservationsOpen = true; openObservationEditor()"><Plus :size="15" />补充指标</button>
          <button v-if="canManageReport" type="button" class="soft-action-button" :disabled="refreshingOriginalText || jobsLoading || hasRunningJobs || Boolean(originalGroupingHint)" title="仅使用已保存的识别文字整理这四栏；不调用 AI，不改指标、人工校对和归档状态" @click="refreshOriginalTextGrouping">
            <LoaderCircle v-if="refreshingOriginalText" class="spin-icon" :size="16" />
            {{ refreshingOriginalText ? '更新分组中' : '仅更新原文分组' }}
          </button>
          <button v-if="canManageReport && (canTriggerAi)" class="soft-action-button ai-trigger-button" type="button" :disabled="aiTriggerState.disabled" @click="triggerAiExtraction">
            <LoaderCircle v-if="aiTriggerState.loading" class="spin-icon" :size="16" />
            <Sparkles v-else :size="16" />
            {{ aiTriggerState.label }}
          </button>
          <Sparkles :size="19" />
        </div>
      </div>
      <p v-if="canManageReport && originalGroupingHint && !jobsLoading && !hasRunningJobs" class="muted" role="status">{{ originalGroupingHint }}</p>
      <p v-if="originalGroupingError" class="inline-panel-error" role="alert">{{ originalGroupingError }}</p>
      <div v-if="hasAiContent" class="ai-content">
        <section v-if="detail?.summary || detail?.impression || detail?.recommendation" class="ai-section-grid">
          <ReportOriginalText v-if="detail?.summary" label="原报告概述" :text="detail.summary" :manual="isManualField('summary')" />
          <ReportOriginalText v-if="detail?.impression" label="结论" :text="detail.impression" :manual="isManualField('impression')" />
          <ReportOriginalText v-if="detail?.recommendation" label="医生建议" :text="detail.recommendation" :manual="isManualField('recommendation')" />
        </section>
        <section v-if="detail?.clinicalDiagnosis || detail?.purpose || detail?.chiefComplaint || detail?.findings" class="ai-long-text">
          <article v-if="detail?.clinicalDiagnosis"><span>临床诊断<em v-if="isManualField('clinicalDiagnosis')" class="manual-field-chip">人工校对</em></span><p>{{ detail.clinicalDiagnosis }}</p></article>
          <article v-if="detail?.purpose"><span>检查目的<em v-if="isManualField('purpose')" class="manual-field-chip">人工校对</em></span><p>{{ detail.purpose }}</p></article>
          <article v-if="detail?.chiefComplaint"><span>主诉<em v-if="isManualField('chiefComplaint')" class="manual-field-chip">人工校对</em></span><p>{{ detail.chiefComplaint }}</p></article>
          <ReportOriginalText v-if="detail?.findings" label="检查所见" :text="detail.findings" :manual="isManualField('findings')" />
        </section>
        <section v-if="clinicalFactAddTypes.length" class="clinical-fact-add-strip">
          <span>补充分类信息</span>
          <div>
            <button v-if="canManageReport" v-for="type in clinicalFactAddTypes" :key="type" type="button" @click="editClinicalFact(type)">
              <Plus :size="15" />{{ clinicalFactTypeLabels[type] }}
            </button>
          </div>
        </section>
        <section
          v-if="detail && ['checkup', 'laboratory', 'imaging', 'functional', 'pathology', 'outpatient', 'inpatient'].includes(detail.reportType)"
          class="clinical-fact-add-strip"
        >
          <span>报告专属内容</span>
          <div>
            <button v-if="canManageReport" type="button" @click="structuredSectionEditor = 'create'">
              <Plus :size="15" />补充内容
            </button>
          </div>
        </section>
        <section v-if="detail?.structuredSections.length" class="clinical-fact-panel structured-section-panel">
          <header><strong>报告专属内容</strong><span>共 {{ detail.structuredSections.length }} 项</span></header>
          <div class="structured-section-list">
            <article v-for="item in detail.structuredSections" :key="item.id">
              <div class="clinical-fact-heading">
                <strong>
                  {{ item.title || structuredSectionLabels[item.sectionKey] }}
                  <em v-if="item.manualFields.length" class="manual-field-chip">人工校对</em>
                </strong>
                <div class="clinical-fact-actions">
                  <button v-if="item.evidence.length" type="button" :title="savingPages ? '页面正在更新' : '查看原页'" :disabled="savingPages" @click="openClinicalEvidence(item.evidence)"><FileImage :size="15" /></button>
                  <button v-if="canManageReport" type="button" title="校对专属内容" @click="structuredSectionEditor = item"><Pencil :size="15" /></button>
                  <button v-if="canManageReport" type="button" title="删除专属内容" @click="removeStructuredSection(item)"><Trash2 :size="15" /></button>
                </div>
              </div>
              <p>{{ item.content }}</p>
            </article>
          </div>
        </section>
        <section v-if="detail?.diagnoses.length" class="clinical-fact-panel">
          <header><strong>诊断记录</strong><span>共 {{ detail.diagnoses.length }} 项</span></header>
          <div class="clinical-fact-list">
            <article v-for="item in detail.diagnoses" :key="item.id">
              <div class="clinical-fact-heading">
                <strong>{{ item.diagnosisText }}<em v-if="item.manualFields.length" class="manual-field-chip">人工校对</em></strong>
                <div class="clinical-fact-actions">
                  <button v-if="item.evidence.length" type="button" :title="savingPages ? '页面正在更新' : '查看原页'" :disabled="savingPages" @click="openClinicalEvidence(item.evidence)"><FileImage :size="15" /></button>
                  <button v-if="canManageReport" type="button" title="校对诊断" @click="editClinicalFact('diagnosis', item)"><Pencil :size="15" /></button>
                  <button v-if="canManageReport" type="button" title="删除诊断" @click="removeClinicalFact('diagnosis', item)"><Trash2 :size="15" /></button>
                </div>
              </div>
              <p>{{ [item.sectionName, item.diagnosisCode, item.codeSystem].filter(Boolean).join(" · ") || "原报告诊断" }}</p>
            </article>
          </div>
        </section>
        <section v-if="detail?.medications.length" class="clinical-fact-panel">
          <header><strong>{{ detail.medications.every(item=>item.formula) ? '报告所列药方' : '报告所列用药' }}</strong><span>共 {{ detail.medications.length }} {{ detail.medications.every(item=>item.formula) ? '份药方' : '项' }}</span></header>
          <p class="clinical-confirm-hint">报告中的药物不代表已使用；核对后可确认实际使用，生成用药记录。</p>
          <p v-if="detail.medications.filter(item=>item.formula).length>1" class="formula-review-notice">识别到多份汤剂配方，请先核对是否为不同处方或重复扫描，再确认实际使用。</p>
          <div class="clinical-fact-list">
            <article v-for="item in detail.medications" :key="item.id">
              <div class="clinical-fact-heading">
                <strong>{{ item.medicationName }}<em v-if="item.manualFields.length" class="manual-field-chip">人工校对</em></strong>
                <div class="clinical-fact-actions">
                  <button v-if="item.evidence.length" type="button" :title="savingPages ? '页面正在更新' : '查看原页'" :disabled="savingPages" @click="openClinicalEvidence(item.evidence)"><FileImage :size="15" /></button>
                  <button v-if="canManageReport" type="button" title="校对用药" @click="editClinicalFact('medication', item)"><Pencil :size="15" /></button>
                  <button v-if="canManageReport" type="button" title="删除用药" @click="removeClinicalFact('medication', item)"><Trash2 :size="15" /></button>
                </div>
              </div>
              <p>{{ medicationDetail(item) || item.instructions || "原报告未注明详细用法" }}</p>
              <small v-if="item.instructions && medicationDetail(item)">{{ item.instructions }}</small>
              <MedicationFormulaPanel v-if="item.formula" :formula="item.formula" show-source @source="openClinicalEvidence" />
              <ReportMedicationUseButton v-if="canManageReport" :member-id="detail.memberId" :medication-id="item.id" :formula="Boolean(item.formula)" />
            </article>
          </div>
        </section>
        <section v-if="detail?.procedures.length" class="clinical-fact-panel">
          <header><strong>诊疗与操作</strong><span>共 {{ detail.procedures.length }} 项</span></header>
          <div class="clinical-fact-list">
            <article v-for="item in detail.procedures" :key="item.id">
              <div class="clinical-fact-heading">
                <strong>{{ item.procedureName }}<em v-if="item.manualFields.length" class="manual-field-chip">人工校对</em></strong>
                <div class="clinical-fact-actions">
                  <button v-if="item.evidence.length" type="button" :title="savingPages ? '页面正在更新' : '查看原页'" :disabled="savingPages" @click="openClinicalEvidence(item.evidence)"><FileImage :size="15" /></button>
                  <button v-if="canManageReport" type="button" title="校对操作" @click="editClinicalFact('procedure', item)"><Pencil :size="15" /></button>
                  <button v-if="canManageReport" type="button" title="删除操作" @click="removeClinicalFact('procedure', item)"><Trash2 :size="15" /></button>
                </div>
              </div>
              <p>{{ procedureDetail(item) || item.sectionName || "原报告诊疗记录" }}</p>
            </article>
          </div>
        </section>
        <section v-if="detail?.vaccinations.length" class="clinical-fact-panel">
          <header><strong>报告所列接种</strong><span>共 {{ detail.vaccinations.length }} 项</span></header>
          <p class="clinical-confirm-hint">核对接种日期和剂次后保存为接种记录，原报告保留为来源。</p>
          <div class="clinical-fact-list">
            <article v-for="item in detail.vaccinations" :key="item.id">
              <div class="clinical-fact-heading">
                <strong>{{ item.vaccineName }}<template v-if="item.doseNumber"> · {{ item.doseNumber }}</template><em v-if="item.manualFields.length" class="manual-field-chip">人工校对</em></strong>
                <div class="clinical-fact-actions">
                  <button v-if="item.evidence.length" type="button" :title="savingPages ? '页面正在更新' : '查看原页'" :disabled="savingPages" @click="openClinicalEvidence(item.evidence)"><FileImage :size="15" /></button>
                  <RouterLink v-if="item.confirmedVaccinationId" :to="{path:'/events/detail/vaccination/'+encodeURIComponent(item.confirmedVaccinationId),query:{returnTo:returnTo||'/events/detail/report/'+encodeURIComponent(reportId)}}">查看已记录接种</RouterLink><RouterLink v-else-if="canManageReport&&!hideVaccinationConfirmation" :to="{path:'/add/vaccination',query:{sourceReportId:reportId,sourceFactId:item.id,returnTo:returnTo||`/events/detail/report/${encodeURIComponent(reportId)}`}}">核对并记录</RouterLink><button v-if="canManageReport" type="button" title="校对疫苗" @click="editClinicalFact('vaccination', item)"><Pencil :size="15" /></button>
                  <button v-if="canManageReport" type="button" title="删除疫苗" @click="removeClinicalFact('vaccination', item)"><Trash2 :size="15" /></button>
                </div>
              </div>
              <p>{{ [item.administeredAt, item.manufacturer, item.lotNumber ? `批号 ${item.lotNumber}` : null, item.administrationSite].filter(Boolean).join(" · ") || "原报告接种记录" }}</p>
            </article>
          </div>
        </section>
        <section v-if="detail?.billingSummary || detail?.billingItems.length" class="clinical-fact-panel">
          <header><strong>费用信息</strong><span>{{ detail.billingItems.length }} 项明细</span></header>
          <div v-if="detail.billingSummary" class="billing-summary-block">
            <div class="billing-summary-line">
              <span v-if="detail.billingSummary.totalAmount !== null">合计 <strong>{{ billingMoney(detail.billingSummary.totalAmount, detail.billingSummary.currency) }}</strong></span>
              <span v-if="detail.billingSummary.insuranceAmount !== null">医保 <strong>{{ billingMoney(detail.billingSummary.insuranceAmount, detail.billingSummary.currency) }}</strong></span>
              <span v-if="detail.billingSummary.selfPayAmount !== null">自费 <strong>{{ billingMoney(detail.billingSummary.selfPayAmount, detail.billingSummary.currency) }}</strong></span>
              <em v-if="detail.billingSummary.manualFields.length" class="manual-field-chip">人工校对</em>
            </div>
            <div class="clinical-fact-actions">
              <button v-if="detail.billingSummary.evidence.length" type="button" :title="savingPages ? '页面正在更新' : '查看原页'" :disabled="savingPages" @click="openClinicalEvidence(detail.billingSummary.evidence)"><FileImage :size="15" /></button>
              <button v-if="canManageReport" type="button" title="校对费用汇总" @click="editClinicalFact('billingSummary', detail.billingSummary)"><Pencil :size="15" /></button>
              <button v-if="canManageReport" type="button" title="删除费用汇总" @click="removeClinicalFact('billingSummary', detail.billingSummary)"><Trash2 :size="15" /></button>
            </div>
          </div>
          <div v-if="detail.billingItems.length" class="clinical-fact-list">
            <article v-for="item in detail.billingItems" :key="item.id">
              <div class="clinical-fact-heading">
                <strong>{{ item.itemName }}<em v-if="item.manualFields.length" class="manual-field-chip">人工校对</em></strong>
                <div class="clinical-fact-actions">
                  <button v-if="item.evidence.length" type="button" :title="savingPages ? '页面正在更新' : '查看原页'" :disabled="savingPages" @click="openClinicalEvidence(item.evidence)"><FileImage :size="15" /></button>
                  <button v-if="canManageReport" type="button" title="校对费用明细" @click="editClinicalFact('billingItem', item)"><Pencil :size="15" /></button>
                  <button v-if="canManageReport" type="button" title="删除费用明细" @click="removeClinicalFact('billingItem', item)"><Trash2 :size="15" /></button>
                </div>
              </div>
              <p>{{ [item.category, billingMoney(item.amount, detail.billingSummary?.currency || 'CNY')].filter(Boolean).join(" · ") }}</p>
            </article>
          </div>
        </section>
        <section v-if="detail && (detail.morphologyFindings.length || canManageReport)" class="morphology-panel">
          <header>
            <strong>形态学发现</strong>
            <div class="morphology-heading-actions"><span>共 {{ detail.morphologyFindings.length }} 项</span><button v-if="canManageReport" class="soft-action-button" type="button" @click="morphologyAddOpen = true"><Plus :size="15" />补充</button></div>
          </header>
          <div class="morphology-list">
            <article v-for="item in detail.morphologyFindings" :key="item.id">
              <div class="morphology-heading">
                <div>
                  <strong>{{ item.findingName }}<em class="morphology-source-label">{{ morphologySourceLabel(item) }}</em><em v-if="item.manualFields.length" class="manual-field-chip">人工校对</em></strong>
                  <span>{{ morphologyLocationLine(item) }}</span>
                </div>
                <div class="morphology-heading-actions">
                  <em v-if="item.presence !== 'present'" :class="`morphology-presence morphology-presence--${item.presence}`">
                    {{ item.presence === "absent" ? "未见" : "待确认" }}
                  </em>
                  <button v-if="canManageReport" class="plain-icon-button" type="button" title="校对形态字段" @click="morphologyEditItem = item"><Pencil :size="16" /></button>
                  <button v-if="canManageReport" class="plain-icon-button" type="button" title="删除形态记录" @click="removeMorphology(item.id)"><Trash2 :size="16" /></button>
                </div>
              </div>
              <div v-if="morphologySizeLine(item) || morphologyClassificationLine(item)" class="morphology-facts">
                <span v-if="morphologySizeLine(item)">尺寸 <strong>{{ morphologySizeLine(item) }}</strong></span>
                <span v-if="morphologyClassificationLine(item)">分级 <strong>{{ morphologyClassificationLine(item) }}</strong></span>
              </div>
              <p v-if="item.morphology">{{ item.morphology }}</p>
              <div v-if="item.measurements.length" class="morphology-measurements">
                <span v-for="measurement in item.measurements" :key="`${measurement.key}-${measurement.value}-${measurement.unit || ''}`">
                  {{ measurement.key }} {{ measurement.value }}{{ measurement.unit ? ` ${measurement.unit}` : "" }}
                </span>
              </div>
              <details v-if="item.evidence.length || item.rawText" class="morphology-raw">
                <summary>查看证据<template v-if="morphologyEvidencePagesLine(item)"> · {{ morphologyEvidencePagesLine(item) }}</template></summary>
                <div v-if="morphologyEvidenceItems(item).length" class="morphology-evidence-list">
                  <article
                    v-for="evidence in morphologyEvidenceItems(item)"
                    :key="`${evidence.pageNumber}-${evidence.quote}`"
                  >
                    <button
                      v-if="reportPageByNumber(evidence.pageNumber)"
                      type="button"
                      title="查看该证据所在页"
                      @click="openMorphologyEvidencePage(evidence.pageNumber)"
                    >
                      第 {{ evidence.pageNumber }} 页
                    </button>
                    <span v-else>第 {{ evidence.pageNumber }} 页</span>
                    <p>{{ evidence.quote }}</p>
                  </article>
                </div>
                <p v-else>{{ item.rawText }}</p>
              </details>
            </article>
          </div>
        </section>
        <section v-if="detail?.observations.length" class="observation-panel">
          <header>
            <strong>指标总览</strong>
            <span>
              {{ detail.observations.length }} 项已识别 · {{ primaryObservations.length }} 项可用于趋势
              <template v-if="pendingReviewObservations.length"> · {{ pendingReviewObservations.length }} 项待核对</template>
              <template v-if="abnormalObservations.length"> · {{ abnormalObservations.length }} 项异常</template>
              <template v-if="conflictingObservations.length"> · {{ conflictingObservations.length }} 项待核验</template>
            </span>
          </header>
          <div class="observation-list">
            <article v-for="item in visibleObservations" :key="item.id">
              <div class="observation-title"><strong>{{ item.itemName }}</strong><IndicatorHint v-if="observationAttentionHint(item)" :text="observationAttentionHint(item)" label="查看指标待核对提示" /><span class="observation-source-label">{{ observationSourceLabel(item) }}</span></div>
              <p>{{ observationValueLine(item) }}<IndicatorHint v-if="observationComputedFlagHint(item)" :text="observationComputedFlagHint(item)" :label="`${item.itemName}的异常标记说明`"><template #trigger="{ toggle, open, panelId }"><button type="button" class="observation-flag" :class="observationFlagClass(item)" :title="item.abnormalReason || undefined" :aria-expanded="open" :aria-controls="open ? panelId : undefined" @click="toggle">{{ observationFlagLabel(item) }}</button></template></IndicatorHint><em v-else-if="observationFlagVisible(item)" :class="observationFlagClass(item)" :title="item.abnormalReason || undefined">{{ observationFlagLabel(item) }}</em></p>
                <ReferenceRuleSummary v-if="item.referenceRules && hasReferenceGroups(item.referenceRules.rules)" :rules="item.referenceRules.rules" :selection="item.referenceRules.selection" compact />
                <div v-if="item.agentReview || observationSectionLabel(item) || (!(item.referenceRules && hasReferenceGroups(item.referenceRules.rules)) && observationReferenceLine(item))" class="observation-meta"><span v-if="observationSectionLabel(item)">{{ observationSectionLabel(item) }}</span><em v-if="item.agentReview" class="observation-manual-chip" :title="item.agentReview.reason">Agent 校对已确认</em><span v-if="!(item.referenceRules && hasReferenceGroups(item.referenceRules.rules)) && observationReferenceLine(item)">{{ observationReferenceLine(item) }}</span></div>
            </article>
          </div>
          <div class="observation-panel-footer">
            <span>
              <template v-if="readableObservations.length > visibleObservations.length">已显示前 {{ visibleObservations.length }} 项</template>
              <template v-else>可查看并人工校对全部指标</template>
            </span>
            <button type="button" @click="allObservationsOpen = true">
              查看全部<template v-if="pendingReviewObservations.length"> · {{ pendingReviewObservations.length }} 项待核对</template>
              <ChevronRight :size="16" />
            </button>
          </div>
        </section>
      </div>
      <div v-else class="preview-hint">{{ aiEmptyHint }}</div>
      <p v-if="extractionNoticeText" class="extraction-unmatched-hint">
        <CircleAlert :size="15" />
        <span>{{ extractionNoticeText }}</span>
      </p>
    </article>

    <MorphologyFindingEditor
      :open="morphologyAddOpen || Boolean(morphologyEditItem)"
      :finding="morphologyEditItem"
      :report-id="reportId"
      @close="morphologyEditItem = null; morphologyAddOpen = false"
      :expected-source-version="detail?.sourceVersion"
      @saved="morphologySaved"
    />
    <ClinicalFactEditor
      v-if="clinicalFactEditor"
      :open="Boolean(clinicalFactEditor)"
      :report-id="props.reportId"
      :type="clinicalFactEditor.type"
      :fact="clinicalFactEditor.fact"
      :expected-source-version="detail?.sourceVersion"
      @close="clinicalFactEditor = null"
      @saved="clinicalFactSaved"
    />
    <ReportStructuredSectionEditor
      v-if="structuredSectionEditor && detail"
      :open="Boolean(structuredSectionEditor)"
      :report-id="props.reportId"
      :report-type="detail.reportType"
      :section="structuredSectionEditor === 'create' ? null : structuredSectionEditor"
      :expected-source-version="detail?.sourceVersion"
      @close="structuredSectionEditor = null"
      @saved="structuredSectionSaved"
    />

    <article id="report-processing-section" class="preview-card processing-card">
      <div class="section-title-row">
        <div>
          <h4>当前处理</h4>
          <p v-if="currentBatch">
            {{ processingJobBatchLabel(currentBatch) }} · 已完成 {{ completedJobs }} / {{ currentJobs.length }}，失败 {{ failedJobs.length }} 个
          </p>
          <p v-else>{{ jobsLoading ? "正在读取任务状态" : "这份报告暂无后台任务记录" }}</p>
        </div>
        <div class="section-title-actions">
          <button
            v-if="canManageReport && (hasRunningJobs)"
            class="soft-action-button cancel-processing-button"
            type="button"
            :disabled="cancellingJobs"
            @click="requestCancelProcessing"
          >
            <LoaderCircle v-if="cancellingJobs" class="spin-icon" :size="16" />
            <CircleStop v-else :size="16" />
            {{ cancellingJobs ? "中断中" : "中断" }}
          </button>
          <button v-if="canManageReport" class="soft-action-button reprocess-action-button" type="button" :disabled="processingRecoveryState.reprocessDisabled" @click="reprocessCurrentReport">
            <LoaderCircle v-if="reprocessingReport || jobsLoading" class="spin-icon" :size="16" />
            <RefreshCw v-else :size="16" />
            {{ processingRecoveryState.reprocessLabel }}
          </button>
          <button
            v-if="selectedJobs.length || jobsError || needsOcrRuntime"
            class="collapse-toggle"
            type="button"
            :aria-expanded="processingExpanded"
            @click="processingExpanded = !processingExpanded"
          >
            <ChevronDown :size="16" :class="{ rotated: processingExpanded }" />
            {{ processingExpanded ? "收起" : "展开" }}
          </button>
          <button class="plain-icon-button" type="button" title="刷新处理进度" :disabled="jobsLoading" @click="refreshJobs()">
            <RefreshCw :size="17" :class="{ 'spin-icon': jobsLoading }" />
          </button>
        </div>
      </div>
      <div v-if="currentJobs.length" class="job-progress-compact">
        <div class="job-progress-bar" role="progressbar" :aria-valuenow="progressPercent" aria-valuemin="0" aria-valuemax="100">
          <span :style="{ width: `${progressPercent}%` }"></span>
        </div>
        <strong>{{ progressPercent }}%</strong>
      </div>
      <OriginalPagePreview v-if="!hasRunningJobs && (detail?.pages.length||0)>1 && currentDetail?.originalReadEnabled && aiJobs[0]?.status==='failed' && aiJobs[0].errorCode==='AI_RECOVERY_INCOMPLETE'" :key="aiJobs[0].id" :job-id="aiJobs[0].id"/>
      <div v-if="incompleteAiJob" class="runtime-warning compact" :class="{'candidate-review-complete':candidatePending===0}" role="status">
        <CircleAlert :size="18" />
        <div><strong>{{ candidatePending===0 ? "本轮待核对内容已处理" : candidatePending===null ? `上次整理有 ${incompleteAiJob.unmatchedCandidates} 项原文未完成匹配` : `有 ${candidatePending} 处原文需要核对` }}</strong><span>未采纳的原文不一定是遗漏指标。请查看来源并逐项处理；历史整理记录会保留。</span></div>
        <div class="runtime-warning-actions">
          <button type="button" @click="candidateReviewOpen=true">查看并处理</button>
          <button v-if="canManageReport && detail?.pages.length && !recognitionFailed" type="button" title="反馈识别问题" @click="openReportFeedback">反馈识别问题</button>
          <button type="button" title="查看整理日志" @click="openJobEvents(incompleteAiJob)">查看整理日志</button>
        </div>
      </div>
      <div v-if="processingExpanded" class="processing-details">
        <div v-if="needsOcrRuntime" class="runtime-warning compact">
          <CircleAlert :size="18" />
          <div><strong>等待安装本地 OCR 环境</strong><span>{{ app.session.value?.isAdmin ? "原件已保存，安装后任务会自动继续。" : `原件已保存，请联系${deploymentCopy.administrator}安装 OCR 环境。` }}</span></div>
          <RouterLink v-if="app.session.value?.isAdmin" to="/me/runtime">去设置</RouterLink>
        </div>
        <div v-if="jobsPollingStopped" class="processing-recovery-notice">
          <CircleAlert :size="18" />
          <div>
            <strong>处理进度暂时无法读取</strong>
            <span>报告任务不会因此重复提交。请重新连接后继续读取状态。</span>
            <small v-if="jobsError">{{ jobsError }}</small>
          </div>
          <button type="button" :disabled="jobsLoading" @click="refreshJobs()">
            <LoaderCircle v-if="jobsLoading" class="spin-icon" :size="15" />
            <RefreshCw v-else :size="15" />
            {{ jobsLoading ? "连接中" : "重新连接" }}
          </button>
        </div>
        <p v-else-if="jobsError" class="inline-panel-error">{{ jobsError }}</p>
        <div v-if="processingDelayNotice && !jobsPollingStopped" class="runtime-warning compact processing-delay-notice">
          <Clock3 :size="18" />
          <div><strong>{{ processingDelayNotice.title }}</strong><span>{{ processingDelayNotice.message }}</span></div>
          <button type="button" :disabled="jobsLoading" @click="refreshJobs()">刷新进度</button>
        </div>
        <section v-if="currentBatch" class="processing-current-batch">
          <header class="processing-batch-heading">
            <div>
              <strong>{{ processingJobBatchLabel(currentBatch) }}</strong>
              <span>{{ formatDatabaseTime(currentBatch.startedAt) }} · {{ batchSummary(currentBatch) }}</span>
            </div>
            <span class="chip" :class="jobStatusMeta[currentBatch.status].chip">{{ jobStatusMeta[currentBatch.status].label }}</span>
          </header>
          <div class="job-log-list">
            <article v-for="job in currentJobs" :key="job.id" class="job-log-item">
              <span class="job-icon" :class="`job-icon--${job.status}`">
                <CheckCircle2 v-if="job.status === 'completed'" :size="17" />
                <CircleAlert v-else-if="job.status === 'failed'" :size="17" />
                <LoaderCircle v-else-if="job.status === 'processing'" class="spin-icon" :size="17" />
                <Clock3 v-else :size="17" />
              </span>
              <div>
                <header>
                  <strong>{{ jobLabel(job.jobType) }}</strong>
                  <span class="chip" :class="jobStatusMeta[job.status].chip">{{ jobStatusMeta[job.status].label }}</span>
                </header>
                <span>{{ jobMeta(job) }}</span>
                <small>{{ jobDetail(job) }}</small>
              </div>
              <div class="job-log-actions">
                <button type="button" @click="openJobEvents(job)"><ScrollText :size="16" />日志</button>
                <button v-if="canManageReport && (job.status === 'failed')" class="retry-action" type="button" @click="retryJob(job)"><RefreshCw :size="16" />重试</button>
              </div>
            </article>
          </div>
        </section>
        <details v-if="historicalBatches.length" class="processing-history">
          <summary>历史处理记录（{{ historicalBatches.length }} 次）</summary>
          <div class="processing-history-list">
            <details v-for="batch in historicalBatches" :key="batch.id" class="processing-history-batch">
              <summary>
                <span>
                  <strong>{{ processingJobBatchLabel(batch) }}</strong>
                  <small>{{ formatDatabaseTime(batch.startedAt) }} · {{ batchSummary(batch) }}</small>
                </span>
                <span class="chip" :class="jobStatusMeta[batch.status].chip">{{ jobStatusMeta[batch.status].label }}</span>
              </summary>
              <div class="job-log-list historical-job-log-list">
                <article v-for="job in batch.jobs" :key="job.id" class="job-log-item">
                  <span class="job-icon" :class="`job-icon--${job.status}`">
                    <CheckCircle2 v-if="job.status === 'completed'" :size="17" />
                    <CircleAlert v-else-if="job.status === 'failed'" :size="17" />
                    <LoaderCircle v-else-if="job.status === 'processing'" class="spin-icon" :size="17" />
                    <Clock3 v-else :size="17" />
                  </span>
                  <div>
                    <header>
                      <strong>{{ jobLabel(job.jobType) }}</strong>
                      <span class="chip" :class="jobStatusMeta[job.status].chip">{{ jobStatusMeta[job.status].label }}</span>
                    </header>
                    <span>{{ jobMeta(job) }}</span>
                    <small>{{ jobDetail(job) }}</small>
                  </div>
                  <div class="job-log-actions">
                    <button type="button" @click="openJobEvents(job)"><ScrollText :size="16" />日志</button>
                  </div>
                </article>
              </div>
            </details>
          </div>
        </details>
      </div>
    </article>

    </template>
    <article class="preview-card originals-card">
      <div class="section-title-row originals-toolbar" :class="{ 'originals-toolbar--attachments': originalsOnly }">
        <div><h4>{{ originalsOnly ? '原件附件' : '报告原件' }}</h4><p>点击打开原图或 PDF 原件</p></div>
        <button class="soft-action-button originals-download" type="button" :disabled="exportingOriginal || !detail?.pages.length" @click="downloadReportOriginal">
          <LoaderCircle v-if="exportingOriginal || originalExportStatus === 'generating'" class="spin-icon" :size="15" />
          <Download v-else :size="15" />
          {{ originalExportStatus === 'ready' ? '下载 PDF' : originalExportStatus === 'generating' ? '正在生成 PDF' : '生成 PDF' }}
        </button>
        <ReportPageAppend :label="originalsOnly ? '上传附件' : undefined" v-if="app.session.value?.authenticated && canManageReport && detail && detail.status !== 'trashed'" :key="reportId" :report-id="reportId" :old-page-count="detail.pages.length" :report-title="detail.title" :member-name="app.allMembers.value.find(member => member.id === detail?.memberId)?.displayName" :busy="detail.status === 'processing'" @state-changed="syncAppendProcessing" @updated="emit('updated')" />
      </div>
      <div v-if="detail?.pages.length" class="original-grid">
        <div v-for="(page, index) in detail.pages" :key="page.id" class="original-tile-card">
          <div class="original-tile">
            <button type="button" class="original-tile-open" :aria-label="`查看第 ${page.pageNumber} 页原件`" :disabled="savingPages" @click="openOriginalViewer(index)" />
            <img v-if="page.hasThumbnail" :src="thumbnailUrl(page)" alt="" loading="lazy" decoding="async" />
            <FileText v-else-if="page.mimeType === 'application/pdf'" :size="28" />
            <FileImage v-else :size="28" />
            <div class="original-tile-label">
              <span>第 {{ page.pageNumber }} 页</span>
              <IndicatorHint v-if="page.ocrStale" hover text="这一页缺少可靠的 OCR 位置或方向信息，标记暂不可用；原识别文字保留。">
                <template #trigger="{ show, open, panelId }">
                  <button type="button" class="original-orientation-warning" :aria-label="`查看第 ${page.pageNumber} 页方向调整说明`"
                    :aria-expanded="open" :aria-controls="open ? panelId : undefined" @click="show">
                    <CircleAlert :size="15" aria-hidden="true" />
                  </button>
                </template>
              </IndicatorHint>
            </div>
            <Maximize2 :size="15" />
          </div>
          <div class="page-edit-actions">
            <button v-if="canManageReport" type="button" :disabled="savingPages || index === 0" title="上移" @click="moveSavedPage(page, -1)"><ArrowUp :size="15" /></button>
            <button v-if="canManageReport" type="button" :disabled="savingPages || index === detail.pages.length - 1" title="下移" @click="moveSavedPage(page, 1)"><ArrowDown :size="15" /></button>
            <button v-if="canManageReport" type="button" :disabled="savingPages || hasRunningJobs" title="保存页面方向：顺时针旋转 90°，不重新识别" @click="rotateSavedPage(page)"><RotateCw :size="15" /></button>
            <button v-if="canManageReport" type="button" :disabled="savingPages || detail.pages.length <= 1" title="删除" @click="deleteSavedPage(page)"><Trash2 :size="15" /></button>
          </div>
        </div>
      </div>
      <p v-else class="preview-hint">详情加载后会显示关联原件。</p>
    </article>
    <ReportNotesPanel v-if="detail && !originalsOnly" :key="`${reportId}:${notesRevision}`" :report-id="reportId" />
    <section v-if="detail?.combinationUndo" class="preview-card report-combination-info" aria-label="合并信息">
      <div class="report-combination-info__summary">
        <p>最近合并：{{ detail.combinationUndo.sourceTitle || '另一份报告' }}</p>
        <time>{{ formatDatabaseTimeWithYear(detail.combinationUndo.createdAt) }}</time>
      </div>
      <button v-if="canManageReport" class="soft-action-button" type="button" :disabled="undoCombinationLoading || jobsLoading || hasRunningJobs" title="撤销最近一次合并，恢复原来的两份报告" @click="askUndoCombination"><RotateCcw :size="15" />{{ undoCombinationLoading ? '正在检查' : '撤销合并' }}</button>
    </section>
  </div>

  </template>
  <Teleport to="body">
    <div v-if="(allObservationsOpen && detail) || reviewObservationId" class="modal-backdrop observation-all-backdrop" :class="{'candidate-editor-underlay':candidateEditorActive}" @click.self="closeAllObservations()">
      <section class="modal-panel observation-all-modal" :class="{ 'observation-direct-review': reviewObservationId }" role="dialog" aria-modal="true" :aria-label="reviewObservationId ? '核对指标' : '全部结构化指标'" :inert="isAddingObservation || boneDensityOpen || indicatorViewCreating || undefined">
        <div v-if="reviewObservationId && (!detail || detailError)" class="observation-review-loading">
          <p>{{ detailError || '正在加载目标指标…' }}</p>
          <button class="soft-action-button" type="button" @click="emit('close')">关闭</button>
        </div>
        <template v-else-if="detail">
        <header>
            <div>
            <ScrollText :size="20" />
            <div class="observation-all-title">
              <h3>全部结构化指标</h3>
              <p>{{ detail.observations.length }} 项已识别 · {{ primaryObservations.length }} 项可用于趋势<template v-if="pendingReviewObservations.length"> · {{ pendingReviewObservations.length }} 项待核对</template></p>
            </div>
          </div>
          <div class="observation-all-actions">
            <button v-if="canManageReport && !reviewSelectionMode && !orderEditing" class="soft-action-button observation-create-view-button" type="button" :disabled="hasRunningJobs || jobsLoading || !detail.observations.length" @click="startIndicatorViewCreation"><Plus :size="15" />创建指标视图</button>
            <button v-if="canManageReport && !reviewSelectionMode && !orderEditing" class="soft-action-button" type="button" :disabled="hasRunningJobs || jobsLoading" @click="startReviewSelection">多选核对</button>
            <button v-if="canManageReport" ref="observationAddTrigger" class="soft-action-button observation-add-button" type="button" :disabled="reviewSelectionMode || orderEditing || reviewBusy" @click="openObservationEditor()"><Plus :size="15" />补充指标</button>
            <button class="plain-icon-button" type="button" title="关闭" @click="closeAllObservations"><X :size="18" /></button>
          </div>
        </header>
        <div class="observation-all-body">
          <div class="observation-all-layout">
            <aside class="observation-all-list">
          <div class="observation-order-control" role="group" aria-label="指标查看方式">
            <button type="button" :disabled="orderEditing || reviewBusy" :aria-pressed="observationViewMode === 'category'" @click="observationViewMode = 'category'">分类查看</button>
            <button type="button" :disabled="orderEditing || reviewBusy" :aria-pressed="observationViewMode === 'source'" @click="observationViewMode = 'source'">原文顺序</button>
          </div>
          <div v-if="reviewSelectionMode" class="observation-review-toolbar" role="group" aria-label="多选核对">
            <span>已选 {{ reviewedSelection.length }} 项</span>
            <button type="button" :disabled="reviewBusy" @click="selectUnreviewed()">选择未核对</button>
            <button type="button" :disabled="reviewBusy" @click="reviewedSelection=[]">清空</button>
            <button class="observation-create-view-button" type="button" :disabled="reviewBusy||!reviewedSelection.length" @click="indicatorViewCreating=true">创建指标视图</button>
            <button type="button" :disabled="!reviewedSelection.length || reviewBusy || hasRunningJobs" @click="confirmSelectedObservations">{{ reviewBusy?'正在保存…':'确认所选' }}</button>
            <button type="button" :disabled="reviewBusy" @click="reviewSelectionMode=false;reviewedSelection=[];reviewError=''">退出多选</button>
          </div>
          <p v-if="reviewError" role="alert" class="inline-panel-error">{{ reviewError }}</p>
          <div v-if="observationViewMode==='source' && canManageReport && !reviewSelectionMode" class="observation-order-toolbar">
            <template v-if="orderEditing"><button type="button" :disabled="orderSaving || hasRunningJobs" @click="saveObservationOrder">{{ orderSaving?'正在保存…':'保存顺序' }}</button><button type="button" :disabled="orderSaving" @click="cancelObservationOrder">取消调序</button></template>
            <button v-else type="button" :disabled="hasRunningJobs || sourceOrderLoading" @click="startObservationOrder">调整页内顺序</button>
          </div>
          <p v-if="orderError" role="alert" class="inline-panel-error">{{ orderError }}</p>
          <p v-if="observationViewMode === 'source'" class="preview-hint">按页及可定位的阅读顺序排列，便于对照原件检查遗漏；缺少位置的指标列在该页末尾。位置不明确时请以原件为准。</p>
          <p v-if="sourceOrderLoading" role="status">正在读取原文位置…</p>
          <p v-if="sourceOrderError" role="alert" class="inline-panel-error">{{ sourceOrderError }}</p>
          <section v-for="section in displayObservationSections" :key="section.key" class="observation-tier-section">
            <header :class="{ 'observation-source-section-header': observationViewMode === 'source' }">
              <div v-if="observationViewMode === 'source'" class="observation-source-heading">
                <strong>{{ section.title }}</strong><span>{{ section.description }}</span>
                <small v-if="section.manualOrder" class="observation-order-label">手动顺序</small>
              </div>
              <template v-else><strong>{{ section.title }}</strong><span>{{ section.description }}</span></template>
              <button v-if="orderEditing" type="button" :disabled="orderSaving" @click="orderDraft={...orderDraft,[section.key]:[]}">恢复自动顺序</button>
              <button v-if="reviewSelectionMode" type="button" :disabled="reviewBusy" @click="selectUnreviewed(section.items)">{{ observationViewMode==='source'?'选择本页未核对':'选择本组未核对' }}</button>
            </header>
            <div class="observation-list">
              <article
                v-for="(item,itemIndex) in section.items"
                :key="item.id"
                :class="{ 'is-selected': selectedObservationId === item.id }"
                tabindex="0"
                @click="selectObservation(item)"
                @keydown.enter.prevent="selectObservation(item)"
                @keydown.space.prevent="selectObservation(item)"
              >
              <label v-if="reviewSelectionMode" class="observation-review-select" @click.stop @keydown.stop><input type="checkbox" :checked="reviewedSelection.includes(item.id)" :disabled="reviewBusy || item.manualExcluded" :aria-label="`核对${item.itemName}`" @change="setReviewSelected(item.id,($event.target as HTMLInputElement).checked)" />选择核对</label>
              <div v-if="orderEditing" class="observation-move-controls" @click.stop @keydown.stop><button type="button" :disabled="orderSaving || itemIndex===0" :aria-label="`上移${item.itemName}`" @click="moveObservation(section,item.id,-1)"><ArrowUp :size="15" /></button><button type="button" :disabled="orderSaving || itemIndex===section.items.length-1" :aria-label="`下移${item.itemName}`" @click="moveObservation(section,item.id,1)"><ArrowDown :size="15" /></button></div>
              <div class="observation-title"><strong>{{ item.itemName }}</strong><IndicatorHint v-if="observationAttentionHint(item)" :text="observationAttentionHint(item)" label="查看指标待核对提示" /><span class="observation-source-label">{{ observationSourceLabel(item) }}</span></div>
                <p>{{ observationValueLine(item) }}<IndicatorHint v-if="observationComputedFlagHint(item)" :text="observationComputedFlagHint(item)" :label="`${item.itemName}的异常标记说明`"><template #trigger="{ toggle, open, panelId }"><button type="button" class="observation-flag" :class="observationFlagClass(item)" :title="item.abnormalReason || undefined" :aria-expanded="open" :aria-controls="open ? panelId : undefined" @click="toggle">{{ observationFlagLabel(item) }}</button></template></IndicatorHint><em v-else-if="observationFlagVisible(item)" :class="observationFlagClass(item)" :title="item.abnormalReason || undefined">{{ observationFlagLabel(item) }}</em></p>
                <button v-if="canManageReport" class="observation-edit-button" type="button" title="编辑指标" :disabled="orderEditing || reviewSelectionMode" @click.stop="openObservationEditor(item)"><Pencil :size="15" /></button>
                <button v-if="canManageReport" class="observation-edit-button observation-delete-button" type="button" title="删除指标" aria-label="删除指标" :disabled="orderEditing || reviewSelectionMode" @click.stop="removeObservation(item)"><Trash2 :size="15" /></button>
                <ObservationReferenceRules ref="referencePanels" v-if="item.referenceRules && observationHasReferencePanel(item)" :report-id="reportId" :observation-id="item.id" :source-version="detail.sourceVersion" :assessment="item.referenceRules" :reference-text="item.referenceText" :unit="item.unit" :reported-flag="item.reportedAbnormalFlag" :can-manage="canManageReport" :busy="reviewSelectionMode || orderEditing || hasRunningJobs" @updated="referenceRulesUpdated" />
              <div v-if="observationViewMode === 'source'" class="observation-source-order-status"><span>{{ item.displayTier === 'primary' ? '可用于趋势' : observationDetailGroup(item) === 'review' ? '待核对' : observationDetailGroup(item) === 'qualitative' ? '定性结果' : '其他检查记录' }}</span><span v-if="section.unpositionedIds.has(item.id)"> · 位置待确认</span></div>
                <div v-if="observationSectionLabel(item) || item.manualReviewed || (!observationHasReferencePanel(item) && observationReferenceLine(item))" class="observation-meta"><span v-if="observationSectionLabel(item) || item.manualReviewed"><template v-if="observationSectionLabel(item)">{{ observationSectionLabel(item) }}</template><em v-if="item.agentReview" class="observation-manual-chip" :title="item.agentReview.reason">Agent 校对已确认</em><em v-else-if="item.manualReviewed" class="observation-manual-chip">人工校对</em></span><span v-if="!observationHasReferencePanel(item) && observationReferenceLine(item)">{{ observationReferenceLine(item) }}</span></div>
              </article>
            </div>
          </section>
            </aside>
            <section class="observation-source-panel">
              <header>
                <div><h4>来源报告页</h4><p>{{ selectedObservation?.evidence ? "已定位该指标的来源页" : selectedObservation ? "该指标来源页待确认" : "选择指标后定位相关原件" }}</p></div>
                <button v-if="observationSourcePage" class="plain-icon-button" type="button" title="打开原件" @click="openOriginalViewer(observationSourcePageIndex)"><Maximize2 :size="16" /></button>
              </header>
              <ObservationTimeEditor v-if="selectedObservation" :key="selectedObservation.id" :report-id="reportId" :observation="selectedObservation" :can-manage="canManageReport" :busy="hasRunningJobs" @updated="loadDetail(reportId,true);emit('updated')" />
              <div v-if="observationSourcePage" ref="observationSourceStage" class="observation-source-stage">
                <OriginalOrientation :image="observationOriginalImage" :page-key="observationSourcePage.id" :initial-rotation="savedViewRotation(observationSourcePage)">
                <div class="observation-source-image-wrapper">
                  <img
                    :src="viewerFullUrl(observationSourcePage)"
                    :alt="`第 ${observationSourcePage.pageNumber} 页原件`"
                    :style="originalImageAspectStyle(observationSourcePage)"
                    decoding="async"
                    @load="onObservationOriginalImageLoad(observationSourcePage.id, $event)"
                  />
                  <OcrTextOverlay
                    v-if="ocrDetailPage?.pageId === observationSourcePage.id && !ocrDetailPage.orientationChanged && loadedObservationOriginalPageId === observationSourcePage.id && observationEvidenceLineIds.length"
                    :image="observationOriginalImage"
                    :lines="ocrDetailPage.lines"
                    :coord-width="ocrDetailPage.coordWidth"
                    :coord-height="ocrDetailPage.coordHeight"
                    :highlight-line-ids="observationEvidenceLineIds"
                    :scroll-container="observationSourceStage"
                    :interactive="false"
                  />
                  <div v-if="selectedObservation?.evidence?.pageId === observationSourcePage.id && selectedObservation.evidence.region" class="observation-manual-region" :style="regionStyle(selectedObservation.evidence.region)" aria-label="人工框选来源区域"></div>
                  <div v-else-if="selectedObservation?.evidence?.pageId === observationSourcePage.id && selectedObservation.evidence.visualBox" class="observation-manual-region" :style="regionStyle(selectedObservation.evidence.visualBox)" style="border:2px dashed #bf750f;pointer-events:none" aria-label="视觉估计位置"></div>
                </div>
                </OriginalOrientation>
                <span>第 {{ observationSourcePage.pageNumber }} 页</span>
                <small v-if="selectedObservation && !selectedObservation.evidence" class="observation-source-hint">这条指标暂无可定位的原件证据</small>
                <small v-else-if="ocrDetailLoading" class="observation-source-hint">正在读取证据位置...</small>
                <small v-else-if="selectedObservation?.evidence?.visualBox">虚线框是视觉模型估计的位置，请核对原图</small>
                <small v-else-if="selectedObservation && !selectedObservation.evidence?.region && !observationEvidenceLineIds.length" class="observation-source-hint">已定位页面，但暂无可高亮的 OCR 行</small>
              </div>
              <p v-else class="preview-hint">暂无可用原件。</p>
              <div v-if="selectedObservation?.evidence?.sourceText && selectedObservation.evidence.pageId === observationSourcePage?.id" class="observation-source-quote">
                <strong>{{ selectedObservation.evidence.imageOnly ? "视觉模型转录 · 请对照原图" : "OCR 证据" }}</strong>
                <p>{{ selectedObservation.evidence.sourceText }}</p>
              </div>
              <div v-if="detail.pages.length > 1" class="observation-source-nav">
                <button type="button" title="上一页" :disabled="observationSourcePageIndex === 0" @click="observationSourcePageIndex -= 1"><ChevronLeft :size="16" /></button>
                <span>第 {{ observationSourcePage?.pageNumber || 0 }} 页 / 共 {{ detail.pages.length }} 页</span>
                <button type="button" title="下一页" :disabled="observationSourcePageIndex >= detail.pages.length - 1" @click="observationSourcePageIndex += 1"><ChevronRight :size="16" /></button>
              </div>
            </section>
            <div v-if="observationEditorOpen && editingObservationId && !reviewObservationId" class="observation-edit-shade" aria-hidden="true" @click="closeObservationEditor"></div>
            <Teleport :to="candidateEditorActive ? `#candidate-editor-${reportId}` : 'body'" :disabled="!isAddingObservation && !candidateEditorActive">
            <div class="observation-editor-host" :class="{ 'observation-add-backdrop': isAddingObservation || candidateEditorActive }" @click.self="isAddingObservation && closeObservationEditor()">
            <section @keydown="handleObservationAddKeydown" ref="observationEditorPanel" class="observation-edit-panel" :class="{ 'is-open': observationEditorOpen, 'observation-add-modal': isAddingObservation || candidateEditorActive }" :role="isAddingObservation && !candidateEditorActive ? 'dialog' : undefined" :aria-modal="isAddingObservation && !candidateEditorActive ? true : undefined" :aria-label="isAddingObservation ? '补充指标' : undefined">
              <span class="sheet-grabber observation-edit-grabber" aria-hidden="true"></span>
              <header>
                <div><h4>{{ editingObservationId ? "编辑指标" : "补充指标" }}</h4><p v-if="!isAddingObservation">{{ editingObservationId ? "已提取内容已自动带入" : "填写后加入当前报告" }}</p></div>
                <label v-if="isAddingObservation" class="observation-add-type"><span>补充类型</span><FormSelect model-value="ordinary" :options="[{value:'ordinary',label:'普通指标'},{value:'bone_density',label:'骨密度（按部位）',disabled:hasRunningJobs}]" :disabled="savingObservation" aria-label="补充指标类型" @change="chooseObservationAddType" /></label>
                <button v-if="observationEditorOpen" class="plain-icon-button" type="button" title="取消编辑" @click="closeObservationEditor"><X :size="16" /></button>
              </header>
              <div v-if="!observationEditorOpen" class="observation-edit-empty">
                <Pencil :size="22" />
                <p>从中间选择指标开始校对</p>
              </div>
              <form v-else class="settings-form observation-editor-form" @submit.prevent="saveObservation">
                <div v-if="isAddingObservation || candidateEditorActive" class="observation-add-source">
                  <SourceRegionPicker v-if="observationFormPage" class="observation-field-wide" :key="observationFormPage.id" v-model="observationForm.sourceRegion" :src="viewerFullUrl(observationFormPage)" :page-key="observationFormPage.id" :display-rotation="savedViewRotation(observationFormPage)" :coordinate-rotation="observationFormPage.mimeType==='application/pdf' ? observationFormPage.rotation : 0" @update:model-value="observationSourceTouched=true" />
                  <div v-else class="observation-source-placeholder">选择来源报告页后可框选原文位置，也可以先填写指标。</div>
                </div>
                <div class="observation-editor-fields">
                <div class="form-grid observation-core-fields">
                  <label v-if="isAddingObservation" class="observation-field-wide"><span>来源报告页（可选）</span><FormSelect v-model="observationForm.sourcePageId" :options="[{value:'',label:'来源页待确认'},...detail.pages.map(page=>({value:page.id,label:`第 ${page.pageNumber} 页`}))]" aria-label="补充指标来源页" /></label>

                  <template v-if="showCardiacFields"><label><span>检查部位</span><FormSelect v-model="observationForm.measurementSite" :options="[{value:'',label:'未注明'},...cardiacSites.map(([value,label])=>({value,label}))]" aria-label="心脏测量部位" /></label><label><span>检查方式</span><FormSelect v-model="observationForm.examinationModality" :options="[{value:'',label:'未注明'},...cardiacModalities.map(value=>({value,label:value}))]" aria-label="检查方式" /></label><label class="observation-field-wide"><span>测量方法（按原文填写）</span><input v-model="observationForm.method" aria-label="测量方法" placeholder="未注明时留空" /></label></template>
                  <template v-if="showBoneSiteFields"><label><span>检查部位</span><FormSelect v-model="observationForm.measurementSite" :options="boneSites.map(([value,label])=>({value,label}))" aria-label="检查部位" /></label><label><span>左右侧</span><FormSelect v-model="observationForm.measurementLaterality" :options="[{value:'unspecified',label:'未注明'},{value:'left',label:'左侧'},{value:'right',label:'右侧'}]" aria-label="左右侧" /></label></template>
                  <label class="observation-field-wide"><span>指标名称</span><input v-model="observationForm.itemName" required /></label>
                  <label class="observation-field-wide"><span>结果原文</span><input v-model="observationForm.resultText" /></label>
                  <label><span>数值结果</span><input v-model.number="observationForm.numericValue" type="number" step="any" /></label>
                  <label><span>单位</span><input v-model="observationForm.unit" /></label>
                </div>
                <details :key="`standard-${editingObservationId}`" class="observation-editor-section">
                  <summary>标准指标 <span>{{ observationForm.canonicalKey ? '已选择 · 可修改' : '可选 · 未指定' }}</span></summary>
                  <div class="observation-catalog-picker">
                  <small>未指定时会自动匹配；未匹配到标准指标仍可保存，符合条件的结果可用于机构内趋势。</small>
                  <div class="observation-catalog-search">
                    <input
                      v-model="observationCatalogQuery"
                      type="search"
                      aria-label="搜索本地标准指标"
                      placeholder="输入指标名称或编码"
                      @keyup.enter.prevent="searchObservationCatalog"
                    />
                    <button
                      class="soft-action-button"
                      type="button"
                      :disabled="observationCatalogLoading"
                      @click="searchObservationCatalog"
                    >
                      <LoaderCircle v-if="observationCatalogLoading" class="spin-icon" :size="15" />
                      <Search v-else :size="15" />查询
                    </button>
                  </div>
                  <FormSelect
                    v-model="observationForm.canonicalKey"
                    :options="observationCatalogSelectOptions"
                    :hint="!observationCatalogOptions.length ? '暂无可选标准指标。可尝试其他名称查询，或保留“不指定标准指标”后保存核对。' : undefined"
                    aria-label="选择本地标准指标"
                  />
                  </div>
                </details>
                <details :key="`extra-${editingObservationId}`" class="observation-editor-section">
                  <summary>更多信息 <span>参考范围、代码等</span></summary>
                  <div class="form-grid observation-extra-fields">
                  <label><span>指标代码</span><input v-model="observationForm.itemCode" /></label>
                  <label><span>分组/章节</span><input v-model="observationForm.sectionName" /></label>
                  <label><span>参考下限</span><input v-model.number="observationForm.referenceLow" type="number" step="any" @input="referenceBoundsEdited.low=true" /></label>
                  <label><span>参考上限</span><input v-model.number="observationForm.referenceHigh" type="number" step="any" @input="referenceBoundsEdited.high=true" /></label>
                  <label><span>异常标记</span><FormSelect v-model="observationForm.abnormalFlag" :options="observationFlagOptions" aria-label="异常标记" /></label>
                  <label><span>参考范围原文</span><input v-model="observationForm.referenceText" @input="referenceTextChanged" /></label>
                  <p v-if="parseReferenceAgeConditions(observationForm.referenceText).length" class="preview-hint">原文年龄条件：{{ parseReferenceAgeConditions(observationForm.referenceText).map(condition => condition.sourceText).join("；") }}。请对照下方分组预览核对。</p>
                  <ReferenceRuleSummary :rules="parseReferenceRules({text:observationForm.referenceText,unit:observationForm.unit,verified:false})" preview />
                  </div>
                  <p v-if="autoReferenceBounds.low!==null && !referenceBoundsEdited.low || autoReferenceBounds.high!==null && !referenceBoundsEdited.high" class="preview-hint">已按参考原文补填，请核对后保存。此处预览尚未写入报告。</p>
                </details>
                <p v-if="observationEditorError" class="inline-panel-error">{{ observationEditorError }}</p>
                </div>
                <div class="form-actions record-form-actions">
                  <button class="soft-action-button" type="button" @click="closeObservationEditor">取消</button>
                  <button class="primary-button" type="submit" :disabled="savingObservation">
                    <LoaderCircle v-if="savingObservation" class="spin-icon" :size="16" />{{candidateEditorActive ? "保存" : "保存并重新判断"}}
                  </button>
                </div>
              </form>
            </section>
            </div>
            </Teleport>
          </div>
        </div>
        </template>
      </section>
    </div>
  </Teleport>

  <Teleport to="body">
    <div v-if="editOpen" class="modal-backdrop report-edit-backdrop" @click.self="closeEditReport">
      <section class="modal-panel edit-workspace" role="dialog" aria-modal="true" aria-label="校对报告字段">
        <header class="edit-workspace-header">
          <div class="edit-workspace-title">
            <Pencil :size="20" />
            <div><h3>校对报告字段</h3><p>对照原件与 OCR 文本逐项核对</p></div>
          </div>
          <button class="plain-icon-button" type="button" title="关闭" @click="closeEditReport"><X :size="18" /></button>
        </header>
        <div class="edit-workspace-body">
          <section class="edit-col edit-col-originals">
            <div class="section-title-row">
              <div><h4>报告原件</h4><p>OCR 文字可叠加在原图上选择复制</p></div>
              <div class="edit-original-actions">
                <button v-if="currentOriginalPage" type="button" class="soft-action-button" :disabled="ocrDetailLoading || ocrDetailPage?.orientationChanged" :title="ocrDetailPage?.orientationChanged ? '这一页缺少可靠的 OCR 位置信息' : ''" @click="showOcrOverlay = !showOcrOverlay">
                  <Sparkles :size="14" />
                  <template v-if="showOcrOverlay">隐藏</template>
                  <template v-else>显示</template>
                  OCR
                </button>
                <button v-if="firstPdfPage" class="soft-action-button edit-original-pdf" type="button" @click="openPdfOriginalViewer(firstPdfPage)">
                  <FileText :size="16" />打开 PDF 原件
                </button>
              </div>
            </div>
            <div v-if="currentOriginalPage" class="edit-swiper">
              <button
                class="edit-swiper-nav edit-swiper-nav--prev"
                type="button" title="上一页" :disabled="editOriginalIndex === 0"
                @click="editOriginalIndex -= 1"
              ><ChevronLeft :size="20" /></button>
              <div
                class="edit-swiper-stage"
                @touchstart="onOriginalSwipeStart"
                @touchend="onOriginalSwipeEnd"
              >
                <Transition name="page-fade" mode="out-in">
                 <div
                    :key="currentOriginalPage.id"
                    class="edit-original-page"
                    role="button"
                    tabindex="0"
                    :title="`第 ${currentOriginalPage.pageNumber} 页，点击放大`"
                    @click="handleOriginalClick(editOriginalIndex)"
                    @keydown.enter="openOriginalViewer(editOriginalIndex)"
                    @keydown.space.prevent="openOriginalViewer(editOriginalIndex)"
                  >
                  <OriginalOrientation :image="editOriginalImage" :page-key="currentOriginalPage.id" :initial-rotation="savedViewRotation(currentOriginalPage)">
                    <div class="edit-original-image-wrapper">
                      <img
                        ref="editOriginalImage"
                        :src="viewerFullUrl(currentOriginalPage)"
                        :alt="`第 ${currentOriginalPage.pageNumber} 页`"
                        :style="originalImageAspectStyle(currentOriginalPage)"
                        decoding="async"
                        @load="onOriginalImageLoad(currentOriginalPage.id)"
                      />
                      <OcrTextOverlay v-if="showOcrOverlay && ocrDetailPage?.pageId === currentOriginalPage.id && !ocrDetailPage.orientationChanged && loadedOriginalImagePageId === currentOriginalPage.id" :image="editOriginalImage" :lines="ocrDetailPage.lines" :coord-width="ocrDetailPage.coordWidth" :coord-height="ocrDetailPage.coordHeight" />
                    </div>
                    </OriginalOrientation>
                    <small v-if="ocrDetailPage?.pageId === currentOriginalPage.id && ocrDetailPage.orientationChanged" class="preview-hint">这一页缺少可靠的 OCR 位置信息，标记暂不可用；原识别文字保留。</small>
                    <span>第 {{ currentOriginalPage.pageNumber }} 页</span>
                  </div>
                </Transition>
              </div>
              <button
                class="edit-swiper-nav edit-swiper-nav--next"
                type="button" title="下一页" :disabled="editOriginalIndex >= (detail?.pages.length || 1) - 1"
                @click="editOriginalIndex += 1"
              ><ChevronRight :size="20" /></button>
            </div>
            <div v-if="(detail?.pages.length || 0) > 1" class="edit-swiper-indicator">
              <span>第 {{ currentOriginalPage?.pageNumber }} 页 / 共 {{ detail?.pages.length }} 页</span>
              <div class="edit-swiper-dots">
                <button
                  v-for="(page, index) in detail?.pages || []"
                  :key="page.id"
                  type="button"
                  :class="{ active: index === editOriginalIndex }"
                  :aria-label="`第 ${page.pageNumber} 页`"
                  @click="editOriginalIndex = index"
                ></button>
              </div>
            </div>
          </section>
          <section class="edit-col edit-col-ocr">
            <h4>OCR 识别文本</h4>
            <div v-if="ocrLoading" class="mini-loading"><LoaderCircle class="spin-icon" :size="16" />正在读取 OCR 文本</div>
            <p v-else-if="ocrError" class="inline-panel-error">{{ ocrError }}</p>
            <template v-else-if="ocrPages.length">
              <article v-for="page in ocrPages" :key="page.pageId" :id="`edit-ocr-page-${page.pageNumber}`" class="ocr-page-text">
                <header>
                  <strong>第 {{ page.pageNumber }} 页</strong>
                  <span>{{ page.engine || "未识别" }} · {{ page.lineCount }} 行</span>
                </header>
                <pre v-if="page.text">{{ page.text }}</pre>
                <p v-else class="preview-hint">这一页还没有 OCR 文本。</p>
              </article>
            </template>
            <p v-else class="preview-hint">暂无 OCR 文本。</p>
          </section>
          <section class="edit-col edit-col-form">
            <form class="settings-form report-edit-form" @submit.prevent="saveReportFields">
              <div class="form-grid">
                <label><span>标题<em v-if="isManualField('title')" class="manual-field-chip">人工校对</em></span><input v-model="editForm.title" /></label>
                <label><span>报告类型<em v-if="isManualField('reportType')" class="manual-field-chip">人工校对</em></span><FormSelect v-model="editForm.reportType" :options="typeOptions.filter((option) => option.value !== 'all')" aria-label="报告类型" /></label>
                <label><span>报告生成时间<em v-if="isManualField('reportIssuedAt')" class="manual-field-chip">人工校对</em></span><DateTimePicker v-model="editForm.reportIssuedAt" show-time aria-label="报告生成时间" /></label>
                <label><span>检查时间<em v-if="isManualField('examinedAt')" class="manual-field-chip">人工校对</em></span><DateTimePicker v-model="editForm.examinedAt" show-time aria-label="检查时间" /></label>
                <label v-if="detail?.pages.length===1 && editForm.examinedAt && detail.observations.some(o=>o.examinationTimeStatus==='pending')">
                  <input type="checkbox" v-model="editForm.inheritExaminedAt" />确认本页同次检查，将此时间用于无日期且无冲突的待核对指标
                </label>
                <label><span>医院<em v-if="isManualField('hospitalName')" class="manual-field-chip">人工校对</em></span><input v-model="editForm.hospitalName" /></label>
                <label><span>院区/分院<em v-if="isManualField('hospitalBranch')" class="manual-field-chip">人工校对</em></span><input v-model="editForm.hospitalBranch" /></label>
                <label><span>城市<em v-if="isManualField('city')" class="manual-field-chip">人工校对</em></span><input v-model="editForm.city" /></label>
                <label><span>就诊科室<em v-if="isManualField('departmentName')" class="manual-field-chip">人工校对</em></span><input v-model="editForm.departmentName" /></label>
                <label><span>开单科室<em v-if="isManualField('orderingDepartment')" class="manual-field-chip">人工校对</em></span><input v-model="editForm.orderingDepartment" /></label>
                <label><span>执行科室<em v-if="isManualField('performingDepartment')" class="manual-field-chip">人工校对</em></span><input v-model="editForm.performingDepartment" /></label>
                <label><span>报告科室<em v-if="isManualField('reportingDepartment')" class="manual-field-chip">人工校对</em></span><input v-model="editForm.reportingDepartment" /></label>
                <label v-if="editForm.reportType !== 'prescription'"><span>检查部位<em v-if="isManualField('bodyParts')" class="manual-field-chip">人工校对</em></span><input v-model="editForm.bodyPart" /></label>
              </div>
              <label><span>临床诊断<em v-if="isManualField('clinicalDiagnosis')" class="manual-field-chip">人工校对</em></span><textarea v-model="editForm.clinicalDiagnosis" rows="2"></textarea></label>
              <label><span>检查目的<em v-if="isManualField('purpose')" class="manual-field-chip">人工校对</em></span><textarea v-model="editForm.purpose" rows="2"></textarea></label>
              <label><span>检查所见<em v-if="isManualField('findings')" class="manual-field-chip">人工校对</em></span><textarea v-model="editForm.findings" rows="4"></textarea></label>
              <label><span>结论<em v-if="isManualField('impression')" class="manual-field-chip">人工校对</em></span><textarea v-model="editForm.impression" rows="3"></textarea></label>
              <label><span>原报告概述<em v-if="isManualField('summary')" class="manual-field-chip">人工校对</em></span><textarea v-model="editForm.summary" rows="3"></textarea></label>
              <label><span>医生建议<em v-if="isManualField('recommendation')" class="manual-field-chip">人工校对</em></span><textarea v-model="editForm.recommendation" rows="3"></textarea></label>
              <p v-if="detailError" class="inline-panel-error">{{ detailError }}</p>
              <div class="form-actions record-form-actions">
                <button type="button" @click="closeEditReport">取消</button>
                <button class="primary-button" type="submit" :disabled="savingReport">
                  <LoaderCircle v-if="savingReport" class="spin-icon" :size="16" />
                  保存校对
                </button>
              </div>
            </form>
          </section>
        </div>
      </section>
    </div>
  </Teleport>

  <Teleport to="body">
    <div v-if="ocrSheetOpen" class="sheet-backdrop ocr-text-sheet-backdrop" @click.self="closeOcrText">
      <section class="sheet-panel ocr-text-sheet" :class="{ 'is-reviewing': diagnosticReviewItem, 'is-comparing': ocrComparePageNumber !== null }">
        <span class="sheet-grabber"></span>
        <header class="sheet-header">
          <div>
            <h3>{{ diagnosticReviewItem ? "OCR 原文核对" : "OCR 识别文本" }}</h3>
            <p>{{ source?.title }} · 敏感号码已过滤</p>
          </div>
          <button class="plain-icon-button" type="button" title="关闭" @click="closeOcrText"><X :size="18" /></button>
        </header>
        <div class="ocr-text-body">
          <section v-if="diagnosticReviewItem" class="ocr-review-context" :class="`is-${diagnosticReviewItem.issueType}`">
            <header>
              <span>{{ reviewIssueLabel(diagnosticReviewItem.issueType) }}</span>
              <strong>{{ diagnosticReviewItem.title }}</strong>
            </header>
            <p>{{ diagnosticReviewItem.description }}</p>
            <dl>
              <div><dt>提取结果</dt><dd>{{ diagnosticReviewItem.resultSummary }}</dd></div>
              <div><dt>核对原因</dt><dd>{{ diagnosticReviewItem.reason }}</dd></div>
            </dl>
            <div class="ocr-review-actions">
              <p>
                {{ diagnosticRepairDescription(diagnosticReviewItem) }}新结果成功前继续显示当前结果，失败不会覆盖旧结果，人工校对字段也不会被覆盖。
              </p>
              <button v-if="canManageReport"
                class="soft-action-button"
                type="button"
                :disabled="diagnosticRepairMode(diagnosticReviewItem) === 'ocr_ai'
                  ? reprocessingReport || triggeringAi || jobsLoading || hasRunningJobs
                  : reprocessingReport || aiTriggerState.disabled"
                @click="repairDiagnosticIssue(diagnosticReviewItem)"
              >
                <LoaderCircle
                  v-if="diagnosticRepairMode(diagnosticReviewItem) === 'ocr_ai'
                    ? reprocessingReport
                    : aiTriggerState.loading"
                  class="spin-icon"
                  :size="16"
                />
                <RefreshCw v-else-if="diagnosticRepairMode(diagnosticReviewItem) === 'ocr_ai'" :size="16" />
                <Sparkles v-else :size="16" />
                {{ diagnosticRepairMode(diagnosticReviewItem) === 'ocr_ai' && reprocessingReport
                  ? "提交中"
                  : diagnosticRepairMode(diagnosticReviewItem) === 'ai' && aiTriggerState.loading
                    ? aiTriggerState.label
                    : diagnosticRepairLabel(diagnosticReviewItem) }}
              </button>
            </div>
          </section>
          <div v-if="ocrLoading" class="mini-loading"><LoaderCircle class="spin-icon" :size="16" />正在读取 OCR 文本</div>
          <p v-else-if="ocrError" class="inline-panel-error">{{ ocrError }}</p>
          <template v-else-if="ocrPages.length">
            <article
              v-for="page in ocrPages"
              :id="`ocr-review-page-${page.pageNumber}`"
              :key="page.pageId"
              class="ocr-page-text"
              :class="{ 'is-review-target': diagnosticReviewItem?.pages.includes(page.pageNumber) }"
            >
              <header>
                <div>
                  <strong>第 {{ page.pageNumber }} 页</strong>
                  <span>
                    {{ page.engine || "未识别" }}<template v-if="page.elapsedMs"> · {{ formatMs(page.elapsedMs) }}</template> · {{ page.lineCount }} 行
                    <template v-if="page.qualityLevel"> · 质量{{ page.qualityLevel === "good" ? "良好" : page.qualityLevel === "weak" ? "偏弱" : "较差" }} {{ page.qualityScore ?? "—" }}</template>
                  </span>
                </div>
                <button class="soft-action-button ocr-page-compare-button" type="button" @click="toggleOcrPageCompare(page.pageNumber)">
                  {{ ocrComparePageNumber === page.pageNumber ? "收起对照" : "原件对照" }}
                </button>
              </header>
              <p v-if="page.qualityLevel && page.qualityLevel !== 'good'" class="preview-hint">{{ page.qualityReason || "OCR 文本质量不足，AI 整理可能不完整，可尝试重新 OCR 或启用视觉模型兜底。" }}</p>
              <div v-if="ocrComparePageNumber === page.pageNumber" class="ocr-page-compare">
                <div class="ocr-page-compare__original">
                  <OriginalOrientation v-if="reviewOriginalUrl(page.pageNumber)" :image="ocrCompareImage" :page-key="page.pageId" :initial-rotation="savedViewRotation(reportPageByNumber(page.pageNumber))">
                  <div class="ocr-page-compare__image">
                    <img :ref="setOcrCompareImage" :src="reviewOriginalUrl(page.pageNumber)" :alt="`第 ${page.pageNumber} 页原件`" decoding="async" @load="onOcrCompareImageLoad(page.pageId)" />
                    <OcrTextOverlay
                      v-if="ocrDetailPage?.pageId === page.pageId && !ocrDetailPage.orientationChanged && loadedOcrCompareImagePageId === page.pageId"
                      :image="ocrCompareImage"
                      :lines="ocrDetailPage.lines"
                      :coord-width="ocrDetailPage.coordWidth"
                      :coord-height="ocrDetailPage.coordHeight"
                      :highlight-line-ids="diagnosticSourceLineIds"
                    />
                  </div>
                  </OriginalOrientation>
                  <p v-else class="preview-hint">未找到这一页的原件预览。</p>
                </div>
                <div class="ocr-page-compare__text">
                  <div v-if="ocrDetailLoading" class="mini-loading"><LoaderCircle class="spin-icon" :size="16" />正在读取页级 OCR</div>
                  <p v-else-if="ocrDetailError" class="inline-panel-error">{{ ocrDetailError }}</p>
                  <ol v-else-if="ocrDetailPage?.pageId === page.pageId && ocrDetailPage.lines.length" class="ocr-page-lines">
                    <li
                      v-for="line in ocrDetailPage.lines"
                      :key="line.id"
                      class="ocr-page-line"
                      :class="{ 'is-review-source': isDiagnosticSourceLine(line.id) }"
                    >
                      <span v-if="isDiagnosticSourceLine(line.id)">候选原文</span>
                      <p>{{ line.text }}</p>
                    </li>
                  </ol>
                  <p v-else class="preview-hint">这一页没有可展示的 OCR 行。</p>
                </div>
              </div>
              <template v-else>
                <pre v-if="page.text">{{ page.text }}</pre>
                <p v-else class="preview-hint">这一页还没有 OCR 文本，可能仍在处理或识别失败。</p>
              </template>
            </article>
          </template>
          <p v-else class="preview-hint">暂无 OCR 文本。</p>
        </div>
      </section>
    </div>
  </Teleport>

  <ImageViewer v-if="viewerOpen" :pages="viewerImagePages" :start-index="viewerIndex" @close="viewerOpen = false" />

  <Teleport to="body">
    <div v-if="pdfViewerOpen && pdfViewerPage" class="original-viewer pdf-document-viewer" role="dialog" aria-modal="true" @click.self="closePdfOriginalViewer">
      <header class="original-viewer-header">
        <div>
          <strong>PDF 原件</strong>
          <span>已打开到第 {{ pdfViewerPage.pageNumber }} 页</span>
        </div>
        <div class="original-viewer-actions">
          <button type="button" title="下载 PDF" @click="downloadPdfOriginal"><Download :size="18" /></button>
          <button type="button" title="关闭" @click="closePdfOriginalViewer"><X :size="20" /></button>
        </div>
      </header>
      <main class="original-viewer-stage pdf-document-stage">
        <iframe :src="pdfViewerSrc" title="PDF 原件"></iframe>
      </main>
      <footer class="original-viewer-footer">
        <span>这是完整 PDF 原件，文件较大时加载会比当前页图片慢。</span>
      </footer>
    </div>
  </Teleport>

  <Teleport to="body">
    <div v-if="eventSheetOpen && eventJob" class="sheet-backdrop job-event-sheet-backdrop" @click.self="closeJobEvents">
      <section class="sheet-panel job-event-sheet">
        <span class="sheet-grabber"></span>
        <header class="sheet-header">
          <div>
            <h3>{{ jobLabel(eventJob.jobType) }}详细日志</h3>
            <p>
              {{ eventJob.pageNumber ? `第 ${eventJob.pageNumber} 页` : "整份报告" }}{{ eventJob.originalName ? ` · ${eventJob.originalName}` : "" }}
              <template v-if="eventPolling"> · 实时更新中</template>
            </p>
          </div>
          <button class="plain-icon-button" type="button" title="关闭" @click="closeJobEvents"><X :size="18" /></button>
        </header>
        <div class="job-event-body">
          <div v-if="eventLoading" class="mini-loading"><LoaderCircle class="spin-icon" :size="16" />正在读取详细日志</div>
          <p v-if="eventError" class="inline-panel-error">{{ eventError }}</p>
          <section
            v-if="!eventLoading && processingDiagnostics"
            class="processing-diagnostics"
            :class="`is-${processingDiagnostics.outcome}`"
          >
            <header class="processing-diagnostics__header">
              <span class="processing-diagnostics__icon">
                <CheckCircle2 v-if="processingDiagnostics.outcome === 'success'" :size="19" />
                <LoaderCircle v-else-if="processingDiagnostics.outcome === 'running'" class="spin-icon" :size="19" />
                <CircleAlert v-else :size="19" />
              </span>
              <div>
                <strong>本次处理摘要</strong>
                <span>{{ processingDiagnostics.headline }}</span>
              </div>
              <small>{{ diagnosticStageLabel(processingDiagnostics.stage) }}</small>
            </header>
            <div class="processing-diagnostics__metrics">
              <div v-for="metric in diagnosticMetrics" :key="metric.label">
                <span>{{ metric.label }}</span>
                <strong>{{ metric.value }}</strong>
              </div>
            </div>
            <p v-if="processingDiagnostics.supplement.reason" class="processing-diagnostics__supplement">
              {{ processingDiagnostics.supplement.reason }}
            </p>
            <ul v-if="processingDiagnostics.reasons.length" class="processing-diagnostics__reasons">
              <li v-for="reason in processingDiagnostics.reasons" :key="reason.code" :class="`is-${reason.severity}`">
                <span>{{ processingCodeLabel(reason.code) }}</span>
                <p>{{ reason.message }}<template v-if="reason.pages.length"> · {{ formatPageNumbers(reason.pages) }}</template></p>
              </li>
            </ul>
            <div v-if="processingDiagnostics.reviewItems.length" class="processing-review-list">
              <article v-for="item in processingDiagnostics.reviewItems" :key="item.id" class="processing-review-item" :class="`is-${item.issueType}`">
                <div class="processing-review-item__type">{{ reviewIssueLabel(item.issueType) }}</div>
                <div class="processing-review-item__content">
                  <strong>{{ item.title }}</strong>
                  <p>{{ item.resultSummary }}</p>
                  <small>{{ item.reason }}</small>
                </div>
                <button v-if="item.pages.length" class="soft-action-button" type="button" @click="openDiagnosticReview(item)">
                  核对第 {{ item.pages[0] }} 页
                </button>
              </article>
            </div>
          </section>
          <div v-if="!eventLoading && isAiEventLog && jobEventDetail" class="ai-job-plan">
            <section class="ai-job-plan-summary" :class="`is-${jobEventDetail.job.status}`">
              <div class="ai-job-plan-summary__main">
                <span class="ai-job-plan-summary__icon">
                  <CheckCircle2 v-if="jobEventDetail.job.status === 'completed'" :size="20" />
                  <CircleAlert v-else-if="jobEventDetail.job.status === 'failed'" :size="20" />
                  <LoaderCircle v-else-if="jobEventDetail.job.status === 'processing'" class="spin-icon" :size="20" />
                  <Clock3 v-else :size="20" />
                </span>
                <div>
                  <strong>AI 报告整理</strong>
                  <span v-if="orderedAiUnits.length">
                    已完成 {{ completedAiUnits }}/{{ orderedAiUnits.length }} 个解析单元
                    <template v-if="jobEventDetail.job.finishedAt"> · {{ formatDatabaseTime(jobEventDetail.job.finishedAt) }} 结束</template>
                  </span>
                  <span v-else-if="jobEventDetail.job.status === 'queued' || jobEventDetail.job.status === 'processing'">正在生成解析计划</span>
                  <span v-else>该历史任务未保存解析单元明细</span>
                </div>
                <span class="ai-job-status-label" :class="`is-${jobEventDetail.job.status}`">
                  {{ aiJobStatusLabel(jobEventDetail.job.status) }}
                </span>
              </div>
              <div v-if="orderedAiUnits.length" class="ai-job-plan-progress" aria-hidden="true">
                <span :style="{ width: `${aiUnitProgressPercent}%` }"></span>
              </div>
              <p v-if="jobEventDetail.job.errorMessage" class="ai-job-plan-error">
                <template v-if="jobEventDetail.job.errorCode">{{ processingCodeLabel(jobEventDetail.job.errorCode) }} · </template>{{ jobEventDetail.job.errorMessage }}
              </p>
            </section>

            <div v-if="orderedAiUnits.length" class="ai-unit-list">
              <article v-for="unit in orderedAiUnits" :key="unit.id" class="ai-unit-row" :class="`is-${unit.status}`">
                <div class="ai-unit-row__header">
                  <span class="ai-unit-status-icon">
                    <CheckCircle2 v-if="unit.status === 'completed'" :size="18" />
                    <CircleAlert v-else-if="unit.status === 'failed' || unit.status === 'warning'" :size="18" />
                    <LoaderCircle v-else-if="unit.status === 'processing'" class="spin-icon" :size="18" />
                    <Clock3 v-else :size="18" />
                  </span>
                  <div class="ai-unit-row__content">
                    <div class="ai-unit-row__title">
                      <strong>{{ unit.displayLabel }}</strong>
                      <span>{{ formatPageNumbers(unit.pageNumbers) }}</span>
                    </div>
                    <small v-if="aiUnitMeta(unit)">{{ aiUnitMeta(unit) }}</small>
                    <p v-if="unit.errorMessage">{{ unit.errorCode ? `${processingCodeLabel(unit.errorCode)} · ` : "" }}{{ unit.errorMessage }}</p>
                  </div>
                  <span class="ai-unit-status-label" :class="`is-${unit.status}`">{{ aiUnitStatusLabel(unit.status) }}</span>
                </div>
                <details v-if="unit.events.length" class="ai-unit-history" :open="unit.status === 'failed'">
                  <summary>执行记录 {{ unit.events.length }} 条</summary>
                  <div class="job-event-timeline job-event-timeline--compact">
                    <article v-for="event in unit.events" :key="event.id" class="job-event-item" :class="`job-event-item--${event.eventType}`">
                      <span class="job-event-dot"></span>
                      <div>
                        <time>{{ formatDatabaseTime(event.createdAt) }}</time>
                        <strong>{{ eventTitle(event) }}</strong>
                        <p v-if="event.message">{{ event.message }}</p>
                        <small v-if="eventDetail(event)">{{ eventDetail(event) }}</small>
                      </div>
                    </article>
                  </div>
                </details>
              </article>
            </div>
            <p v-else-if="jobEventDetail.job.status === 'queued' || jobEventDetail.job.status === 'processing'" class="ai-job-plan-waiting">
              任务启动后会按规划顺序显示解析单元。
            </p>

            <details v-if="jobEventDetail.generalEvents.length" class="ai-job-general-history" :open="generalEventsHaveVisionReview || undefined">
              <summary>任务记录 {{ jobEventDetail.generalEvents.length }} 条</summary>
              <div class="job-event-timeline job-event-timeline--compact">
                <article v-for="event in jobEventDetail.generalEvents" :key="event.id" class="job-event-item" :class="`job-event-item--${event.eventType}`">
                  <span class="job-event-dot"></span>
                  <div>
                    <time>{{ formatDatabaseTime(event.createdAt) }}</time>
                    <strong>{{ eventTitle(event) }}</strong>
                    <p v-if="event.message">{{ event.message }}</p>
                    <small v-if="eventDetail(event)">{{ eventDetail(event) }}</small>
                  </div>
                </article>
              </div>
            </details>
          </div>
          <div v-else-if="!eventLoading && !isAiEventLog && jobEvents.length" class="job-event-timeline">
            <article v-for="event in jobEvents" :key="event.id" class="job-event-item" :class="`job-event-item--${event.eventType}`">
              <span class="job-event-dot"></span>
              <div>
                <time>{{ formatDatabaseTime(event.createdAt) }}</time>
                <strong>{{ eventTitle(event) }}</strong>
                <p v-if="event.message">{{ event.message }}</p>
                <small v-if="eventDetail(event)">{{ eventDetail(event) }}</small>
              </div>
            </article>
          </div>
          <p v-else-if="!eventLoading && !eventError && !eventLogHasContent" class="preview-hint">这条任务还没有详细事件记录，处理中会自动更新。</p>
        </div>
      </section>
    </div>
  </Teleport>
  <HealthProcessEditorDialog v-if="typeCorrectionOpen&&canManageReport" title="修改资料类型" close-label="关闭类型修改" :busy="typeCorrectionBusy" :return-focus="typeCorrectionOpener" @close="closeTypeCorrection">
    <form class="report-type-form" @submit.prevent="saveTypeCorrection"><div><p>请选择原件对应的资料类型，不会改变已有用药或接种记录。</p><FormSelect v-model="correctedType" :options="typeOptions.filter(option=>option.value!=='all')" aria-label="资料类型" :disabled="typeCorrectionBusy"/><p v-if="typeCorrectionError" role="alert" class="inline-panel-error">{{typeCorrectionError}}</p></div><footer class="form-actions record-form-actions"><button type="button" :disabled="typeCorrectionBusy" @click="closeTypeCorrection">取消</button><button type="submit" class="primary-button" :disabled="typeCorrectionBusy">{{typeCorrectionBusy?'正在保存…':'保存类型'}}</button></footer></form>
  </HealthProcessEditorDialog>
</template>

<style scoped>
.observation-manual-region { position:absolute; border:2px solid #d68a24; background:#e9a43a25; box-sizing:border-box; pointer-events:none; }
.observation-order-control { display: flex; gap: 4px; padding: 4px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); }
.observation-order-control button { flex: 1; min-height: 36px; padding: 6px 12px; border: 0; border-radius: 8px; background: transparent; color: var(--muted); font: inherit; font-size: 14px; white-space: nowrap; cursor: pointer; }
.observation-order-control button[aria-pressed="true"] { background: var(--brand-soft); color: var(--brand); font-weight: 600; }
.observation-source-order-status { font-size: 12px; color: var(--muted); }
</style>

<style scoped>
.observation-review-toolbar,.observation-order-toolbar { display:flex;align-items:center;gap:8px;flex-wrap:wrap; }
.observation-review-toolbar { position:sticky;top:0;z-index:2;padding:8px;background:var(--surface);border:1px solid var(--line);border-radius:10px; }
.observation-review-toolbar button,.observation-order-toolbar button,.observation-tier-section > header button { padding:6px 10px;border:1px solid var(--line);border-radius:8px;background:var(--surface);font-size:12px;cursor:pointer; }
.observation-review-select { display:flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);margin-bottom:8px; }
.observation-review-select input { width:16px;height:16px;accent-color:var(--brand); }
.observation-move-controls { display:flex;gap:8px;margin-bottom:8px; }
.observation-move-controls button { display:grid;place-items:center;min-width:32px;min-height:32px;border:1px solid var(--line);border-radius:8px;background:var(--surface);cursor:pointer; }
.observation-order-label { margin-left:6px;font-size:12px;font-weight:400;color:var(--muted); }
.observation-tier-section > header { flex-wrap:wrap;gap:6px; }
.observation-tier-section > .observation-source-section-header { display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px; }
.observation-source-heading { min-width:0;display:flex;align-items:baseline;gap:6px;white-space:nowrap; }
.observation-source-heading > strong,.observation-source-heading > span { flex-shrink:0; }
.observation-source-heading > .observation-order-label { min-width:0;margin-left:0;overflow:hidden;text-overflow:ellipsis; }
.observation-source-section-header > button { white-space:nowrap; }
.observation-editor-host { display: contents; }
.observation-editor-host.observation-add-backdrop { position: fixed; inset: 0; z-index: 131; display: flex; align-items: center; justify-content: center; padding: 16px; background: var(--overlay); }
.observation-edit-panel.observation-add-modal { grid-area: auto; position: relative; inset: auto; z-index: auto; width: min(1600px, 100%); height: calc(100vh - 32px); height: calc(100dvh - 32px); max-height: none; display: flex; padding: 16px; border: 1px solid var(--line); border-radius: 18px; background: var(--surface); box-shadow: var(--shadow-l); animation: none; }
.observation-add-modal > .observation-edit-grabber { display: none; }
.observation-add-modal > header { flex-shrink: 0; min-height: 32px; align-items: center; margin-bottom: 8px; }
.observation-add-modal > header h4 { margin: 0; }
.observation-add-type { display: flex; align-items: center; gap: 8px; margin-left: auto; min-width: 0; font-size: 14px; }
.observation-add-type > span { color: var(--muted); white-space: nowrap; }
.observation-add-type :deep(.form-select) { min-width: 140px; }
.observation-add-modal .observation-editor-form { flex: 1; min-height: 0; max-height: none; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr) 320px; grid-template-rows: minmax(0, 1fr) auto; gap: 14px 24px; overflow: hidden; }
.observation-add-modal .observation-editor-fields { grid-column: 2; grid-row: 1; display: grid; padding-right: 12px; padding-bottom: 0; scrollbar-gutter: stable; }
.observation-add-modal .observation-editor-form > .form-actions { grid-column: 2; grid-row: 2; margin: 0; }
.observation-add-modal .observation-core-fields { display: contents; }
.observation-add-source { grid-column: 1; grid-row: 1 / -1; min-width: 0; min-height: 0; }
.observation-add-source > .source-region-picker { height: 100%; display: flex; flex-direction: column; min-height: 0; }
.observation-add-source :deep(.source-region-tools) { flex-shrink: 0; }
.observation-add-source :deep(.source-region-scroll) { flex: 1; min-height: 0; height: auto; max-height: none; }
.observation-source-placeholder { grid-column: 1; grid-row: 1 / span 9; align-self: start; min-width: 0; }
.observation-add-modal :deep(.source-region-scroll) { height: calc(100vh - 148px); height: calc(100dvh - 148px); max-height: calc(100vh - 148px); max-height: calc(100dvh - 148px); }
.observation-source-placeholder { display: grid; place-items: center; min-height: 300px; padding: 24px; border: 1px dashed var(--line); border-radius: 12px; color: var(--muted); text-align: center; }
@media (max-width: 760px) {
  .observation-add-type > span { display: none; }
  .observation-editor-host.observation-add-backdrop { padding: 8px; }
  .observation-edit-panel.observation-add-modal { width: 100%; height: calc(100vh - 16px); height: calc(100dvh - 16px); padding: 16px; border-radius: 14px; }
  .observation-add-modal .observation-editor-form { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(160px, 1fr) minmax(120px, 1fr) auto; }
  .observation-add-source { grid-column: 1; grid-row: 1; }
  .observation-add-modal .observation-editor-fields { grid-column: 1; grid-row: 2; }
  .observation-add-modal .observation-editor-form > .form-actions { grid-column: 1; grid-row: 3; }

}
</style>

<style scoped>
.formula-review-notice{padding:10px 12px;border:1px solid var(--line-strong);border-radius:10px;background:var(--surface-soft);font-size:12px;line-height:1.6;color:var(--muted)}
.report-type-hint,.clinical-confirm-hint{margin:8px 0;font-size:12px;line-height:19px;color:var(--muted)}.report-type-form{display:flex;flex-direction:column;min-height:0}.report-type-form>div{padding:12px 14px;display:grid;gap:10px;overflow:auto}.report-type-form p{margin:0;font-size:12px;line-height:19px;color:var(--muted)}.report-type-form footer{margin:0;padding:8px 14px;border-top:1px solid var(--line)}
@media (max-width:760px), (pointer:coarse) {
  .report-action-row { gap:12px 6px; align-items:center; }
  .report-action-row > button { position:relative; height:auto; min-height:32px; padding:5px 8px; gap:5px; font-size:12px; line-height:20px; }
  .report-action-row > button::after { content:''; position:absolute; inset:-6px 0; }
  .report-action-row > button > svg { width:15px; height:15px; flex-shrink:0; }
}
</style>

<style scoped>
.modal-panel.observation-all-modal > header .observation-all-actions > .observation-create-view-button,
.observation-review-toolbar .observation-create-view-button {
  background: var(--brand);
  color: #fff;
  border-color: var(--brand);
}
</style>
