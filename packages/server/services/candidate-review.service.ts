import {buildAiExtractionPlan} from './ai-input-planner.service';
import type {AiExtractionResult} from './ai-extraction.service';
import {visualHint} from './reading-fusion';
import {rotateRegionBox} from '../../shared/source-region';
import {createId} from '../utils/identifier';
import {createHash} from 'node:crypto';
import { createError } from 'h3';
import { getDatabase,runInTransaction } from '../database/client';
import { assertMemberAccess,assertMemberManage } from './member.service';
import type { RequestUser } from '../domain/request-user';
import { getReportPageOcrDetail } from './records.service';
function context(user:RequestUser,jobId:string,manage=false){
 const row=getDatabase().prepare(`SELECT j.report_id AS reportId,r.member_id AS memberId,r.source_version AS version,j.status
 FROM processing_jobs j JOIN reports r ON r.id=j.report_id WHERE j.id=? AND r.status<>'trashed' AND j.job_type='ai_extract'`).get(jobId);
 if(!row)throw createError({statusCode:404,message:'整理记录不存在'});
 (manage?assertMemberManage:assertMemberAccess)(user,String(row.memberId));return row;
}
function review(id:string){const row=getDatabase().prepare('SELECT value_json FROM app_settings WHERE setting_key=?').get(`candidate.review.${id}`);return row?JSON.parse(String(row.value_json)):null;}
export async function listCandidateReviews(user:RequestUser,jobId:string){
 const ctx=context(user,jobId),db=getDatabase();
 const rows=db.prepare(`SELECT c.id,c.candidate_key AS candidateKey,c.source_hash AS sourceHash,c.page_number AS pageNumber,c.source_line_ids_json AS lineIds,c.reason,c.kind,p.id AS pageId,p.rotation,p.mime_type AS mimeType,
 CASE WHEN c.candidate_key LIKE 'direct:%' AND json_valid(u.result_json) THEN json_extract(u.result_json,'$.originalQuality.issues') END AS issues
 FROM ai_extraction_candidates c LEFT JOIN ai_extraction_units u ON u.id=c.unit_id LEFT JOIN report_pages p ON p.report_id=c.report_id AND p.page_number=c.page_number
 WHERE c.job_id=? AND c.status='unresolved' ORDER BY c.page_number,c.id`).all(jobId);
 const pages=new Map<string,Awaited<ReturnType<typeof getReportPageOcrDetail>>>();
 const items=[];
 for(const row of rows){
  const pageId=row.pageId?String(row.pageId):null;
  if(pageId&&!pages.has(pageId))pages.set(pageId,await getReportPageOcrDetail(user,String(ctx.reportId),pageId));
  const ids=JSON.parse(String(row.lineIds)) as string[];
  const lines=pageId?pages.get(pageId)?.lines||[]:[];
  const text=lines.filter(line=>ids.includes(String(line.id))).map(line=>line.text).join('\n');
  const sourceVerified=Boolean(text)&&createHash('sha256').update(text).digest('hex')===row.sourceHash;
  const saved=review(String(row.id));
  const valid=saved?.observationId?Boolean(db.prepare('SELECT 1 FROM observations WHERE id=? AND report_id=?').get(saved.observationId,ctx.reportId)):true;
  const issue=row.issues?JSON.parse(String(row.issues))[Number(String(row.candidateKey).split(':')[2])]:null;
  const candidate=issue?.candidate;
  const visionCandidate=candidate?[candidate.itemName,candidate.resultText,candidate.unit].filter(Boolean).join(' '):null;
  const hint=visualHint(issue?.area);
  const visualBox=hint?rotateRegionBox(hint.box,(row.mimeType==='application/pdf'?Number(row.rotation):0)-hint.rotation):null;
  const localReading=issue?.local?[issue.local.itemName,issue.local.resultText,issue.local.unit].filter(Boolean).join(' '):null;
  items.push({visualBox,localReading,proposal:candidate?.itemName && candidate?.resultText ? {itemName:candidate.itemName,resultText:candidate.resultText,unit:candidate.unit||null}:null,visionCandidate,id:String(row.id),pageId,pageNumber:Number(row.pageNumber),kind:row.kind,sourceVerified,text:sourceVerified?text:null,referenceText:text||null,sourceLineIds:ids,sourceOcr:pageId?pages.get(pageId)||null:null,
   reason:row.reason==='direct_proposal'?'原件直读与已有指标不同，已保留原记录，请核对后再修改':
   row.reason==='direct_aligned'?'位置重合且读数和单位一致，请核对项目名称':
   row.reason==='direct_conflict'?'视觉结果与原文不一致，请核对原件':
   row.reason==='direct_invalid'?'视觉结果未通过原文校验，请勿直接采用':
   row.reason==='direct_missing'?'原件直读未覆盖该行，请核对是否遗漏':
   String(row.reason||'').startsWith('ambiguous_layout')?'版面或结果列不明确，需要对照原件':'尚未找到可验证的对应结果，需要人工核对',
   resolution:valid?saved?.action||null:null});
 }
 const historical=Number(db.prepare("SELECT COALESCE(SUM(MAX(0,candidate_count-matched_count)),0) AS n FROM ai_extraction_units WHERE job_id=? AND unit_type<>'supplement'").get(jobId)?.n||0);
 const unavailable=Math.max(0,historical-rows.length);
 return {reportId:ctx.reportId,version:ctx.version,items,unavailable,pending:items.filter(item=>!item.resolution).length+unavailable};
}
export function resolveCandidateReview(user:RequestUser,jobId:string,id:string,input:Record<string,unknown>){
 return runInTransaction(getDatabase(),()=>{
  const ctx=context(user,jobId,true),db=getDatabase();
  if(db.prepare("SELECT 1 FROM processing_jobs WHERE report_id=? AND status IN ('queued','processing') LIMIT 1").get(ctx.reportId))throw createError({statusCode:409,message:'报告正在重新处理，请完成后再核对'});
  if(ctx.status!=='completed')throw createError({statusCode:409,message:'整理尚未完成，请稍后核对'});
  if(input.expectedVersion!==ctx.version)throw createError({statusCode:409,message:'报告已变化，请刷新待核对内容'});
  if(!db.prepare("SELECT 1 FROM ai_extraction_candidates WHERE id=? AND job_id=? AND status='unresolved'").get(id,jobId))throw createError({statusCode:404,message:'候选记录不存在'});
  if(!['not_indicator','existing','supplemented','undo'].includes(String(input.action)))throw createError({statusCode:400,message:'请选择有效处理方式'});
  const observationId=['existing','supplemented'].includes(String(input.action))?String(input.observationId||''):null;
  if(observationId!==null&&!db.prepare('SELECT 1 FROM observations WHERE id=? AND report_id=?').get(observationId,ctx.reportId))throw createError({statusCode:400,message:'请选择本报告中实际已保存的对应指标'});
  const key=`candidate.review.${id}`;
  if(input.action==='undo')db.prepare('DELETE FROM app_settings WHERE setting_key=?').run(key);
  else db.prepare(`INSERT INTO app_settings(setting_key,value_json) VALUES(?,?) ON CONFLICT(setting_key) DO UPDATE SET value_json=excluded.value_json,updated_at=CURRENT_TIMESTAMP`).run(key,JSON.stringify({action:input.action,observationId,actorId:user.id}));
  // Keep historical extraction evidence intact; only the user's review state changes.
  db.prepare(`INSERT INTO audit_logs(id,actor_user_id,action,target_type,target_id,detail_json) VALUES(?,?,'candidate.review','report',?,?)`).run(createId('audit'),user.id,ctx.reportId,JSON.stringify({candidateId:id,action:input.action}));
  return {saved:true};
 });
}

// Return only reviewable fields, never the raw provider response or prompts.
export function previewOriginalPages(user:RequestUser,jobId:string){
 const ctx=context(user,jobId);
 if(ctx.status!=='failed')throw createError({statusCode:409,message:'任务状态已变更，请刷新报告'});
 const db=getDatabase();
 const units=db.prepare(`SELECT unit_key AS unitKey,status,result_json AS resultJson
   FROM ai_extraction_units WHERE job_id=? AND report_id=? AND status<>'superseded'`).all(jobId,ctx.reportId);
 const byKey=new Map(units.map(u=>[String(u.unitKey),u]));
 const plan=buildAiExtractionPlan(String(ctx.reportId));
 const pages=plan.pages.map((page,i)=>{
   const unit=byKey.get(plan.units[i]?.unitKey);
   const empty={number:page.pageNumber,rows:[],summary:'',pending:0};
   if(!unit || !['warning','completed'].includes(String(unit.status)))return {...empty,state:'pending'};
   let result:AiExtractionResult;
   try{result=JSON.parse(String(unit.resultJson));}catch{return {...empty,state:'pending'};}
   if(result?.promptVersion!=='original-read-v4'||!Array.isArray(result.fields?.observations)||!result.originalQuality)
     return {...empty,state:'pending'};
   if(result.originalQuality.skipped)return {...empty,state:'skipped'};
   return {number:page.pageNumber,state:'ready',pending:result.originalQuality.issues.length,
     summary:[result.fields.findings,result.fields.impression,result.fields.summary].filter(Boolean).join('\n'),
     rows:result.fields.observations.map(o=>({name:o.itemName,value:o.resultText,unit:o.unit,
      source:o.evidence[0]?.imageOnly?'仅原图':'有 OCR 依据'}))};
 });
 return {pages};
}
