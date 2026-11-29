import {createHash} from 'node:crypto';
import {createError} from 'h3';
import {getDatabase,runInTransaction} from '../database/client';
import {assessObservationInterpretation,deriveObservationDisplayAbnormal} from './observation-interpretation.service';
import {refreshDisplayFlagWithDictionaryReference} from './indicator-normalization.service';
import {referenceColumnRole} from './observation-reference.service';
import {createId} from '../utils/identifier';
import type {RequestUser} from '../domain/request-user';
import {assertObservationReportIdle} from './observation-batch-review.service';
import {parseReferenceRules,referenceRuleParserVersion} from '../../shared/reference-rule-parser';
import {parseReferenceBounds} from '../../shared/reference-bounds';
import {referenceFactDefinitions,selectReferenceRule,matchRuleCondition,judgeReferenceInterval,judgeReferenceValue,type ReferenceRule,type RuleContext} from '../../shared/reference-rules';

export const referenceReviewKey='observation_reference_reviews';
type Review={fingerprint:string;sourceText:string;rules:ReferenceRule[];referenceText:string|null;selectedRuleId:string;facts:Record<string,string>;by:string;at:string};
type Manifest={revision:string;entries:Record<string,Review>;history?:Array<{anchor:string;previous:Review|null;next:Review|null;by:string;at:string}>};
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function manifest(reportId:string):Manifest {
 const row=getDatabase().prepare('SELECT value_json FROM report_field_overrides WHERE report_id=? AND field_key=?').get(reportId,referenceReviewKey);
 try{const v=JSON.parse(String(row?.value_json||'null'));if(v&&typeof v.revision==='string'&&v.entries&&typeof v.entries==='object'&&!Array.isArray(v.entries))return v;}catch{/* Corrupt data must not authorize a confirmation. */}
 return {revision:'',entries:{}};
}
function validReview(value:unknown):value is Review {
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const v=value as Record<string,unknown>;
 return typeof v.fingerprint==='string'&&/^[a-f0-9]{64}$/.test(v.fingerprint)
  &&(v.referenceText===null||typeof v.referenceText==='string'&&v.referenceText.length<=16000)
  &&typeof v.selectedRuleId==='string'&&/^reference-\d+$/.test(v.selectedRuleId)
  &&typeof v.by==='string'&&typeof v.at==='string'&&Number.isFinite(Date.parse(v.at))
  &&Boolean(v.facts)&&typeof v.facts==='object'&&!Array.isArray(v.facts)
  &&Object.entries(v.facts as Record<string,unknown>).every(([key,value])=>typeof value==='string'&&(
   key==='sex'&&['male','female'].includes(String(value))||key==='menopause'&&['pre','post'].includes(String(value))||key==='pregnancy'&&['yes','no'].includes(String(value))
   ||key.startsWith('report:')&&key.length<=71&&value.length>0&&value.length<=128));
}
function inputRows(reportId:string,observationId?:string){
 return getDatabase().prepare(`SELECT o.id,o.item_name AS itemName,o.item_code AS itemCode,o.section_name AS sectionName,
 o.reference_text AS referenceText,o.reference_low AS referenceLow,o.reference_high AS referenceHigh,
 o.result_text AS resultText,o.numeric_value AS numericValue,o.unit,o.method,o.evidence_json AS evidenceJson,
 o.measurement_site AS site,o.measurement_laterality AS laterality,o.examination_modality AS modality,
 r.member_id AS memberId,m.birth_date AS birthDate,m.sex,
 ex.time_precision AS examinationPrecision,ex.id AS examinationId,ex.confirmation_status AS timeStatus,ex.occurred_at AS examinationTime,
 r.sampled_at AS sampledAt,r.examined_at AS examinedAt,r.report_issued_at AS issuedAt,
 v.id AS manualOverrideId
 FROM observations o JOIN reports r ON r.id=o.report_id JOIN health_members m ON m.id=r.member_id
 LEFT JOIN observation_field_overrides v ON v.observation_id=o.id
 LEFT JOIN observation_examinations oe ON oe.observation_id=o.id LEFT JOIN report_examinations ex ON ex.id=oe.examination_id
 WHERE o.report_id=? ${observationId?'AND o.id=?':''}`).all(...(observationId?[reportId,observationId]:[reportId]));
}
function inputRow(reportId:string,observationId:string,rows=inputRows(reportId)){
 const row=rows.find(item=>item.id===observationId);
 if(!row)throw createError({statusCode:404,statusMessage:'指标不存在或已更新'});
 return row;
}
function trustedSource(row:ReturnType<typeof inputRow>){
 // General indicator review does not attest a conditional reference rule.
 try{
  const compact=(value:unknown)=>String(value||'').normalize('NFKC').replace(/\s/g,'');
  const entries=JSON.parse(String(row.evidenceJson||'[]'));
  if(!Array.isArray(entries)||entries.some(e=>typeof e?.ocrReferenceConfidence==='number'&&e.ocrReferenceConfidence<.65 || typeof e?.table?.sourceMap?.reference?.confidence==='number'&&e.table.sourceMap.reference.confidence<.65))return false;
  return entries.some(e=>{
   const source=e?.table?.sourceMap?.reference;
   return source&&referenceColumnRole(source.headerText)==='explicit'&&Array.isArray(source.sourceLineIds)&&source.sourceLineIds.length
    &&typeof source.confidence==='number'&&source.confidence>=.65
    &&compact(source.text)===compact(row.referenceText);
  });
 }catch{return false;}
}
function measurementTrusted(row:ReturnType<typeof inputRow>){
 if(row.manualOverrideId)return true;
 try{
  const entries=JSON.parse(String(row.evidenceJson||'[]'));
  return Array.isArray(entries)&&!entries.some(e=>e?.imageOnly===true||e?.nameCorrected===true||e?.ocrLowConfidence===true
   ||typeof e?.ocrResultConfidence==='number'&&e.ocrResultConfidence<.65
   ||typeof e?.table?.sourceMap?.result?.confidence==='number'&&e.table.sourceMap.result.confidence<.65);
 }catch{return false;}
}
function referenceProvenance(reportId:string,row:ReturnType<typeof inputRow>){
 try{
  const entries=JSON.parse(String(row.evidenceJson||'[]'));
  if(!Array.isArray(entries))return {};
  const entry=entries.find(e=>e?.table?.sourceMap?.reference)||entries[0];
  if(!entry)return {};
  const page=entry.pageId?getDatabase().prepare('SELECT id FROM report_pages WHERE report_id=? AND id=?').get(reportId,entry.pageId)
   :Number.isSafeInteger(entry.pageNumber)?getDatabase().prepare('SELECT id FROM report_pages WHERE report_id=? AND page_number=?').get(reportId,entry.pageNumber):null;
  const ids=entry?.table?.sourceMap?.reference?.sourceLineIds;
  return {...(page?{pageId:String(page.id)}:{}),...(Array.isArray(ids)&&ids.every(id=>typeof id==='string')?{sourceLineIds:ids as string[]}:{})};
 }catch{return {};}
}
function identity(row:ReturnType<typeof inputRow>){
 return hash([row.itemName,row.itemCode,row.sectionName,row.unit,row.method,row.site,row.laterality,row.modality,row.evidenceJson]);
}
function sourceFingerprint(row:ReturnType<typeof inputRow>){
 return hash([referenceRuleParserVersion,identity(row),row.referenceText,row.referenceLow,row.referenceHigh,row.resultText,row.numericValue,
 row.examinationTime,row.timeStatus,row.examinationPrecision,row.sampledAt,row.examinedAt,row.issuedAt,row.birthDate,row.sex]);
}
export function createReportReferenceRuleReader(reportId:string){
 const rows=inputRows(reportId),saved=manifest(reportId);
 return (observationId:string)=>describeObservationReference(reportId,observationId,{rows,saved});
}
export function describeObservationReference(reportId:string,observationId:string,scope?:{rows:ReturnType<typeof inputRows>;saved:Manifest}){
 const saved=scope?.saved||manifest(reportId);
 const rows=scope?.rows||inputRows(reportId,Object.keys(saved.entries).length?undefined:observationId);
 const row=inputRow(reportId,observationId,rows),anchor=identity(row),fingerprint=sourceFingerprint(row);
 const previous=saved.entries[anchor];
 const unique=!previous||rows.filter(item=>identity(item)===anchor).length===1;
 const review=validReview(previous)&&unique&&previous.fingerprint===fingerprint?previous:null;
 const rules=parseReferenceRules({text:review?.referenceText??String(row.referenceText||''),unit:row.unit as string|null,verified:Boolean(review)||trustedSource(row),origin:review?.referenceText!=null?'manual':'report',...referenceProvenance(reportId,row)});
 const when=row.examinationId?(row.timeStatus==='pending'||!['date','minute','second'].includes(String(row.examinationPrecision))?null:row.examinationTime):row.sampledAt||row.examinedAt||row.issuedAt;
 const context:RuleContext={birthDate:row.birthDate as string|null,examinationDate:typeof when==='string'?when.slice(0,10):null,
  facts:{...(row.sex==='male'||row.sex==='female'?{sex:row.sex}:{}),...(review?.facts||{})}};
 const automatic=selectReferenceRule(rules,context);
 const selected=review?rules.find(r=>r.id===review.selectedRuleId):!previous&&automatic.status==='selected'?rules.find(r=>r.id===automatic.ruleId):undefined;
 const resultText=String(row.resultText||'').normalize('NFKC').trim();
 const bounds=parseReferenceBounds(resultText);
 const bounded=bounds?{low:bounds.low===null?null:{value:bounds.low,inclusive:!/^>(?!=)|^大于/.test(resultText)},
  high:bounds.high===null?null:{value:bounds.high,inclusive:!/^<(?!=)|^小于/.test(resultText)}}:null;
 const scalar=/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(resultText);
 const valueTrusted=measurementTrusted(row);
 const scalarConsistent=scalar&&typeof row.numericValue==='number'&&Number(resultText)===row.numericValue;
 const computed=!selected||!valueTrusted?'unresolved':bounded?judgeReferenceInterval(selected,{interval:bounded,unit:String(row.unit||'')})
  :judgeReferenceValue(selected,{numeric:scalarConsistent?row.numericValue as number:undefined,unit:String(row.unit||''),text:resultText});

 const calculationReason=computed!=='unresolved'?null:!valueTrusted?'项目或结果来源尚待核对，确认参考范围不会替代指标核对':selected?.range.kind==='numeric'&&!String(row.unit||'').trim()?'指标单位缺失，暂不能计算':selected?'结果类型或内容无法按所选范围可靠计算':'尚未确定本次适用参考范围';
 return {rules,context,calculationReason,selection:review&&selected?{status:'selected' as const,ruleId:selected.id}:previous?{status:'needs_review' as const,ruleId:null}:automatic,
  computed,reviewStatus:review?'confirmed' as const:previous?'stale' as const:'unconfirmed' as const,
  reviewText:review?.referenceText??null,
  history:(Array.isArray(saved.history)?saved.history:[]).filter(item=>item&&item.anchor===anchor).map(item=>({action:item.next?'confirm' as const:'revoke' as const,at:item.at,by:item.by,ruleText:item.next?.rules?.find(r=>r.id===item.next?.selectedRuleId)?.source?.text||null})),
  confirmedBy:review?.by||null,confirmedAt:review?.at||null,revision:saved.revision||null,fingerprint};
}

export function saveObservationReferenceReview(user:RequestUser,reportId:string,observationId:string,input:Record<string,unknown>){
 const db=getDatabase();
 return runInTransaction(db,()=>{
  const report=assertObservationReportIdle(user,reportId),saved=manifest(reportId),row=inputRow(reportId,observationId);
  if(input.expectedSourceVersion!==report.version||input.expectedReferenceRevision!==(saved.revision||null))throw createError({statusCode:409,statusMessage:'报告或参考规则已更新，请刷新后重新确认'});
  const current=describeObservationReference(reportId,observationId);
  if(input.expectedFingerprint!==current.fingerprint)throw createError({statusCode:409,statusMessage:'参考原文或适用信息已变化，请重新核对'});
  if(input.action!=='confirm'&&input.action!=='revoke')throw createError({statusCode:400,statusMessage:'无效的参考范围操作'});
  const anchor=identity(row);
  const previous=saved.entries[anchor]||null;
  const identities=inputRows(reportId).map(identity);
  if(identities.filter(key=>key===anchor).length!==1)throw createError({statusCode:409,statusMessage:'存在无法区分的重复来源，请先核对指标来源'});
  if(input.action==='revoke')delete saved.entries[anchor];
  else{
   if(input.referenceText!==undefined&&(typeof input.referenceText!=='string'||!input.referenceText.trim()||input.referenceText.length>16000))throw createError({statusCode:400,statusMessage:'请输入有效的参考规则原文'});
   const text=typeof input.referenceText==='string'?input.referenceText:null;
   const rules=parseReferenceRules({text:text??String(row.referenceText||''),unit:String(row.unit||''),verified:true,origin:text!==null?'manual':'report',...referenceProvenance(reportId,row)});
   const facts:Record<string,string>={};
   if(input.facts!==undefined){
    if(!input.facts||typeof input.facts!=='object'||Array.isArray(input.facts))throw createError({statusCode:400,statusMessage:'适用条件格式无效'});
    const allowed=new Map(referenceFactDefinitions(rules).map(field=>[field.key,field.values]));
    for(const [key,value] of Object.entries(input.facts)){
     if(typeof value!=='string'||!allowed.get(key)?.includes(value))throw createError({statusCode:400,statusMessage:'适用条件值无效'});
     facts[key]=value;
    }
   }
   const selected=rules.find(rule=>rule.id===input.ruleId);
   if(!selected||selected.purpose!=='normal'||selected.range.kind==='unparsed'||selected.source.status!=='verified')throw createError({statusCode:400,statusMessage:'所选规则尚未完整解析，请先修订并核对参考范围'});
   if(matchRuleCondition(selected.condition,{...current.context,facts:{...current.context.facts,...facts}})==='mismatch')throw createError({statusCode:400,statusMessage:'所选参考范围与已确认适用信息不符'});
   // Explicit selection is a per-observation confirmation, not a new member fact.
   saved.entries[anchor]={fingerprint:current.fingerprint,sourceText:String(row.referenceText||''),rules,referenceText:text,selectedRuleId:selected.id,facts,by:user.id,at:new Date().toISOString()};
  }
  saved.history=[...(Array.isArray(saved.history)?saved.history:[]),{anchor,previous,next:saved.entries[anchor]||null,by:user.id,at:new Date().toISOString()}];
  saved.revision=createId('ref-revision');
  db.prepare(`INSERT INTO report_field_overrides(id,report_id,field_key,value_json,updated_by) VALUES(?,?,?,?,?)
   ON CONFLICT(report_id,field_key) DO UPDATE SET value_json=excluded.value_json,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`)
   .run(createId('ref'),reportId,referenceReviewKey,JSON.stringify(saved),user.id);
  db.prepare('UPDATE reports SET source_version=source_version+1,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(reportId);
  db.prepare("INSERT INTO audit_logs(id,actor_user_id,action,target_type,target_id,detail_json) VALUES(?,?,'report.reference_review','report',?,?)")
   .run(createId('audit'),user.id,reportId,JSON.stringify({action:input.action,observationId}));
  const indicator=db.prepare('SELECT indicator_id FROM observation_normalizations WHERE observation_id=?').get(observationId);
  refreshDisplayFlagWithDictionaryReference(observationId,indicator?.indicator_id as string||null);
  return describeObservationReference(reportId,observationId);
 });
}

export function managesReferenceRules(state:ReturnType<typeof describeObservationReference>){
 return state.selection.status==='selected'||state.reviewStatus!=='unconfirmed'||state.rules.length>1||state.rules.some(r=>r.purpose!=='normal'||!['not_stated','unrestricted'].includes(r.condition.kind));
}
export function referenceFromRules(state:ReturnType<typeof describeObservationReference>,fallback:import('./observation-reference.service').ObservationReferenceAssessment):import('./observation-reference.service').ObservationReferenceAssessment {
 if(!managesReferenceRules(state))return fallback;
 const selected=state.selection.status==='selected'?state.rules.find(r=>r.id===state.selection.ruleId):null;
 if(selected?.range.kind==='qualitative')return {low:null,high:null,text:selected.source.text,status:'trusted',reason:null};
 if(!selected||selected.range.kind!=='numeric')return {...fallback,low:null,high:null,status:'raw_only',reason:state.reviewStatus==='stale'?'参考原文或适用信息已变化，请重新确认':'参考范围适用条件尚未确认，已暂停自动数值判定'};
 return {low:selected.range.interval.low?.value??null,high:selected.range.interval.high?.value??null,text:selected.source.text,status:'trusted',reason:null};
}
export function interpretationFromRules(state:ReturnType<typeof describeObservationReference>,fallback:import('./observation-interpretation.service').ObservationInterpretationAssessment):import('./observation-interpretation.service').ObservationInterpretationAssessment {
 if(!managesReferenceRules(state))return fallback;
 const reported=fallback.source==='qualitative_result'?null:fallback.rawFlag;
 const computed=state.computed==='unresolved'?null:state.computed;
 if(reported&&computed&&reported!==computed&&!(reported==='abnormal'&&['high','low'].includes(computed))){
  return {rawFlag:reported,effectiveFlag:null,source:fallback.source,status:'conflict',conflict:true,reason:'原报告提示与本次适用参考范围的计算结果不一致，请核对原件'};
 }
 if(reported)return {rawFlag:reported,effectiveFlag:reported,source:fallback.source,status:'reported',conflict:false,reason:computed?'原报告提示与本次参考范围判断一致':'保留原报告提示；本次参考范围尚不能可靠计算'};
 if(computed)return {rawFlag:null,effectiveFlag:computed,source:'reference_range',status:'computed',conflict:false,reason:state.reviewStatus==='confirmed'?'依据本次人工确认的参考范围':'依据唯一匹配的适用参考范围'};
 return {rawFlag:null,effectiveFlag:null,source:'none',status:'unresolved',conflict:false,reason:state.reviewStatus==='stale'?'参考范围确认已失效，请重新核对':state.calculationReason||'参考范围或适用条件待确认，尚不能判断正常或异常'};
}

export function referenceDecisionForPoint(state:ReturnType<typeof describeObservationReference>):import('../../shared/reference-rules').ReferenceDecision|null {
 if(!managesReferenceRules(state))return null;
 return {selection:state.selection,rule:state.selection.status==='selected'?state.rules.find(rule=>rule.id===state.selection.ruleId)||null:null,
  reviewStatus:state.reviewStatus,confirmedAt:state.confirmedAt};
}

export function deriveReviewedDisplayFlag(
 state:ReturnType<typeof describeObservationReference>,
 input:Parameters<typeof deriveObservationDisplayAbnormal>[0]
){
 if(!managesReferenceRules(state))return deriveObservationDisplayAbnormal(input);
 const interpretation=interpretationFromRules(state,assessObservationInterpretation(input));
 return {displayAbnormalFlag:interpretation.effectiveFlag,abnormalConflict:interpretation.conflict};
}
