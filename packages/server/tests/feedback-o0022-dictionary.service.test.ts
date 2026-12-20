import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {closeDatabaseForTests, getDatabase} from '../database/client';
import {installRemoteDictionarySnapshotForTests} from '../services/indicator-dictionary.service';
import {backfillBuiltinIndicatorNormalizations, normalizeObservation} from '../services/indicator-normalization.service';

const approved = [
  ['Alpha-L-岩藻糖苷酶', 'liver_afu', 'U/L', '肝功能'],
  ['Gamma-谷氨酰氨基转移酶', 'liver_ggt', 'U/L', '肝功能'],
  ['血清磷', 'electrolyte_phosphorus', 'mmol/L', '电解质'],
  ['糖化血清蛋白-果糖胺', 'glucose_fructosamine', 'μmol/L', '糖代谢'],
] as const;

test('O0022 confirmed names backfill while unspecified specimen, formula and mass/activity names remain pending', () => {
  const previous = process.env.STORAGE_DIR;
  const storage = mkdtempSync(join(tmpdir(), 'o0022-dictionary-'));
  process.env.STORAGE_DIR = storage;
  try {
    const db = getDatabase();
    db.exec("INSERT INTO users(id,display_name) VALUES('o22-owner','Synthetic'); INSERT INTO health_members(id,display_name,created_by) VALUES('o22-member','Synthetic','o22-owner'); INSERT INTO reports(id,member_id,created_by,title,report_type,status) VALUES('o22-report','o22-member','o22-owner','Synthetic','laboratory','ready')");
    const base = {id: 'o22-row', reportId: 'o22-report', itemCode: null, normalizedName: null,
      resultText: '1.25', numericValue: 1.25, referenceText: null, reportType: 'laboratory',
      hospitalName: null, performingDepartment: null, reportingDepartment: null};
    for (const [index, [itemName, key, unit, sectionName]] of approved.entries()) {
      assert.notEqual(normalizeObservation({...base, itemName, unit, sectionName}).canonicalKey, key);
      db.prepare("INSERT INTO observations(id,report_id,item_name,result_text,numeric_value,unit,section_name) VALUES(?,'o22-report',?,'1.25',1.25,?,?)")
        .run(`o22-${index}`, itemName, unit, sectionName);
    }
    const raw = () => db.prepare('SELECT id,item_name,result_text,numeric_value,unit,section_name FROM observations ORDER BY id').all();
    const before = raw();
    installRemoteDictionarySnapshotForTests();
    for (const [itemName, key, unit, sectionName] of approved) {
      const result = normalizeObservation({...base, itemName, unit, sectionName});
      assert.equal(result.canonicalKey, key, itemName);
      assert.ok(['high', 'medium'].includes(result.quality), `${itemName}: ${result.matchReason}`);
      assert.equal(result.canonicalValue, base.numericValue, itemName);
      const wrongUnit = normalizeObservation({...base, itemName, unit: key === 'glucose_fructosamine' ? '%' : 'ng/mL', sectionName});
      assert.ok(wrongUnit.canonicalKey !== key || ['low', 'excluded'].includes(wrongUnit.quality), itemName);
      const urine = normalizeObservation({...base, itemName, unit, sectionName: '尿液检验'});
      assert.notEqual(urine.canonicalKey, key, itemName);
    }
    assert.notEqual(normalizeObservation({...base, itemName: 'Alpha-D-岩藻糖苷酶', unit: 'U/L', sectionName: '肝功能'}).canonicalKey, 'liver_afu');
    assert.notEqual(normalizeObservation({...base, itemName: 'Alpha-谷氨酰氨基转移酶', unit: 'U/L', sectionName: '肝功能'}).canonicalKey, 'liver_ggt');
    backfillBuiltinIndicatorNormalizations();
    for (const [index, [, key]] of approved.entries()) {
      assert.equal(db.prepare('SELECT canonical_key FROM observation_normalizations WHERE observation_id=?').get(`o22-${index}`)?.canonical_key, key);
    }
    assert.deepEqual(raw(), before);
    for (const [itemName, unit] of [
      ['二氧化碳', 'mmol/L'], ['渗透压', 'mOsm/kg'], ['腺苷脱氨酶', 'U/L'],
      ['亮氨酸氨基肽酶', 'U/L'], ['阴离子间隙', 'mmol/L'], ['葡萄糖', 'mmol/L'],
      ['肌酸激酶同工酶含量', 'ng/mL'],
    ]) assert.equal(normalizeObservation({...base, itemName, unit, sectionName: '生化'}).canonicalKey, null, itemName);
    for (const itemName of ['糖化白蛋白', '糖化血红蛋白', '糖化血清蛋白', 'GSP', '果糖胺/白蛋白比值']) {
      assert.notEqual(normalizeObservation({...base, itemName, unit: '%', sectionName: '糖代谢'}).canonicalKey, 'glucose_fructosamine', itemName);
    }
    const alternativeCalibration = normalizeObservation({...base, itemName: '糖化血清蛋白-果糖胺', unit: 'mmol/L', sectionName: '糖代谢'});
    assert.ok(alternativeCalibration.canonicalKey !== 'glucose_fructosamine' || ['low', 'excluded'].includes(alternativeCalibration.quality));
    for (const [itemName, key, unit] of [
      ['二氧化碳结合力', 'electrolyte_co2_cp', 'mmol/L'],
      ['二氧化碳分压', 'blood_gas_paco2', 'mmHg'],
      ['总二氧化碳', 'blood_gas_tco2', 'mmol/L'],
      ['肌酸激酶同工酶', 'laboratory_ck_mb', 'U/L'],
    ]) assert.equal(normalizeObservation({...base, itemName, unit, sectionName: '生化'}).canonicalKey, key, itemName);
  } finally {
    closeDatabaseForTests();
    if (previous === undefined) delete process.env.STORAGE_DIR;
    else process.env.STORAGE_DIR = previous;
    rmSync(storage, {recursive: true, force: true});
  }
});
