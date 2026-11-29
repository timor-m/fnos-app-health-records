/** Report-specific reference rules; never a source of universal medical limits. */
export type RuleTruth = 'match' | 'mismatch' | 'unknown';
export type RuleBound = {value:number;inclusive:boolean};
export type RuleInterval = {low:RuleBound|null;high:RuleBound|null};
export type RuleCondition =
 | {kind:'not_stated'|'unrestricted'}
 | {kind:'unknown';text:string}
 | {kind:'age';unit:'year'|'month'|'day';interval:RuleInterval}
 | {kind:'fact';key:string;value:string}
 | {kind:'all'|'any';conditions:RuleCondition[]};
export type ReferenceRule = {
 id:string;
 purpose:'normal'|'therapeutic'|'critical'|'unknown';
 condition:RuleCondition;
 range:({kind:'numeric';unit:string;interval:RuleInterval}|{kind:'qualitative';normalValues:string[];abnormalValues?:string[]}|{kind:'unparsed'});
 source:{origin?:'report'|'manual';text:string;pageId?:string;sourceLineIds?:string[];parserVersion:string;status:'verified'|'needs_review'};
};
export type RuleContext = {
 birthDate?:string|null;examinationDate?:string|null;
 /** Only facts confirmed for this examination; temporal facts are not member defaults. */
 facts:Record<string,string|undefined>;
};
export type RuleSelection = {status:'selected'|'missing_context'|'ambiguous'|'no_match'|'needs_review';ruleId:string|null};

/** Fields are discovered from the report's rules, rather than a fixed member form. */
export function referenceFactDefinitions(rules:ReferenceRule[]):Array<{key:string;values:string[]}> {
 const fields=new Map<string,Set<string>>();
 const visit=(condition:RuleCondition)=>{
  if(condition.kind==='fact'){
   if(!fields.has(condition.key))fields.set(condition.key,new Set());
   fields.get(condition.key)!.add(condition.value);
  }else if(condition.kind==='all'||condition.kind==='any')condition.conditions.forEach(visit);
 };
 rules.forEach(rule=>visit(rule.condition));
 return [...fields].map(([key,values])=>({key,values:[...values]}));
}

function dateParts(value?:string|null) {
 if(!value || !/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
 const [year,month,day]=value.split('-').map(Number);const ms=Date.UTC(year,month-1,day);
 const date=new Date(ms);
 return year>=100 && date.getUTCFullYear()===year && date.getUTCMonth()===month-1 && date.getUTCDate()===day ? {year,month,day,ms}:null;
}
function anniversary(birth:NonNullable<ReturnType<typeof dateParts>>,unit:'year'|'month'|'day',amount:number){
 if(!Number.isInteger(amount)||amount<0)return null;
 if(unit==='day')return birth.ms+amount*86400000;
 if(unit==='year')return Date.UTC(birth.year+amount,birth.month-1,birth.day);
 const start=new Date(Date.UTC(birth.year,birth.month-1+amount,1));
 const last=new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,0)).getUTCDate();
 return Date.UTC(start.getUTCFullYear(),start.getUTCMonth(),Math.min(birth.day,last));
}
export function ageAtExamination(context:RuleContext,unit:'year'|'month'|'day'):number|null {
 const birth=dateParts(context.birthDate),exam=dateParts(context.examinationDate);
 if(!birth || !exam || exam.ms<birth.ms)return null;
 if(unit==='day')return (exam.ms-birth.ms)/86400000;
 // Calendar anniversaries; leap-day birthdays become March 1 in non-leap years.
 const months=(exam.year-birth.year)*12+exam.month-birth.month-(exam.day<birth.day?1:0);
 return unit==='month'?months:Math.floor(months/12);
}
export function validRuleInterval(interval:RuleInterval):boolean {
 const {low,high}=interval;
 if(!low&&!high)return false;
 if([low,high].some(bound=>bound!==null && (!Number.isFinite(bound.value)||typeof bound.inclusive!=='boolean')))return false;
 return !(low&&high&&(low.value>high.value || low.value===high.value&&(!low.inclusive||!high.inclusive)));
}
function inInterval(value:number,interval:RuleInterval) {
 return (!interval.low || value>interval.low.value || value===interval.low.value&&interval.low.inclusive)
   && (!interval.high || value<interval.high.value || value===interval.high.value&&interval.high.inclusive);
}
export function matchRuleCondition(condition:RuleCondition,context:RuleContext,depth=0):RuleTruth {
 if(depth>16)return 'unknown';
 switch(condition.kind){
  case 'not_stated':case 'unrestricted':return 'match';
  case 'unknown':return 'unknown';
  case 'fact':return context.facts[condition.key]===undefined?'unknown':context.facts[condition.key]===condition.value?'match':'mismatch';
  case 'age':{
   if(!validRuleInterval(condition.interval))return 'unknown';
   const birth=dateParts(context.birthDate),exam=dateParts(context.examinationDate);
   if(!birth||!exam||exam.ms<birth.ms)return 'unknown';
   const low=condition.interval.low?anniversary(birth,condition.unit,condition.interval.low.value):null;
   const high=condition.interval.high?anniversary(birth,condition.unit,condition.interval.high.value):null;
   if(condition.interval.low&&low===null||condition.interval.high&&high===null)return 'unknown';
   const interval={low:low===null?null:{value:low,inclusive:condition.interval.low!.inclusive},high:high===null?null:{value:high,inclusive:condition.interval.high!.inclusive}};
   return inInterval(exam.ms,interval)?'match':'mismatch';
  }
  case 'all':case 'any':{
   if(!condition.conditions.length)return 'unknown';
   const values=condition.conditions.map(c=>matchRuleCondition(c,context,depth+1));
   if(condition.kind==='all')return values.includes('mismatch')?'mismatch':values.includes('unknown')?'unknown':'match';
   return values.includes('match')?'match':values.includes('unknown')?'unknown':'mismatch';
  }
 }
}
export function selectReferenceRule(rules:ReferenceRule[],context:RuleContext):RuleSelection {
 const applicable=rules.filter(rule=>rule.purpose==='normal').map(rule=>({rule,truth:matchRuleCondition(rule.condition,context)}));
 const matches=applicable.filter(x=>x.truth==='match');const unknown=applicable.some(x=>x.truth==='unknown');
 if(matches.length>1)return {status:'ambiguous',ruleId:null};
 const unresolvedCondition=(condition:RuleCondition):boolean=>condition.kind==='unknown'||(condition.kind==='all'||condition.kind==='any')&&condition.conditions.some(unresolvedCondition);
 if(unknown)return {status:applicable.some(item=>item.truth==='unknown'&&unresolvedCondition(item.rule.condition))?'needs_review':'missing_context',ruleId:null};
 if(!matches.length)return {status:'no_match',ruleId:null};
 const {rule}=matches[0];
 if(rule.source.status!=='verified' || rule.range.kind==='unparsed'
  || rule.range.kind==='numeric'&&!validRuleInterval(rule.range.interval)
  || rule.range.kind==='qualitative'&&!rule.range.normalValues.length)return {status:'needs_review',ruleId:null};
 return {status:'selected',ruleId:rule.id};
}
export function referenceQualitativeToken(value:string):{family:string;value:string}|null {
 const text=value.normalize('NFKC').trim();
 if(/^(?:阴性|negative)(?:\s*\(\s*[-−]\s*\))?$/i.test(text)||/^[-−]$/.test(text))return {family:'presence',value:'negative'};
 if(/^(?:阳性|positive)(?:\s*\(\s*\+{1,4}\s*\))?$/i.test(text)||/^\+{1,4}$/.test(text))return {family:'presence',value:'positive'};
 if(/^(?:弱阳性|weak positive)(?:\s*\(\s*[±+]\s*\))?$/i.test(text)||text==='±')return {family:'presence',value:'weak_positive'};
 if(/^(?:未检出|not detected)$/i.test(text))return {family:'detection',value:'negative'};
 if(/^(?:检出|detected)$/i.test(text))return {family:'detection',value:'positive'};
 if(/^(?:正常|normal)$/i.test(text))return {family:'status',value:'normal'};
 if(/^(?:异常|abnormal)$/i.test(text))return {family:'status',value:'abnormal'};
 return null;
}
export function judgeReferenceValue(rule:ReferenceRule,result:{numeric?:number;unit?:string;text?:string}):'normal'|'high'|'low'|'abnormal'|'unresolved' {
 if(rule.purpose!=='normal'||rule.source.status!=='verified')return 'unresolved';
 if(rule.range.kind==='qualitative'){
  if(!result.text||!rule.range.normalValues.length)return 'unresolved';
  if(rule.range.normalValues.includes(result.text))return 'normal';
  if(rule.range.abnormalValues?.includes(result.text))return 'abnormal';
  const observed=referenceQualitativeToken(result.text),normal=rule.range.normalValues.map(referenceQualitativeToken);
  if(!observed||normal.some(token=>!token||token.family!==observed.family))return 'unresolved';
  return normal.some(token=>token!.value===observed.value)?'normal':'abnormal';
 }
 if(rule.range.kind!=='numeric'||result.numeric===undefined||!Number.isFinite(result.numeric)
  ||!rule.range.unit.trim()||result.unit!==rule.range.unit||!validRuleInterval(rule.range.interval))return 'unresolved';
 const {low,high}=rule.range.interval;
 if(low&&(result.numeric<low.value||result.numeric===low.value&&!low.inclusive))return 'low';
 if(high&&(result.numeric>high.value||result.numeric===high.value&&!high.inclusive))return 'high';
 return 'normal';
}

/** Classify an imprecise/limited result only when every possible value agrees.
 * This does not substitute a detection limit for an exact measurement. */
export function judgeReferenceInterval(rule:ReferenceRule,result:{interval:RuleInterval;unit:string}):'normal'|'high'|'low'|'unresolved' {
 if(rule.purpose!=='normal'||rule.source.status!=='verified'||rule.range.kind!=='numeric'
  ||!rule.range.unit.trim()||rule.range.unit!==result.unit||!validRuleInterval(rule.range.interval)||!validRuleInterval(result.interval))return 'unresolved';
 const reference=rule.range.interval,observed=result.interval;
 if(reference.low&&observed.high&&(observed.high.value<reference.low.value
  ||observed.high.value===reference.low.value&&(!observed.high.inclusive||!reference.low.inclusive)))return 'low';
 if(reference.high&&observed.low&&(observed.low.value>reference.high.value
  ||observed.low.value===reference.high.value&&(!observed.low.inclusive||!reference.high.inclusive)))return 'high';
 const lowerSafe=!reference.low || observed.low&&(observed.low.value>reference.low.value
  ||observed.low.value===reference.low.value&&(reference.low.inclusive||!observed.low.inclusive));
 const upperSafe=!reference.high || observed.high&&(observed.high.value<reference.high.value
  ||observed.high.value===reference.high.value&&(reference.high.inclusive||!observed.high.inclusive));
 return lowerSafe&&upperSafe?'normal':'unresolved';
}

/** Per-time-point provenance; excludes member demographics and unrelated reviews. */
export type ReferenceDecision = {
 selection:RuleSelection;
 rule:ReferenceRule|null;
 reviewStatus:'confirmed'|'stale'|'unconfirmed';
 confirmedAt:string|null;
};
