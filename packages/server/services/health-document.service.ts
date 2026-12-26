import { createError } from 'h3';
import { getDatabase } from '../database/client';
import { assertMemberAccess } from './member.service';
import { reportCategory } from '../../shared/health-categories';
import type { RequestUser } from '../domain/request-user';
import { getReportDetail } from './records.service';
export function getHealthDocumentBundle(user:RequestUser,id:string,includeDetail=false){
 const db=getDatabase(),report=db.prepare("SELECT id,member_id AS memberId,report_type AS reportType FROM reports WHERE id=? AND status<>'trashed' AND deleted_at IS NULL").get(id);
 if(!report)throw createError({statusCode:404,statusMessage:'资料不存在'});assertMemberAccess(user,String(report.memberId));
 const category=reportCategory(String(report.reportType));
 const group=db.prepare("SELECT e.id FROM health_event_resources x JOIN health_events e ON e.id=x.event_id WHERE x.resource_type='report' AND x.resource_id=? AND e.member_id=? AND e.deleted_at IS NULL ORDER BY x.created_at,x.id LIMIT 1").get(id,report.memberId);
 const documents=group&&category!=='medication'&&category!=='vaccination'?db.prepare(`SELECT DISTINCT r.id,r.title,r.report_type AS reportType FROM reports r JOIN health_event_resources x ON x.resource_id=r.id AND x.resource_type='report' WHERE x.event_id=? AND r.member_id=? AND r.status<>'trashed' AND r.deleted_at IS NULL ORDER BY r.id`).all(group.id,report.memberId).filter(value=>reportCategory(String(value.reportType))===category):[db.prepare('SELECT id,title,report_type AS reportType FROM reports WHERE id=?').get(id)!];
 return {memberId:report.memberId,category,documents,...(includeDetail&&category!=='vaccination'?{detail:getReportDetail(user,id,{includeDuplicateCandidates:false})}:{})};
}
export function listVaccinationDocuments(user:RequestUser,memberId:string){
 assertMemberAccess(user,memberId);return getDatabase().prepare("SELECT id,title FROM reports WHERE member_id=? AND (report_type='vaccination' OR EXISTS(SELECT 1 FROM vaccination_records v WHERE v.report_id=reports.id AND v.is_deleted=0)) AND status<>'trashed' AND deleted_at IS NULL ORDER BY report_issued_at DESC,id").all(memberId);
}
