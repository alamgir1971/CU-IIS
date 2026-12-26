const test = require('node:test');
const assert = require('node:assert/strict');
const { gradeFor, gradeMarks, gpa, roundGpa, attendanceStanding } = require('../src/grading');

test('grade boundaries follow the CU scale', () => {
  const expected = { 100: 'A+', 80: 'A+', 79.99: 'A', 75: 'A', 70: 'A-', 65: 'B+', 60: 'B', 55: 'B-', 50: 'C+', 45: 'C', 40: 'D', 39.99: 'F', 0: 'F' };
  for (const [marks, letter] of Object.entries(expected)) assert.equal(gradeFor(Number(marks)).letter, letter, marks);
});
test('marks are scaled to the full marks of the course', () => {
  assert.deepEqual(gradeMarks({ ca: 10, exam: 30, caMax: 20, examMax: 30 }), { letter: 'A+', point: 4 });
  assert.equal(gradeMarks({ ca: 30, exam: 0, caMax: 30, examMax: 70, absent: true }).letter, 'X');
});
test('GPA rounds the second decimal up, as in the ordinance example', () => {
  assert.equal(roundGpa(3.230769), 3.24);
  assert.equal(roundGpa(3.23), 3.23);
  assert.equal(roundGpa(2.3), 2.3);
  assert.equal(gpa([{ credit: 3, point: 4 }, { credit: 1, point: 3 }]), 3.75);
  assert.equal(gpa([]), null);
});
test('attendance bands and fees', () => {
  assert.deepEqual([70, 69.9, 59.9, 49.9, 39.9].map((p) => attendanceStanding(p).fee), [0, 1000, 3000, 7000, 0]);
  assert.equal(attendanceStanding(39.9).label, 'Not eligible');
});
