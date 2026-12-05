import {reportTypes} from '../../shared/health-categories';
import { createError } from 'h3';
import { getDatabase, runInTransaction } from '../database/client';
import { assertMemberAccess, assertMemberManage } from './member.service';
import { getRecordProcess } from './health-record-process.service';
import { runHealthWorkflowRequest } from './health-workflow-request.service';
import { computeTrendSeries } from './records.service';
import { createId } from '../utils/identifier';
import type { RequestUser } from '../domain/request-user';
import type { IndicatorView } from '../../shared/indicator-views';

const fail = (message: string, statusCode = 400): never => {
 throw createError({statusCode, statusMessage: message});
};
function requireView(user: RequestUser, id: string) {
 const row = getDatabase().prepare('SELECT id,member_id AS memberId,name,range_mode AS rangeMode,version,deleted_at AS deletedAt FROM indicator_views WHERE id=?').get(id) as Omit<IndicatorView,'results'|'processIds'> | undefined;
 if (!row) return fail('指标视图不存在',404);
 assertMemberAccess(user,row.memberId);
 return row;
}
export function readIndicatorView(user: RequestUser, id: string): IndicatorView {
 const row = requireView(user,id), db = getDatabase();
 const results = db.prepare(`SELECT v.observation_id AS id,r.title AS reportTitle,
  CASE WHEN ex.id IS NOT NULL THEN CASE WHEN ex.confirmation_status<>'pending' THEN ex.occurred_at END ELSE COALESCE(r.sampled_at,r.examined_at,r.report_issued_at) END AS recordedAt,
  CASE WHEN r.id IS NOT NULL AND r.member_id=? AND r.deleted_at IS NULL AND r.status<>'trashed' THEN r.id END AS reportId,
  CASE WHEN r.id IS NOT NULL AND r.member_id=? AND r.deleted_at IS NULL AND r.status<>'trashed' THEN r.source_version END AS reportVersion,
  CASE WHEN r.id IS NOT NULL AND r.member_id=? AND r.deleted_at IS NULL AND r.status<>'trashed' THEN o.item_name END AS name,
  CASE WHEN r.id IS NOT NULL AND r.member_id=? AND r.deleted_at IS NULL AND r.status<>'trashed' THEN o.result_text END AS result,
  CASE WHEN r.id IS NOT NULL AND r.member_id=? AND r.deleted_at IS NULL AND r.status<>'trashed' THEN o.unit END AS unit
  FROM indicator_view_results v LEFT JOIN observations o ON o.id=v.observation_id
  LEFT JOIN reports r ON r.id=o.report_id
  LEFT JOIN observation_examinations oe ON oe.observation_id=o.id
  LEFT JOIN report_examinations ex ON ex.id=oe.examination_id WHERE v.view_id=? ORDER BY v.observation_id`)
  .all(row.memberId,row.memberId,row.memberId,row.memberId,row.memberId,id) as Omit<IndicatorView['results'][number],'status'>[];
 const processIds = db.prepare('SELECT process_id FROM indicator_view_processes WHERE view_id=?').all(id).map(p=>String(p.process_id));
 const sources=db.prepare('SELECT source_ids_json AS ids FROM indicator_views WHERE id=?').get(id)!;
 return {...row,sourceIds:JSON.parse(String(sources.ids)), results:results.map(result=>({...result,reportTitle:result.reportId?result.reportTitle:null,recordedAt:result.reportId?result.recordedAt:null,status:result.reportId?'available':'unavailable'})),processIds};
}
export function listIndicatorViews(user:RequestUser,memberId:string) {
 assertMemberAccess(user,memberId);
 return getDatabase().prepare('SELECT id FROM indicator_views WHERE member_id=? ORDER BY created_at DESC,id').all(memberId)
  .map(row=>readIndicatorView(user,String(row.id)));
}
export function saveIndicatorView(user:RequestUser,memberId:string,input:Record<string,unknown>) {
 assertMemberManage(user,memberId);
 if(typeof input.requestKey!=='string')return fail('缺少保存请求编号');
 return runHealthWorkflowRequest(user,memberId,'indicator-view',input,()=>runInTransaction(getDatabase(),()=>{
  const db=getDatabase();
  const existing=typeof input.id==='string'?requireView(user,input.id):null;
  if(existing && (existing.memberId!==memberId || existing.version!==input.expectedVersion))return fail('视图已变化，请刷新后重新保存',409);
  const action=input.action || 'save';
  if(!['save','trash','restore'].includes(String(action)))return fail('视图操作无效');
  if(!existing && action!=='save')return fail('指标视图不存在',404);
  if(existing?.deletedAt && action!=='restore')return fail('视图已移入回收站',409);
  const id=existing?.id || createId('view');
  if(action==='save'){
   if(typeof input.name!=='string' || !input.name.trim() || input.name.trim().length>80)return fail('请输入80字以内的视图名称');
   if(!Array.isArray(input.results) || !input.results.length || input.results.length>500)return fail('请选择1至500项指标');
   if(db.prepare('SELECT 1 FROM indicator_views WHERE member_id=? AND name=? AND id<>? AND deleted_at IS NULL').get(memberId,input.name.trim(),id))return fail('已有同名指标视图',409);
   const retained=new Set(existing?readIndicatorView(user,id).results.filter(item=>item.status==='unavailable').map(item=>item.id):[]);
   const selected=new Set<string>();
   for(const raw of input.results){
    if(!raw || typeof raw!=='object' || typeof raw.id!=='string' || selected.has(raw.id))return fail('所选指标无效或重复');
    const source=db.prepare(`SELECT r.member_id AS memberId,r.source_version AS version FROM observations o JOIN reports r ON r.id=o.report_id WHERE o.id=? AND r.deleted_at IS NULL AND r.status<>'trashed'`).get(raw.id);
    if(!source && retained.has(raw.id)){selected.add(raw.id);continue;}
    if(source && retained.has(raw.id) && source.memberId===memberId){selected.add(raw.id);continue;}
    if(!source || source.memberId!==memberId || source.version!==raw.reportVersion)return fail('来源指标或报告已变化，请重新选择',409);
    selected.add(raw.id);
   }
   if(existing)db.prepare('UPDATE indicator_views SET name=?,version=version+1 WHERE id=?').run(input.name.trim(),id);
   else db.prepare('INSERT INTO indicator_views(id,member_id,name) VALUES(?,?,?)').run(id,memberId,input.name.trim());
   if(input.rangeMode!==undefined){
    if(!['specified','current','history'].includes(String(input.rangeMode)))return fail('数据范围无效');
    if(!Array.isArray(input.sourceIds)||!input.sourceIds.length||input.sourceIds.length>500||input.sourceIds.some(value=>typeof value!=='string'))return fail('范围来源无效');
    for(const sourceId of input.sourceIds){
     const source=db.prepare('SELECT r.member_id AS memberId FROM observations o JOIN reports r ON r.id=o.report_id WHERE o.id=?').get(sourceId);
     if((!source||source.memberId!==memberId)&&!retained.has(sourceId))return fail('范围来源已变化，请重新选择',409);
    }
    db.prepare('UPDATE indicator_views SET range_mode=?,source_ids_json=? WHERE id=?').run(String(input.rangeMode),JSON.stringify([...new Set(input.sourceIds)]),id);
   }
   db.prepare('DELETE FROM indicator_view_results WHERE view_id=?').run(id);
   for(const observationId of selected)db.prepare('INSERT INTO indicator_view_results VALUES(?,?)').run(id,observationId);
   if(input.processId!==undefined){
    if(typeof input.processId!=='string')return fail('健程参数无效');
    const process=getRecordProcess(user,input.processId);
    if(process.memberId!==memberId)return fail('健程所属成员不一致');
    if(process.editToken!==input.expectedProcessToken)return fail('健程已变化，请刷新后重试',409);
    db.prepare('INSERT OR IGNORE INTO indicator_view_processes VALUES(?,?)').run(id,input.processId);
   }
  } else {
   if(action==='restore' && db.prepare('SELECT 1 FROM indicator_views WHERE member_id=? AND name=? AND id<>? AND deleted_at IS NULL').get(memberId,existing!.name,id))return fail('已有同名视图，请先调整名称',409);
   db.prepare('UPDATE indicator_views SET deleted_at=?,version=version+1 WHERE id=?').run(action==='trash'?new Date().toISOString():null,id);
  }
  return {id,memberId};
 }),saved=>{requireView(user,saved.id);return saved;});
}
export function linkIndicatorView(user:RequestUser,memberId:string,input:Record<string,unknown>) {
 assertMemberManage(user,memberId);
 if(typeof input.requestKey!=='string')return fail('缺少保存请求编号');
 return runHealthWorkflowRequest(user,memberId,'indicator-view-link',input,()=>runInTransaction(getDatabase(),()=>{
  if(typeof input.id!=='string'||typeof input.processId!=='string'||typeof input.remove!=='boolean')return fail('关联参数无效');
  const view=requireView(user,input.id),process=getRecordProcess(user,input.processId);
  if(view.memberId!==memberId||process.memberId!==memberId||view.deletedAt)return fail('视图与健程不可关联');
  if(view.version!==input.expectedVersion||process.editToken!==input.expectedProcessToken)return fail('视图或健程已变化，请刷新后重试',409);
  const db=getDatabase();
  if(input.remove)db.prepare('DELETE FROM indicator_view_processes WHERE view_id=? AND process_id=?').run(view.id,process.id);
  else db.prepare('INSERT OR IGNORE INTO indicator_view_processes VALUES(?,?)').run(view.id,process.id);
  db.prepare('UPDATE indicator_views SET version=version+1 WHERE id=?').run(view.id);
  return {id:view.id,memberId};
 }));
}
export function indicatorViewTrends(user:RequestUser,id:string,reportType?:unknown) {
 if(reportType!==undefined&&(typeof reportType!=='string'||!reportTypes.includes(reportType as typeof reportTypes[number])&&reportType!=='measurement'))return fail('报告来源参数无效');
 const view=readIndicatorView(user,id);
 if(view.deletedAt)return fail('视图已移入回收站',409);
 return computeTrendSeries({memberId:view.memberId,userId:user.id,reportType:reportType as string|undefined,observationIds:view.results.filter(r=>r.status==='available').map(r=>r.id)});
}

/** Read-only candidates. Match only normalized identities with the same measurement context. */
export function indicatorViewHistory(user:RequestUser,memberId:string,ids:unknown,includeHistory=true) {
 assertMemberAccess(user,memberId);
 if(!Array.isArray(ids)||!ids.length||ids.length>500||ids.some(id=>typeof id!=='string'))return fail('请选择有效指标');
 const db=getDatabase();
 const rows=db.prepare(`SELECT o.id,r.id AS reportId,r.title AS reportTitle,r.source_version AS reportVersion,o.item_name AS name,
 o.result_text AS result,o.unit,n.canonical_key AS canonicalKey,n.canonical_unit AS canonicalUnit,
 o.measurement_site AS site,o.measurement_laterality AS side,o.examination_modality AS modality,o.method,
 r.report_issued_at AS date,ex.specimen AS specimen,ex.method AS examinationMethod
 FROM observations o JOIN reports r ON r.id=o.report_id
 LEFT JOIN observation_normalizations n ON n.observation_id=o.id
 LEFT JOIN observation_examinations oe ON oe.observation_id=o.id
 LEFT JOIN report_examinations ex ON ex.id=oe.examination_id
 WHERE r.member_id=? AND r.deleted_at IS NULL AND r.status<>'trashed'
 ORDER BY r.report_issued_at DESC,r.id,o.id`).all(memberId);
 const selected=rows.filter(row=>ids.includes(row.id));
 if(selected.length!==new Set(ids).size)return fail('来源已变化，请重新选择',409);
 // Unknown specimen/timing is not sufficient evidence for cross-report matching.
 const key=(row:typeof rows[number])=>JSON.stringify([row.canonicalKey,row.canonicalUnit,row.unit,row.site,row.side,row.modality,row.method,row.specimen,row.examinationMethod]);
 const keys=new Set(selected.filter(row=>row.canonicalKey).map(key));
 const matches=rows.filter(row=>ids.includes(row.id)||includeHistory&&row.canonicalKey&&keys.has(key(row)));
 if(matches.length>500)return fail('历史结果超过500条，请先减少所选指标');
 return matches.map(row=>({id:String(row.id),reportId:String(row.reportId),reportVersion:Number(row.reportVersion),
   reportTitle:row.reportTitle as string|null,name:String(row.name),result:String(row.result),unit:row.unit as string|null,date:row.date as string|null}));
}
