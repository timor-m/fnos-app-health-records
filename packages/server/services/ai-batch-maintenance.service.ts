import { createError } from 'h3';
import { getDatabase } from '../database/client';
import { isAdministrator, type RequestUser } from '../domain/request-user';
import { assertMemberManage } from './member.service';
import { getAiTaskSettings } from './ai-settings.service';
import { isAiExtractionConfigured } from './ai-extraction.service';
import { localOcrOnly } from './local-report-basics.service';
import { queueManualAiExtraction } from './job-runner.service';
import { loadReportProcessingBatchContext } from './processing-job-batches.service';
import { getDuplicatePause } from './report-duplicate-precheck.service';
import { runHealthWorkflowRequest } from './health-workflow-request.service';

type Mode = 'failed' | 'all';
function originalReadTarget() {
  const profile=getAiTaskSettings('report_extraction');
  return profile.enabled && profile.originalReadEnabled ? `${new URL(profile.baseUrl).host} · ${profile.visionModel}` : null;
}

type Input = { originalReadTarget?: unknown; memberId?: unknown; mode?: unknown; reportIds?: unknown; requestKey?: unknown };

function scope(user: RequestUser, input: Input) {
  if (!user.authenticated || !isAdministrator(user))
    throw createError({ statusCode: 403, statusMessage: '仅管理员可批量整理报告' });
  if (typeof input.memberId !== 'string' || !input.memberId || (input.mode !== 'failed' && input.mode !== 'all'))
    throw createError({ statusCode: 400, statusMessage: '请选择成员和整理范围' });
  assertMemberManage(user, input.memberId);
  return { memberId: input.memberId, mode: input.mode as Mode };
}

function candidates(memberId: string, mode: Mode) {
  const db = getDatabase();
  const rows = db.prepare(`SELECT r.id,
    EXISTS(SELECT 1 FROM report_page_appends b WHERE b.report_id=r.id
      AND b.state NOT IN ('complete','ocr_only','noop','cancelled')) AS appending,
    COALESCE((SELECT SUM(CASE WHEN o.text_length IS NOT NULL THEN o.text_length
      WHEN o.lines_json IS NOT NULL AND o.lines_json NOT IN ('','[]') THEN 1 ELSE 0 END)
      FROM ocr_results o JOIN report_pages p ON p.id=o.page_id WHERE p.report_id=r.id),0) AS textLength
    FROM reports r WHERE r.member_id=? AND r.status<>'trashed' ORDER BY r.id`).all(memberId) as
    Array<{ id: string; appending: number; textLength: number }>;
  const reportIds: string[] = [];
  const skipped = { active: 0, localFailed: 0, noText: 0, pageAppend: 0, duplicatePaused: 0, notFailed: 0 };
  for (const row of rows) {
    if (localOcrOnly(row.id)) continue;
    const context = loadReportProcessingBatchContext(row.id);
    if (context.jobs.some(job => ['queued', 'processing'].includes(job.status))) { skipped.active++; continue; }
    if (row.appending || (context.currentBatch?.kind === 'page_append' && context.currentBatch.jobs.some(job => job.status === 'failed'))) { skipped.pageAppend++; continue; }
    if (context.currentBatch?.jobs.some(job => job.jobType !== 'ai_extract' && job.status === 'failed')) { skipped.localFailed++; continue; }
    if (!row.textLength) { skipped.noText++; continue; }
    if (mode === 'failed' && !context.currentBatch?.jobs.some(job => job.jobType === 'ai_extract' && job.status === 'failed')) { skipped.notFailed++; continue; }
    if (getDuplicatePause(row.id)?.state === 'paused') { skipped.duplicatePaused++; continue; }
    reportIds.push(row.id);
  }
  return { scanned: rows.length, eligible: reportIds.length, reportIds, skipped };
}

export function previewAiBatchMaintenance(user: RequestUser, input: Input) {
  const { memberId, mode } = scope(user, input);
  if (!isAiExtractionConfigured()) throw createError({ statusCode: 409, statusMessage: 'AI 解析尚未启用或配置不完整' });
  const target=originalReadTarget();
  return { memberId, mode, ...candidates(memberId, mode), ...(target ? {originalReadTarget:target} : {}) };
}

export function queueAiBatchMaintenance(user: RequestUser, input: Input) {
  const { memberId, mode } = scope(user, input);
  if (!Array.isArray(input.reportIds) || input.reportIds.some(id => typeof id !== 'string' || !id || id.length > 100)
    || typeof input.requestKey !== 'string')
    throw createError({ statusCode: 400, statusMessage: '请先预览并确认整理范围' });
  const reportIds = [...new Set(input.reportIds as string[])].sort();
  return runHealthWorkflowRequest(user, memberId, 'maintenance.ai-batch', { memberId, mode, reportIds, requestKey: input.requestKey }, () => {
    if (!isAiExtractionConfigured()) throw createError({ statusCode: 409, statusMessage: 'AI 解析尚未启用或配置不完整' });
    if ((input.originalReadTarget ?? null) !== originalReadTarget())
      throw createError({statusCode:409,statusMessage:'原件直读配置已变更，请重新预览并确认发送范围'});
    const eligible = new Set(candidates(memberId, mode).reportIds);
    let queued = 0;
    for (const id of reportIds) {
      if (!eligible.has(id)) continue;
      queueManualAiExtraction(user, id);
      queued++;
    }
    return { memberId, mode, queued, skipped: reportIds.length - queued };
  });
}
