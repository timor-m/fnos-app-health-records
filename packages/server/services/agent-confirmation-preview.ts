import { getDatabase } from '../database/client';
import type { AgentGrant } from './agent-access.service';
const labels:Record<string,string>={action:'操作',careAllergies:'过敏史',careHistory:'病史',careMedications:'常用药物',allergies:'过敏史',history:'病史',medications:'常用药物',concern:'就诊诉求',medicationName:'药品名称',dose:'单次用量',frequency:'频次',title:'标题',reportType:'报告类型',reportIssuedAt:'报告日期',examinedAt:'检查时间',hospitalName:'机构',departmentName:'科室',summary:'摘要',findings:'所见',impression:'印象',recommendation:'建议',displayName:'显示名称',relationship:'关系',birthDate:'出生日期',name:'名称',contentText:'内容',dueAt:'到期时间',status:'状态',enabled:'启用',baseUrl:'服务地址',textModel:'文本模型',visionModel:'视觉模型',permission:'共享权限',disabled:'停用账号'};
const reportColumns:Record<string,string>={title:'title',reportType:'report_type',reportIssuedAt:'report_issued_at',examinedAt:'examined_at',hospitalName:'hospital_name_raw',departmentName:'visit_department',summary:'summary',findings:'findings',impression:'impression',recommendation:'recommendation'};
export function agentConfirmationPreview(grant:AgentGrant,tool:string,args:Record<string,any>){
 const db=getDatabase(),reportId=args.reportId??(tool.includes('report')?args.id:undefined);
 const row=typeof reportId==='string'?db.prepare('SELECT * FROM reports WHERE id=?').get(reportId):undefined;
 const before=row&&grant.memberIds.includes(String(row.member_id))?row:undefined;
 const targetSql:Record<string,string>={
  change_medication:'SELECT member_id,medication_name AS title FROM medication_courses WHERE id=?',
  trash_vaccination:'SELECT member_id,vaccine_name AS title FROM health_vaccinations WHERE id=?',
  update_member:'SELECT id AS member_id,NULL AS title FROM health_members WHERE id=?',
  update_doctor_context:'SELECT member_id,NULL AS title FROM health_record_processes WHERE id=?',
  save_indicator_view:'SELECT member_id,name AS title FROM indicator_views WHERE id=?',
 };
 const target=targetSql[tool]&&typeof args.id==='string'?db.prepare(targetSql[tool]).get(args.id):null;
 const memberId=target?.member_id??before?.member_id??args.memberId;
 const member=typeof memberId==='string'&&grant.memberIds.includes(memberId)?db.prepare('SELECT display_name FROM health_members WHERE id=?').get(memberId):undefined;
 const changes=Object.entries(args).filter(([key,value])=>labels[key]&&['string','number','boolean'].includes(typeof value)).map(([key,value])=>({label:labels[key],before:before&&reportColumns[key]?before[reportColumns[key]]??null:null,after:value}));
 const counts=Object.entries({handles:'已上传文件',records:'关联记录',reportIds:'报告',groups:'分组'}).flatMap(([key,label])=>Array.isArray(args[key])?[{label,count:args[key].length}]:[]);
 return {targetTitle:member&&target?.title?String(target.title):null,memberName:member?String(member.display_name):null,reportTitle:before?String(before.title):null,changes,counts,external:null};
}
