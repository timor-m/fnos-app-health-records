export type ReferenceBounds = { low: number | null; high: number | null };

/** Only a whole, unambiguous interval or limit; no demographic/clinical inference. */
export function parseReferenceBounds(value: unknown, options: {allowCalendarLikeRange?:boolean} = {}): ReferenceBounds | null {
  if (typeof value !== 'string') return null;
  const text = value.normalize('NFKC').trim().replace(/[−﹣]/g, '-');
  const number = '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:[eE][+-]?\\d+)?';
  const range = text.match(new RegExp(`^(${number})\\s*(?:-|~|～|—|–|至)\\s*(${number})$`));
  if (range) {
    const low = Number(range[1]), high = Number(range[2]);
    if (!Number.isFinite(low) || !Number.isFinite(high) || low > high) return null;
    if (!options.allowCalendarLikeRange && [low, high].every(n => Number.isInteger(n) && n >= 1900 && n <= 2100)) return null;
    return {low, high};
  }
  const limit = text.match(new RegExp(`^(<=|>=|<|>|≤|≥|小于|大于|不高于|不低于)\\s*(${number})$`));
  if (!limit || !Number.isFinite(Number(limit[2]))) return null;
  return /^(?:<|<=|≤|小于|不高于)$/.test(limit[1])
    ? {low:null, high:Number(limit[2])} : {low:Number(limit[2]), high:null};
}
