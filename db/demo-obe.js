// Invented outcome-based courses. The first is finished, the second waits for its second examiner, the practical waits for its teacher.
const { q, tx } = require('../src/db');
const obe = require('../src/obe-records');

const SETUP = {
  obe_kind: 'theory', clo_count: '3', f0_marks: '5',
  f1_marks: '10', f1_label: 'Class test 1', f1_clo: '1', f2_marks: '10', f2_label: 'Class test 2', f2_clo: '2', f3_marks: '15', f3_label: 'Assignment', f3_clo: '3',
};
// Six questions of ten marks. Question 2 has an "or" version.
for (let n = 1; n <= 6; n++) for (const v of n === 2 ? ['m', 'o'] : ['m']) for (const [p, marks] of [['a', '4'], ['b', '6']]) {
  SETUP[`q${n}${v}${p}_marks`] = marks;
  SETUP[`q${n}${v}${p}_clo`] = String(Math.ceil(n / 2));
}
const PRACTICAL = { obe_kind: 'practical', clo_count: '2', f0_marks: '5', f1_marks: '35', f1_label: 'Lab reports', f1_clo: '1', q1ma_marks: '30', q1ma_clo: '1', q2ma_marks: '30', q2ma_clo: '2' };
const ABILITY = [0.88, 0.76, 0.69, 0.62, 0.55, 0.47, 0.8, 0.3];
const CODES = ['K41', 'K17', 'K63', 'K05', 'K88', 'K29', 'K72'];

// Marks near one share of the full marks, in halves, for the main version of every question.
const fill = (sheet, shareOf) => Object.fromEntries(sheet.rows.flatMap((r, i) => [
  [`pct_${r.id}`, String(95 - i * 4)],
  ...sheet.items.filter((x) => !x.alternative).map((x, k) => [`m_${r.id}_${x.id}`, String(Math.round(x.max_marks * Math.min(1, shareOf(i) + ((k % 3) - 1) * 0.06) * 2) / 2)])]));

async function demoObe({ programme, teacher, course, offer, period, addStudent }) {
  const soil = await programme('Soil Science', 'B.Sc. (Hons.) in Soil Science, OBE', 'Semester', 8);
  await q("UPDATE programmes SET scheme = 'obe', promotion_gpa = 2.00 WHERE id = ?", [soil]);
  const people = [];
  for (const [i, n] of ['Four', 'Five', 'Six'].entries()) people.push(await teacher(`T300${i + 1}`, `Demo Teacher ${n}`, ['Professor', 'Associate Professor', 'Assistant Professor'][i], 'Soil Science'));
  const [a, b, c] = people;
  const offerings = [];
  for (const [i, [code, title, credit]] of [['SOIL 1101', 'Introduction to Soil Science', 3], ['SOIL 1102', 'Elementary Soil Physics', 3], ['SOIL 1105', 'Practical Introduction to Soil', 1.5]].entries()) {
    offerings.push(await offer(await course(soil, 1, code, title, credit, 40, 60), period, i === 1 ? b : a, 'open'));
  }
  const students = [];
  for (const i of ABILITY.keys()) students.push(await addStudent(`2660600${i + 1}`, `Demo Soil Student ${i + 1}`, soil, a, (i % 2) + 1));
  for (const o of offerings) await q("INSERT INTO registrations (student_id, offering_id, status) VALUES ?", [students.map((s) => [s, o, 'approved'])]);

  const [first, second, practical] = offerings;
  const step = (id, work) => tx(async (conn) => {
    const course_ = await obe.loadCourse(id, conn);
    course_.offering.registration_open = 0;
    await work(course_, conn);
  });
  const mark = (id, n, person, shareOf) => step(id, (x, conn) => obe.saveSheet(x, n, fill(obe.getSheet(x, n), shareOf), true, person, conn));
  await step(practical, (x, conn) => obe.saveSetup(x, PRACTICAL, conn));
  for (const id of [first, second]) {
    await step(id, (x, conn) => obe.saveSetup(x, SETUP, conn));
    await q('UPDATE offerings SET examiner1_id = ?, examiner2_id = ?, examiner3_id = ? WHERE id = ?', [a, b, c, id]);
    // One student was absent, so there is one script fewer than there are students.
    await q('INSERT INTO obe_scripts (offering_id, code) VALUES ?', [CODES.map((code) => [id, code])]);
    await mark(id, 1, a, (i) => ABILITY[i]);
  }
  await mark(first, 0, a, (i) => ABILITY[i]);
  // Examiner 2 is much more generous with one script, which sends it to the third examiner.
  await mark(first, 2, b, (i) => ABILITY[i] + (i === 4 ? 0.25 : 0.04));
  await mark(first, 3, c, () => 0.72);
  await step(first, async (x, conn) => {
    for (const [i, s] of x.scripts.entries()) await q('UPDATE obe_scripts SET registration_id = ? WHERE id = ?', [x.registrations[i].id, s.id], conn);
  });
  await step(first, (x, conn) => obe.finish(x, a, conn));
  await q(`INSERT INTO exam_committees (programme_id, term, period_id, chairman, members, tabulators) VALUES (?,1,?,'Demo Teacher Four','Demo Teacher Five\\nDemo Teacher Six','Demo Teacher Five\\nDemo Teacher Six')`, [soil, period]);
}

module.exports = demoObe;
