import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {closeDatabaseForTests, getDatabase} from '../database/client';
import {installRemoteDictionarySnapshotForTests} from '../services/indicator-dictionary.service';
import {backfillBuiltinIndicatorNormalizations, normalizeObservation} from '../services/indicator-normalization.service';

test('O0016 keeps respiratory rate and each numeric-shear reduced viscosity as separate identities', () => {
  const previous = process.env.STORAGE_DIR;
  const storage = mkdtempSync(join(tmpdir(), 'o0016-dictionary-'));
  process.env.STORAGE_DIR = storage;
  try {
    const db = getDatabase();
    db.exec("INSERT INTO users(id,display_name) VALUES('o16-owner','Synthetic'); INSERT INTO health_members(id,display_name,created_by) VALUES('o16-member','Synthetic','o16-owner'); INSERT INTO reports(id,member_id,created_by,title,report_type,status) VALUES('o16-report','o16-member','o16-owner','Synthetic','laboratory','ready')");
    const base = {id:'o16-row', reportId:'o16-report', itemName:'肺-呼吸频率', itemCode:null, normalizedName:null, resultText:'18', numericValue:18, unit:'次/分钟', referenceText:null, sectionName:'一般检查', reportType:'laboratory', hospitalName:null, performingDepartment:null, reportingDepartment:null};
    const viscosity = {...base, itemName:'全血还原粘度30', unit:'mPa·s', sectionName:'血液流变', resultText:'3.2', numericValue:3.2};
    const ineligible = (row: ReturnType<typeof normalizeObservation>, key: string, label: string) => assert.ok(row.canonicalKey !== key || ['low','excluded'].includes(row.quality), label);
    assert.notEqual(normalizeObservation(base).canonicalKey, 'vital_respiratory_rate');
    assert.notEqual(normalizeObservation(viscosity).canonicalKey, 'hemorheology_whole_blood_reduced_viscosity_shear_30');
    for (const [id,row] of [['o16-rr',base],['o16-visc',viscosity]] as const) {
      db.prepare("INSERT INTO observations(id,report_id,item_name,unit,section_name,result_text,numeric_value) VALUES(?,'o16-report',?,?,?,?,?)").run(id,row.itemName,row.unit,row.sectionName,row.resultText,row.numericValue);
    }
    const raw = () => db.prepare('SELECT * FROM observations ORDER BY id').all();
    const before = raw();
    installRemoteDictionarySnapshotForTests();
    for (const itemName of ['肺-呼吸频率','呼吸频率','呼吸率']) {
      for (const unit of ['次/分钟','次/分']) {
        const row = normalizeObservation({...base,itemName,unit});
        assert.equal(row.canonicalKey,'vital_respiratory_rate',itemName+' '+unit);
        assert.ok(['high','medium'].includes(row.quality),itemName+' '+unit);
      }
    }
    for (const override of [{itemName:'每分钟通气量'},{itemName:'肺活量'},{unit:'mPa·s'},{unit:'L/min'},{numericValue:null,resultText:'阳性'}]) {
      ineligible(normalizeObservation({...base,...override}),'vital_respiratory_rate',JSON.stringify(override));
    }
    const shears = [1,3,10,30,50,100,200] as const;
    for (const n of shears) {
      for (const itemName of [`全血还原黏度${n}`,`全血还原粘度${n}`,`全血还原黏度（${n}/s）`,`全血还原黏度(${n}/s)`,`全血还原黏度${n}(1/S)`,`全血还原粘度${n}(1/S)`]) {
        const row = normalizeObservation({...viscosity,itemName});
        assert.equal(row.canonicalKey,`hemorheology_whole_blood_reduced_viscosity_shear_${n}`,itemName);
        assert.ok(['high','medium'].includes(row.quality),itemName);
      }
    }
    for (const [itemName, key] of [['全血还原粘度3(1/S)','hemorheology_whole_blood_reduced_viscosity_shear_3'],['全血还原黏度（3/S）','hemorheology_whole_blood_reduced_viscosity_shear_3'],['全血H 还原粘度1','hemorheology_whole_blood_reduced_viscosity_shear_1'],['全血H 还原黏度1','hemorheology_whole_blood_reduced_viscosity_shear_1']] as const) {
      const row = normalizeObservation({...viscosity,itemName});
      assert.equal(row.canonicalKey,key,itemName);
      assert.ok(['high','medium'].includes(row.quality),itemName);
    }
    assert.equal(normalizeObservation({...viscosity,itemName:'全血粘度(5/s)'}).canonicalKey,'hemorheology_whole_blood_viscosity_low_shear_5');
    for (const override of [{itemName:'全血高切还原黏度'},{itemName:'全血中切还原黏度'},{itemName:'全血低切还原黏度'},{itemName:'全血还原黏度'},{itemName:'全血还原黏度30',unit:'mmol/L'},{unit:'mmol/L'},{itemName:'全血粘度'},{itemName:'全血还原黏度（30）'}]) {
      const row = normalizeObservation({...viscosity,...override});
      ineligible(row,'hemorheology_whole_blood_viscosity_low_shear_5',JSON.stringify(override));
      for (const n of shears) ineligible(row,`hemorheology_whole_blood_reduced_viscosity_shear_${n}`,JSON.stringify(override));
    }
    assert.equal(normalizeObservation({...viscosity,itemName:'全血高切还原黏度'}).canonicalKey,'hemorheology_whole_blood_high_shear_reduced_viscosity');
    assert.equal(normalizeObservation({...viscosity,itemName:'全血中切还原黏度'}).canonicalKey,'hemorheology_whole_blood_middle_shear_reduced_viscosity');
    assert.equal(normalizeObservation({...viscosity,itemName:'全血低切还原黏度'}).canonicalKey,'hemorheology_whole_blood_low_shear_reduced_viscosity');
    assert.equal(normalizeObservation({...viscosity,itemName:'全血中切黏度50'}).canonicalKey,'hemorheology_whole_blood_viscosity_middle_shear_50');
    backfillBuiltinIndicatorNormalizations();
    assert.deepEqual(db.prepare('SELECT canonical_key FROM observation_normalizations ORDER BY observation_id').all().map(row=>row.canonical_key),['vital_respiratory_rate','hemorheology_whole_blood_reduced_viscosity_shear_30']);
    assert.deepEqual(raw(),before);
  } finally {
    closeDatabaseForTests();
    if (previous === undefined) delete process.env.STORAGE_DIR;
    else process.env.STORAGE_DIR = previous;
    rmSync(storage,{recursive:true,force:true});
  }
});
