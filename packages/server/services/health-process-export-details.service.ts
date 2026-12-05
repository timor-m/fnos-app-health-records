import {getDatabase} from '../database/client';
import {careRecords} from './health-process-care.service';
import {getVaccination} from './vaccination.service';
import {getMeasurement} from './measurement.service';
import {healthSymptomChangeLabels} from '../../shared/health-events';
import {medicationActionLabels,medicationStatusLabels,type MedicationFields} from '../../shared/medications';
import {measurementChannelLabels} from '../../shared/measurements';
import {formatMedicationFrequency} from '../../shared/medication-frequency';
import {isTemperatureMeasurement} from '../../shared/symptom-measurements';
import type {HealthProcessDetail} from '../../shared/health-process';
import type {ProcessExportDetail} from '../../shared/health-process-export';
import type {RequestUser} from '../domain/request-user';
const fields=(values:Array<[string,unknown]>)=>values.filter(([,value])=>value!==null&&value!==undefined&&value!=='').map(([label,value])=>({label,value:String(value)}));
const medicationFields=(item:MedicationFields)=>fields([['药品',item.medicationName],['规格',item.specification],['剂型',item.dosageForm],['计划剂量',[item.dose,item.doseUnit].filter(Boolean).join(' ')],['频次',formatMedicationFrequency(item.frequency)],['途径',item.route],['用药说明',item.instructions]]);
export function processExportRecordKey(ref:HealthProcessDetail['records'][number]['ref']){return ['report','medication_document'].includes(ref.kind)?'report:'+ref.id:'record:'+ref.kind+':'+ref.id;}
export function buildProcessExportDetails(user:RequestUser,process:HealthProcessDetail,inRange:(date:string|null)=>boolean,excluded:Set<string>):ProcessExportDetail[]{
 const scoped={...process,records:process.records.filter(record=>!excluded.has(processExportRecordKey(record.ref)))},source=careRecords(user,scoped,{reports:false,summary:false});
 const details:ProcessExportDetail[]=[];
 for(const symptom of source.symptoms){
 const updates=symptom.updates.filter(update=>inRange(update.recordedAt));if(!inRange(symptom.startedAt)&&!updates.length)continue;
 const entries=updates.map(update=>({id:update.id,date:update.recordedAt,title:'症状记录',fields:fields([['变化',update.change?healthSymptomChangeLabels[update.change]:null],['体温',update.temperatureValue?update.temperatureValue+' ℃':null],['测量',[update.measurementValue,update.measurementUnit].filter(Boolean).join(' ')],['严重程度',update.severity===null?null:update.severity+'/10'],['描述',update.description]])}));
 const temperature=updates.flatMap(update=>{const value=update.temperatureValue??update.measurementValue,unit=update.temperatureValue?'℃':update.measurementUnit;return value&&isTemperatureMeasurement(value,unit)?[{id:update.id,date:update.recordedAt,result:String(value),value:Number(value)}]:[];});
 details.push({key:'symptom:'+symptom.id,ref:{kind:'symptom',id:symptom.id},title:symptom.name,category:'symptom',fields:fields([['开始时间',symptom.startedAt],['部位',symptom.bodyArea],['起始严重程度',symptom.severity===null?null:symptom.severity+'/10'],['频率',symptom.frequency],['症状描述',symptom.description],['诱因',symptom.triggerText],['缓解因素',symptom.relievingText],['伴随症状',symptom.associatedSymptomsText]]),entries,temperature});
 }
 const intakes=source.intakes.filter(intake=>inRange(intake.takenAt)&&!excluded.has('record:intake:'+intake.id));
 const intakeEntry=(intake:typeof intakes[number])=>({id:intake.id,date:intake.takenAt,title:'实际用药记录',fields:fields([['药品',intake.medicationName],['规格',intake.specification],['剂型',intake.dosageForm],['实际用量',intake.amount+' '+(intake.amountUnit||'')],['途径',intake.route],['备注',intake.note]])});
 const includedIntakes=new Set<string>();
 for(const course of source.courses){const changes=course.changes.filter(change=>inRange(change.occurredAt)),taken=intakes.filter(intake=>intake.courseId===course.id);
 if(!changes.length&&!taken.length&&!inRange(course.startedAt))continue;
 taken.forEach(intake=>includedIntakes.add(intake.id));
 const entries=[...changes.map(change=>({id:change.id,date:change.occurredAt,title:'用药方案 · '+medicationActionLabels[change.action],fields:[...medicationFields(change.snapshot),...fields([['当时状态',medicationStatusLabels[change.snapshot.status]],['备注',change.note]])]})),...taken.map(intakeEntry)].sort((a,b)=>(a.date||'').localeCompare(b.date||'')||a.id.localeCompare(b.id));
 details.push({key:'medication:'+course.id,ref:{kind:'medication',id:course.id},title:course.medicationName,category:'medication',fields:fields([['开始时间',course.startedAt],['来源',course.source?.reportTitle]]),entries,temperature:[]});}
 for(const intake of intakes.filter(item=>!includedIntakes.has(item.id)))details.push({key:'intake:'+intake.id,ref:{kind:'intake',id:intake.id},title:intake.medicationName,category:'medication',fields:[],entries:[intakeEntry(intake)],temperature:[]});
 for(const record of scoped.records){if(record.ref.kind==='vaccination'){
 const entry=getVaccination(user,record.ref.id);if(!inRange(entry.administeredAt))continue;
 details.push({key:'vaccination:'+entry.id,ref:record.ref,title:entry.vaccineName,category:'vaccination',fields:[],entries:[{id:entry.id,date:entry.administeredAt,title:'实际接种记录',fields:fields([['疫苗',entry.vaccineName],['剂次',entry.doseNumber],['接种机构',entry.organizationName],['生产厂家',entry.manufacturer],['批号',entry.lotNumber],['接种部位',entry.administrationSite],['下一剂计划时间',entry.nextDueAt],['备注',entry.note]])}],temperature:[]});
 }else if(record.ref.kind==='measurement'){
 const session=getMeasurement(user,record.ref.id);if(!inRange(session.recordedAt))continue;
 details.push({key:'measurement:'+session.id,ref:record.ref,title:record.title,category:'measurement',fields:fields([['来源',measurementChannelLabels[session.channel]],['设备厂商',session.deviceVendor],['设备型号',session.deviceModel],['备注',session.note]]),entries:session.items.map(item=>({id:item.id,date:session.recordedAt,title:item.displayName,fields:fields([['结果',item.resultText+' '+item.unit],['记录方式',item.origin==='derived'?'系统派生':'原始记录']])})),temperature:session.items.filter(item=>isTemperatureMeasurement(item.resultText,item.unit)).map(item=>({id:item.id,date:session.recordedAt,result:item.resultText,value:item.numericValue}))});
 }}
 // Prescription/report instructions are distinct from actual intake records.
 for(const record of scoped.records.filter(record=>['report','medication_document'].includes(record.ref.kind)&&inRange(record.date))){const drugs=getDatabase().prepare('SELECT id,medication_name,specification,dosage_form,dose,dose_unit,frequency,route,instructions,duration FROM report_medications WHERE report_id=? AND is_deleted=0 ORDER BY id').all(record.ref.id);
 if(drugs.length)details.push({key:'prescription:'+record.ref.id,ref:record.ref,title:record.title,category:'medication',fields:[{label:'记录性质',value:'报告或处方中的用药方案，不代表实际使用'}],entries:drugs.map(drug=>({id:String(drug.id),date:record.date,title:String(drug.medication_name),fields:fields([['药品',drug.medication_name],['规格',drug.specification],['剂型',drug.dosage_form],['计划剂量',[drug.dose,drug.dose_unit].filter(Boolean).join(' ')],['频次',formatMedicationFrequency(drug.frequency)],['途径',drug.route],['疗程',drug.duration],['说明',drug.instructions]])})),temperature:[]});}
 return details;
}
