import {createError} from 'h3';
import {getDatabase,runInTransaction} from '../database/client';
import type {RequestUser} from '../domain/request-user';
import {assertMemberManage} from './member.service';
import {assertNoPageAppend} from './page-append-lock.service';
import {normalizeReportObservations,ensureBuiltinIndicatorCatalog,assessPersistedObservationReference} from './indicator-normalization.service';
import {updateManualObservation} from './observation-field-overrides.service';
import {observationReferenceSuggestion} from './observation-reference-suggestion.service';

export function assertObservationReportIdle(user:RequestUser,reportId:string) {
  const db=getDatabase();
  const report=db.prepare("SELECT member_id AS memberId,source_version AS version,status FROM reports WHERE id=? AND status<>'trashed'").get(reportId) as {memberId:string;version:number;status:string}|undefined;
  if(!report)throw createError({statusCode:404,statusMessage:'报告不存在'});
  assertMemberManage(user,report.memberId);
  assertNoPageAppend(reportId);
  if(['uploading','queued','processing'].includes(report.status)
    || db.prepare("SELECT 1 FROM processing_jobs WHERE report_id=? AND status IN ('queued','processing')").get(reportId)) {
    throw createError({statusCode:409,statusMessage:'报告仍在处理，请完成或取消后再操作'});
  }
  return report;
}

export function reviewObservations(user:RequestUser,reportId:string,input:Record<string,unknown>) {
  assertObservationReportIdle(user,reportId);
  ensureBuiltinIndicatorCatalog();
  const db=getDatabase();
  return runInTransaction(db,()=>{
    const report=assertObservationReportIdle(user,reportId);
    if(!Number.isSafeInteger(input.expectedSourceVersion)||input.expectedSourceVersion!==report.version) {
      throw createError({statusCode:409,statusMessage:'报告已更新，请刷新后重新选择需要核对的指标'});
    }
    if(!Array.isArray(input.observationIds)||!input.observationIds.length||input.observationIds.length>500
      || input.observationIds.some(id=>typeof id!=='string'||!id||id.length>100)
      || new Set(input.observationIds).size!==input.observationIds.length) {
      throw createError({statusCode:400,statusMessage:'请选择 1 至 500 个不重复的指标'});
    }
    for(const [index,id] of input.observationIds.entries()) {
      const row=db.prepare(`SELECT o.reference_low AS referenceLow,o.reference_high AS referenceHigh,o.reference_text AS referenceText,
        o.evidence_json AS evidenceJson, v.canonical_key AS canonicalKey,v.id IS NOT NULL AS manualReviewed,
        EXISTS(SELECT 1 FROM report_extractions e WHERE e.report_id=o.report_id) AS hasAiExtraction
        FROM observations o LEFT JOIN observation_field_overrides v ON v.observation_id=o.id WHERE o.id=? AND o.report_id=?`).get(id,reportId);
      if(!row)throw createError({statusCode:409,statusMessage:'所选指标已变化或不属于此报告，请刷新后重新选择'});
      const suggestion=observationReferenceSuggestion(row);
      const reference=assessPersistedObservationReference(row);
      updateManualObservation(user,reportId,id,{
        expectedSourceVersion:report.version+index,canonicalKey:row.canonicalKey,
        referenceLow:reference.low??suggestion?.low??null,
        referenceHigh:reference.high??suggestion?.high??null,
      },{deferNormalization:true});
    }
    normalizeReportObservations(reportId);
    return input.observationIds.length;
  });
}
