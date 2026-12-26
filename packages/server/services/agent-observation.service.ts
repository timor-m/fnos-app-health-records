import { getReportExaminations, saveReportExamination } from './report-examination.service';
import { ensureBuiltinIndicatorCatalog, convertUnit } from './indicator-normalization.service';
import { createError } from 'h3';
import { getDatabase, runInTransaction } from '../database/client';
import type { RequestUser } from '../domain/request-user';
import { assertMemberManage } from './member.service';
import { createManualObservation } from './observation-field-overrides.service';
import { getReportDetail } from './records.service';

function invalid(message:string):never{throw createError({statusCode:400,statusMessage:message});}
function validateObservation(row:Record<string,unknown>){
  if(typeof row.itemName!=='string'||!row.itemName.trim())invalid('指标名称不能为空');
  if(row.numericValue!=null&&(typeof row.numericValue!=='number'||!Number.isFinite(row.numericValue)))invalid('指标数值无效');
  if(row.numericValue==null&&(typeof row.resultText!=='string'||!row.resultText.trim()))invalid('请填写定量或定性结果');
  if(row.numericValue!=null&&typeof row.resultText==='string'&&/^(阴性|阳性|未检出|negative|positive)$/i.test(row.resultText.trim()))invalid('数值结果与定性结果冲突');
  // Validate explicit dictionary identities before the shared normalization service uses them.
  if(row.canonicalKey!=null){
   const catalog=getDatabase().prepare('SELECT default_unit,value_type FROM indicator_catalog WHERE canonical_key=?').get(String(row.canonicalKey));
   if(!catalog)invalid('标准指标不存在');
   if(catalog.value_type==='numeric'&&row.numericValue==null)invalid('定量标准指标需要数值结果');
   if(catalog.value_type!=='numeric'&&row.numericValue!=null)invalid('定性标准指标不能使用定量结果');
   if(row.numericValue!=null&&catalog.default_unit&&(!row.unit||convertUnit(String(row.canonicalKey),Number(row.numericValue),String(row.unit),String(catalog.default_unit))===null))invalid('指标单位与标准指标不兼容');
  }
}

export function createAgentObservation(user:RequestUser,row:Record<string,unknown>){
 const reportId=String(row.reportId);
 const report=getReportDetail(user,reportId);
 assertMemberManage(user,report.memberId);
 ensureBuiltinIndicatorCatalog();
 validateObservation(row);
 return runInTransaction(getDatabase(),()=>{
  const current=getDatabase().prepare('SELECT source_version AS version FROM reports WHERE id=?').get(reportId)!;
  if(current.version!==row.expectedSourceVersion)throw createError({statusCode:409,statusMessage:'报告已变化，请重新读取'});
  const id=createManualObservation(user,reportId,{...row,resultText:row.resultText??String(row.numericValue),method:row.method??null});
  getDatabase().prepare("UPDATE observation_field_overrides SET fields_json=json_set(fields_json,'$._agentImported',1,'$.method',?) WHERE observation_id=?").run(typeof row.method==='string'?row.method:null,id);
  getDatabase().prepare('UPDATE observations SET method=? WHERE id=?').run(typeof row.method==='string'?row.method:null,id);
  const examination=row.examination??((row.examinedAt||row.specimen)?{examinedAt:row.examinedAt,specimen:row.specimen}:null);
  if(examination){const state=getReportExaminations(user,reportId);saveReportExamination(user,reportId,{version:state.version,reportVersion:state.reportVersion,requestKey:'mcp_'+id,observationIds:[id],examination});}
  return {reportId,observationIds:[id]};
 });
}
