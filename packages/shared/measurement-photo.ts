export const photoKeys = ['vital_systolic_bp', 'vital_diastolic_bp', 'vital_pulse'] as const;
export type PhotoValues = Partial<Record<(typeof photoKeys)[number], number>>;
export type PhotoPreview = {
  classification: 'measurement' | 'report' | 'uncertain';
  uploadedAt?: string;
  digest: string;
  token: string;
  values: PhotoValues;
  time: string;
  referenceTime?: string;
  review: (typeof photoKeys)[number][];
  duplicate: boolean;
  ambiguous: boolean;
  metadata: { taken?: string; modified?: string; device?: string; gps?: string };
};

export function readPhotoLines(lines: Record<string, unknown>[], crops: Record<string, string> = {}) {
  const values: PhotoValues = {};
  const review = new Set<(typeof photoKeys)[number]>();
  const labels = [/^(高压|收缩压|SYS)$/i, /^(低压|舒张压|DIA)$/i, /^(脉搏|心率|PUL|HR)$/i];
  const rows = lines.map((line) => {
    const points = line.box as number[][] | undefined;
    const y = points?.length ? points.reduce((sum, p) => sum + p[1], 0) / points.length : NaN;
    const text = String(line.text).replace(/\s/g, '');
    return {
      y,
      text,
      raw: String(line.text).trim(),
      index: labels.findIndex((pattern) => pattern.test(text)),
    };
  });
  const anchors = rows.filter((r) => r.index >= 0 && Number.isFinite(r.y));
  const digits = rows.filter((r) => /^\d{2,3}$/.test(r.text));
  const ordered = digits.slice().sort((a, b) => a.y - b.y);
  const aligned =
    anchors.length === 3 &&
    digits.length === 3 &&
    [0, 1, 2].every((i) => {
      const anchor = anchors.find((a) => a.index === i);
      if (!anchor) return false;
      const gap = Math.min(...anchors.filter((a) => a !== anchor).map((a) => Math.abs(a.y - anchor.y)));
      return Math.abs(ordered[i].y - anchor.y) < gap * 0.7;
    });
  for (const label of anchors) {
    const spacing = Math.min(
      ...anchors.filter((a) => a.index !== label.index).map((a) => Math.abs(a.y - label.y)),
    );
    const matches = aligned
      ? [ordered[label.index]]
      : digits.filter((d) =>
          Number.isFinite(spacing)
            ? Math.abs(d.y - label.y) < spacing * 0.49
            : digits.length === 1 && label.index === 2,
        );
    const key = photoKeys[label.index];
    if (matches.length > 1 || anchors.filter((a) => a.index === label.index).length > 1) {
      review.add(key);
      continue;
    }
    const lcd = crops[`lcd${label.index}`];
    const candidates = new Set([lcd, crops[label.index], matches[0]?.text].filter(Boolean));
    if (candidates.size > 1 || !candidates.size || (lcd && !matches.length && !crops[label.index]))
      review.add(key);
    const candidate = lcd || (candidates.size === 1 ? [...candidates][0] : '');
    if (candidate) values[key] = Number(candidate);
  }
  // A missing top label needs an independent, aligned full-image reading.
  const lower = anchors.find((a) => a.index === 1);
  const pulse = anchors.find((a) => a.index === 2);
  if (anchors.length === 2 && lower && pulse && pulse.y > lower.y) {
    const gap = pulse.y - lower.y;
    const above = digits.filter((d) => Math.abs(d.y - lower.y + gap) < gap * 0.49);
    if (above.length === 1 && above[0].text === crops.lcd0) values[photoKeys[0]] = Number(crops.lcd0);
    review.add(photoKeys[0]);
  }
  const times = new Set<string>();
  const references = new Set<string>();
  for (const row of rows) {
    const date = row.raw.match(
      /(20\d\d)[年./-](\d{1,2})[月./-](\d{1,2})(?:日\s*|T|\s+|(?<=\d{2})(?=\d{2}[:：]))(\d{1,2})[:：](\d{2})(?!\d)/,
    );
    if (!date) continue;
    const [year, month, day, hour, minute] = date.slice(1).map((n) => n.padStart(2, '0'));
    const stamp = year + '-' + month + '-' + day + 'T' + hour + ':' + minute;
    const parsed = new Date(stamp + 'Z');
    if (!Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 16) !== stamp) continue;
    if (/^(测量时间|测量日期|测量日期时间)[:：]?$/u.test(row.raw.slice(0, date.index).replace(/\s/g, '')))
      times.add(stamp);
    else references.add(stamp);
  }
  const report = rows.some(r => /医院|报告单|检验报告|检查报告|体检报告|参考范围|参考区间|患者姓名|标本类型|检验项目|诊断意见|门诊号/.test(r.text));
  const device = rows.some(r => /血压计|电子血压|OMRON|欧姆龙|心率计|血氧仪|BPM|PUL\/MIN/i.test(r.text));
  const distinct = new Set(anchors.map(a => a.index)).size === anchors.length;
  const stacked = anchors.every(a => anchors.every(b => a.index >= b.index || a.y < b.y));
  const pressure = anchors.length >= 2 && lower && values.vital_systolic_bp && values.vital_diastolic_bp &&
    (aligned || device || Object.keys(crops).length > 0 || (anchors.length === 3 && values.vital_pulse));
  const monitor = distinct && stacked && rows.length <= 35 &&
    (pressure || (device && pulse && values.vital_pulse));
  const classification: PhotoPreview['classification'] = report ? (monitor ? 'uncertain' : 'report')
    : monitor ? 'measurement' : 'uncertain';
  return {
    classification,
    values,
    review: [...review],
    time: times.size === 1 ? [...times][0] : '',
    referenceTime: references.size === 1 ? [...references][0] : '',
    ambiguous:
      review.size > 0 || references.size > 1 || times.size > 1 || digits.length > Object.keys(values).length,
  };
}

export type PhotoTimeSource = 'device' | 'taken' | 'upload' | 'manual';
export const photoTimeLabels = {
  device: '设备测量时间', taken: 'EXIF 拍摄时间', upload: '上传时间（时间待核实）', manual: '手动填写',
};

type BatchPhoto = {
  timeSource?: PhotoTimeSource;
  preview?: Pick<PhotoPreview, 'values' | 'time'>;
  recordedAt: string;
  values: PhotoValues;
  duplicate: boolean;
};

function sameReadings(a: PhotoValues, b: PhotoValues) {
  return (
    photoKeys.some((k) => Number(a[k]) > 0) && photoKeys.every((k) => Number(a[k] || 0) === Number(b[k] || 0))
  );
}

export function photoBatchWarnings(rows: BatchPhoto[], index: number) {
  const row = rows[index];
  const source = row.preview;
  if (!source || row.duplicate) return [];
  return rows.flatMap((other, i) => {
    if (index === i || !other.preview || other.duplicate) return [];
    const reasons: string[] = [];
    const minute = row.recordedAt.slice(0, 16);
    if (minute && row.timeSource !== 'upload' && other.timeSource !== 'upload' && minute === other.recordedAt.slice(0, 16)) reasons.push('测量时间相同');
    else if (row.timeSource !== 'upload' && minute && minute !== source.time && minute === other.preview.time)
      reasons.push('填写时间与该图识别时间相同');
    if (!sameReadings(row.values, source.values) && sameReadings(row.values, other.preview.values))
      reasons.push('修改后读数与该图原始读数相同');
    else if (
      sameReadings(row.values, other.values) &&
      (reasons.length || photoKeys.filter((k) => Number(row.values[k]) > 0).length >= 2)
    )
      reasons.push('读数相同');
    return reasons.length ? [`请与第 ${i + 1} 张核对，${reasons.join('、')}`] : [];
  });
}
