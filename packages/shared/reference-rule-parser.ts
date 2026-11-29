import {parseReferenceAgeConditions} from './reference-age-conditions';
import {parseReferenceBounds} from './reference-bounds';
import {validRuleInterval,referenceQualitativeToken,type ReferenceRule,type RuleCondition,type RuleInterval} from './reference-rules';

export const referenceRuleParserVersion='reference-rules-1';
const numeric='[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:[eE][+-]?\\d+)?';
const rangePattern=new RegExp(`^(?:(?:<=|>=|<|>|≤|≥|小于|大于|不高于|不低于)\\s*${numeric}|${numeric}\\s*(?:-|~|～|—|–|至)\\s*${numeric})`);

/** Strict complete condition grammar; any unconsumed wording blocks automation. */
export function parseRuleCondition(source:string):RuleCondition {
 let text=source.normalize('NFKC').trim();
 if(!text)return {kind:'not_stated'};
 if(/^(?:不限|所有人群|全部人群|通用)$/.test(text))return {kind:'unrestricted'};
 // Explicit report-specific name=value conditions need no global medical enum.
 // Keep unstructured prose unresolved instead of guessing its meaning.
 if(text.split(/[，,、]/).some(part=>/^[^=<>≤≥:：;；()（）]+=[^=]+$/.test(part))){
  const parts=text.split(/[，,、]/).map(part=>part.trim());
  const facts:RuleCondition[]=parts.map(part=>{
   const match=part.match(/^([^=<>≤≥:：;；()（）]{1,64})=([^=<>≤≥:：;；()（）]{1,128})$/);
   return match&&match[1].trim()&&match[2].trim()?{kind:'fact',key:`report:${match[1].trim()}`,value:match[2].trim()}:{kind:'unknown',text:part};
  });
  const keys=facts.map(fact=>fact.kind==='fact'?fact.key:null);
  if(keys.includes(null)||new Set(keys).size!==keys.length)return {kind:'unknown',text:source};
  return facts.length===1?facts[0]:{kind:'all',conditions:facts};
 }
 const conditions:RuleCondition[]=[];
 const ages=parseReferenceAgeConditions(text);
 for(const age of ages){
  conditions.push({kind:'age',unit:age.unit,interval:{
   low:age.minimum===null?null:{value:age.minimum,inclusive:age.minimumInclusive!},
   high:age.maximum===null?null:{value:age.maximum,inclusive:age.maximumInclusive!},
  }});
  text=text.replace(age.sourceText,'');
 }
 const take=(pattern:RegExp,key:string,value:string)=>{
  if(pattern.test(text)){conditions.push({kind:'fact',key,value});text=text.replace(pattern,'');}
 };
 take(/未绝经|绝经前/,'menopause','pre');
 take(/绝经后/,'menopause','post');
 take(/非孕期|未孕|非妊娠/,'pregnancy','no');
 take(/孕期|妊娠期/,'pregnancy','yes');
 take(/女性|女/,'sex','female');take(/男性|男/,'sex','male');
 text=text.replace(/年龄|月龄|日龄/g,'').replace(/[\s()、,，及和与]+/g,'');
 if(text || !conditions.length)return {kind:'unknown',text:source};
 // A label with two alternative ages, sexes, or states has not been decoded
 // into an explicit OR expression; never silently interpret it as AND.
 const keys=conditions.map(c=>c.kind==='fact'?c.key:c.kind);
 if(new Set(keys).size!==keys.length)return {kind:'unknown',text:source};
 return conditions.length===1?conditions[0]:{kind:'all',conditions};
}
function numericInterval(text:string):RuleInterval|null {
 const bounds=parseReferenceBounds(text,{allowCalendarLikeRange:true});
 if(!bounds)return null;
 const strictLow=/^(?:>|大于)(?![=])/.test(text);
 const strictHigh=/^(?:<|小于)(?![=])/.test(text);
 const interval={low:bounds.low===null?null:{value:bounds.low,inclusive:!strictLow},high:bounds.high===null?null:{value:bounds.high,inclusive:!strictHigh}};
 return validRuleInterval(interval)?interval:null;
}
function rangeValue(value:string,unit:string):ReferenceRule['range'] {
 const printedUnit=unit.normalize('NFKC').trim();
 const numericText=printedUnit&&value.endsWith(printedUnit)?value.slice(0,-printedUnit.length).trim():value;
 const interval=numericInterval(numericText);
 if(interval)return {kind:'numeric',unit,interval};
 if(referenceQualitativeToken(value)||/^(?:透明|清亮|淡黄色)$/.test(value))return {kind:'qualitative',normalValues:[value]};
 return {kind:'unparsed'};
}

/** Bind each printed condition directly to its range. Never infer clinical
 * context or repair missing separators by choosing a nearby numeric interval. */
export function parseReferenceRules(input:{text:string|null|undefined;unit?:string|null;verified:boolean;origin?:'report'|'manual';pageId?:string;sourceLineIds?:string[]}):ReferenceRule[] {
 const source=input.text?.trim();if(!source)return [];
 const rules:ReferenceRule[]=[];
 if(source.length>16000)return [{id:'reference-1',purpose:'unknown',condition:{kind:'unknown',text:source},range:{kind:'unparsed'},source:{text:source,parserVersion:referenceRuleParserVersion,status:'needs_review'}}];
 const add=(text:string,label:string,value:string,recognized:boolean)=>{
  let purpose:ReferenceRule['purpose']='normal';
  const qualifier=label.match(/^(治疗目标|治疗范围|危急值|危急范围|正常范围|参考范围)\s*/);
  if(qualifier){purpose=/治疗/.test(qualifier[1])?'therapeutic':/危急/.test(qualifier[1])?'critical':'normal';label=label.slice(qualifier[0].length);}
  let condition=parseRuleCondition(label);
  const range=rangeValue(value.normalize('NFKC').trim(),input.unit?.trim()||'');
  if(!recognized)condition={kind:'unknown',text};
  const ready=recognized&&condition.kind!=='unknown'&&range.kind!=='unparsed';
  rules.push({id:`reference-${rules.length+1}`,purpose,condition,range,
   source:{origin:input.origin||'report',text,parserVersion:referenceRuleParserVersion,status:input.verified&&ready?'verified':'needs_review',
    ...(input.pageId?{pageId:input.pageId}:{}),...(input.sourceLineIds?{sourceLineIds:input.sourceLineIds}:{})}});
 };
 // Explicit line/semicolon boundaries are authoritative; within each segment,
 // support adjacent "label:range label:range" forms only by consuming values.
 for(const part of source.split(/[;；\n]+/).map(s=>s.trim()).filter(Boolean)){
  let remaining=part;
  while(remaining){
   const normalized=remaining.normalize('NFKC');
   if(rangeValue(normalized,input.unit||'').kind!=='unparsed'){
    add(remaining,'',remaining,true);break;
   }
   // A colon nested inside age parentheses is not a label delimiter. Unknown
   // grammar is left intact; clinical prose never becomes a numeric rule.
   let depth=0,colon=-1;
   for(let i=0;i<remaining.length;i++){
    const ch=remaining[i];if(ch==='('||ch==='（')depth++;
    else if(ch===')'||ch==='）')depth--;
    else if((ch===':'||ch==='：')&&depth===0){colon=i;break;}
   }
   let label:string,rest:string;
   if(colon<0){
    // OCR can drop a colon. Recover only when the entire preceding label is
    // a supported condition, and the value lies outside parenthesized ages.
    let found=-1,level=0;
    for(let i=0;i<remaining.length;i++){
     if(remaining[i]==='('||remaining[i]==='（')level++;
     if(remaining[i]===')'||remaining[i]==='）')level--;
     if(level!==0||!remaining.slice(i).normalize('NFKC').match(rangePattern))continue;
     const prefix=remaining.slice(0,i).trim(),condition=parseRuleCondition(prefix);
     if(prefix&&condition.kind!=='unknown'&&condition.kind!=='not_stated'&&condition.kind!=='unrestricted'){found=i;break;}
    }
    if(found<0){add(remaining,'',remaining,false);break;}
    label=remaining.slice(0,found).trim();rest=remaining.slice(found).trimStart();
   }else{label=remaining.slice(0,colon).trim();rest=remaining.slice(colon+1).trimStart();}
   // Match original-width characters so source boundaries remain exact.
   let normalizedRest='';const sourceEnds:number[]=[];let offset=0;
   for(const character of rest){
    const chars=character.normalize('NFKC');normalizedRest+=chars;
    for(let i=0;i<chars.length;i++)sourceEnds.push(offset+character.length);
    offset+=character.length;
   }
   const valueMatch=normalizedRest.match(rangePattern);
   let valueEnd=valueMatch?sourceEnds[valueMatch[0].length-1]:0;
   const printedUnit=input.unit?.normalize('NFKC').trim();
   if(valueMatch&&printedUnit){
    const suffix=normalizedRest.slice(valueMatch[0].length),trimmed=suffix.trimStart();
    if(trimmed.startsWith(printedUnit)&&!/[A-Za-z\d/]/.test(trimmed.slice(printedUnit.length,printedUnit.length+1))){
     valueEnd=sourceEnds[valueMatch[0].length+suffix.length-trimmed.length+printedUnit.length-1];
    }
   }
   if(!valueEnd){
    const range=rangeValue(rest.normalize('NFKC').trim(),input.unit||'');
    add(remaining,label,rest,range.kind!=='unparsed');break;
   }
   const value=rest.slice(0,valueEnd);const tail=rest.slice(valueEnd).trimStart();
   // A suffix containing a unit, extra numeric tokens, or uninterpreted prose
   // is not silently discarded. It becomes an explicit unresolved candidate.
   add(remaining.slice(0,remaining.length-rest.length+valueEnd),label,value,true);
   if(!tail)break;
   remaining=tail;
  }
 }
 return rules;
}
