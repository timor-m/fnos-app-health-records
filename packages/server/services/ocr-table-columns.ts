/** Preserve empty cells: removing them changes the meaning of every later column. */
export function splitOcrTableCells(text: string): string[] {
  return text.split(/[|｜]/).flatMap(cell => {
    const trimmed = cell.trim();
    const fused = trimmed.match(/^((?:英文)?(?:简称|缩写|代码))\s*((?:本次)?结果)$/);
    return fused ? [fused[1], fused[2]] : [trimmed];
  });
}

/** Only unambiguous header spellings; never fuzzy-correct a measurement name. */
export function normalizeOcrTableHeader(text: string): string {
  const compact = text.normalize('NFKC').trim().replace(/\s+/g, '').toLowerCase();
  const aliases: Record<string,string> = {
    '名':'名称','中文名称':'项目名称','英文':'英文缩写',
    test:'项目名称',testname:'项目名称',item:'项目名称',itemname:'项目名称',parameter:'参数',
    result:'结果',results:'结果',value:'结果',unit:'单位',units:'单位',
    reference:'参考范围',referencerange:'参考范围',referenceinterval:'参考范围','参考':'参考范围',
    flag:'标志','提示':'标志',method:'方法',code:'代码',no:'序号','no.':'序号','序':'序号',
    '项目名称test':'项目名称','结果result':'结果','单位unit':'单位',
    '参考值/区间':'参考区间','检验方法':'方法','测定方法':'方法','代号':'代码',
    '结杲':'结果','结呆':'结果','参考范国':'参考范围',
  };
  const embedded = text.match(/^(.*?)[（(]([^()（）]+)[）)]$/);
  if (embedded) {
    const label = normalizeOcrTableHeader(embedded[1]);
    // A code hint describes the name column, not an extra column. Keep unit
    // qualifiers and measurement names intact; only explicit header labels apply.
    if (/^(项目名称|检验项目|检测项目|测定项目|项目|名称)$/.test(label)
      && /^(英文缩写|缩写|代码)$/.test(embedded[2].replace(/\s+/g, ''))) return label;
    return `${label}(${embedded[2]})`;
  }
  return aliases[compact] || text.trim().replace(/(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g,'');
}

/*
 * 检验单常见的行首序号列：表头没有序号列，数据行第一格却是 1~3 位序号
 * （尾部空列如"方法"被丢弃时，行格数还会恰好与表头相等，错位更隐蔽）。
 * 序号也可能被 OCR 误读成 1~3 个 ASCII 字母（如 "5"→"LC"）；表头自带缩写/代码列时
 * 首格可能是真缩写，字母形态不按序号处理。
 * 仅当左移后首格含文字（项目名）、次格含数字或明确分类结果时才认定首格是序号，
 * 避免误伤数字开头的项目名；左移后不足表头长度的尾部按空单元格补齐。
 */
function alignRowNumberPrefix(cells: string[], columns: string[]): string[] {
  if (cells.length < 3) return cells;
  if (/^(?:序号|项号|编号|NO\.?)$/i.test(columns[0] || "")) return cells;
  const first = cells[0];
  const digitPrefix = /^\d{1,3}$/.test(first);
  const letterNoise =
    /^[A-Za-z]{1,3}$/.test(first) &&
    !columns.some((cell) => /缩写|代码/.test(cell));
  if (!digitPrefix && !letterNoise) return cells;
  if (
    cells.length < columns.length - 1 ||
    cells.length > columns.length + 1
  ) {
    return cells;
  }
  const shifted = cells.slice(1);
  if (!/[\p{L}]/u.test(shifted[0] || "")) return cells;
  const detachedCode = /^[（(][A-Za-z][A-Za-z0-9.+%#\-/ ]{0,24}[）)]$/.test(shifted[1] || "");
  const qualitative = /^(?:[-+±]+|阴性|阳性|弱阳性|正常|异常|未见(?:异常)?|可见)(?:\s*[（(][^）)]*[）)])?$/.test(shifted[1] || "");
  if (!/\d/.test(shifted[1] || "") && !qualitative && !(detachedCode && /\d/.test(shifted[2] || ""))) return cells;
  while (shifted.length < columns.length) shifted.push("");
  return shifted;
}

/*
 * 尾部空列在行重组时被丢弃（如常年空着的"方法"列）：恰好少一格、首格含文字、
 * 后续格含数字的数据行尾部补空格恢复列对齐。叙述行、名称数字粘连行
 * （24小时尿蛋白、13C 呼气试验）不满足条件，保持原有"不猜测"行为。
 */
function padDroppedTrailingCells(cells: string[], columns: string[]): string[] {
  if (cells.length < 2 || cells.length !== columns.length - 1) return cells;
  if (!/[\p{L}]/u.test(cells[0])) return cells;
  if (!cells.slice(1).some((cell) => /\d/.test(cell))) return cells;
  return [...cells, ""];
}

export function tableColumnsForRow(text: string, tableHeader: string[]): string[] {
  const cells = splitOcrTableCells(text);
  if (cells.length === tableHeader.length - 1) {
    const resultIndex = tableHeader.findIndex(isCurrentResultColumn);
    const flagIndex = tableHeader.findIndex(cell => /^(?:标志|标记|提示|异常|异常标志)$/.test(cell));
    if (resultIndex >= 0 && flagIndex > resultIndex
      && /(?:\s[-—–]|[↑↓▲▼⬆⬇])$/.test(cells[resultIndex] || '')) {
      return tableHeader.filter((_, index) => index !== flagIndex);
    }
  }
  return tableHeader;
}

export function alignedOcrTableCells(text: string, header?: string | null): string[] | null {
  if (!header) return null;
  const columns = splitOcrTableCells(header).map(normalizeOcrTableHeader);
  return alignOcrRowCells(text, columns);
}

export function hasDetachedCodeColumnRecovery(text: string, header?: string | null): boolean {
  if (!header) return false;
  const columns = splitOcrTableCells(header).map(normalizeOcrTableHeader);
  if (columns.some(cell => /缩写|代码/.test(cell))) return false;
  const cells = splitOcrTableCells(text);
  const aligned = alignOcrRowCells(text, columns);
  return cells.some(cell => /^[（(][A-Za-z][A-Za-z0-9.+%#\-/ ]{0,24}[）)]$/.test(cell))
    && !aligned.some(cell => /^[（(][A-Za-z][A-Za-z0-9.+%#\-/ ]{0,24}[）)]$/.test(cell));
}

function dropDetachedCodeCell(cells: string[], columns: string[]): string[] {
  if (columns.some(cell => /缩写|代码/.test(cell))) return cells;
  const candidates = cells.flatMap((cell, index) => {
    if (index < 1 || !/^[（(][A-Za-z][A-Za-z0-9.+%#\-/ ]{0,24}[）)]$/.test(cell)) return [];
    if (!/^\s*(?:<=|>=|<|>|≤|≥)?\s*[-+]?\d/.test(cells[index + 1] || "")) return [];
    return cells.slice(0, index).some(value => /[\p{L}]/u.test(value)) ? [index] : [];
  });
  if (candidates.length !== 1) return cells;
  const aligned = cells.filter((_, index) => index !== candidates[0]);
  while (aligned.length < columns.length) aligned.push("");
  return aligned;
}

/** 数据行单元格与表头对齐：先处理独立序号格，再补尾部丢弃的空格。 */
function alignOcrRowCells(text: string, columns: string[]): string[] {
  const cells = splitOcrTableCells(text);
  const shifted = alignRowNumberPrefix(cells, columns);
  const aligned = shifted !== cells ? shifted : padDroppedTrailingCells(cells, columns);
  return dropDetachedCodeCell(aligned, columns);
}

/** Only split complete repeated project groups; never split history/result columns. */
export function ocrProjectColumnGroups(header: string): Array<{ start: number; end: number }> {
  if (!isExplicitOcrTableHeader(header)) return [];
  const cells = splitOcrTableCells(header).map(normalizeOcrTableHeader);
  const starts = cells.flatMap((cell, index) => /^(项目名称|项目|名称|参数|检验项目|检测项目|测定项目)$/.test(cell) ? [index] : []);
  if (starts.length < 2 || starts[0] !== 0) return [];
  const groups = starts.map((start, index) => ({ start, end: starts[index + 1] ?? cells.length }));
  return groups.every(({ start, end }) => cells.slice(start, end).filter(isCurrentResultColumn).length === 1) ? groups : [];
}

export function isCurrentResultColumn(cell: string): boolean {
  cell = normalizeOcrTableHeader(cell);
  return /(?:本次结果|检查结果|检验结果|测定值|实测值?|测量值|结果)/.test(cell)
    && !/(?:历史|既往|上次|前次|往年|预测|预计|%\s*预测|参考)/.test(cell);
}

/** null means no usable header; [] means ambiguous structure: do not guess. */
export function mappedOcrResultCells(text: string, header?: string | null): string[] | null {
  if (!header) return null;
  const columns = splitOcrTableCells(header).map(normalizeOcrTableHeader);
  const resultIndexes = columns.flatMap((cell, index) => isCurrentResultColumn(cell) ? [index] : []);
  if (!resultIndexes.length) return null;
  const cells = alignOcrRowCells(text, columns);
  // A text-only OCR line has no recovered cells; retain the existing inline parser.
  if (cells.length === 1) return null;
  // Repeated side-by-side tables require name-specific groups, not a union of results.
  if (resultIndexes.length !== 1 || cells.length !== columns.length) return [];
  return cells[resultIndexes[0]] ? [cells[resultIndexes[0]]] : [];
}

export function isExplicitOcrTableHeader(text: string): boolean {
  const cells = splitOcrTableCells(text).map(normalizeOcrTableHeader);
  return cells.length >= 2
    && cells.every((cell) => !cell || /^(?:项目名称|项目|名称|参数|检验项目|检测项目|测定项目|序号|缩写|英文缩写|代码|结果|本次结果|检验结果|检查结果|测定值|实测值?|测量值|单位|异常|异常标志|标志|标记|参考范围|参考值|参考区间|历史结果|上次结果|前次结果|方法|方法学|检测方法)$/.test(cell.replace(/^(结果|本次结果|单位)[（(][^()（）]+[）)]$/, '$1')))
    && cells.some((cell) => /项目|名称|参数/.test(cell))
    && cells.some(isCurrentResultColumn);
}

export function mappedOcrMeasurement(text: string, header?: string | null) {
  const results = mappedOcrResultCells(text, header);
  if (!header || results?.length !== 1) return null;
  const columns = splitOcrTableCells(header).map(normalizeOcrTableHeader);
  /* 兼容单列简写表头「项 | 结果 | …」（项=项目）；序号列错位已由 mappedOcrResultCells 对齐 */
  const names = columns.flatMap((cell, index) =>
    /(?:项目|名称|参数|^项$)/.test(cell) && !/(?:结果|参考|单位)/.test(cell) ? [index] : []);
  if (names.length !== 1) return null;
  const name = alignOcrRowCells(text, columns)[names[0]];
  if (!name || !/[\p{L}]/u.test(name)) return null;
  return { name, result: results[0] };
}

/** Restore a unit only from the same explicit table; conflicting units stay unresolved. */
export function mappedOcrUnit(text: string, header?: string | null): string | null {
  if (!header || !mappedOcrMeasurement(text, header)) return null;
  const headers = splitOcrTableCells(header).map(normalizeOcrTableHeader);
  const cells = alignOcrRowCells(text, headers);
  const units = headers.flatMap((h, i) => h === '单位' && cells[i] ? [cells[i]] : []);
  const shared = headers.flatMap(h => {
    const match = h.match(/^(?:结果|本次结果|单位)[（(]([^()（）]+)[）)]$/);
    return match ? [match[1].trim()] : [];
  });
  const candidates = [...new Set([...units, ...shared])];
  if (candidates.length !== 1) return null;
  const unit = candidates[0];
  return (/^10[°˚~^"'’]\d{1,2}\/[lL]$/.test(unit)
    || /[A-Za-zµμ%‰]/.test(unit) && /^[A-Za-zµμ\d%‰/^²³·.*×+\-]+$/.test(unit)) ? unit : null;
}
