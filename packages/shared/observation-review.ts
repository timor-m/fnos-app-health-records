export type AgentReview = {
  disposition: 'verify' | 'technical' | 'qualitative' | 'duplicate';
  pageNumber:number;
  region:import('./source-region').SourceRegion|null;
  reason:string;
  unitSource:'original'|'inferred'|'confirmed'|null;
  duplicateOf:string|null;
};
export const reviewLabels = {verify:'确认原件结果',technical:'技术记录',qualitative:'定性结果',duplicate:'排除重复项'};
export const unitSourceLabels = {original:'原件单位',inferred:'推断单位',confirmed:'用户确认单位'};

/** Only actionable data-quality notices belong behind the attention icon. */
export function observationAttentionHint(input: {
  displayTier: string; displayCategory: string; displayReason: string | null;
  normalizationExcludedReason: string | null; abnormalConflict: boolean;
  abnormalStatus: string; abnormalReason: string | null;
  referenceStatus?: string; referenceReason?: string | null;
}) {
  const reasons: Array<string | null> = [];
  if (input.displayTier !== 'primary' && !(input.displayTier === 'secondary' && ['qualitative_finding', 'technical_measurement'].includes(input.displayCategory))) {
    reasons.push(input.displayReason || input.normalizationExcludedReason || '指标仍需核对');
  }
  if (input.abnormalConflict || input.abnormalStatus === 'conflict') {
    reasons.push(input.abnormalReason || '报告异常标记与数值或参考范围不一致，请核对');
  }
  if (input.referenceStatus === 'raw_only') reasons.push(input.referenceReason || '参考范围尚未核实，仅保留原文');
  return [...new Set(reasons.map(reason => reason?.trim()).filter(Boolean))].join('\n');
}

/** Keep valid non-numeric records separate from actionable review requests. */
export function observationDetailGroup(input: Parameters<typeof observationAttentionHint>[0]) {
  if (input.displayTier === 'primary') return 'trend';
  if (!observationAttentionHint(input)) {
    if (input.displayCategory === 'qualitative_finding') return 'qualitative';
    if (input.displayCategory === 'technical_measurement') return 'technical';
  }
  return 'review';
}
