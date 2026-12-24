import { getDatabase } from '../database/client';
import { dateInput } from './health-event-input';
import {
  listManualReportFieldKeys,
  reportFieldDefinitions,
  type ReportFieldKey,
} from './report-field-overrides.service';

export function localOcrOnly(reportId: string) {
  return !!getDatabase()
    .prepare(
      `SELECT 1 FROM processing_jobs WHERE report_id=? AND pipeline_version='local-ocr-v1'
    UNION ALL SELECT 1 FROM health_upload_items WHERE report_id=? AND CASE WHEN json_valid(context_json) THEN json_extract(context_json,'$.ocrOnly') END=1 LIMIT 1`,
    )
    .get(reportId, reportId);
}

const dateFields: Record<string, ReportFieldKey> = {
  报告: 'reportIssuedAt',
  报告生成: 'reportIssuedAt',
  报告出具: 'reportIssuedAt',
  终检: 'reportIssuedAt',
  检查: 'examinedAt',
  体检: 'examinedAt',
  申请: 'orderedAt',
  开单: 'orderedAt',
  采样: 'sampledAt',
  采血: 'sampledAt',
  标本采集: 'sampledAt',
  接收: 'receivedAt',
  签收: 'receivedAt',
  审核: 'reviewedAt',
  入院: 'admittedAt',
  出院: 'dischargedAt',
};
const types: [RegExp, string][] = [
  [/体检/, 'physical_exam'],
  [/病理/, 'pathology'],
  [/超声|彩超/, 'ultrasound'],
  [/影像|放射|CT|核磁|磁共振|MRI|X线/i, 'imaging'],
  [/心电图|肺功能/, 'functional'],
  [/检验|化验|血常规|尿常规|生化/, 'laboratory'],
];

export function localBasics(pages: string[][]) {
  const candidates = new Map<string, Set<string>>();
  function add(key: string, value?: string) {
    if (!value) return;
    if (!candidates.has(key)) candidates.set(key, new Set());
    candidates.get(key)!.add(value);
  }
  // A final review or physical exam date applies to the entire document.
  // Keep it separate from individual lab and imaging timestamps until all pages are read.
  const overall = new Map<ReportFieldKey, Set<string>>();
  for (const page of pages) {
    const lines = page.map((s) => s.normalize('NFKC').replace(/\s+/g, ' ').trim());
    for (const [index, line] of lines.entries()) {
      const text = line.replace(/ /g, '');
      if (index < 16) {
        const heading = text.replace(/^(医院名称|机构名称|医疗机构|医院|报告名称):/, '');
        const org = heading.match(
          /^([\u4e00-\u9fa5A-Za-z0-9（）()·]{2,40}(?:医院|卫生院|体检中心|医学检验所|卫生服务中心))(?=$|.{0,18}报告)/,
        )?.[1];
        add('hospitalName', org);
        const title = heading.slice(org?.length || 0);
        if (/^[\u4e00-\u9fa5A-Za-z0-9()、+·-]{1,26}报告(?:单|书)?$/.test(title)) add('heading', title);
      }
      const field = line.match(
        /^(检查项目|检验项目|检查名称|就诊科室|申请科室|送检科室|科室)(?:\s*:\s*([^:]{0,40}))?$/,
      );
      if (field) {
        const value = (field[2] || lines[index + 1] || '').replace(/ /g, '');
        if (field[1].endsWith('科室')) {
          if (/^[\u4e00-\u9fa5A-Za-z0-9()]{1,24}(科|科室|门诊|病区|中心)$/.test(value))
            add(/申请|送检/.test(field[1]) ? 'orderingDepartment' : 'departmentName', value);
        } else if (
          /^[\u4e00-\u9fa5A-Za-z0-9()、+·-]{2,32}$/.test(value) &&
          !/(姓名|性别|编号|日期|时间|医院|报告|结果|参考值)/.test(value)
        )
          add('project', value);
      }
      const dateText = line.replace(/([\u4e00-\u9fa5]) +(?=[\u4e00-\u9fa5])/g, '$1');
      const dateLine = /(时间|日期)\s*:?$/.test(dateText) ? dateText + ' ' + (lines[index + 1] || '') : dateText;
      for (const m of dateLine.matchAll(
        /(报告生成|报告出具|报告|终检|检查|体检|申请|开单|采样|采血|标本采集|接收|签收|审核|入院|出院)(?:日期|时间)\s*:?\s*(20\d\d)(?:\s*[年./-]\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})日?|(\d{2})(\d{2}))(?:\s*(\d{1,2}):(\d\d)(?::(\d\d))?)?(?!\d)/g,
      )) {
        const [, label, y, month, day, compactMonth, compactDay, h, min, sec] = m;
        const value =
          [y, month || compactMonth, day || compactDay].map((n) => n.padStart(2, '0')).join('-') +
          (h ? ' ' + h.padStart(2, '0') + ':' + min + ':' + (sec || '00') : '');
        try {
          dateInput(value, '日期');
          const key = dateFields[label];
          if (label === '终检' || label === '体检') {
            if (!overall.has(key)) overall.set(key, new Set());
            overall.get(key)!.add(value);
          } else add(key, value);
        } catch {
          /* Invalid calendar date. */
        }
      }
    }
  }
  const result: Record<string, string> = {};
  for (const [key, values] of overall) candidates.set(key, values);
  for (const [key, values] of candidates) {
    if (values.size === 1) result[key] = [...values][0];
    else if (key === 'reportIssuedAt' || key === 'examinedAt') {
      const days = new Set([...values].map(value => value.slice(0, 10)));
      if (days.size !== 1) continue;
      const timed = [...values].filter(value => value.length > 10);
      result[key] = timed.length === 1 ? timed[0] : [...days][0];
    }
  }
  const { heading, project, ...fields } = result;
  const title =
    (candidates.get('heading')?.size || 0) > 1
      ? undefined
      : project && (!heading || /^(检查|检验|化验|医学影像)报告单?$/.test(heading))
        ? project + '报告'
        : heading;
  if (title) fields.title = title;
  const type = types.find(([pattern]) => pattern.test([heading, project].join(' ')));
  if (type) fields.reportType = type[1];
  return fields;
}

export function fillLocalBasics(reportId: string) {
  const db = getDatabase();
  const pages = db
    .prepare(
      `SELECT o.lines_json AS lines FROM report_pages p JOIN ocr_results o ON o.page_id=p.id
    JOIN processing_jobs j ON j.id=o.job_id AND j.status='completed' WHERE p.report_id=? ORDER BY p.page_number`,
    )
    .all(reportId);
  const fields = localBasics(
    pages.map((page) => {
      try {
        return JSON.parse(String(page.lines))
          .filter((l: any) => typeof l?.text === 'string' && (l.confidence ?? 1) >= 0.8)
          .map((l: any) => l.text);
      } catch {
        return [];
      }
    }),
  );
  const manual = listManualReportFieldKeys(reportId);
  const row = db.prepare('SELECT * FROM reports WHERE id=?').get(reportId);
  if (!row) return;
  if (!fields.title) fields.title = fields.hospitalName ? fields.hospitalName + '报告' : '待核对报告';
  const updates = reportFieldDefinitions.filter(
    ({ key, column, resetValue }) =>
      fields[key] &&
      !manual.has(key) &&
      (!row[column] ||
        row[column] === resetValue ||
        (key === 'title' && ['图片资料', '待核对报告'].includes(String(row[column])))) &&
      row[column] !== fields[key],
  );
  if (updates.length)
    db.prepare(
      'UPDATE reports SET ' +
        updates.map((f) => f.column + '=?').join(',') +
        ',source_version=source_version+1,updated_at=CURRENT_TIMESTAMP WHERE id=?',
    ).run(...updates.map((f) => fields[f.key]), reportId);
}
