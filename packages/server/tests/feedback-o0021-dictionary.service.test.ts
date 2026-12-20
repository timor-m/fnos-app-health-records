import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {closeDatabaseForTests, getDatabase} from '../database/client';
import {installRemoteDictionarySnapshotForTests} from '../services/indicator-dictionary.service';
import {backfillBuiltinIndicatorNormalizations, normalizeObservation} from '../services/indicator-normalization.service';

const genotypes = [
  ['高危',52], ['低危',44], ['高危',16], ['高危',26], ['高危',31], ['高危',35],
  ['低危',83], ['高危',33], ['低危',81], ['低危',54], ['高危',73], ['低危',61],
  ['高危',56], ['低危',40], ['低危',43], ['高危',51], ['高危',39], ['低危',42],
  ['高危',82], ['高危',66], ['高危',68], ['高危',53], ['高危',58], ['低危',11],
  ['高危',59], ['高危',18], ['低危',6],
] as const;
const quantitative = [
  ['25-羟基维生素D3', 'laboratory_vitamin_d_25oh_d3', 'ng/mL', '骨代谢'],
  ['25-羟基维生素D2', 'laboratory_vitamin_d_25oh_d2', 'ng/mL', '骨代谢'],
  ['载脂蛋白A I/载脂蛋白B', 'lipid_apoa1_apob_ratio', null, '血脂'],
] as const;

test('O0021 exact requests install and backfill without changing source observations', () => {
  const previous = process.env.STORAGE_DIR;
  const storage = mkdtempSync(join(tmpdir(), 'o0021-dictionary-'));
  process.env.STORAGE_DIR = storage;
  try {
    const db = getDatabase();
    db.exec("INSERT INTO users(id,display_name) VALUES('o21-owner','Synthetic'); INSERT INTO health_members(id,display_name,created_by) VALUES('o21-member','Synthetic','o21-owner'); INSERT INTO reports(id,member_id,created_by,title,report_type,status) VALUES('o21-report','o21-member','o21-owner','Synthetic','laboratory','ready')");
    const base = {id: 'o21-row', reportId: 'o21-report', itemName: 'Synthetic', itemCode: null, normalizedName: null,
      resultText: '1.25', numericValue: 1.25 as number | null, unit: null as string | null, referenceText: null,
      sectionName: '血脂', reportType: 'laboratory', hospitalName: null, performingDepartment: null, reportingDepartment: null};
    const cases = [
      ...quantitative.map(([itemName, key, unit, sectionName]) => ({itemName, key, unit, sectionName, resultText: '1.25', numericValue: 1.25 as number | null})),
      ...genotypes.map(([risk, type]) => ({itemName: `HPV${risk}亚型${type}`, key: `infectious_hpv${type}`, unit: null, sectionName: 'HPV分型', resultText: '阴性', numericValue: null as number | null})),
    ];
    assert.equal(cases.length, 30);
    for (const [index, item] of cases.entries()) {
      assert.notEqual(normalizeObservation({...base, ...item}).canonicalKey, item.key);
      db.prepare("INSERT INTO observations(id,report_id,item_name,result_text,numeric_value,unit,section_name) VALUES(?,'o21-report',?,?,?,?,?)")
        .run(`o21-${index}`, item.itemName, item.resultText, item.numericValue, item.unit, item.sectionName);
    }
    const raw = () => db.prepare('SELECT id,item_name,result_text,numeric_value,unit,section_name FROM observations ORDER BY id').all();
    const before = raw();
    installRemoteDictionarySnapshotForTests();
    for (const item of cases) {
      const normalized = normalizeObservation({...base, ...item});
      assert.equal(normalized.canonicalKey, item.key, item.itemName);
      if (item.numericValue === null) {
        assert.equal(normalized.quality, 'excluded', item.itemName);
        assert.ok(!normalized.matchReason.includes('单位不兼容'), item.itemName);
      } else {
        assert.ok(['high', 'medium'].includes(normalized.quality), `${item.itemName}: ${normalized.matchReason}`);
      }
    }
    backfillBuiltinIndicatorNormalizations();
    for (const [index, item] of cases.entries()) {
      assert.equal(db.prepare('SELECT canonical_key FROM observation_normalizations WHERE observation_id=?').get(`o21-${index}`)?.canonical_key, item.key);
    }
    assert.deepEqual(raw(), before);

    for (const [name, expected] of [
      ['25(OH)D2','laboratory_vitamin_d_25oh_d2'],
      ['25(OH)D3','laboratory_vitamin_d_25oh_d3'],
      ['25-羟基维生素D','laboratory_vitamin_d_25oh'],
      ['载脂蛋白A1','laboratory_apolipoprotein_a1'],
      ['载脂蛋白B','laboratory_apolipoprotein_b'],
    ]) {
      assert.equal(normalizeObservation({...base, itemName: name, unit: name.includes('蛋白') ? 'g/L' : 'ng/mL', sectionName: name.includes('蛋白') ? '血脂' : '骨代谢'}).canonicalKey, expected);
    }
    for (const name of ['载脂蛋白AⅠ/载脂蛋白B', 'ApoA1/ApoB', 'ApoAI/ApoB']) {
      assert.equal(normalizeObservation({...base, itemName: name}).canonicalKey, 'lipid_apoa1_apob_ratio');
    }
    const lowOrOther = (itemName: string, key: string, unit: string | null, sectionName: string, numericValue: number | null = 1.25) => {
      const value = normalizeObservation({...base, itemName, unit, sectionName, numericValue, resultText: numericValue === null ? '阴性' : '1.25'});
      assert.ok(value.canonicalKey !== key || ['low', 'excluded'].includes(value.quality), `${itemName}: ${value.canonicalKey} ${value.quality}`);
      return value;
    };
    for (const type of [2,3]) {
      lowOrOther(`25-羟基维生素D${type}`, `laboratory_vitamin_d_25oh_d${type}`, 'nmol/L', '骨代谢');
      lowOrOther(`25-羟基维生素D${type}`, `laboratory_vitamin_d_25oh_d${type}`, 'ng/mL', '尿液检验');
      assert.notEqual(lowOrOther('1,25-二羟基维生素D3', `laboratory_vitamin_d_25oh_d${type}`, 'ng/mL', '骨代谢').canonicalKey, `laboratory_vitamin_d_25oh_d${type}`);
      assert.notEqual(lowOrOther('25-羟基维生素D2+D3', `laboratory_vitamin_d_25oh_d${type}`, 'ng/mL', '骨代谢').canonicalKey, `laboratory_vitamin_d_25oh_d${type}`);
    }
    lowOrOther('载脂蛋白A I/载脂蛋白B', 'lipid_apoa1_apob_ratio', 'g/L', '血脂');
    lowOrOther('载脂蛋白A I/载脂蛋白B', 'lipid_apoa1_apob_ratio', '%', '血脂');
    assert.notEqual(lowOrOther('ApoB/ApoA1', 'lipid_apoa1_apob_ratio', null, '血脂').canonicalKey, 'lipid_apoa1_apob_ratio');
    for (const type of [16,52,58]) {
      for (const value of [
        lowOrOther('HPV52/58型合并检测', `infectious_hpv${type}`, null, 'HPV分型', null),
        lowOrOther('HPV52型DNA载量', `infectious_hpv${type}`, 'copies/mL', 'HPV分型'),
        lowOrOther('HPV52型抗体', `infectious_hpv${type}`, null, '免疫检验', null),
      ]) assert.notEqual(value.canonicalKey, `infectious_hpv${type}`);
    }
    assert.equal(normalizeObservation({...base, itemName: '其他12种高危型HPV', sectionName: 'HPV分型', resultText: '阴性', numericValue: null}).canonicalKey, 'infectious_hpv_other_12_high_risk');
    assert.equal(normalizeObservation({...base, itemName: 'FS', unit: '%', sectionName: '心脏彩超'}).canonicalKey, null);
  } finally {
    closeDatabaseForTests();
    if (previous === undefined) delete process.env.STORAGE_DIR;
    else process.env.STORAGE_DIR = previous;
    rmSync(storage, {recursive: true, force: true});
  }
});
