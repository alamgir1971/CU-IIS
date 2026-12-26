// Outcome-based results in the examination and department offices: examiners, script codes, decoding and printed sheets.
const express = require('express');
const { randomInt } = require('crypto');
const { q, one, tx, notify, audit } = require('../db');
const { UserError, text, number } = require('../input');
const obe = require('../obe-records');
const { sendSheet } = require('./teacher-obe');

const router = express.Router();
const deptOf = (req) => req.user.department_id || 0;
const programmes = (req) => q(
  "SELECT p.*, d.name department FROM programmes p JOIN departments d ON d.id = p.department_id WHERE p.scheme = 'obe' AND ? IN (0, p.department_id) ORDER BY p.name", [deptOf(req)]);

async function ownCourse(req, conn) {
  const course = await obe.loadCourse(req.params.id, conn);
  if (deptOf(req) && course.offering.department_id !== deptOf(req)) throw new UserError('Course not found.');
  return course;
}
// Runs a change on a course whose result is not finished yet, then returns to its page.
const change = (work, message) => async (req, res) => {
  await tx(async (conn) => {
    const course = await ownCourse(req, conn);
    if (course.offering.status !== 'open') throw new UserError('The result of this course is finished. Reopen it first.');
    await work(req, course, conn);
  });
  res.done(`/admin/obe/${req.params.id}`, message);
};

// The programme, term and period chosen on the page.
async function pick(req) {
  const from = { ...req.query, ...req.body };
  const all = await programmes(req);
  const programme = all.find((p) => p.id === Number(from.programme)) || all[0];
  const term = programme ? Math.min(Math.max(Math.floor(Number(from.term)) || 1, 1), programme.total_terms) : 1;
  const periods = await q('SELECT * FROM periods ORDER BY id DESC');
  const period = periods.find((p) => p.id === Number(from.period)) || periods.find((p) => p.is_current) || periods[0];
  return { programmes: all, programme, term, periods, period, query: programme && period ? `programme=${programme.id}&term=${term}&period=${period.id}` : '' };
}
const committeeOf = async ({ programme, term, period }) => (await one('SELECT * FROM exam_committees WHERE programme_id = ? AND term = ? AND period_id = ?', [programme.id, term, period.id])) || {};

router.get('/obe', async (req, res) => {
  const at = await pick(req);
  if (!at.query) return res.render('admin/obe', at);
  res.render('admin/obe', { ...at, ...(await obe.termResults(at.programme, at.term, at.period.id)), committee: await committeeOf(at) });
});
router.post('/obe/committee', async (req, res) => {
  const at = await pick(req);
  if (!at.programme || at.programme.id !== Number(req.body.programme) || !at.period) throw new UserError('Choose one of your programmes.');
  const values = [
    text(req.body, 'chairman', { label: 'Chairman', max: 120 }), text(req.body, 'members', { label: 'Members', max: 1000 }), text(req.body, 'tabulators', { label: 'Tabulators', max: 1000 })];
  await q(`INSERT INTO exam_committees (programme_id, term, period_id, chairman, members, tabulators) VALUES (?,?,?,?,?,?)
    ON DUPLICATE KEY UPDATE chairman = VALUES(chairman), members = VALUES(members), tabulators = VALUES(tabulators)`, [at.programme.id, at.term, at.period.id, ...values]);
  await audit(req.user.id, `Updated the examination committee of ${at.programme.name}, ${at.programme.term_label} ${at.term}`);
  res.done(`/admin/obe?${at.query}`, 'Committee saved.');
});
router.get('/obe/print/:what', async (req, res) => {
  const { what } = req.params;
  if (!['tabulation', 'grades', 'summary'].includes(what)) throw new UserError('Page not found.');
  const at = await pick(req);
  if (!at.query) throw new UserError('Choose a programme and a period first.');
  const results = await obe.termResults(at.programme, at.term, at.period.id);
  res.render(`admin/obe-${what}`, { ...at, ...results, committee: await committeeOf(at) });
});

router.get('/obe/:id', async (req, res) => {
  const course = await ownCourse(req);
  const teachers = await q('SELECT t.user_id, t.name, d.name department FROM teachers t JOIN users u ON u.id = t.user_id JOIN departments d ON d.id = t.department_id WHERE u.active ORDER BY t.department_id <> ?, d.name, t.name', [course.offering.department_id]);
  res.render('admin/obe-course', { ...course, teachers });
});
router.get('/obe/:id/clo', async (req, res) => {
  const course = await ownCourse(req);
  const { offering: o } = course;
  const { students } = await obe.termResults({ id: o.programme_id, scheme: o.scheme, promotion_gpa: o.promotion_gpa }, o.term, o.period_id);
  res.render('admin/obe-clo', { ...course, gpas: new Map(students.map((s) => [s.id, s.gpa])) });
});

router.post('/obe/:id/examiners', change(async (req, { offering: o, submitted }, conn) => {
  const chosen = [1, 2, 3].map((n) => Number(req.body[`examiner${n}`]) || null);
  const people = chosen.filter(Boolean);
  if (new Set(people).size !== people.length) throw new UserError('Choose three different people. The same person cannot mark a script twice.');
  for (const [i, person] of chosen.entries()) {
    if (person === o[`examiner${i + 1}_id`]) continue;
    if (submitted.has(i + 1)) throw new UserError(`Examiner ${i + 1} has already submitted marks. Return them first.`);
    if (person) await notify(person, `You are examiner ${i + 1} of ${o.code} for ${o.period}.`, '/teacher', conn);
  }
  await q('UPDATE offerings SET examiner1_id = ?, examiner2_id = ?, examiner3_id = ? WHERE id = ?', [...chosen, o.id], conn);
  await audit(req.user.id, `Set the examiners of ${o.code}`, conn);
}, 'Examiners saved.'));

router.post('/obe/:id/codes', change(async (req, { offering: o, scripts, submitted }, conn) => {
  if (o.obe_kind !== 'theory') throw new UserError('A practical course has no script codes.');
  if (submitted.has(1) || submitted.has(2)) throw new UserError('An examiner has already submitted marks, so the codes cannot change.');
  const codes = [...new Set(String(req.body.codes || '').split(/[\s,;]+/).filter(Boolean).map((c) => c.toUpperCase()))];
  const bad = codes.find((c) => !/^[A-Z0-9-]{1,12}$/.test(c));
  if (bad) throw new UserError(`"${bad.slice(0, 20)}" is not a valid code. Use letters and digits, at most 12.`);
  const wanted = number(req.body, 'generate', { label: 'Number of codes', max: 600, integer: true, required: false }) || 0;
  while (codes.length < wanted) {
    const code = String(randomInt(10000, 100000));
    if (!codes.includes(code)) codes.push(code);
  }
  if (!codes.length) throw new UserError('Enter the codes, or say how many to make.');
  if (codes.length > 600) throw new UserError('A course can have at most 600 scripts.');
  const gone = scripts.filter((s) => !codes.includes(s.code));
  const marked = gone.find((s) => [1, 2, 3].some((n) => s.marks[n].size));
  if (marked) throw new UserError(`Script ${marked.code} already has marks, so its code cannot be removed.`);
  if (gone.length) await q('DELETE FROM obe_scripts WHERE id IN (?)', [gone.map((s) => s.id)], conn);
  const fresh = codes.filter((c) => !scripts.some((s) => s.code === c));
  if (fresh.length) await q('INSERT INTO obe_scripts (offering_id, code) VALUES ?', [fresh.map((c) => [o.id, c])], conn);
  await audit(req.user.id, `Saved ${codes.length} script codes for ${o.code}`, conn);
}, 'Script codes saved.'));

// Marks can also be typed in here from an examiner's paper sheet.
router.get('/obe/:id/sheet/:n', async (req, res) => {
  const n = Number(req.params.n);
  if (![1, 2, 3].includes(n)) throw new UserError('Sheet not found.');
  sendSheet(req, res, await ownCourse(req), n, `/admin/obe/${req.params.id}`);
});
router.post('/obe/:id/sheet/:n', async (req, res) => {
  const n = Number(req.params.n);
  if (![1, 2, 3].includes(n)) throw new UserError('Sheet not found.');
  const submit = req.body.action === 'submit';
  await tx(async (conn) => obe.saveSheet(await ownCourse(req, conn), n, req.body, submit, req.user.id, conn));
  res.done(`/admin/obe/${req.params.id}/sheet/${n}`, submit ? 'Marks submitted.' : 'Draft saved.');
});

router.post('/obe/:id/return', change(async (req, { offering: o, submitted }, conn) => {
  const n = number(req.body, 'sheet', { label: 'Sheet', max: 3, integer: true });
  if (!submitted.has(n)) throw new UserError('These marks are not submitted.');
  // The third examiner's scripts depend on the first two sheets, so that sheet opens again with them.
  await q('DELETE FROM obe_sheets WHERE offering_id = ? AND sheet IN (?)', [o.id, n === 1 || n === 2 ? [n, 3] : [n]], conn);
  const person = n ? o[`examiner${n}_id`] : o.teacher_id;
  if (person) await notify(person, `Marks for ${o.code} were returned to you for correction.`, n ? `/teacher/scripts/${o.id}/${n}` : `/teacher/courses/${o.id}/formative`, conn);
  await audit(req.user.id, `Returned ${n ? `examiner ${n}` : 'course teacher'} marks for ${o.code}`, conn);
}, 'Marks returned for correction.'));

router.get('/obe/:id/decode', async (req, res) => {
  const course = await ownCourse(req);
  if (!course.averaged) throw new UserError('Decoding opens after every script has its final mark.');
  res.render('admin/obe-decode', course);
});
router.post('/obe/:id/decode', change(async (req, { offering: o, scripts, registrations, averaged }, conn) => {
  if (!averaged) throw new UserError('Decoding opens after every script has its final mark.');
  const byLogin = new Map(registrations.map((r) => [r.login_id.toLowerCase(), r]));
  const taken = new Map();
  for (const s of scripts) {
    const id = String(req.body[`student_${s.id}`] || '').trim();
    if (!id) continue;
    const r = byLogin.get(id.toLowerCase());
    if (!r) throw new UserError(`${id.slice(0, 20)} is not registered in this course (script ${s.code}).`);
    if (taken.has(r.id)) throw new UserError(`${r.login_id} is given for scripts ${taken.get(r.id).code} and ${s.code}.`);
    taken.set(r.id, s);
  }
  await q('UPDATE obe_scripts SET registration_id = NULL WHERE offering_id = ?', [o.id], conn);
  for (const [registration, s] of taken) await q('UPDATE obe_scripts SET registration_id = ? WHERE id = ?', [registration, s.id], conn);
  await audit(req.user.id, `Decoded ${taken.size} of ${scripts.length} scripts of ${o.code}`, conn);
}, 'Student IDs saved.'));

router.post('/obe/:id/finish', async (req, res) => {
  await tx(async (conn) => obe.finish(await ownCourse(req, conn), req.user.id, conn));
  res.done(`/admin/obe/${req.params.id}`, 'Result finished. The examination office can publish it now.');
});

module.exports = router;
