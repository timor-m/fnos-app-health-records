export type ReferenceAgeCondition = {
  sourceText: string;
  minimum: number | null;
  maximum: number | null;
  minimumInclusive: boolean | null;
  maximumInclusive: boolean | null;
  unit: 'year' | 'month' | 'day';
};

/** Extract explicit age wording only. Never infer an age from a reference value,
 * the member's birthday, adult/child labels, or a dictionary default. Conditions
 * are source annotations, not rules for choosing a numeric reference interval. */
export function parseReferenceAgeConditions(value: unknown): ReferenceAgeCondition[] {
  if (typeof value !== 'string') return [];
  let text = '';
  const starts:number[] = [], ends:number[] = [];
  let offset=0;
  for (const character of value) {
    const normalized=character.normalize('NFKC');
    for (let i=0;i<normalized.length;i++) { starts.push(offset);ends.push(offset+character.length); }
    text+=normalized;offset+=character.length;
  }
  const ageUnit = '(?:岁|个月|月龄|月|日龄|天)';
  const number = '\\d+(?:\\.\\d+)?';
  const pattern = new RegExp(`(?<![\\d.])(?:(${number})\\s*(${ageUnit})?\\s*[-~～—–至]\\s*(${number})\\s*(${ageUnit})|((?:<=|>=|≤|≥|<|>|不满|未满|小于|大于|不超过|不低于|不小于|不大于|不足|超过|至少|至多)?)\\s*(${number})\\s*(${ageUnit})\\s*(以上|以下|及以上|及以下)?)`, 'g');
  const unit = (s:string): ReferenceAgeCondition['unit'] => s === '岁' ? 'year' : /月/.test(s) ? 'month' : 'day';
  const result: ReferenceAgeCondition[] = [];
  for (const match of text.matchAll(pattern)) {
    const before=text.slice(0,match.index).trimEnd();
    const after=text.slice(match.index!+match[0].length).trimStart();
    if (/[\d.负约近不~-]$/.test(before) || /^(?:左右|余|[-~～至]|[（(]?(?:不含|不包括))/.test(after)) continue;
    let minimum:number|null=null, maximum:number|null=null;
    let minimumInclusive:boolean|null=null, maximumInclusive:boolean|null=null;
    let ageUnitText:string;
    if (match[1] !== undefined) {
      ageUnitText = match[4];
      if (match[2] && unit(match[2]) !== unit(ageUnitText)) continue;
      minimum=Number(match[1]); maximum=Number(match[3]);
      if (minimum > maximum) continue;
      minimumInclusive=true; maximumInclusive=true;
    } else {
      const operator=match[5], suffix=match[8], n=Number(match[6]);
      ageUnitText=match[7];
      // Contradictory or duplicated bounds need human interpretation.
      if (operator && suffix) continue;
      const condition=operator || suffix;
      if (!condition) { minimum=n;maximum=n;minimumInclusive=true;maximumInclusive=true; }
      else if (/^(?:>|>=|≥|大于|超过|不低于|不小于|至少|以上|及以上)$/.test(condition)) {
        minimum=n;minimumInclusive=!/^(?:>|大于|超过)$/.test(condition);
      } else {
        maximum=n;maximumInclusive=/^(?:<=|≤|不超过|不大于|至多|以下|及以下)$/.test(condition);
      }
    }
    // Keep exactly what was printed (including full-width punctuation).
    result.push({sourceText:value.slice(starts[match.index!],ends[match.index!+match[0].length-1]).trim(),minimum,maximum,minimumInclusive,maximumInclusive,unit:unit(ageUnitText)});
  }
  return result;
}
