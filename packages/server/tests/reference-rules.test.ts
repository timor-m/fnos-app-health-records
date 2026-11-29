import test from 'node:test';
import assert from 'node:assert/strict';
import {judgeReferenceInterval,ageAtExamination,matchRuleCondition,selectReferenceRule,judgeReferenceValue,type ReferenceRule,type RuleContext} from '../../shared/reference-rules';
const context:RuleContext={birthDate:'2000-03-02',examinationDate:'2025-03-01',facts:{sex:'female'}};
const rule=(id:string):ReferenceRule=>({id,purpose:'normal',condition:{kind:'not_stated'},range:{kind:'numeric',unit:'U/L',interval:{low:{value:2,inclusive:true},high:{value:8,inclusive:false}}},source:{text:'Synthetic reference',parserVersion:'1',status:'verified'}});
test('calendar age requires precise valid dates and handles boundaries',()=>{
 assert.equal(ageAtExamination(context,'year'),24);
 assert.equal(ageAtExamination({...context,examinationDate:'2025-03-02'},'year'),25);
 assert.equal(ageAtExamination({...context,birthDate:'2025-02-01'},'day'),28);
 for(const birthDate of [null,'2000','2000-02-30','2030-01-01'])assert.equal(ageAtExamination({...context,birthDate},'year'),null);
});
test('conditions use three-valued all/any and never infer temporal facts',()=>{
 const missing={kind:'fact',key:'menopause',value:'post'} as const;
 assert.equal(matchRuleCondition(missing,context),'unknown');
 assert.equal(matchRuleCondition({kind:'all',conditions:[missing,{kind:'fact',key:'sex',value:'male'}]},context),'mismatch');
 assert.equal(matchRuleCondition({kind:'any',conditions:[missing,{kind:'fact',key:'sex',value:'female'}]},context),'match');
 assert.equal(matchRuleCondition({kind:'unknown',text:'Unparsed condition'},context),'unknown');
});
test('selection blocks overlapping and potentially applicable unknown rules',()=>{
 const a=rule('a'),b=rule('b');
 assert.deepEqual(selectReferenceRule([a],context),{status:'selected',ruleId:'a'});
 assert.equal(selectReferenceRule([a,b],context).status,'ambiguous');
 b.condition={kind:'fact',key:'pregnancy',value:'yes'};
 assert.equal(selectReferenceRule([a,b],context).status,'missing_context');
 a.source.status='needs_review';assert.equal(selectReferenceRule([a],context).status,'needs_review');
});
test('numeric judgment preserves open boundaries, purpose and units',()=>{
 const a=rule('a');
 assert.equal(judgeReferenceValue(a,{numeric:2,unit:'U/L'}),'normal');
 assert.equal(judgeReferenceValue(a,{numeric:8,unit:'U/L'}),'high');
 assert.equal(judgeReferenceValue(a,{numeric:3,unit:'mg/L'}),'unresolved');
 const missing=rule('missing');if(missing.range.kind==='numeric')missing.range.unit='';assert.equal(judgeReferenceValue(missing,{numeric:3,unit:''}),'unresolved');
 a.purpose='critical';assert.equal(judgeReferenceValue(a,{numeric:3,unit:'U/L'}),'unresolved');
});
test('qualitative unknowns are not falsely classified abnormal',()=>{
 const a=rule('a');a.range={kind:'qualitative',normalValues:['阴性'],abnormalValues:['阳性']};
 assert.equal(judgeReferenceValue(a,{text:'阴性'}),'normal');
 assert.equal(judgeReferenceValue(a,{text:'阳性'}),'abnormal');
 assert.equal(judgeReferenceValue(a,{text:'未检测'}),'unresolved');
});

test('limits and interval results are classified only when the full set has one interpretation',()=>{
 const a=rule('a');
 assert.equal(judgeReferenceInterval(a,{unit:'U/L',interval:{low:null,high:{value:2,inclusive:false}}}),'low');
 assert.equal(judgeReferenceInterval(a,{unit:'U/L',interval:{low:null,high:{value:2,inclusive:true}}}),'unresolved');
 assert.equal(judgeReferenceInterval(a,{unit:'U/L',interval:{low:{value:3,inclusive:true},high:{value:6,inclusive:true}}}),'normal');
 assert.equal(judgeReferenceInterval(a,{unit:'U/L',interval:{low:{value:8,inclusive:true},high:null}}),'high');
 assert.equal(judgeReferenceInterval(a,{unit:'mg/L',interval:{low:null,high:{value:1,inclusive:true}}}),'unresolved');
});

test('strict age thresholds compare the actual examination day instead of rounding completed years',()=>{
 const age={kind:'age' as const,unit:'year' as const,interval:{low:{value:25,inclusive:false},high:null}};
 assert.equal(matchRuleCondition(age,{...context,examinationDate:'2025-03-02'}),'mismatch');
 assert.equal(matchRuleCondition(age,{...context,examinationDate:'2025-03-03'}),'match');
 assert.equal(matchRuleCondition({...age,interval:{low:{value:25.5,inclusive:true},high:null}},context),'unknown');
 const month={kind:'age' as const,unit:'month' as const,interval:{low:{value:1,inclusive:true},high:null}};
 assert.equal(matchRuleCondition(month,{birthDate:'2025-01-31',examinationDate:'2025-02-28',facts:{}}),'match');
});

test('explicit qualitative reference values compare within a known value family without guessing unknown text',()=>{
 const a=rule('a');a.range={kind:'qualitative',normalValues:['阴性(-)']};
 assert.equal(judgeReferenceValue(a,{text:'Negative'}),'normal');
 assert.equal(judgeReferenceValue(a,{text:'阳性(+)'}),'abnormal');
 assert.equal(judgeReferenceValue(a,{text:'未查'}),'unresolved');
 assert.equal(judgeReferenceValue(a,{text:'未检出'}),'unresolved');
 a.range={kind:'qualitative',normalValues:['未检出']};assert.equal(judgeReferenceValue(a,{text:'检出'}),'abnormal');
 a.range={kind:'qualitative',normalValues:['淡黄色']};assert.equal(judgeReferenceValue(a,{text:'黄色'}),'unresolved');
});

test('unparsed source conditions require rule review rather than requesting invented member information',()=>{
 const a=rule('a');a.condition={kind:'unknown',text:'Unparsed population'};
 assert.equal(selectReferenceRule([a],context).status,'needs_review');
 a.condition={kind:'all',conditions:[{kind:'fact',key:'sex',value:'male'},{kind:'unknown',text:'Unparsed population'}]};
 assert.equal(selectReferenceRule([a],context).status,'no_match');
});
