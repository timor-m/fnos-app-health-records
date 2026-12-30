import { getHealthDocumentBundle, listVaccinationDocuments } from './health-document.service';
import { setAgentToolCatalog } from './agent-tool-catalog';
import { processStages, processLifecycleLabels } from '../../shared/health-process';
import { getWechatGroup } from './wechat-group.service';
import { getAboutSummary } from './system.service';
import { readHealthRecordIndex } from './health-record-index.service';
import { getHealthProcessActivity } from './health-process-activity.service';
import { completeReminderWithExistingReport } from './health-process-reminder.service';
import * as governance from './indicator-normalization.service';
import * as candidates from './candidate-review.service';
import { describeObservationReference } from './observation-reference-rules.service';
import * as trendSnapshots from './trend-snapshot-query.service';
import * as healthObservations from './health-observation.service';
import * as clinical from './clinical-fact.service';
import { saveObservationDisplayOrder } from './observation-display-order.service';
import * as associations from './health-record-association.service';
import { associationRef } from './health-record-context.service';
import * as processTrash from './health-process-trash.service';
import { quickRecordProcess, getHealthProcessCare } from './health-process-care.service';
import { setMemberHidden } from './member-preferences.service';
import * as indicatorViews from './indicator-views.service';
import * as morphology from './morphology-finding.service';
import { listHealthRecordFeed } from './health-record-feed.service';
import { openAgentTransfer, agentUploadedFile } from './agent-file.service';
import { createUploadFromStagedFiles } from './upload.service';
import * as trendGroups from './trend-groups.service';
import * as examinations from './report-examination.service';
import * as symptoms from './symptom-episode.service';
import { getHealthEpisode } from './health-episode.service';
import * as doctor from './doctor-context.service';
import { buildProcessExport } from './health-process-export.service';
import { getAppConfig } from '../utils/runtime-config';
import { listProcessingJobs } from './upload.service';
import Ajv from 'ajv';
import type { RequestUser } from '../domain/request-user';
import { isAdministrator } from '../domain/request-user';
import { getDatabase } from '../database/client';
import { agentError, type AgentGrant } from './agent-access.service';
import * as members from './member.service';
import * as records from './records.service';
import * as measurements from './measurement.service';
import * as medications from './medication.service';
import * as vaccinations from './vaccination.service';
import * as processes from './health-record-process.service';
import * as sections from './report-structured-section.service';
import * as observations from './observation-field-overrides.service';
import * as notes from './report-note.service';
import * as trash from './health-record-trash.service';
import { createPublicSymptom } from './public-symptom.service';
import { createAgentObservation } from './agent-observation.service';
import { getOverview } from './health-overview.service';

type Schema=Record<string,unknown>;
export const stringField:Schema={type:'string',maxLength:20000};
const nullableString:Schema={type:['string','null'],maxLength:20000};
const numberField:Schema={type:['number','null']};
export const objectSchema=(properties:Record<string,Schema>,required:string[]=[]):Schema=>({type:'object',properties,required,additionalProperties:false});
const strings=(keys:string)=>Object.fromEntries(keys.split(' ').filter(Boolean).map(key=>[key,nullableString]));
const integers=(keys:string)=>Object.fromEntries(keys.split(' ').filter(Boolean).map(key=>[key,{type:'integer',minimum:0}]));
const arr=(items:Schema,maxItems=500):Schema=>({type:'array',items,maxItems});
const recordRef=objectSchema({kind:{enum:['report','medication_document','medication','intake','vaccination','symptom','measurement']},id:stringField},['kind','id']);
const uploadContext=objectSchema({...strings('processId reminderId'),relatedRecord:recordRef,ocrOnly:{type:'boolean'},imageOnly:{type:'boolean'}});
const relatedFields={processId:stringField,relatedRecords:arr(recordRef,100)};
const idSchema=objectSchema({id:stringField},['id']);
const memberSchema=objectSchema({memberId:{...stringField,minLength:1}},['memberId']);
const observationFields={examination:objectSchema({...strings('examinationType institution reportNumber specimen method sampledAt examinedAt issuedAt timeText')}),...strings('itemName itemCode canonicalKey examinedAt specimen sectionName resultText unit referenceText abnormalFlag method examinationModality measurementSite measurementLaterality'),numericValue:numberField,referenceLow:numberField,referenceHigh:numberField};
const reportFields=strings('title reportType reportIssuedAt examinedAt hospitalName departmentName summary findings impression recommendation');
export type AgentTool={name:string;description:string;scope:string;write:boolean;confirm?:boolean;admin?:boolean;fnosOnly?:boolean;asyncTask?:boolean;secretFields?:string[];allowEmptySecrets?:boolean;extraScopes?:string[];schema:Schema;run:(user:RequestUser,args:Record<string,any>,grant:AgentGrant)=>unknown};
const tools:AgentTool[]=[];
function register(name:string,description:string,scope:string,schema:Schema,run:AgentTool['run'],options:Partial<Pick<AgentTool,'confirm'|'admin'|'asyncTask'|'secretFields'|'allowEmptySecrets'>>={}) {tools.push({name,description,scope,schema,run,write:scope.endsWith(':write'),...options});}
register('list_members','列出本连接获准访问的成员','members:read',objectSchema({}),user=>membersList(user));
function membersList(user:RequestUser){return records.listMembers(user);}
register('get_overview','读取指定成员全域概览，不触发 AI 整理','overview:read',memberSchema,(u,a)=>getOverview(u,a.memberId));
register('search_reports','分页查询报告','reports:read',objectSchema({...strings('memberId cursor query reportType'),limit:{type:'integer',minimum:1,maximum:50}}),(u,a)=>records.listReports(u,a.limit??20,a));
register('get_report','读取报告详情和指标，不含原件及 OCR 全文','reports:read',idSchema,(u,a)=>records.getReportDetail(u,a.id));
register('update_report','编辑报告基础信息，必须携带读取到的版本','reports:write',objectSchema({id:stringField,...reportFields,...strings('bodyPart city clinicalDiagnosis hospitalBranch orderingDepartment performingDepartment purpose reportingDepartment visitType'),...integers('expectedSourceVersion')},['id','expectedSourceVersion']),(u,a)=>records.updateReportFields(u,a.id,a));
register('confirm_report','人工确认报告，改变核对状态','reports:write',idSchema,(u,a)=>records.confirmReportReady(u,a.id),{confirm:true});
register('create_report_observation','向报告补充一条指标','reports:write',objectSchema({reportId:stringField,...observationFields,...integers('expectedSourceVersion')},['reportId','itemName','expectedSourceVersion']),createAgentObservation);
register('update_report_observation','编辑指标结果和参考范围','reports:write',objectSchema({reportId:stringField,id:stringField,...observationFields,...integers('expectedSourceVersion')},['reportId','id','expectedSourceVersion']),(u,a)=>{observations.updateManualObservation(u,a.reportId,a.id,a);getDatabase().prepare("UPDATE observation_field_overrides SET fields_json=json_set(fields_json,'$._agentImported',1) WHERE observation_id=?").run(a.id);return {reportId:a.reportId,observationId:a.id};});
register('list_report_notes','读取报告补充记录','reports:read',idSchema,(u,a)=>notes.listReportNotes(u,a.id));
register('delete_report_note','删除报告补充记录','reports:write',objectSchema({reportId:stringField,id:stringField},['reportId','id']),(u,a)=>notes.deleteReportNote(u,a.reportId,a.id),{confirm:true});
register('create_report_section','添加报告原文分组','reports:write',objectSchema({reportId:stringField,...strings('sectionKey title content'),...integers('expectedSourceVersion')},['reportId','sectionKey','content','expectedSourceVersion']),(u,a)=>sections.createReportStructuredSection(u,a.reportId,a));
register('update_report_section','编辑报告原文分组','reports:write',objectSchema({id:stringField,...strings('sectionKey title content'),...integers('expectedSourceVersion')},['id','expectedSourceVersion']),(u,a)=>sections.updateReportStructuredSection(u,a.id,a));
register('delete_report_section','删除报告原文分组','reports:write',idSchema,(u,a)=>sections.deleteReportStructuredSection(u,a.id),{confirm:true});
const memberFields={...strings('displayName relationship birthDate sex bloodTypeAbo bloodTypeRh notes notesVersion careAllergies careHistory careMedications careBackgroundVersion')};
register('create_member','创建新成员，新成员不会自动扩展本连接范围','members:write',objectSchema(memberFields,['displayName','relationship']),(u,a)=>members.createMember(u,a),{confirm:true});
register('update_member','编辑成员资料与健康背景','members:write',objectSchema({id:stringField,...memberFields},['id']),(u,a)=>members.updateMember(u,a.id,a),{confirm:true});
register('list_measurements','查询成员测量记录','measurements:read',memberSchema,(u,a)=>measurements.listMeasurements(u,a.memberId));
register('get_measurement','查看测量读数和照片历史','measurements:read',idSchema,(u,a)=>measurements.getMeasurement(u,a.id));
const sample=objectSchema({canonicalKey:stringField,value:{type:'number'},unit:stringField,pairGroup:stringField,origin:stringField},['canonicalKey','value']);
const measurementFields={...relatedFields,...strings('memberId recordedAt channel templateId note requestKey externalRef'),device:objectSchema(strings('vendor model deviceId firmware')),samples:arr(sample,50)};
register('create_measurement','新增日常测量','measurements:write',objectSchema(measurementFields,['memberId','recordedAt','channel','samples']),(u,a)=>measurements.createMeasurement(u,a));
register('update_measurement','编辑日常测量，需 revision','measurements:write',objectSchema({id:stringField,...measurementFields,...integers('revision')},['id','revision','recordedAt','samples']),(u,a)=>measurements.updateMeasurement(u,a.id,a));
register('recent_measurement_height','查询最近身高','measurements:read',memberSchema,(u,a)=>measurements.recentMeasurementHeight(u,a.memberId));
register('list_medications','查询药品与服药概览','medications:read',objectSchema({...strings('memberId status')},['memberId']),(u,a)=>medications.listMedications(u,a));
register('get_medication','查看药品详情','medications:read',idSchema,(u,a)=>medications.getMedicationCourse(u,a.id));
const medicationFields={...relatedFields,sourceIntakeId:stringField,confirmed:{type:'boolean'},...strings('memberId medicationName specification dosageForm dose doseUnit frequency route instructions startedAt stoppedAt note status requestKey recordedAt occurredAt courseId takenAt amount amountUnit sourceMedicationId sourceReportId processId action reason'),...integers('revision')};
register('create_medication','登记用药','medications:write',objectSchema(medicationFields,['memberId','medicationName','startedAt','confirmed']),(u,a)=>medications.createMedicationCourse(u,a));
register('change_medication','调整、暂停或停止用药记录','medications:write',objectSchema({id:stringField,...medicationFields,...strings('changeType reason')},['id','revision','action','occurredAt']),(u,a)=>medications.changeMedicationCourse(u,a.id,a),{confirm:true});
register('create_medication_intake','登记实际服药','medications:write',objectSchema(medicationFields,['memberId','courseId']),(u,a)=>medications.createMedicationIntake(u,a));
register('update_medication_intake','编辑实际服药','medications:write',objectSchema({id:stringField,...medicationFields},['id','revision']),(u,a)=>medications.updateMedicationIntake(u,a.id,a));
register('list_vaccinations','查询接种','vaccinations:read',memberSchema,(u,a)=>vaccinations.listVaccinations(u,a.memberId));
register('get_vaccination','接种详情','vaccinations:read',idSchema,(u,a)=>vaccinations.getVaccination(u,a.id));
const vaccinationFields={...relatedFields,...strings('memberId vaccineName administeredAt nextDueAt doseNumber organizationName lotNumber manufacturer administrationSite note requestKey sourceReportId sourceFactId completedReminderId'),...integers('revision')};
register('create_vaccination','登记接种','vaccinations:write',objectSchema(vaccinationFields,['memberId','vaccineName','administeredAt']),(u,a)=>vaccinations.createVaccination(u,a));
register('update_vaccination','编辑接种','vaccinations:write',objectSchema({id:stringField,...vaccinationFields},['id','revision']),(u,a)=>vaccinations.updateVaccination(u,a.id,a));
register('create_symptom','登记症状','symptoms:write',objectSchema({...relatedFields,initialMeasurements:arr(objectSchema({...strings('kind value recordedAt')},['kind','value','recordedAt']),20),...strings('memberId name startedAt endedAt description note bodyPart requestKey processId onsetType progression triggerText relievingText associatedSymptomsText'),severity:{type:'integer',minimum:0,maximum:10}},['memberId','name']),(u,a)=>createPublicSymptom(u,a));
register('list_health_processes','分页读取健康历程，不触发 AI','processes:read',objectSchema({memberId:stringField,...strings('query cursor'),limit:{type:'integer',minimum:1,maximum:50}},['memberId']),(u,a)=>processes.listRecordProcessPage(u,a.memberId,a));
register('get_health_process','查看健康历程','processes:read',idSchema,(u,a)=>processes.getRecordProcess(u,a.id));
register('update_health_process','编辑健康历程','processes:write',objectSchema({id:stringField,lifecycle:objectSchema({status:{enum:Object.keys(processLifecycleLabels)},...strings('onsetAt endedAt')},['status']),stages:arr(objectSchema({ref:recordRef,stage:{enum:[...processStages,null]}},['ref','stage']),500),...strings('title summary fingerprint editToken')},['id','fingerprint','editToken']),(u,a)=>processes.updateRecordProcess(u,a.id,a));
register('list_trends','读取指标趋势','trends:read',memberSchema,(u,a)=>records.listTrendSeries(u,a.memberId));
register('list_reminders','读取提醒','reminders:read',memberSchema,(u,a)=>records.listReminders(u,a.memberId));
register('create_reminder','创建复查提醒','reminders:write',objectSchema({...strings('memberId title dueAt reportId requestKey')},['memberId','title']),(u,a)=>records.createReminder(u,a));
register('update_reminder','修改提醒状态','reminders:write',objectSchema({id:stringField,...strings('status dueAt note title')},['id']),(u,a)=>records.updateReminderStatus(u,a.id,a.status,a));
register('list_notifications','读取通知','notifications:read',memberSchema,(u,a)=>records.listAppNotifications(u,a.memberId));
register('update_notification','更新通知状态','notifications:write',objectSchema({id:stringField,status:stringField},['id','status']),(u,a)=>records.updateAppNotificationStatus(u,a.id,a.status));
register('list_trash','分页读取回收站','trash:read',objectSchema({memberId:stringField,...strings('cursor'),limit:{type:'integer',minimum:1,maximum:50}},['memberId']),(u,a)=>trash.listHealthTrash(u,a.memberId,a));

register('get_context','读取授权范围和部署信息','context:read',objectSchema({}),(u,_a,g)=>({members:membersList(u).map(m=>({id:m.id,displayName:m.displayName,permission:m.permission})),scopes:g.scopes,directScopes:g.directScopes,expiresAt:g.expiresAt,appVersion:getAppConfig().appVersion,deployment:getAppConfig().authMode,time:new Date().toISOString(),timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone}));
register('list_report_jobs','读取报告处理任务','reports:read',idSchema,(u,a)=>listProcessingJobs(u,a.id));
register('trash_report','报告移入回收站','reports:write',idSchema,(u,a)=>records.trashReport(u,a.id),{confirm:true});
register('restore_report','恢复报告','reports:write',idSchema,(u,a)=>records.restoreReport(u,a.id));
register('delete_report_observation','删除报告指标','reports:write',objectSchema({reportId:stringField,id:stringField},['reportId','id']),(u,a)=>observations.deleteManualObservation(u,a.reportId,a.id),{confirm:true});
register('get_report_examinations','查看检查时间与项目分组','reports:read',idSchema,(u,a)=>examinations.getReportExaminations(u,a.id));
register('save_report_note','新增或编辑报告补充记录','reports:write',objectSchema({reportId:stringField,noteId:stringField,contentText:stringField,assets:arr(objectSchema({...strings('id uploadToken')},[]),9),updatedAt:stringField},['reportId','contentText','assets']),(u,a)=>notes.saveReportNote(u,a.reportId,{contentText:a.contentText,assets:a.assets,updatedAt:a.updatedAt},a.noteId));
register('list_trend_groups','查看个人指标分组','trends:read',objectSchema({}),u=>trendGroups.listManagedTrendGroups(u));
register('save_trend_group','新增或编辑个人指标分组','trends:write',objectSchema({key:stringField,name:stringField,indicatorKeys:arr(stringField,200)},['name','indicatorKeys']),(u,a)=>trendGroups.savePersonalTrendGroup(u,{name:a.name,indicatorKeys:a.indicatorKeys},a.key));
register('delete_trend_group','删除个人指标分组','trends:write',objectSchema({key:stringField},['key']),(u,a)=>trendGroups.deletePersonalTrendGroup(u,a.key),{confirm:true});
register('set_trend_pin','关注或取消关注指标','trends:write',objectSchema({memberId:stringField,indicatorKey:stringField,unit:nullableString,pinned:{type:'boolean'}},['memberId','indicatorKey','pinned']),(u,a)=>records.updateTrendPin(u,a,a.pinned));
register('get_doctor_context','查看历程就诊背景和诉求','processes:read',idSchema,(u,a)=>doctor.readDoctorContext(u,a.id));
register('update_doctor_context','修改历程就诊背景和诉求','processes:write',objectSchema({id:stringField,...strings('memberId version allergies history medications concern requestKey')},['id','memberId','version']),(u,a)=>doctor.updateDoctorContext(u,a.id,a),{confirm:true});
register('get_visit_materials','读取可打印就诊资料','processes:read',objectSchema({id:stringField,...strings('from to'),excluded:arr(stringField)},['id']),(u,a)=>buildProcessExport(u,a.id,a));
register('get_symptom','查看症状所属病程和变化','symptoms:read',idSchema,(u,a)=>{
 const row=getDatabase().prepare('SELECT episode_id AS episodeId FROM health_process_symptoms WHERE id=? AND deleted_at IS NULL').get(a.id);if(!row)agentError('症状不存在',404);return {symptomId:a.id,episode:getHealthEpisode(u,String(row.episodeId))};
});
const symptomFields={...strings('name startedAt endedAt onsetType progression bodyPart description triggerText relievingText associatedSymptomsText requestKey'),...integers('version'),severity:{type:['number','null']}};
register('create_process_symptom','在病程中新增症状','symptoms:write',objectSchema({episodeId:stringField,...symptomFields},['episodeId','name']),(u,a)=>symptoms.createProcessSymptom(u,a.episodeId,a));
register('update_symptom','编辑症状','symptoms:write',objectSchema({episodeId:stringField,id:stringField,...symptomFields},['episodeId','id','version']),(u,a)=>symptoms.updateProcessSymptom(u,a.episodeId,a.id,a));
register('retract_symptom','撤回症状','symptoms:write',objectSchema({episodeId:stringField,id:stringField,...integers('version')},['episodeId','id','version']),(u,a)=>symptoms.retractProcessSymptom(u,a.episodeId,a.id,a),{confirm:true});
const symptomUpdate={...strings('recordedAt change measurementUnit description requestKey'),severity:numberField,temperatureValue:numberField,measurementValue:numberField,...integers('version')};
register('create_symptom_update','追加症状变化或体温','symptoms:write',objectSchema({episodeId:stringField,symptomId:stringField,...symptomUpdate},['episodeId','symptomId','recordedAt']),(u,a)=>symptoms.createProcessSymptomUpdate(u,a.episodeId,a.symptomId,a));
register('correct_symptom_update','更正症状变化','symptoms:write',objectSchema({episodeId:stringField,symptomId:stringField,id:stringField,...symptomUpdate},['episodeId','symptomId','id','version']),(u,a)=>symptoms.correctProcessSymptomUpdate(u,a.episodeId,a.symptomId,a.id,a));
register('retract_symptom_update','撤回症状变化','symptoms:write',objectSchema({episodeId:stringField,symptomId:stringField,id:stringField,...integers('version')},['episodeId','symptomId','id','version']),(u,a)=>symptoms.retractProcessSymptomUpdate(u,a.episodeId,a.symptomId,a.id,a),{confirm:true});
register('get_medication_intake','读取服药详情','medications:read',idSchema,(u,a)=>medications.getMedicationIntake(u,a.id));
register('list_medication_documents','查询药单','medications:read',memberSchema,(u,a)=>medications.listMedicationDocuments(u,a));
register('list_historical_medications','查询来源报告的用药记录','medications:read',memberSchema,(u,a)=>medications.listHistoricalMedications(u,a.memberId));
register('trash_vaccination','接种移入回收站','vaccinations:write',objectSchema({id:stringField,...integers('revision')},['id','revision']),(u,a)=>trash.trashVaccination(u,a.id,a),{confirm:true});
register('restore_vaccination','恢复接种','vaccinations:write',objectSchema({id:stringField,...integers('revision')},['id','revision']),(u,a)=>trash.restoreVaccination(u,a.id,a));


register('create_file_upload','申请报告文件上传，40 MB 以内，通过返回的传输端点发送二进制','files:write',objectSchema({memberId:stringField,originalName:stringField,size:{type:'integer',minimum:1,maximum:41943040}},['memberId','originalName','size']),(_u,a,g)=>{return openAgentTransfer(g,a as {memberId:string;originalName:string;size:number});});
register('import_uploaded_reports','将已上传文件导入报告识别流程，多文件需应用确认','files:write',objectSchema({memberId:stringField,handles:{...arr(stringField,1000),minItems:1,uniqueItems:true},requestKey:stringField,context:uploadContext},['memberId','handles','requestKey']),(u,a,g)=>{if(!g.scopes.includes('reports:write'))agentError('缺少报告写入权限',403);return createUploadFromStagedFiles(u,a.memberId,a.handles.map((id:string)=>agentUploadedFile(g,id,a.memberId)),a.requestKey,a.context);},{asyncTask:true});
register('set_member_hidden','隐藏或显示成员入口','members:write',objectSchema({memberId:stringField,hidden:{type:'boolean'}},['memberId','hidden']),(u,a)=>setMemberHidden(u,a.memberId,a.hidden));
register('list_health_records','分页查询统一健康记录，包含日常记录摘要','records:read',objectSchema({...strings('memberId category query cursor'),limit:{type:'integer',minimum:1,maximum:50}},['memberId']),(u,a)=>listHealthRecordFeed(u,a as Parameters<typeof listHealthRecordFeed>[1]));
register('list_indicator_views','查询指标视图','trends:read',memberSchema,(u,a)=>indicatorViews.listIndicatorViews(u,a.memberId));
register('get_indicator_view','读取指标视图','trends:read',idSchema,(u,a)=>indicatorViews.readIndicatorView(u,a.id));
register('get_indicator_view_trends','读取指标视图趋势','trends:read',objectSchema({id:stringField,reportType:nullableString},['id']),(u,a)=>indicatorViews.indicatorViewTrends(u,a.id,a.reportType));
register('save_indicator_view','创建、修改、回收或恢复指标视图，回收需应用确认','trends:write',objectSchema({...strings('memberId id name requestKey action rangeMode'),...integers('expectedVersion'),results:arr(objectSchema({id:stringField,...integers('reportVersion')},['id','reportVersion'])),sourceIds:arr(stringField)},['memberId','requestKey']),(u,a)=>indicatorViews.saveIndicatorView(u,a.memberId,a));
register('indicator_view_history','查询视图指标的历史范围','trends:read',objectSchema({memberId:stringField,ids:arr(stringField),includeHistory:{type:'boolean'}},['memberId','ids']),(u,a)=>indicatorViews.indicatorViewHistory(u,a.memberId,a.ids,a.includeHistory??true));
register('list_morphology_trends','查看形态随访趋势','trends:read',memberSchema,(u,a)=>morphology.listMorphologyTracking(u,a.memberId));



register('get_record_associations','查看记录关联和所属健康历程','processes:read',objectSchema({subject:recordRef},['subject']),(u,a)=>associations.getRecordAssociations(u,associationRef(a.subject)));
register('change_record_associations','添加或解除健康记录关联','processes:write',objectSchema({subject:recordRef,records:arr(recordRef,20),action:{enum:['attach','detach']},requestKey:stringField},['subject','records','action']),(u,a)=>associations.changeRecordAssociations(u,a as Parameters<typeof associations.changeRecordAssociations>[1]));
register('add_process_records','加入健康历程','processes:write',objectSchema({id:stringField,...strings('fingerprint editToken requestKey'),records:arr(recordRef,20)},['id','fingerprint','editToken','records']),(u,a)=>processes.addProcessRecords(u,a.id,a));
register('remove_process_record','从健康历程移出记录','processes:write',objectSchema({id:stringField,...strings('fingerprint editToken requestKey'),record:recordRef},['id','fingerprint','editToken','record']),(u,a)=>processes.removeProcessRecord(u,a.id,a));
register('get_process_care','读取历程照护及用药、症状信息','processes:read',idSchema,(u,a)=>getHealthProcessCare(u,a.id));
register('quick_record_process','历程内快速追加症状或服药','processes:write',objectSchema({id:stringField,...strings('kind target fingerprint symptomId courseId recordedAt takenAt change measurementUnit description medicationName amount amountUnit note requestKey'),severity:numberField,temperatureValue:nullableString,measurementValue:nullableString},['id','kind','target','fingerprint','recordedAt']),(u,a)=>quickRecordProcess(u,a.id,a));
register('trash_health_process','健康历程移入回收站','processes:write',objectSchema({id:stringField,...strings('fingerprint editToken requestKey')},['id','fingerprint','editToken']),(u,a)=>processTrash.trashHealthProcess(u,a.id,a),{confirm:true});
register('restore_health_process','恢复健康历程','processes:write',objectSchema({id:stringField,...integers('revision'),requestKey:stringField},['id','revision']),(u,a)=>processTrash.mutateHealthProcessTrash(u,a.id,a,'restore'));
register('save_report_examination','保存指标检查时间分组','reports:write',objectSchema({reportId:stringField,...strings('id requestKey'),...integers('version reportVersion'),observationIds:arr(stringField,2000),examination:objectSchema({...strings('examinationType institution reportNumber specimen method sampledAt examinedAt issuedAt timeText')})},['reportId','requestKey','version','reportVersion','observationIds','examination']),(u,a)=>examinations.saveReportExamination(u,a.reportId,a));
const clinicalFields={...strings('sectionName diagnosisType diagnosisText diagnosisCode codeSystem context medicationName genericName specification dosageForm dose doseUnit frequency route duration quantity quantityUnit instructions procedureType procedureName procedureCode bodyPart performedAt resultText vaccineName doseNumber manufacturer lotNumber administeredAt administrationSite nextDueAt invoiceNumber currency category itemName requestKey'),isPrimary:{type:'boolean'},...integers('expectedSourceVersion'),totalAmount:numberField,insuranceAmount:numberField,selfPayAmount:numberField,amount:numberField};
register('create_clinical_fact','新增报告诊断、用药、治疗、接种或费用条目','reports:write',objectSchema({reportId:stringField,type:{enum:clinical.clinicalFactTypes},...clinicalFields},['reportId','type','expectedSourceVersion']),(u,a)=>clinical.createClinicalFact(u,a.reportId,a.type,a));
register('update_clinical_fact','编辑报告专属条目','reports:write',objectSchema({id:stringField,type:{enum:clinical.clinicalFactTypes},...clinicalFields},['id','type','expectedSourceVersion']),(u,a)=>clinical.updateClinicalFact(u,a.type,a.id,a));
register('delete_clinical_fact','删除报告专属条目','reports:write',objectSchema({id:stringField,type:{enum:clinical.clinicalFactTypes}},['id','type']),(u,a)=>clinical.deleteClinicalFact(u,a.type,a.id),{confirm:true});
const findingFields={...strings('organ region laterality findingType findingName presence sizeUnit morphology classificationSystem classificationValue classificationText rawText requestKey'),...integers('findingCount sourcePageNumber expectedSourceVersion'),sizeLength:numberField,sizeWidth:numberField,sizeHeight:numberField};
register('create_morphology_finding','补录报告形态发现','reports:write',objectSchema({reportId:stringField,...findingFields},['reportId','organ','findingType','findingName','expectedSourceVersion']),(u,a)=>morphology.createMorphologyFinding(u,a.reportId,a));
register('update_morphology_finding','编辑报告形态发现','reports:write',objectSchema({id:stringField,...findingFields},['id','expectedSourceVersion']),(u,a)=>morphology.updateMorphologyFinding(u,a.id,a));
register('set_morphology_tracking','设置形态随访关联','reports:write',objectSchema({id:stringField,...strings('mode trackingGroupId')},['id','mode']),(u,a)=>morphology.setMorphologyTracking(u,a.id,a));
register('set_observation_display_order','按页调整指标顺序或恢复自动顺序','reports:write',objectSchema({reportId:stringField,...integers('expectedSourceVersion'),expectedOrderRevision:nullableString,pages:{type:'object',maxProperties:1000,additionalProperties:arr(stringField,2000)}},['reportId','expectedSourceVersion','expectedOrderRevision','pages']),(u,a)=>saveObservationDisplayOrder(u,a.reportId,a));
register('list_duplicate_reports','查看成员重复报告组','reports:read',memberSchema,(u,a)=>records.listDuplicateReportGroups(u,a.memberId));
register('list_report_candidates','查询报告未匹配原文候选和处理状态','reports:read',objectSchema({jobId:stringField},['jobId']),(u,a)=>candidates.listCandidateReviews(u,a.jobId));
register('get_observation_reference','读取参考范围规则及适用条件','reports:read',objectSchema({reportId:stringField,observationId:stringField},['reportId','observationId']),(u,a)=>{const report=records.getReportDetail(u,a.reportId);if(!report.observations.some(o=>o.id===a.observationId))agentError('指标不属于该报告',404);return describeObservationReference(a.reportId,a.observationId);});
const trendFilters={...strings('memberId reportType query group section cursor'),attention:{enum:['all','attention','unflagged','abnormal','near_boundary']},pin:{enum:['all','only','exclude']},limit:{type:'integer',minimum:1,maximum:100},...integers('version')};
register('query_trend_series','按来源和分组查询趋势序列','trends:read',objectSchema(trendFilters,['memberId']),(u,a)=>trendSnapshots.queryTrendSnapshotSeries(u,a.memberId,a));
register('list_process_observations','分页读取历程症状、体温和服药观察','processes:read',objectSchema({id:stringField,...strings('kind cursor'),limit:{type:'integer',minimum:1,maximum:100}},['id']),(u,a)=>healthObservations.listProcessObservations(u,a.id,a));
const observationRef=objectSchema({kind:{enum:['symptom','intake']},id:stringField},['kind','id']);
register('get_health_observation','读取一条健康观察','processes:read',objectSchema({memberId:stringField,processId:stringField,ref:observationRef},['memberId','ref']),(u,a)=>healthObservations.readHealthObservation(u,a.ref,a.memberId,a.processId));
register('correct_health_observation','更正症状、体温或服药观察','processes:write',objectSchema({memberId:stringField,processId:stringField,ref:observationRef,...strings('recordedAt change measurementValue measurementUnit temperatureValue description amount amountUnit requestKey'),severity:numberField,...integers('revision')},['memberId','ref','revision']),(u,a)=>healthObservations.correctHealthObservation(u,a.ref,a));
register('symptom_continuation_candidates','查询症状续记候选','symptoms:read',objectSchema({...strings('memberId name cursor processId'),limit:{type:'integer',minimum:1,maximum:50}},['memberId','name']),(u,a)=>healthObservations.symptomContinuationCandidates(u,a));
register('continue_symptom_observation','为已有症状追加观察','symptoms:write',objectSchema({id:stringField,...strings('memberId processId recordedAt change measurementValue measurementUnit temperatureValue description requestKey'),severity:numberField},['id','memberId','recordedAt']),(u,a)=>healthObservations.continueSymptomObservation(u,a.id,a));
register('search_indicator_catalog','搜索标准指标目录','maintenance:read',objectSchema({query:stringField}),(u,a)=>governance.searchIndicatorCatalog(u,a.query??''),{admin:true});
register('search_report_indicator_catalog','搜索报告可关联标准指标','reports:read',objectSchema({reportId:stringField,query:stringField},['reportId']),(u,a)=>governance.searchReportIndicatorCatalog(u,a.reportId,a.query??''));
register('compare_duplicate_reports','对比两份报告','reports:read',objectSchema({reportId:stringField,candidateReportId:stringField},['reportId','candidateReportId']),(u,a)=>records.getReportDuplicateComparison(u,a.reportId,a.candidateReportId));
register('get_process_activity','查看健康历程活动时间轴','processes:read',objectSchema({id:stringField,timeZone:stringField},['id']),(u,a)=>getHealthProcessActivity(u,a.id,a.timeZone??'Asia/Shanghai'));
register('get_process_followups','查询健康历程关联提醒','processes:read',idSchema,(u,a)=>{const process=processes.getRecordProcess(u,a.id);return records.listReminders(u,process.memberId,process);});
register('complete_reminder_with_record','选择已有记录完成复查并关联资料','reminders:write',objectSchema({id:stringField,memberId:stringField,record:recordRef,...strings('processId fingerprint editToken requestKey')},['id','memberId','record']),(u,a)=>completeReminderWithExistingReport(u,a.id,a));

register('get_report_summary','读取授权成员的报告数量摘要','reports:read',memberSchema,(u,a)=>records.getReportSummaryStats(u,a.memberId));
register('get_report_original_status','查询原件导出状态','reports:read',idSchema,(u,a)=>records.getReportOriginalExportStatus(u,a.id));
register('get_record_index','分页查询健康记录分类索引','records:read',objectSchema({memberId:stringField,...strings('kind q name cursor'),limit:{type:'integer',minimum:1,maximum:100}},['memberId']),(u,a)=>readHealthRecordIndex(u,a.memberId,a));

register('get_about','读取应用版本与帮助信息','context:read',objectSchema({}),()=>getAboutSummary(getAppConfig().accessMode));
register('list_pending_examinations','读取待核对的检查分组','trends:read',memberSchema,(u,a)=>examinations.listPendingExaminationReports(u,a.memberId));
register('get_report_duplicate_candidates','查询报告重复候选','reports:read',idSchema,(u,a)=>records.getReportDuplicateCandidates(u,a.id));
register('link_indicator_view','关联或解除指标视图与健康历程','trends:write',objectSchema({...strings('memberId id processId expectedProcessToken requestKey'),...integers('expectedVersion'),remove:{type:'boolean'}},['memberId','id','processId','expectedProcessToken','requestKey','expectedVersion','remove']),(u,a)=>indicatorViews.linkIndicatorView(u,a.memberId,a));

// These existing services own a SQLite transaction or physical-file workflow.
// Execute outside the operation transaction; persist running first and never replay an uncertain result.
register('get_community_help','读取社区帮助入口','context:read',objectSchema({}),()=>getWechatGroup());
register('get_document_bundle','读取资料分组及来源报告','records:read',objectSchema({id:stringField,includeDetail:{type:'boolean'}},['id']),(u,a,g)=>{if(a.includeDetail)assertAgentTool(g,findAgentTool('get_report'),u);return getHealthDocumentBundle(u,a.id,a.includeDetail??false);});
register('list_vaccination_documents','查询接种原件资料','vaccinations:read',memberSchema,(u,a)=>listVaccinationDocuments(u,a.memberId));
const legacyTransactionTools=new Set('update_report delete_report_observation update_report_section delete_report_section save_report_note delete_report_note create_clinical_fact update_clinical_fact delete_clinical_fact create_morphology_finding update_morphology_finding set_morphology_tracking'.split(' '));
for(const tool of tools)if(legacyTransactionTools.has(tool.name))tool.asyncTask=true;

const extraScopesByTool:Record<string,string[]>={import_uploaded_reports:['reports:write']};
for(const tool of tools)tool.extraScopes=extraScopesByTool[tool.name]??[];
register('list_capabilities','列出本连接可用能力及读写属性','context:read',objectSchema({}),(u,_a,g)=>listAgentTools(g,u).map(tool=>({name:tool.name,description:tool.description,readOnly:tool.annotations.readOnlyHint})));

const ajv=new Ajv({allErrors:false,strict:false});
const validators=new Map(tools.map(tool=>[tool.name,ajv.compile(tool.schema)]));
export function needsAgentConfirmation(tool:AgentTool, args:Record<string,unknown>, grant:AgentGrant) {
 if (tool.confirm || tool.secretFields?.length || !grant.directScopes.includes(tool.scope)) return true;
 if (tool.extraScopes?.some(scope=>scope.endsWith(':write') && !grant.directScopes.includes(scope))) return true;
 return (tool.name==='import_uploaded_reports' && Array.isArray(args.handles) && args.handles.length>1)
   || (tool.name==='save_indicator_view' && args.action==='trash');
}
export function agentToolDefinitions(){return tools;}
export function findAgentTool(name:string){const tool=tools.find(t=>t.name===name);if(!tool)agentError('工具不存在',404);return tool;}
export function validateAgentArguments(tool:AgentTool,args:unknown):asserts args is Record<string,any>{if(!validators.get(tool.name)!(args))agentError('工具参数无效，请核对字段与类型');}
export function assertAgentTool(grant:AgentGrant,tool:AgentTool,user:RequestUser){if(tool.scope!=='context:read'&&(!grant.toolNames.includes(tool.name)||!grant.scopes.includes(tool.scope)||tool.extraScopes?.some(scope=>!grant.scopes.includes(scope))))agentError('连接未获准使用该能力',403);if(tool.fnosOnly&&getAppConfig().authMode==='local')agentError('此维护能力仅适用于飞牛环境',403);if(tool.admin&&!isAdministrator(user))agentError('当前账号无管理员权限',403);}
export function listAgentTools(grant:AgentGrant,user:RequestUser){return tools.filter(tool=>(tool.scope==='context:read'||grant.scopes.includes(tool.scope)&&grant.toolNames.includes(tool.name))&&(!tool.extraScopes||tool.extraScopes.every(scope=>grant.scopes.includes(scope)))&&(!tool.admin||isAdministrator(user))&&(!tool.fnosOnly||getAppConfig().authMode!=='local')&&(!tool.name.includes('local_account')||getAppConfig().authMode==='local')).map(tool=>({name:tool.name,description:tool.description,inputSchema:tool.write?{...tool.schema,properties:{...(tool.schema.properties as object),requestId:{type:'string',minLength:8,maxLength:160}},required:[...(tool.schema.required as string[]),'requestId']}:tool.schema,annotations:{readOnlyHint:!tool.write,destructiveHint:!!tool.confirm||tool.name==='save_indicator_view',idempotentHint:tool.write,openWorldHint:tool.name.includes('feedback')||['list_ai_models','test_ai_connection','test_ai_enhanced','queue_report_ai','queue_ai_batch','organize_health_process'].includes(tool.name)}}));}
export function agentObjectVersion(){return Number((getDatabase().prepare('PRAGMA data_version').get() as {data_version:number}).data_version);}

setAgentToolCatalog(tools);
