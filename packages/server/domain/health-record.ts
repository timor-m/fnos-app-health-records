import type { ReferenceRule, RuleContext, RuleSelection } from "../../shared/reference-rules";
import type { ReferenceAgeCondition } from "../../shared/reference-age-conditions";
export type ReportStatus =
  | "uploading"
  | "queued"
  | "processing"
  | "needs_review"
  | "ready"
  | "failed"
  | "trashed";

export type ReportType =
  | "checkup"
  | "laboratory"
  | "ultrasound"
  | "imaging"
  | "functional"
  | "pathology"
  | "outpatient"
  | "inpatient"
  | "prescription"
  | "billing"
  | "vaccination"
  | "other";

export type MemberPermission = "viewer" | "manager";

export type EvidenceRef = {
  pageId: string;
  lineIds: string[];
  sourceText: string;
  confidence: number | null;
  region?: [number,number,number,number];
  readingRegion?: [number,number,number,number];
};

export type Observation = {
  manualExcluded?:boolean;
  method?: string | null;
  examinationModality?: string | null;
  measurementSite?: string | null;
  measurementLaterality?: string | null;
  examinationId?: string | null;
  examinationTime?: string | null;
  examinationTimeKind?: string | null;
  examinationTimeStatus?: string | null;
  id: string;
  reportId: string;
  sectionName: string | null;
  itemCode: string | null;
  itemName: string;
  normalizedName: string | null;
  resultText: string;
  numericValue: number | null;
  unit: string | null;
  referenceLow: number | null;
  referenceHigh: number | null;
  referenceText: string | null;
  referenceRules?: {
    rules: ReferenceRule[]; context: RuleContext; selection: RuleSelection;
    computed: 'normal'|'high'|'low'|'abnormal'|'unresolved';
    reviewStatus: 'confirmed'|'stale'|'unconfirmed';
    calculationReason?:string|null;
    reviewText?:string|null;
    history?:Array<{action:'confirm'|'revoke';at:string;by:string;ruleText:string|null}>;
    confirmedBy: string|null; confirmedAt: string|null; revision: string|null; fingerprint: string;
  };
  referenceAgeConditions?: ReferenceAgeCondition[];
  referenceSuggestion?: {low:number|null;high:number|null}|null;
  abnormalFlag: "high" | "low" | "abnormal" | "normal" | null;
  reportedAbnormalFlag: "high" | "low" | "abnormal" | "normal" | null;
  displayAbnormalFlag: "high" | "low" | "abnormal" | "normal" | null;
  abnormalSource: "stored" | "result_marker" | "marker_column" | "evidence_marker" | "qualitative_result" | "reference_range" | "none";
  abnormalStatus: "reported" | "computed" | "conflict" | "unresolved";
  abnormalConflict: boolean;
  abnormalReason: string | null;
  evidence: EvidenceRef | null;
  canonicalName: string | null;
  canonicalKey: string | null;
  canonicalValue: number | null;
  canonicalUnit: string | null;
  canonicalExplanation: string | null;
  normalizationQuality: "high" | "medium" | "low" | "excluded" | null;
  normalizationConfidence: number | null;
  normalizationReason: string | null;
  normalizationExcludedReason: string | null;
  displayTier: "primary" | "secondary" | "governance_only";
  displayCategory: "standardized" | "medical_candidate" | "technical_measurement" | "qualitative_finding" | "governance_noise";
  displayReason: string | null;
  agentReview?: import('../../shared/observation-review').AgentReview;
  manualReviewed?: boolean;
  requiresVisualReview?: boolean;
  manualCreated?: boolean;
  manualCanonicalKey?: string | null;
};

/** A comparison value from the previous extraction, never an active measurement. */
export type UnverifiedPreviousObservation = {
  itemName: string;
  itemCode: string | null;
  sectionName: string | null;
  resultText: string;
  unit: string | null;
  pageNumber: number | null;
  sourceLineIds: string[];
  sourceText: string;
  examinationSourceKey?: string | null;
  reason: string;
};

export type MorphologyMeasurement = {
  key: string;
  value: number;
  unit: string | null;
};

export type MorphologyFinding = {
  id: string;
  reportId: string;
  examDate: string | null;
  examinationId: string | null;
  examinationTime: string | null;
  sectionName: string | null;
  organ: string | null;
  region: string | null;
  laterality: "left" | "right" | "bilateral" | "midline" | "unspecified";
  findingType: string;
  findingName: string;
  presence: "present" | "absent" | "uncertain";
  findingCount: number | null;
  size: {
    length: number | null;
    width: number | null;
    height: number | null;
    unit: string | null;
  };
  measurements: MorphologyMeasurement[];
  morphology: string | null;
  attributes: Record<string, string>;
  classification: {
    system: string | null;
    value: string | null;
    text: string | null;
  } | null;
  comparisonText: string | null;
  rawText: string;
  evidence: Array<{ pageNumber: number; quote: string }>;
  confidence: number | null;
  trackingGroupId: string | null;
  matchConfidence: number | null;
  source: "ai" | "manual" | "legacy_migration";
  manualFields: string[];
};

export type ClinicalEvidence = Array<{ pageNumber: number; quote: string }>;
export type ClinicalFactSource = "ai" | "manual" | "legacy_migration";

export type ReportDiagnosis = {
  id: string;
  reportId: string;
  sectionName: string | null;
  diagnosisType: "outpatient" | "admission" | "discharge" | "pathology" | "other";
  diagnosisText: string;
  diagnosisCode: string | null;
  codeSystem: string | null;
  isPrimary: boolean;
  evidence: ClinicalEvidence;
  source: ClinicalFactSource;
  manualFields: string[];
};

export type ReportMedication = {
  id: string;
  reportId: string;
  sectionName: string | null;
  context: "prescription" | "outpatient" | "inpatient" | "discharge" | "other";
  formula?: import('../../shared/medication-formula').MedicationFormula | null;
  medicationName: string;
  genericName: string | null;
  specification: string | null;
  dosageForm: string | null;
  dose: string | null;
  doseUnit: string | null;
  frequency: string | null;
  route: string | null;
  duration: string | null;
  quantity: string | null;
  quantityUnit: string | null;
  instructions: string | null;
  evidence: ClinicalEvidence;
  source: ClinicalFactSource;
  manualFields: string[];
};

export type ReportProcedure = {
  id: string;
  reportId: string;
  sectionName: string | null;
  procedureType: "examination" | "treatment" | "surgery" | "other";
  procedureName: string;
  procedureCode: string | null;
  bodyPart: string | null;
  performedAt: string | null;
  resultText: string | null;
  evidence: ClinicalEvidence;
  source: ClinicalFactSource;
  manualFields: string[];
};

export type VaccinationRecord = {
  confirmedVaccinationId?: string | null;
  id: string;
  reportId: string;
  vaccineName: string;
  doseNumber: string | null;
  manufacturer: string | null;
  lotNumber: string | null;
  administeredAt: string | null;
  administrationSite: string | null;
  nextDueAt: string | null;
  evidence: ClinicalEvidence;
  source: ClinicalFactSource;
  manualFields: string[];
};

export type BillingSummary = {
  id: string;
  reportId: string;
  invoiceNumber: string | null;
  totalAmount: number | null;
  insuranceAmount: number | null;
  selfPayAmount: number | null;
  currency: string;
  evidence: ClinicalEvidence;
  source: ClinicalFactSource;
  manualFields: string[];
};

export type BillingItem = {
  id: string;
  reportId: string;
  category: string | null;
  itemName: string;
  amount: number | null;
  quantity: number | null;
  evidence: ClinicalEvidence;
  source: ClinicalFactSource;
  manualFields: string[];
};

export const reportStructuredSectionKeys = [
  "checkup_package",
  "checkup_positive_findings",
  "checkup_abnormal_summary",
  "checkup_final_conclusion",
  "checkup_original_recommendation",
  "laboratory_specimen",
  "laboratory_method",
  "imaging_modality",
  "imaging_contrast",
  "functional_method",
  "functional_description",
  "pathology_specimen",
  "pathology_gross_findings",
  "pathology_microscopic_findings",
  "pathology_immunohistochemistry",
  "pathology_grade",
  "pathology_stage",
  "outpatient_history",
  "outpatient_physical_examination",
  "outpatient_disposition",
  "outpatient_advice",
  "inpatient_course",
  "inpatient_discharge_instructions"
] as const;

export type ReportStructuredSectionKey = typeof reportStructuredSectionKeys[number];

/**
 * These section families describe the document itself, not any matching words
 * inside a composite report. A checkup table row named "体格检查" must not turn
 * into an outpatient-record section merely because the label is the same.
 */
export function isAiReportStructuredSectionCompatible(
  reportType: string | null | undefined,
  sectionKey: ReportStructuredSectionKey
) {
  if (sectionKey.startsWith("checkup_")) return reportType === "checkup";
  if (sectionKey.startsWith("outpatient_")) return reportType === "outpatient";
  if (sectionKey.startsWith("inpatient_")) return reportType === "inpatient";
  return true;
}

export type ReportStructuredSection = {
  id: string;
  reportId: string;
  sectionKey: ReportStructuredSectionKey;
  title: string;
  content: string;
  contentData: Record<string, unknown> | null;
  evidence: ClinicalEvidence;
  source: ClinicalFactSource;
  manualFields: string[];
};

export type ReportPage = {
  id: string;
  reportId: string;
  pageNumber: number;
  originalName: string;
  mimeType: string;
  fileSize: number;
  width: number | null;
  height: number | null;
  rotation: number;
  ocrStale: boolean;
  sourcePageNumber: number | null;
  sourcePageCount: number | null;
  hasThumbnail: boolean;
};

export type ReportSummary = {
  eventId?: string | null;
  eventTitle?: string | null;
  eventCount?: number;
  deletedAt?: string | null;
  purgeAfter?: string | null;
  id: string;
  memberId: string;
  title: string;
  reportType: ReportType;
  status: ReportStatus;
  hospitalName: string | null;
  hospitalBranch: string | null;
  departmentName: string | null;
  bodyPart: string | null;
  reportIssuedAt: string | null;
  abnormalCount: number;
  pageCount: number;
};

export type DuplicateReportCandidate = ReportSummary & {
  evaluation?: { classification: string; stage: string; sameCount: number; uncertainCount: number; conflictCount: number; missingCount: number; coverage: [number,number]; risks: string[]; support: string[]; ruleId: string; preGateEligible: boolean };
  pairKey: string;
  governanceDecision: "duplicate" | null;
  confidence: "high" | "medium";
  matchedFields: string[];
  reason: string;
  ruleSnapshot: {
    version: string;
    ruleId: string;
    signals: string[];
    signalProfileKey: string;
  };
};

export type DuplicateReportGroup = {
  report: ReportSummary;
  candidates: DuplicateReportCandidate[];
};

export type ReportDuplicateMetrics = {
  candidateGroups: number;
  candidatePairs: number;
  highCandidates: number;
  mediumCandidates: number;
  sameOriginalCandidates: number;
  manualDuplicateDecisions: number;
  manualDistinctDecisions: number;
  totalDecisionHistory: number;
  duplicateConfirmRate: number;
  distinctRejectRate: number;
  mergedPairs: number;
  sourceReportsScanned: number;
  candidateComparisons: number;
  governedCandidateOverrides: number;
  scanDurationMs: number;
  scanPolicy: {
    sourceReportLimit: number;
    candidateWindowLimit: number;
    automaticCandidateReturnLimit: number;
  };
};

export type ReportDuplicateComparison = {
  evidence?: {classification:string;reason:string;ruleId:string;sameCount:number;uncertainCount:number;conflictCount:number;missingCount:number;risks:string[];support:string[];fields:Array<{key:string;state:string;left?:{value:string;raw?:string;page?:number};right?:{value:string;raw?:string;page?:number}}>};
  left: Pick<ReportSummary, "id" | "title" | "reportType" | "status" | "hospitalName" | "hospitalBranch" | "departmentName" | "bodyPart" | "reportIssuedAt" | "pageCount">;
  right: Pick<ReportSummary, "id" | "title" | "reportType" | "status" | "hospitalName" | "hospitalBranch" | "departmentName" | "bodyPart" | "reportIssuedAt" | "pageCount">;
  fields: Array<{
    key: string;
    label: string;
    left: string | null;
    right: string | null;
    equal: boolean;
  }>;
  observations: {
    leftCount: number;
    rightCount: number;
    shared: number;
    conflicts: number;
    leftOnly: number;
    rightOnly: number;
    truncated: boolean;
    differences: Array<{
      key: string;
      itemName: string;
      status: "conflict" | "left_only" | "right_only";
      leftResult: string | null;
      rightResult: string | null;
    }>;
  };
};

export type ReportDuplicateOperationRecord = {
  id: string;
  operation: "scan" | "recompute" | "rollback_drill";
  memberId: string;
  ruleVersion: string | null;
  status: "running" | "completed" | "failed";
  purpose: string;
  stats: Record<string, unknown>;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string;
  finishedAt: string | null;
};

export type DuplicateReportOverview = {
  groups: DuplicateReportGroup[];
  decisions: ReportDuplicateDecisionRecord[];
  metrics: ReportDuplicateMetrics;
  operations: ReportDuplicateOperationRecord[];
  pagination: {
    page: number;
    pageSize: number;
    totalGroups: number;
    totalPairs: number;
    totalPages: number;
  };
  filterOptions: {
    reportTypes: string[];
    hospitals: string[];
  };
};

export type ReportDuplicateDecisionRecord = {
  appliesToCurrentSource?: boolean;
  pairKey: string;
  memberId: string;
  leftReportId: string;
  leftTitle: string;
  leftStatus: string;
  rightReportId: string;
  rightTitle: string;
  rightStatus: string;
  decision: "duplicate" | "distinct";
  reason: string | null;
  evidence: Record<string, unknown>;
  ruleVersion: string;
  ruleSnapshot: {
    version: string;
    ruleId: string;
    signals: string[];
    signalProfileKey: string;
  };
  decidedBy: string | null;
  decidedByName: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ReportDetail = ReportSummary & {
  ingestionSource?: "mcp_structured" | null;
  observationDisplayOrder?: {pages:Record<string,string[]>;revision:string|null};
  combinationUndo?: {id:string;sourceTitle:string;createdAt:string}|null;
  sourceVersion: number;
  originalNarrativeSourceStatus: "no_pages" | "missing_ocr" | "ready";
  pageAppend?: {originalRevision:number;recognizedRevision:number|null;state:string;reviewWarnings?:string[]};
  createdAt: string;
  updatedAt: string;
  hospitalBranch: string | null;
  city: string | null;
  visitType: string | null;
  visitDepartment: string | null;
  orderingDepartment: string | null;
  performingDepartment: string | null;
  reportingDepartment: string | null;
  inpatientWard: string | null;
  bodyParts: Array<{ raw: string; name: string; parent: string | null; laterality: string }>;
  identifiers: Record<string, string>;
  examinedAt: string | null;
  orderedAt: string | null;
  sampledAt: string | null;
  receivedAt: string | null;
  reviewedAt: string | null;
  admittedAt: string | null;
  dischargedAt: string | null;
  clinicians: Record<string, string>;
  clinicalDiagnosis: string | null;
  purpose: string | null;
  chiefComplaint: string | null;
  summary: string | null;
  findings: string | null;
  impression: string | null;
  recommendation: string | null;
  pages: ReportPage[];
  observations: Observation[];
  morphologyFindings: MorphologyFinding[];
  diagnoses: ReportDiagnosis[];
  medications: ReportMedication[];
  procedures: ReportProcedure[];
  vaccinations: VaccinationRecord[];
  billingSummary: BillingSummary | null;
  billingItems: BillingItem[];
  structuredSections: ReportStructuredSection[];
  duplicateCandidates: DuplicateReportCandidate[];
  duplicateCandidatesPending?: boolean;
  duplicateSearch?: {status:string;candidateCount:number;ordinaryWindowLimited:boolean;truncated:boolean};
  duplicateVerification?: {status:string} | null;
  duplicatePause?: { valid:boolean; state:string; targetId:string; reason:string; ruleId:string; ruleVersion:string } | null;
  memberIdentityAssessment: {
    patientName: string | null;
    patientSex: "male" | "female" | null;
    patientBirthDate: string | null;
    patientAgeText: string | null;
    patientApproxBirthDate: string | null;
    mismatchedFields: Array<"name" | "sex" | "birthDate">;
    verificationIncomplete: boolean;
    candidates: Array<{
      id: string;
      displayName: string;
      relationship: string;
    }>;
  } | null;
  manualFieldKeys: string[];
};

export type CursorPage<T> = {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
};
