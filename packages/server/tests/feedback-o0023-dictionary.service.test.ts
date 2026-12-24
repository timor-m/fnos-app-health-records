import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {closeDatabaseForTests, getDatabase} from '../database/client';
import {installRemoteDictionarySnapshotForTests} from '../services/indicator-dictionary.service';
import {backfillBuiltinIndicatorNormalizations, normalizeObservation} from '../services/indicator-normalization.service';

test('O0023 ratio aliases backfill without merging concentrations or unspecified BUN ratios', () => {
  const previous = process.env.STORAGE_DIR;
  const storage = mkdtempSync(join(tmpdir(), 'o0023-dictionary-'));
  process.env.STORAGE_DIR = storage;
  try {
    const db = getDatabase();
    db.exec("INSERT INTO users(id,display_name) VALUES('o23-owner','Synthetic'); INSERT INTO health_members(id,display_name,created_by) VALUES('o23-member','Synthetic','o23-owner'); INSERT INTO reports(id,member_id,created_by,title,report_type,status) VALUES('o23-report','o23-member','o23-owner','Synthetic','laboratory','ready')");
    const base = {id: 'o23-row', reportId: 'o23-report', itemCode: null, normalizedName: null,
      resultText: '0.42', numericValue: 0.42, unit: null, referenceText: null, reportType: 'laboratory',
      hospitalName: null, performingDepartment: null, reportingDepartment: null};
    const approved = [
      ['游离前列腺抗原比值', 'tumor_psa_free_total_ratio', '肿瘤标志物'],
      ['白球蛋白比例', 'liver_ag_ratio', '肝功能'],
    ] as const;
    for (const [index, [itemName]] of approved.entries()) {
      db.prepare("INSERT INTO observations(id,report_id,item_name,result_text,numeric_value,section_name) VALUES(?,'o23-report',?,'0.42',0.42,?)")
        .run(`o23-${index}`, itemName, approved[index][2]);
    }
    const raw = () => db.prepare('SELECT * FROM observations ORDER BY id').all();
    const before = raw();
    installRemoteDictionarySnapshotForTests();
    for (const [itemName, key, sectionName] of approved) {
      const normalized = normalizeObservation({...base, itemName, sectionName});
      assert.equal(normalized.canonicalKey, key, itemName);
      assert.ok(['high', 'medium'].includes(normalized.quality), `${itemName}: ${normalized.matchReason}`);
      assert.equal(normalized.canonicalValue, base.numericValue);
      const concentration = normalizeObservation({...base, itemName, sectionName, unit: 'g/L'});
      assert.ok(concentration.canonicalKey !== key || ['low', 'excluded'].includes(concentration.quality));
    }
    backfillBuiltinIndicatorNormalizations();
    for (const [index, [, key]] of approved.entries()) {
      assert.equal(db.prepare('SELECT canonical_key FROM observation_normalizations WHERE observation_id=?').get(`o23-${index}`)?.canonical_key, key);
    }
    assert.deepEqual(raw(), before);
    assert.equal(normalizeObservation({...base, itemName: '尿素氮/肌酐', sectionName: '肾功能'}).canonicalKey, null);
    for (const [itemName, key, unit, sectionName] of [
      ['游离前列腺特异性抗原', 'tumor_psa_free', 'ng/mL', '肿瘤标志物'],
      ['白蛋白', 'liver_albumin', 'g/L', '肝功能'],
      ['球蛋白', 'liver_globulin', 'g/L', '肝功能'],
      ['尿素/肌酐', 'renal_urea_creatinine_ratio', null, '肾功能'],
    ] as const) assert.equal(normalizeObservation({...base, itemName, unit, sectionName}).canonicalKey, key, itemName);
  } finally {
    closeDatabaseForTests();
    if (previous === undefined) delete process.env.STORAGE_DIR;
    else process.env.STORAGE_DIR = previous;
    rmSync(storage, {recursive: true, force: true});
  }
});
