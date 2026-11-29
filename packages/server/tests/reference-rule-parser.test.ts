import test from 'node:test';
import assert from 'node:assert/strict';
import {parseReferenceRules as parse,parseRuleCondition} from '../../shared/reference-rule-parser';
import {selectReferenceRule} from '../../shared/reference-rules';
const input=(text:string)=>({text,unit:'U/L',verified:true});
test('single ranges preserve source, bounds and strict limits without demographics',()=>{
 const [r]=parse(input('≤ 7'));assert.equal(r.condition.kind,'not_stated');
 assert.deepEqual(r.range,{kind:'numeric',unit:'U/L',interval:{low:null,high:{value:7,inclusive:true}}});
 assert.equal(parse(input('<7'))[0].range.kind,'numeric');
 assert.deepEqual(parse(input('')),[]);
});
test('adjacent grouped ranges bind age and temporal conditions to the right range',()=>{
 const rules=parse(input('女性绝经前（>21岁）：2-7女性绝经后：3-9'));
 assert.equal(rules.length,2);
 assert.equal(rules[0].condition.kind,'all');
 assert.deepEqual(rules[1].condition,{kind:'all',conditions:[{kind:'fact',key:'menopause',value:'post'},{kind:'fact',key:'sex',value:'female'}]});
 assert.equal(selectReferenceRule(rules,{birthDate:'1980-01-01',examinationDate:'2025-01-01',facts:{sex:'female',menopause:'post'}}).ruleId,rules[1].id);
 assert.equal(selectReferenceRule(rules,{birthDate:'1980-01-01',examinationDate:'2025-01-01',facts:{sex:'female'}}).status,'missing_context');
});
test('age and sex groups support source spelling and explicit separators',()=>{
 const rules=parse(input('男：1-6；女：2-8\n3～9岁：1-4'));
 assert.equal(rules.length,3);assert.equal(rules[2].condition.kind,'age');
 assert.equal(rules[2].source.text,'3～9岁：1-4');
});
test('unknown grammar, explicit alternatives and low confidence never become trusted rules',()=>{
 for(const text of ['成人：1-4','男或女：1-4','孕中期：1-4','3岁和9岁：1-4','男：1-4 mg/L']){
  const rules=parse(input(text));assert.ok(rules.some(r=>r.source.status==='needs_review'),text);
  assert.notEqual(selectReferenceRule(rules,{facts:{sex:'male'}}).status,'selected',text);
 }
 assert.equal(parse({...input('1-4'),verified:false})[0].source.status,'needs_review');
 assert.equal(parseRuleCondition('不限').kind,'unrestricted');
});
test('qualitative reference remains a typed value and does not invent age or opposite values',()=>{
 const [rule]=parse(input('女性：阴性'));
 assert.deepEqual(rule.range,{kind:'qualitative',normalValues:['阴性']});
 assert.equal(rule.source.status,'verified');
});

test('normal, therapeutic and critical qualifiers stay distinct',()=>{
 for(const [label,purpose] of [['治疗目标','therapeutic'],['危急值','critical'],['正常范围','normal']] as const){
  const rules=parse(input(label+'：2-7'));assert.equal(rules[0].purpose,purpose);
  assert.equal(selectReferenceRule(rules,{facts:{}}).status,purpose==='normal'?'selected':'no_match');
 }
});

test('printed units are accepted only when they match the observation unit',()=>{
 for(const text of ['1-4 U/L','女性：1-4 U/L']){
  const rules=parse(input(text));assert.equal(rules.length,1);assert.equal(rules[0].range.kind,'numeric');
 }
 assert.ok(parse(input('女性：1-4 mg/L')).some(r=>r.source.status==='needs_review'));
});

test('a missing colon is recovered only after a complete recognized condition outside age parentheses',()=>{
 const rules=parse(input('女性绝经前(>21岁)：2-7女性绝经后3-9'));
 assert.equal(rules.length,2);assert.equal(rules[1].source.status,'verified');
 assert.equal(parse(input('未知条件3-9'))[0].source.status,'needs_review');
 const ages=parse(input('3-9岁1-4'));assert.equal(ages[0].condition.kind,'age');
});

test('explicit reference rules accept numeric quantities that happen to resemble calendar years',()=>{
 const [rule]=parse(input('1900-2100 U/L'));
 assert.equal(rule.range.kind,'numeric');
 if(rule.range.kind==='numeric')assert.equal(rule.range.interval.high?.value,2100);
});


test('report-specific named conditions are structured without adding global medical fields',()=>{
 const rules=parse({text:'采样状态=静息,标本=血清：2-8；采样状态=活动,标本=血清：3-9',unit:'U/L',verified:true});
 assert.equal(rules.length,2);
 assert.deepEqual(rules[0].condition,{kind:'all',conditions:[{kind:'fact',key:'report:采样状态',value:'静息'},{kind:'fact',key:'report:标本',value:'血清'}]});
 assert.equal(rules[0].source.status,'verified');
 assert.equal(selectReferenceRule(rules,{facts:{}}).status,'missing_context');
 assert.equal(selectReferenceRule(rules,{facts:{'report:采样状态':'静息','report:标本':'血清'}}).ruleId,rules[0].id);
 for(const text of ['采样状态=静息,采样状态=活动：2-8','采样状态=静息,未解析描述：2-8'])assert.equal(parse({text,unit:'U/L',verified:true})[0].source.status,'needs_review');
});
