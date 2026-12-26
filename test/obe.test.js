const test = require('node:test');
const assert = require('node:assert/strict');
const { total, answered, combine, grade, cloShares, cohort, attains } = require('../src/obe');
const { gpa } = require('../src/grading');

test('totals are rounded up, without floating point surprises', () => {
  assert.equal(total(new Map([[1, 10.5], [2, 3]])), 14);
  assert.equal(total(new Map([[1, 0.1], [2, 0.2], [3, 0.7]])), 1);
});

test('two examiners are averaged, a gap of 10 needs a third', () => {
  assert.deepEqual(combine([34, 41], 10), { used: [0, 1], marks: 38, third: false });
  assert.equal(combine([40], 10).third, false);
  assert.deepEqual(combine([16, 25], 10).marks, 21);
  assert.deepEqual(combine([33, 50], 10), { third: true });
  assert.deepEqual(combine([33, 50, 46], 10), { used: [1, 2], marks: 48, third: true });
  assert.deepEqual(combine([16, 26, 22], 10).marks, 24);
  assert.deepEqual(combine([30, 40, 35], 10).used, [1, 2]); // equally close, so the higher pair
  assert.deepEqual(combine([30, 40, 55], 10).used, [0, 1]);
});

const rules = { formative_pass: 40, summative_pass: 40 };
const g = (formative, summative, absent) => grade({ formative, summative, caMax: 40, examMax: 60, rules, absent });
test('a course needs 40% in both parts', () => {
  assert.equal(g(36, 47).letter, 'A+');
  assert.deepEqual(g(16, 24), { letter: 'D', point: 2, remark: '' });
  assert.deepEqual(g(28, 23), { letter: 'F', point: 0, remark: 'Failed summative' }); // 51 in total, still F
  assert.equal(g(15, 60).remark, 'Failed formative');
  assert.equal(g(30, null, true).letter, 'X');
});

test('GPA rounds to the nearest hundredth in outcome-based programmes', () => {
  const list = [{ credit: 16.5, point: 35.375 / 16.5 }];
  assert.equal(gpa(list, 'obe'), 2.14);
  assert.equal(gpa(list), 2.15);
});

test('CLO share: 40% formative, 60% summative, only the answered version counts', () => {
  const items = [
    { id: 1, part: 'formative', clo: null, max_marks: 5 }, { id: 2, part: 'formative', clo: 1, max_marks: 5 },
    { id: 3, part: 'summative', question: 1, alternative: 0, clo: 1, max_marks: 10 }, { id: 4, part: 'summative', question: 1, alternative: 1, clo: 2, max_marks: 10 }];
  const main = new Map([[3, 7]]);
  const or = new Map([[4, 5]]);
  assert.deepEqual(answered(items.slice(2), or).map((i) => i.id), [4]);
  assert.deepEqual(answered(items.slice(2), new Map()).map((i) => i.id), [3]);
  const near = (list, want) => list.forEach((v, i) => (want[i] === null ? assert.equal(v, null) : assert.ok(Math.abs(v - want[i]) < 1e-9, `${v} is not ${want[i]}`)));
  near(cloShares(items, 2, new Map([[2, 3]]), [main, main], 40), [0.4 * 0.6 + 0.6 * 0.7, null]);
  near(cloShares(items, 2, new Map([[2, 3]]), [or, or], 40), [0.6, 0.5]);
  assert.ok(attains(0.5, 50));
  assert.ok(!attains(0.499, 50));
});

test('class position in tenths', () => {
  const all = Array.from({ length: 11 }, (_, i) => i);
  assert.deepEqual([0, 1, 5, 9, 10].map((v) => cohort(v, all)), [0, 10, 50, 90, 90]);
  assert.equal(cohort(5, [5]), null);
});
