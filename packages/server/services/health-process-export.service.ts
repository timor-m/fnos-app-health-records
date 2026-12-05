import {organizeProcessExportSections} from '../../shared/process-export-conclusions';
import {buildProcessExportDetails,processExportRecordKey} from './health-process-export-details.service';
import {createHash} from 'node:crypto';
import {createError} from 'h3';
import {getDatabase,runInTransaction} from '../database/client';
import {readDoctorContextForProcess} from './doctor-context.service';
import {getRecordProcess} from './health-record-process.service';
import {listIndicatorViews} from './indicator-views.service';
import {computeTrendSeries,getReportDetail} from './records.service';
import type {RequestUser} from '../domain/request-user';
import type {ProcessExport,ProcessExportMember,ProcessExportResult,ProcessExportSource} from '../../shared/health-process-export';
export function buildProcessExport(user:RequestUser,id:string,options:{from?:string;to?:string;excluded?:string[]}={}):ProcessExport{
 for(const value of [options.from,options.to])if(value&&(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value))throw createError({statusCode:400,statusMessage:'日期范围无效'});
 if(options.from&&options.to&&options.from>options.to)throw createError({statusCode:400,statusMessage:'开始日期不能晚于结束日期'});
 return runInTransaction(getDatabase(),()=>{
 const process=getRecordProcess(user,id),db=getDatabase();
 const member=db.prepare('SELECT display_name AS displayName,sex,birth_date AS birthDate,blood_type_abo AS bloodTypeAbo,blood_type_rh AS bloodTypeRh FROM health_members WHERE id=?').get(process.memberId) as ProcessExportMember;
 const views=listIndicatorViews(user,process.memberId).filter(view=>!view.deletedAt&&view.processIds.includes(id));
 const linkedReports=process.records.filter(record=>record.ref.kind==='report'||record.ref.kind==='medication_document');
 const sources:ProcessExportSource[]=[...linkedReports.map(record=>({key:'report:'+record.ref.id,kind:'report' as const,id:record.ref.id,title:record.title})),...views.map(view=>({key:'view:'+view.id,kind:'view' as const,id:view.id,title:view.name})),...process.records.filter(record=>!['report','medication_document'].includes(record.ref.kind)).map(record=>({key:processExportRecordKey(record.ref),kind:'record' as const,id:record.ref.id,title:record.title}))];
 const excluded=new Set(options.excluded||[]);
 if([...excluded].some(key=>!sources.some(source=>source.key===key)))throw createError({statusCode:400,statusMessage:'所选资料已变化，请重新读取'});
 const included=sources.filter(source=>!excluded.has(source.key)),warnings:string[]=[];
 const selected=new Map<string,Set<string>>();
 const add=(observationId:string,key:string)=>{if(!selected.has(observationId))selected.set(observationId,new Set());selected.get(observationId)!.add(key);};
 for(const source of included){
 if(source.kind==='report')for(const row of db.prepare('SELECT id FROM observations WHERE report_id=?').all(source.id))add(String(row.id),source.key);
 else if(source.kind==='view')for(const result of views.find(view=>view.id===source.id)!.results){if(result.status==='available')add(result.id,source.key);else warnings.push('指标视图“'+source.title+'”存在不可用来源，未纳入结果。');}
 }
 const inRange=(date:string|null)=>!date||(!options.from||date.slice(0,10)>=options.from)&&(!options.to||date.slice(0,10)<=options.to);
 const results:ProcessExportResult[]=[];
 const read=db.prepare(`SELECT o.id,r.id AS reportId,r.title AS reportTitle,o.item_name AS name,o.result_text AS result,o.unit,groups.name AS category,n.canonical_key AS canonicalKey,n.review_status AS review,
 CASE WHEN ex.id IS NOT NULL THEN CASE WHEN ex.confirmation_status<>'pending' THEN ex.occurred_at END ELSE COALESCE(r.sampled_at,r.examined_at,r.report_issued_at) END AS date,
 o.method,o.measurement_site AS site,o.measurement_laterality AS side,o.examination_modality AS modality,ex.specimen,ex.method AS examinationMethod
 FROM observations o JOIN reports r ON r.id=o.report_id LEFT JOIN observation_normalizations n ON n.observation_id=o.id
 LEFT JOIN indicator_catalog catalog ON catalog.canonical_key=n.canonical_key LEFT JOIN indicator_taxonomy_categories category ON category.category_key=catalog.category_key LEFT JOIN indicator_taxonomy_groups groups ON groups.group_key=category.group_key
 LEFT JOIN observation_examinations oe ON oe.observation_id=o.id LEFT JOIN report_examinations ex ON ex.id=oe.examination_id
 WHERE o.id=? AND r.member_id=? AND r.deleted_at IS NULL AND r.status<>'trashed'`);
 for(const [observationId,keys] of selected){const row=read.get(observationId,process.memberId);if(!row){warnings.push('部分来源已不可用，未纳入结果。');continue;}const date=row.date as string|null;if(!inRange(date))continue;
 results.push({identity:JSON.stringify([row.canonicalKey||row.name,row.unit,row.site,row.side,row.modality,row.specimen,row.method,row.examinationMethod]),id:observationId,reportId:String(row.reportId),reportTitle:String(row.reportTitle),name:String(row.name),result:String(row.result),unit:row.unit as string|null,date,group:String(row.category||'未分组'),review:String(row.review||'unreviewed'),sourceKeys:[...keys],context:[row.site,row.side,row.modality,row.specimen,row.method,row.examinationMethod].filter(Boolean).join(' · ')});
 }
 results.sort((a,b)=>(a.date||'9999').localeCompare(b.date||'9999')||a.id.localeCompare(b.id));
 if(results.some(result=>!result.date))warnings.push('时间待确认的结果仍保留在明细中，未用于日期趋势。');
 if(results.some(result=>result.review!=='confirmed'))warnings.push('部分结果尚待核对或未纳入趋势，请结合原报告确认。');
 const reports=included.filter(source=>source.kind==='report').map(source=>getReportDetail(user,source.id,{includeDuplicateCandidates:false})).filter(report=>inRange(report.reportIssuedAt)).map(report=>({id:report.id,title:report.title,date:report.reportIssuedAt,sections:organizeProcessExportSections([...report.diagnoses.map(diagnosis=>({title:'报告诊断',text:diagnosis.diagnosisText})),...(['chiefComplaint','summary','findings','impression','recommendation'] as const).flatMap((key,index)=>report[key]?[{title:['主诉','报告结论','检查所见','印象','建议'][index],text:report[key]!}]:[]),...report.structuredSections.map(section=>({title:section.sectionKey==='checkup_final_conclusion'?'报告结论':section.sectionKey==='checkup_original_recommendation'?'原报告建议':section.title,text:section.content})),...report.morphologyFindings.map(finding=>({title:'形态发现',text:finding.rawText||[finding.findingName,finding.morphology,finding.comparisonText].filter(Boolean).join(' · ')}))])})).sort((a,b)=>(a.date||'9999').localeCompare(b.date||'9999')||a.id.localeCompare(b.id));
 const allowed=new Map(results.map(result=>[result.id,result]));
 const trends=results.length?computeTrendSeries({readOnly:true,memberId:process.memberId,userId:user.id,observationIds:results.map(result=>result.id)}).map(series=>({key:JSON.stringify([series.indicatorKey,series.unit]),name:series.name,unit:series.unit,points:series.points.filter(point=>allowed.has(point.observationId)&&allowed.get(point.observationId)!.date&&Number.isFinite(Date.parse(point.reportIssuedAt||''))).map(point=>({id:point.observationId,reportId:point.reportId,date:point.reportIssuedAt!,result:point.resultText,value:point.resultComparator?null:point.numericValue}))})):[];
 const details=buildProcessExportDetails(user,process,inRange,excluded),detailRefs=new Set(details.map(detail=>processExportRecordKey(detail.ref)));
 const payload={member,details,context:readDoctorContextForProcess(user,process),summary:process.summary,processId:id,memberId:process.memberId,title:process.title,sources,results,reports,records:process.records.filter(record=>!excluded.has(processExportRecordKey(record.ref))&&(inRange(record.date)||detailRefs.has(processExportRecordKey(record.ref)))),warnings:[...new Set(warnings)],trends};
 return {...payload,generatedAt:new Date().toISOString(),fingerprint:createHash('sha256').update(JSON.stringify(payload)).digest('hex')};
 });
}
