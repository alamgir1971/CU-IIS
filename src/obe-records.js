// Loads and saves outcome-based courses. The calculations are in src/obe.js.
const { q, one, notifyOffice, audit } = require('./db');
const { UserError, text, number, choice } = require('./input');
const { mustRetake, gpa } = require('./grading');
const { bestAttempts } = require('./records');
const { evaluate, sum, cohort } = require('./obe');

const QUESTIONS = 8;
const PARTS = ['a', 'b', 'c', 'd', 'e'];
const FORMATIVE_ITEMS = 9;
const MAX_CLOS = 6;
const TEACHER_SHEET = 0;

// ---------- Loading ----------
async function loadCourse(id, conn) {
  if (conn) await q('SELECT id FROM offerings WHERE id = ? FOR UPDATE', [id], conn);
  const offering = await one(
    `SELECT o.*, c.code, c.title, c.credit, c.term, c.ca_max, c.exam_max, c.in_term_gpa, c.programme_id, p.name programme, p.term_label, p.scheme, p.department_id,
            p.promotion_gpa, p.third_gap, p.formative_pass, p.summative_pass, p.clo_formative, p.clo_attain, p.clo_class,
            d.name department, pe.name period, pe.registration_open, t.name teacher, e1.name examiner1, e2.name examiner2, e3.name examiner3
       FROM offerings o JOIN courses c ON c.id = o.course_id JOIN programmes p ON p.id = c.programme_id JOIN departments d ON d.id = p.department_id
       JOIN periods pe ON pe.id = o.period_id JOIN teachers t ON t.user_id = o.teacher_id
       LEFT JOIN teachers e1 ON e1.user_id = o.examiner1_id LEFT JOIN teachers e2 ON e2.user_id = o.examiner2_id LEFT JOIN teachers e3 ON e3.user_id = o.examiner3_id
      WHERE o.id = ? AND p.scheme = 'obe'`, [Number(id) || 0], conn);
  if (!offering) throw new UserError('Course not found.');
  const items = await q('SELECT * FROM obe_items WHERE offering_id = ? ORDER BY sort', [offering.id], conn);
  const registrations = await q(
    `SELECT r.*, s.name, s.session, u.login_id, h.name hall FROM registrations r JOIN students s ON s.user_id = r.student_id JOIN users u ON u.id = s.user_id
       LEFT JOIN halls h ON h.id = s.hall_id WHERE r.offering_id = ? AND r.status = 'approved' ORDER BY u.login_id`, [offering.id], conn);
  const scripts = await q('SELECT * FROM obe_scripts WHERE offering_id = ? ORDER BY id', [offering.id], conn);
  const byId = new Map(registrations.map((r) => [r.id, Object.assign(r, { marks: new Map() })]));
  for (const m of await q('SELECT m.* FROM obe_marks m JOIN obe_items i ON i.id = m.item_id WHERE i.offering_id = ?', [offering.id], conn)) {
    if (byId.has(m.registration_id)) byId.get(m.registration_id).marks.set(m.item_id, m.marks);
  }
  const scriptById = new Map(scripts.map((s) => [s.id, Object.assign(s, { marks: { 1: new Map(), 2: new Map(), 3: new Map() } })]));
  for (const m of await q('SELECT m.* FROM obe_script_marks m JOIN obe_scripts s ON s.id = m.script_id WHERE s.offering_id = ?', [offering.id], conn)) {
    scriptById.get(m.script_id).marks[m.examiner].set(m.item_id, m.marks);
  }
  const submitted = new Set((await q('SELECT sheet FROM obe_sheets WHERE offering_id = ?', [offering.id], conn)).map((r) => r.sheet));
  const course = { offering, items, registrations, scripts, submitted };
  const setupTotal = (part) => sum(items.filter((i) => i.part === part && !i.alternative).map((i) => i.max_marks));
  course.setupReady = items.length > 0 && setupTotal('formative') === offering.ca_max && setupTotal('summative') === offering.exam_max;
  Object.assign(course, evaluate(course));
  course.thirdScripts = scripts.filter((s) => s.third);
  // Scripts stay anonymous until every one of them has its final mark.
  course.averaged = scripts.length > 0 && submitted.has(1) && submitted.has(2) && scripts.every((s) => s.used) && (!course.thirdScripts.length || submitted.has(3));
  course.decoded = course.averaged && scripts.every((s) => s.registration_id);
  course.steps = steps(course);
  return course;
}

// What is done and what is not, in the order the work happens.
function steps({ offering: o, setupReady, scripts, submitted, averaged, decoded, thirdScripts, registrations }) {
  const list = [{ name: 'Set-up', done: setupReady, wait: 'Course teacher sets questions, items and CLOs' }];
  if (o.obe_kind === 'theory') {
    list.push(
      { name: 'Examiners', done: Boolean(o.examiner1_id && o.examiner2_id), wait: 'Choose examiners 1 and 2' },
      { name: 'Script codes', done: scripts.length > 0, wait: 'Give each script a code' },
      { name: 'Examiner 1', done: submitted.has(1), wait: 'Examiner 1 submits marks' },
      { name: 'Examiner 2', done: submitted.has(2), wait: 'Examiner 2 submits marks' },
      { name: 'Third examiner', done: averaged, wait: thirdScripts.length ? `Third examiner marks ${thirdScripts.length} script(s)` : 'Known after both examiners submit', none: averaged && !thirdScripts.length },
      { name: 'Decoding', done: decoded, wait: 'Give the student ID of each script' });
  }
  list.push(
    { name: o.obe_kind === 'theory' ? 'Formative marks' : 'Marks', done: submitted.has(TEACHER_SHEET), wait: 'Course teacher submits marks' },
    { name: 'Result', done: o.status !== 'open', wait: registrations.length ? 'Finish the result' : 'No students are registered' });
  return list;
}

// ---------- Set-up ----------
const slotName = (question, version, part) => `q${question}${version}${part}`;
const round2 = (v) => Math.round(v * 100) / 100;

function readSetup(body, offering) {
  const kind = choice(body, 'obe_kind', ['theory', 'practical'], 'course type');
  const cloCount = number(body, 'clo_count', { label: 'Number of CLOs', min: 1, max: MAX_CLOS, integer: true });
  const items = [];
  const add = (item) => items.push({ question: null, alternative: false, covers: null, ...item, sort: items.length });
  const clo = (key, label) => number(body, key, { label: `CLO of ${label}`, min: 1, max: cloCount, integer: true });
  const marks = (key, label) => number(body, key, { label: `Marks of ${label}`, max: 999, required: false }) || 0;

  const attendance = marks('f0_marks', 'attendance');
  if (attendance) add({ slot: 'f0', part: 'formative', label: 'Attendance', max_marks: attendance, clo: null });
  for (let i = 1; i <= FORMATIVE_ITEMS; i++) {
    const max = marks(`f${i}_marks`, `item ${i}`);
    if (!max) continue;
    // Labels become column names in the spreadsheet files, so they hold only plain characters.
    const label = text(body, `f${i}_label`, { label: `Name of item ${i}`, max: 30, required: true, pattern: /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .()-]*$/u });
    if (items.some((x) => x.label.toLowerCase() === label.toLowerCase())) throw new UserError(`Two items are named ${label}.`);
    add({ slot: `f${i}`, part: 'formative', label, covers: text(body, `f${i}_covers`, { label: `What ${label} covers`, max: 200 }), max_marks: max, clo: clo(`f${i}_clo`, label) });
  }
  for (let n = 1; n <= QUESTIONS; n++) {
    const totals = ['m', 'o'].map((version) => {
      let t = 0;
      for (const p of PARTS) {
        const key = slotName(n, version, p);
        const label = `Q${n}${version === 'o' ? ' or ' : ''}${p}`;
        const max = marks(`${key}_marks`, label);
        if (!max) continue;
        t += max;
        add({ slot: key, part: 'summative', question: n, alternative: version === 'o', label, max_marks: max, clo: clo(`${key}_clo`, label) });
      }
      return round2(t);
    });
    if (totals[1] && totals[0] !== totals[1]) throw new UserError(`Both versions of question ${n} must carry the same marks. They now carry ${totals[0]} and ${totals[1]}.`);
  }
  for (const [part, full] of [['formative', offering.ca_max], ['summative', offering.exam_max]]) {
    const got = round2(sum(items.filter((i) => i.part === part && !i.alternative).map((i) => i.max_marks)));
    if (got !== full) throw new UserError(`The ${part} marks add up to ${got}, but this course has ${full}.`);
  }
  return { kind, cloCount, items };
}

async function saveSetup(course, body, conn) {
  const { offering: o, submitted } = course;
  if (o.status !== 'open') throw new UserError('The result of this course is already finished.');
  if (submitted.size) throw new UserError('Marks are already submitted. Ask the examination office to return them before you change the set-up.');
  const { kind, cloCount, items } = readSetup(body, o);
  if (kind !== o.obe_kind && course.scripts.length) throw new UserError('Script codes are already given, so the course type cannot change.');
  // Marks already entered must still fit: no item with marks may go away or shrink below them.
  const used = new Map((await q(
    `SELECT i.slot, i.label, MAX(m.marks) top FROM obe_items i JOIN
        (SELECT item_id, marks FROM obe_marks UNION ALL SELECT item_id, marks FROM obe_script_marks) m ON m.item_id = i.id
      WHERE i.offering_id = ? GROUP BY i.id`, [o.id], conn)).map((r) => [r.slot, r]));
  for (const [slot, u] of used) {
    const now = items.find((i) => i.slot === slot);
    if (!now) throw new UserError(`${u.label} already has marks, so it cannot be removed.`);
    if (now.max_marks < u.top) throw new UserError(`A student already has ${u.top} in ${u.label}, so it cannot carry ${now.max_marks}.`);
  }
  await q('UPDATE offerings SET obe_kind = ?, clo_count = ? WHERE id = ?', [kind, cloCount, o.id], conn);
  await q('DELETE FROM obe_items WHERE offering_id = ? AND slot NOT IN (?)', [o.id, items.map((i) => i.slot)], conn);
  for (const i of items) {
    await q(`INSERT INTO obe_items (offering_id, slot, part, question, alternative, label, covers, max_marks, clo, sort) VALUES (?,?,?,?,?,?,?,?,?,?)
             ON DUPLICATE KEY UPDATE label = VALUES(label), covers = VALUES(covers), max_marks = VALUES(max_marks), clo = VALUES(clo), sort = VALUES(sort)`,
    [o.id, i.slot, i.part, i.question, i.alternative, i.label, i.covers, i.max_marks, i.clo, i.sort], conn);
  }
}

// ---------- Mark sheets ----------
// Describes one sheet: which rows and columns it has, and whether it can be changed now.
function getSheet(course, n) {
  const { offering: o, items, scripts, submitted, setupReady, registrations } = course;
  const theory = o.obe_kind === 'theory';
  const sheet = { n, submitted: submitted.has(n), byStudent: n === TEACHER_SHEET, practical: !theory };
  if (sheet.byStudent) {
    sheet.items = theory ? items.filter((i) => i.part === 'formative') : items;
    sheet.rows = registrations.map((r) => ({ id: r.id, key: r.login_id, name: r.name, marks: r.marks, attendance_pct: r.attendance_pct, absent: r.absent }));
  } else {
    if (!theory) throw new UserError('A practical course has no scripts.');
    sheet.items = items.filter((i) => i.part === 'summative');
    sheet.rows = (n === 3 ? course.thirdScripts : scripts).map((s) => ({ id: s.id, key: s.code, marks: s.marks[n] }));
    sheet.examiner = o[`examiner${n}`];
  }
  sheet.closed = o.status !== 'open' ? 'The result of this course is finished.'
    : sheet.submitted ? 'These marks are submitted. The examination office can return them for correction.'
      : !setupReady ? 'The course teacher has not finished the set-up yet.'
        : n === 3 && !(submitted.has(1) && submitted.has(2)) ? 'The third examiner starts after examiners 1 and 2 submit their marks.'
          : !sheet.rows.length ? (n === 3 ? 'No script needs a third examiner.' : n ? 'Script codes are not given yet.' : 'No approved registrations yet.') : null;
  return sheet;
}

// Reads one row of a sheet. An unanswered question stays empty; a question that is started must be complete.
function readRow(items, body, row, submit, absent) {
  const marks = new Map();
  for (const i of items) {
    if (absent && i.part === 'summative') continue;
    const v = number(body, `m_${row.id}_${i.id}`, { label: `${i.label} for ${row.key}`, max: i.max_marks, required: submit && i.part === 'formative' });
    if (v !== null) marks.set(i.id, v);
  }
  const summative = items.filter((i) => i.part === 'summative');
  for (const n of new Set(summative.map((i) => i.question))) {
    const [main, or] = [false, true].map((alt) => summative.filter((i) => i.question === n && Boolean(i.alternative) === alt));
    const entered = (list) => list.filter((i) => marks.has(i.id)).length;
    if (entered(main) && entered(or)) throw new UserError(`${row.key} has marks in both versions of question ${n}. Keep only the version the student answered.`);
    const started = entered(or) ? or : main;
    if (submit && entered(started) && entered(started) < started.length) {
      throw new UserError(`${started.find((i) => !marks.has(i.id)).label} for ${row.key} is empty. Enter 0 if the student got nothing.`);
    }
  }
  if (submit && summative.length && !absent && !summative.some((i) => marks.has(i.id))) throw new UserError(`${row.key} has no marks yet.`);
  return marks;
}

async function saveSheet(course, n, body, submit, userId, conn) {
  const { offering: o } = course;
  const sheet = getSheet(course, n);
  if (sheet.closed) throw new UserError(sheet.closed);
  if (submit && n === TEACHER_SHEET && o.registration_open) throw new UserError('Marks can be submitted after course registration closes. Save a draft for now.');
  const values = [];
  for (const row of sheet.rows) {
    const absent = sheet.practical && body[`absent_${row.id}`] === '1';
    for (const [item, marks] of readRow(sheet.items, body, row, submit, absent)) values.push(sheet.byStudent ? [row.id, item, marks] : [row.id, n, item, marks]);
    if (!sheet.byStudent) continue;
    const pct = number({ v: body[`pct_${row.id}`] }, 'v', { label: `Attendance % for ${row.key}`, max: 100, required: submit });
    await q('UPDATE registrations SET attendance_pct = ?, absent = ? WHERE id = ?', [pct, absent, row.id], conn);
  }
  const rowIds = sheet.rows.map((r) => r.id);
  if (sheet.byStudent) await q('DELETE FROM obe_marks WHERE registration_id IN (?)', [rowIds], conn);
  else await q('DELETE FROM obe_script_marks WHERE examiner = ? AND script_id IN (?)', [n, rowIds], conn);
  if (values.length) await q(`INSERT INTO ${sheet.byStudent ? 'obe_marks (registration_id, item_id, marks)' : 'obe_script_marks (script_id, examiner, item_id, marks)'} VALUES ?`, [values], conn);
  if (submit) {
    await q('INSERT INTO obe_sheets (offering_id, sheet, submitted_by) VALUES (?,?,?)', [o.id, n, userId], conn);
    const what = n ? `examiner ${n} marks` : 'course teacher marks';
    await audit(userId, `Submitted ${what} for ${o.code} (${o.period})`, conn);
    await notifyOffice('exam', null, `${o.code}: ${what} are submitted.`, `/admin/obe/${o.id}`, conn);
  }
}

// The same columns can be filled in a spreadsheet and loaded back on the page.
function sheetCsv(sheet) {
  const head = [sheet.byStudent ? 'student_id' : 'code', ...(sheet.byStudent ? ['attendance_percent'] : []), ...sheet.items.map((i) => i.label), ...(sheet.practical ? ['absent'] : [])];
  const lines = sheet.rows.map((r) => [
    r.key, ...(sheet.byStudent ? [r.attendance_pct ?? ''] : []), ...sheet.items.map((i) => r.marks.get(i.id) ?? ''), ...(sheet.practical ? [r.absent ? 1 : ''] : [])]);
  return `\uFEFF${[head, ...lines].map((l) => l.join(',')).join('\r\n')}\r\n`;
}

// ---------- Finishing ----------
async function finish(course, userId, conn) {
  const { offering: o, rows } = course;
  if (o.status !== 'open') throw new UserError('This result is already finished.');
  const left = course.steps.find((s) => !s.done && s.name !== 'Result');
  if (left) throw new UserError(`${left.name} is not done yet: ${left.wait}.`);
  if (!rows.length) throw new UserError('No students are registered in this course.');
  const empty = rows.find((r) => !r.letter);
  if (empty) throw new UserError(`${empty.login_id} has no complete marks. Return the course teacher's sheet for correction.`);
  for (const r of rows) {
    await q('UPDATE registrations SET ca_marks = ?, exam_marks = ?, absent = ?, letter = ?, point = ? WHERE id = ?', [r.formative, r.summative, r.absent, r.letter, r.point, r.id], conn);
  }
  await q("UPDATE offerings SET status = 'submitted' WHERE id = ?", [o.id], conn);
  await audit(userId, `Finished the result of ${o.code} (${o.period})`, conn);
  await notifyOffice('exam', null, `The result of ${o.code} is ready to publish.`, `/admin/results/${o.id}`, conn);
}

// ---------- Results of a whole term ----------
async function termResults(programme, term, periodId) {
  const offerings = await q('SELECT o.id FROM offerings o JOIN courses c ON c.id = o.course_id WHERE c.programme_id = ? AND c.term = ? AND o.period_id = ? ORDER BY c.code', [programme.id, term, periodId]);
  const courses = [];
  for (const o of offerings) courses.push(await loadCourse(o.id));
  const students = new Map();
  for (const c of courses) for (const row of c.rows) {
    if (!students.has(row.student_id)) students.set(row.student_id, { id: row.student_id, login_id: row.login_id, name: row.name, session: row.session, hall: row.hall || 'No hall', cells: new Map() });
    students.get(row.student_id).cells.set(c.offering.id, row);
  }
  // Someone retaking a course keeps the other results of the term from earlier attempts.
  const earlier = students.size ? await q(
    `SELECT r.student_id, c.id course_id, c.code, c.credit, c.in_term_gpa, r.letter, r.point FROM registrations r JOIN offerings o ON o.id = r.offering_id JOIN courses c ON c.id = o.course_id
      WHERE c.programme_id = ? AND c.term = ? AND o.period_id < ? AND o.status = 'published' AND r.status = 'approved' AND r.student_id IN (?) ORDER BY o.period_id`,
    [programme.id, term, periodId, [...students.keys()]]) : [];
  for (const s of students.values()) {
    const now = courses.filter((c) => s.cells.has(c.offering.id)).map(({ offering: o }) => ({ course_id: o.course_id, code: o.code, credit: o.credit, in_term_gpa: o.in_term_gpa, ...s.cells.get(o.id) }));
    const counted = bestAttempts([...earlier.filter((e) => e.student_id === s.id), ...now.filter((r) => r.letter)]);
    const passed = counted.filter((r) => !mustRetake(r.letter));
    const inGpa = counted.filter((r) => r.in_term_gpa);
    s.complete = now.every((r) => r.letter);
    s.taken = sum(counted.map((r) => r.credit));
    s.completed = sum(passed.map((r) => r.credit));
    s.points = sum(inGpa.map((r) => r.credit * r.point));
    s.gpa = s.complete ? gpa(inGpa, programme.scheme) : null;
    s.result = s.gpa === null ? 'Incomplete' : s.gpa >= programme.promotion_gpa ? 'Pass' : 'Fail';
    s.failed = counted.filter((r) => mustRetake(r.letter)).map((r) => r.code).sort();
  }
  const list = [...students.values()].sort((a, b) => a.login_id.localeCompare(b.login_id));
  const gpas = list.map((s) => s.gpa).filter((g) => g !== null);
  for (const s of list) s.cohort = s.gpa === null ? null : cohort(s.gpa, gpas);
  return { courses, students: list, final: courses.length > 0 && courses.every((c) => c.offering.status !== 'open') };
}

// A student's own published CLO results.
async function studentClos(studentId) {
  const mine = await q(
    `SELECT o.id FROM registrations r JOIN offerings o ON o.id = r.offering_id JOIN courses c ON c.id = o.course_id JOIN programmes p ON p.id = c.programme_id
      WHERE r.student_id = ? AND r.status = 'approved' AND o.status = 'published' AND p.scheme = 'obe' ORDER BY c.term, c.code, o.period_id`, [studentId]);
  const out = [];
  for (const { id } of mine) {
    const c = await loadCourse(id);
    out.push({ offering: c.offering, row: c.rows.find((r) => r.student_id === studentId) });
  }
  return out;
}

module.exports = { QUESTIONS, PARTS, FORMATIVE_ITEMS, MAX_CLOS, loadCourse, saveSetup, getSheet, saveSheet, sheetCsv, finish, termResults, studentClos };
