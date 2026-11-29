import type {ReferenceRule,RuleCondition} from '../../../shared/reference-rules';
export function hasReferenceGroups(rules:ReferenceRule[]):boolean {
 return rules.length>1||rules.some(rule=>!['not_stated','unrestricted'].includes(rule.condition.kind));
}
export function referenceFactLabel(key:string):string {
 return ({sex:'性别',menopause:'绝经状态',pregnancy:'妊娠状态'}[key]||key.replace(/^report:/,''));
}
export function referenceFactValueLabel(key:string,value:string):string {
 const values:Record<string,Record<string,string>>={sex:{male:'男性',female:'女性'},menopause:{pre:'绝经前',post:'绝经后'},pregnancy:{yes:'孕期',no:'非孕期'}};
 return values[key]?.[value]||value;
}
export function referenceConditionLabel(c:RuleCondition):string {
 switch(c.kind){
 case 'not_stated':return '原文未注明适用条件';case 'unrestricted':return '原文明确不限人群';case 'unknown':return `条件待核对：${c.text}`;
 case 'fact':return referenceFactLabel(c.key)+'：'+referenceFactValueLabel(c.key,c.value);
 case 'age':{const u={year:'岁',month:'个月',day:'天'}[c.unit];return '年龄 '+[c.interval.low?`${c.interval.low.inclusive?'≥':'>'}${c.interval.low.value}${u}`:'',c.interval.high?`${c.interval.high.inclusive?'≤':'<'}${c.interval.high.value}${u}`:''].filter(Boolean).join(' 且 ');}
 case 'all':case 'any':return c.conditions.map(referenceConditionLabel).join(c.kind==='all'?' 且 ':' 或 ');
 }
}
export function referenceValueLabel(rule:ReferenceRule):string {
 if(rule.range.kind==='unparsed')return '参考值待核对';
 if(rule.range.kind==='qualitative')return rule.range.normalValues.join('、');
 const {low,high}=rule.range.interval;
 const value=low&&high&&low.inclusive&&high.inclusive?`${low.value}–${high.value}`
  :[low?`${low.inclusive?'≥':'>'}${low.value}`:'',high?`${high.inclusive?'≤':'<'}${high.value}`:''].filter(Boolean).join(' 且 ');
 return [value,rule.range.unit].filter(Boolean).join(' ');
}
