import { createError, defineEventHandler, getQuery, getRouterParam } from "h3";
import { getAiTaskSettings } from "../../../services/ai-settings.service";
import { localOcrOnly } from "../../../services/local-report-basics.service";
import { getReportDetail } from "../../../services/records.service";
import { ok } from "../../../utils/api-response";
import { getRequestUser } from "../../../utils/request-user";

export default defineEventHandler((event) => {
  const reportId = getRouterParam(event, "id");
  if (!reportId) throw createError({ statusCode: 400, statusMessage: "报告 ID 无效" });
  const detail = getReportDetail(getRequestUser(event), reportId, {
    includeDuplicateCandidates: getQuery(event).includeDuplicateCandidates !== 'false'
  });
  const settings = getAiTaskSettings("report_extraction");
  return ok({...detail, originalReadEnabled: settings.enabled && settings.originalReadEnabled && !localOcrOnly(reportId)});
});
