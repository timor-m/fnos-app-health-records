import { test } from 'node:test';
import assert from 'node:assert/strict';
import { photoBatchWarnings, readPhotoLines } from '../../shared/measurement-photo.ts';

const line = (text: string, y: number) => ({
  text,
  box: [
    [0, y],
    [1, y],
    [1, y + 1],
    [0, y + 1],
  ],
});
const labels = [line('SYS', 10), line('DIA', 50), line('PUL', 90)];

test('matches by vertical position and leaves missing fields blank', () => {
  const result = readPhotoLines([...labels, line('72', 90), line('120', 10)]);
  assert.deepEqual(result.values, { vital_systolic_bp: 120, vital_pulse: 72 });
  assert.equal(result.time, '');
  assert.deepEqual(readPhotoLines([line('72', 50)]).values, {});
});
test('independent row recognition fills gaps but never overrides a conflict', () => {
  const result = readPhotoLines([...labels, line('120', 10)], { 0: '121', 1: '80' });
  assert.equal(result.ambiguous, true);
  assert.deepEqual(result.values, { vital_diastolic_bp: 80 });
});
test('rejects multiple displays and conflicting timestamps', () => {
  const result = readPhotoLines([
    ...labels,
    ...labels,
    line('120', 10),
    line('2025年01月01日08:12', 120),
    line('2025-01-02 08:12', 140),
  ]);
  assert.deepEqual(result.values, {});
  assert.equal(result.ambiguous, true);
  assert.equal(result.time, '');
  assert.equal(readPhotoLines([line('2025-01-02 08:12', 140)]).referenceTime, '2025-01-02T08:12');
});
test('marks conflicting LCD readings and requires corroboration for inferred labels', () => {
  const result = readPhotoLines([...labels.slice(1), line('123', 10), line('76', 90)], {
    lcd0: '123',
    lcd2: '78',
  });
  assert.equal(result.values.vital_systolic_bp, 123);
  assert.equal(result.values.vital_pulse, 78);
  assert.ok(result.review.includes('vital_pulse'));
  assert.ok(result.review.includes('vital_systolic_bp'));
  assert.equal(readPhotoLines(labels.slice(1), { lcd0: '123' }).values.vital_systolic_bp, undefined);
});
test('only explicit valid measurement timestamps can prefill', () => {
  const watermark = line('2025-01-02 10:23 地址', 140);
  assert.equal(readPhotoLines([watermark]).time, '');
  assert.equal(readPhotoLines([watermark, line('测量时间：2025-01-03 11:12', 5)]).time, '2025-01-03T11:12');
  assert.equal(readPhotoLines([line('测量时间：2025-02-29 11:12', 5)]).time, '');
});

test('detects swapped readings and timestamps even after both rows have been edited', () => {
  const row = (time: string, pulse: number) => ({
    recordedAt: time,
    values: { vital_pulse: pulse },
    duplicate: false,
    preview: { time, values: { vital_pulse: pulse } },
  });
  const a = row('2025-01-01T10:00', 70),
    b = row('2025-01-01T10:10', 71);
  assert.deepEqual(photoBatchWarnings([a, b], 0), []);
  a.values = b.preview.values;
  b.values = a.preview.values;
  a.recordedAt = b.preview.time;
  b.recordedAt = a.preview.time;
  assert.match(photoBatchWarnings([a, b], 0)[0], /第 2 张.*时间.*读数/);
  assert.match(photoBatchWarnings([a, b], 1)[0], /第 1 张/);
  b.duplicate = true;
  assert.deepEqual(photoBatchWarnings([a, b], 0), []);
});

test('classification requires device geometry and respects conflicting report evidence', () => {
  const screen = [...labels,line('120',10),line('80',50),line('70',90)];
  assert.equal(readPhotoLines(screen).classification,'measurement');
  assert.equal(readPhotoLines([...screen,line('检验报告',1)]).classification,'uncertain');
  assert.equal(readPhotoLines([line('报告单',1),...labels]).classification,'report');
  assert.equal(readPhotoLines([line('心率',20)]).classification,'uncertain');
  assert.equal(readPhotoLines([line('HR',10),line('BPM',40),line('72',10)]).classification,'measurement');
});
