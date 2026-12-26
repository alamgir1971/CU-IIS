const express = require('express');
const { parse } = require('csv-parse/sync');
const { q, one, tx, notify, audit } = require('../db');
const { hashPassword, temporaryPassword } = require('../auth');
const { LOGIN_ID, createUser } = require('../accounts');
const { getStudent, getRecord, promotionStatus, currentPeriod, attendanceFeeTitle } = require('../records');
const { attendanceStanding } = require('../grading');
const { UserError, text, number, date, choice, ids } = require('../input');

const router = express.Router();
const PAGE = 50;
const log = (req, action, conn) => audit(req.user.id, action, conn);
const idOf = (value) => Number(value) || 0;

// A department office sees and changes only its own department. Everyone else who gets this far has no such limit (0).
const deptOf = (req) => req.user.department_id || 0;
const programmes = (dept = 0) => q(
  'SELECT p.*, d.name department FROM programmes p JOIN departments d ON d.id = p.department_id WHERE ? IN (0, p.department_id) ORDER BY p.name', [dept]);
async function ownProgramme(req, id, conn) {
  const p = await one('SELECT * FROM programmes WHERE id = ? AND ? IN (0, department_id)', [idOf(id), deptOf(req)], conn);
  if (!p) throw new UserError('Choose one of your programmes.');
  return p;
}
async function ownStudent(req) {
  const s = await getStudent(idOf(req.params.id));
  if (!s || (deptOf(req) && s.department_id !== deptOf(req))) throw new UserError('Student not found.');
  return s;
}
const departments = () => q('SELECT d.*, f.name faculty FROM departments d JOIN faculties f ON f.id = d.faculty_id ORDER BY f.name, d.name');
const teachers = (dept = 0) => q(
  `SELECT t.*, u.login_id, u.active, d.name department FROM teachers t JOIN users u ON u.id = t.user_id
     JOIN departments d ON d.id = t.department_id WHERE ? IN (0, t.department_id) ORDER BY d.name, t.name`, [dept]);
const halls = () => q('SELECT * FROM halls ORDER BY name');

// The start page of an office shows only the work waiting for it.
async function officeTasks(req) {
  const count = async (sql, params = []) => (await one(`SELECT COUNT(*) n ${sql}`, params)).n;
  const dept = deptOf(req);
  if (req.user.office === 'department') {
    const mine = "FROM students s JOIN programmes p ON p.id = s.programme_id WHERE p.department_id = ? AND s.status = 'active'";
    return [
      ['Active students', await count(mine, [dept]), '/admin/students'], ['Students without an advisor', await count(`${mine} AND s.advisor_id IS NULL`, [dept]), '/admin/students'],
      ['Courses offered now', await count('FROM offerings o JOIN periods pe ON pe.id = o.period_id AND pe.is_current JOIN courses c ON c.id = o.course_id JOIN programmes p ON p.id = c.programme_id WHERE p.department_id = ?', [dept]), '/admin/periods']];
  }
  if (req.user.office === 'hall') {
    const residents = await count("FROM students WHERE hall_id = ? AND residency = 'resident' AND status = 'active'", [req.user.hall_id]);
    const { seats } = await one('SELECT seats FROM halls WHERE id = ?', [req.user.hall_id]);
    return [['Applications waiting', await count("FROM seat_applications WHERE hall_id = ? AND status = 'pending'", [req.user.hall_id]), '/admin/halls'], ['Residents', residents, '/admin/halls'], ['Vacant seats', Math.max(0, seats - residents), '/admin/halls']];
  }
  if (req.user.office === 'exam') {
    return [['Results to publish', await count("FROM offerings WHERE status = 'submitted'"), '/admin/results'], ['Document requests', await count("FROM document_requests WHERE status IN ('pending','ready')"), '/admin/documents']];
  }
  return [['Unpaid dues', await count('FROM dues WHERE paid_at IS NULL'), '/admin/dues'], ['Paid today', await count('FROM dues WHERE DATE(paid_at) = CURDATE()'), '/admin/dues']];
}

router.get('/', async (req, res) => {
  if (req.user.role === 'officer') {
    const place = await one('SELECT d.name department, h.name hall FROM officers o LEFT JOIN departments d ON d.id = o.department_id LEFT JOIN halls h ON h.id = o.hall_id WHERE o.user_id = ?', [req.user.id]);
    return res.render('admin/office-home', { place: place.department || place.hall, tasks: await officeTasks(req), period: await currentPeriod() });
  }
  const counts = await one(
    `SELECT (SELECT COUNT(*) FROM students WHERE status = 'active') students, (SELECT COUNT(*) FROM teachers) teachers,
            (SELECT COUNT(*) FROM offerings WHERE status = 'submitted') results,
            (SELECT COUNT(*) FROM scholarship_applications WHERE status = 'recommended') scholarships,
            (SELECT COALESCE(SUM(amount),0) FROM dues WHERE paid_at IS NULL) unpaid`);
  const byProgramme = await q(
    `SELECT p.name, p.term_label, s.current_term term, COUNT(*) n FROM students s JOIN programmes p ON p.id = s.programme_id
      WHERE s.status = 'active' GROUP BY p.id, s.current_term ORDER BY p.name, s.current_term`);
  const logs = await q('SELECT a.*, u.login_id FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 12');
  res.render('admin/home', { counts, byProgramme, logs, period: await currentPeriod() });
});

// ---------- Students ----------
router.get('/students', async (req, res) => {
  const search = String(req.query.search || '').trim();
  const programme = idOf(req.query.programme);
  const page = Math.max(1, Math.floor(idOf(req.query.page)) || 1);
  const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
  const where = `WHERE (? = '' OR s.name LIKE ? OR u.login_id LIKE ?) AND (? = 0 OR s.programme_id = ?) AND ? IN (0, p.department_id)`;
  const params = [search, like, like, programme, programme, deptOf(req)];
  const from = 'FROM students s JOIN users u ON u.id = s.user_id JOIN programmes p ON p.id = s.programme_id';
  const { n } = await one(`SELECT COUNT(*) n ${from} ${where}`, params);
  const list = await q(
    `SELECT s.*, u.login_id, u.active, p.name programme, p.term_label, t.name advisor ${from} LEFT JOIN teachers t ON t.user_id = s.advisor_id
      ${where} ORDER BY u.login_id LIMIT ? OFFSET ?`, [...params, PAGE, (page - 1) * PAGE]);
  res.render('admin/students', { list, n, page, pages: Math.max(1, Math.ceil(n / PAGE)), search, programme, programmes: await programmes(deptOf(req)) });
});
router.get('/students/new', async (req, res) => res.render('admin/student-new', { programmes: await programmes(deptOf(req)), teachers: await teachers(), halls: await halls() }));

const SESSION = /^\d{4}-\d{2}(\d{2})?$/;
router.post('/students/new', async (req, res) => {
  const b = req.body;
  const loginId = text(b, 'login_id', { label: 'Student ID', required: true, pattern: LOGIN_ID });
  const name = text(b, 'name', { label: 'Name', max: 120, required: true });
  const session = text(b, 'session', { label: 'Session', required: true, pattern: SESSION });
  const programme = await ownProgramme(req, b.programme_id);
  // Only a hall allots seats, so an office always adds students as attached.
  const residency = deptOf(req) ? 'attached' : choice(b, 'residency', ['attached', 'resident'], 'residency');
  const account = await tx(async (conn) => {
    const u = await createUser(conn, loginId, 'student');
    await q('INSERT INTO students (user_id, programme_id, session, name, advisor_id, hall_id, residency) VALUES (?,?,?,?,?,?,?)',
      [u.id, programme.id, session, name, idOf(b.advisor_id) || null, idOf(b.hall_id) || null, residency], conn);
    await log(req, `Added student ${loginId}`, conn);
    return u;
  });
  res.render('admin/credentials', { accounts: [{ login_id: loginId, name, password: account.password }], back: '/admin/students' });
});

// CSV columns: student_id, name, session, programme, advisor_id (optional), hall (optional)
router.post('/students/import', async (req, res) => {
  let rows;
  try {
    rows = parse(String(req.body.csv || ''), { columns: (h) => h.map((c) => c.trim().toLowerCase()), trim: true, skip_empty_lines: true, bom: true });
  } catch (err) { throw new UserError(`The CSV could not be read: ${err.message}`.slice(0, 200)); }
  if (!rows.length) throw new UserError('The CSV has no student rows.');
  if (rows.length > 300) throw new UserError('Import at most 300 students at a time.');
  const accounts = await tx(async (conn) => {
    const byName = async (sql, params = []) => new Map((await q(sql, params, conn)).map((r) => [r.k.toLowerCase(), r.id]));
    const programmeIds = await byName('SELECT name k, id FROM programmes WHERE ? IN (0, department_id)', [deptOf(req)]);
    const hallIds = await byName('SELECT name k, id FROM halls');
    const teacherIds = await byName('SELECT u.login_id k, u.id FROM users u JOIN teachers t ON t.user_id = u.id');
    const taken = await byName('SELECT login_id k, id FROM users');
    const out = [];
    for (const [i, row] of rows.entries()) {
      const fail = (why) => { throw new UserError(`Row ${i + 2}: ${why} Nothing was imported.`); };
      const find = (map, value, what) => (value ? map.get(value.toLowerCase()) || fail(`${what} "${value}" was not found.`) : null);
      if (!LOGIN_ID.test(row.student_id || '')) fail('student_id is missing or invalid.');
      if (taken.has(row.student_id.toLowerCase())) fail(`${row.student_id} already exists.`);
      if (!row.name || row.name.length > 120) fail('name is missing or too long.');
      if (!SESSION.test(row.session || '')) fail('session must look like 2025-26.');
      if (!row.programme) fail('programme is missing.');
      const programme = find(programmeIds, row.programme, 'Programme');
      const advisor = find(teacherIds, row.advisor_id, 'Advisor');
      const hall = find(hallIds, row.hall, 'Hall');
      const u = await createUser(conn, row.student_id, 'student');
      taken.set(row.student_id.toLowerCase(), u.id);
      await q('INSERT INTO students (user_id, programme_id, session, name, advisor_id, hall_id) VALUES (?,?,?,?,?,?)',
        [u.id, programme, row.session, row.name, advisor, hall], conn);
      out.push({ login_id: row.student_id, name: row.name, password: u.password });
    }
    await log(req, `Imported ${out.length} students from CSV`, conn);
    return out;
  });
  res.render('admin/credentials', { accounts, back: '/admin/students' });
});

router.get('/students/:id', async (req, res) => {
  const student = await ownStudent(req);
  const dues = await q('SELECT * FROM dues WHERE student_id = ? ORDER BY id DESC', [student.user_id]);
  res.render('admin/student', { student, dues, record: await getRecord(student.user_id), teachers: await teachers(), halls: await halls() });
});
router.get('/students/:id/transcript', async (req, res) => {
  const student = await ownStudent(req);
  res.render('student/results', { student, record: await getRecord(student.user_id) });
});
router.post('/students/:id', async (req, res) => {
  const s = await ownStudent(req);
  // Term and status follow from results, and seats belong to the hall, so a department office cannot change them.
  const b = !deptOf(req) ? req.body : {
    ...req.body, residency: s.residency, status: s.status, current_term: String(s.current_term),
    ...(s.residency === 'resident' && { hall_id: s.hall_id }),
  };
  // A student who changes hall or stops being resident no longer has the old room.
  await q(`UPDATE students SET room = IF(residency = 'resident' AND ? = 'resident' AND hall_id <=> ?, room, NULL),
             name=?, session=?, advisor_id=?, hall_id=?, residency=?, status=?, current_term=? WHERE user_id=?`, [
    b.residency, idOf(b.hall_id) || null,
    text(b, 'name', { label: 'Name', max: 120, required: true }), text(b, 'session', { label: 'Session', required: true, pattern: SESSION }),
    idOf(b.advisor_id) || null, idOf(b.hall_id) || null, choice(b, 'residency', ['attached', 'resident'], 'residency'),
    choice(b, 'status', ['active', 'graduated', 'dropped'], 'status'),
    number(b, 'current_term', { label: s.term_label, min: 1, max: s.total_terms, integer: true }), s.user_id]);
  await log(req, `Updated student ${s.login_id}`);
  res.done(`/admin/students/${s.user_id}`, 'Student saved.');
});

// ---------- Accounts ----------
const ACCOUNT_PAGE = { student: '/admin/students', teacher: '/admin/teachers', officer: '/admin/offices' };
// The administrator account cannot be changed here. A department office can change only its own students' logins.
async function ownAccount(req) {
  const u = await one("SELECT * FROM users WHERE id = ? AND role <> 'admin'", [idOf(req.params.id)]);
  if (!u || (deptOf(req) && u.role !== 'student')) throw new UserError('Account not found.');
  if (deptOf(req)) await ownStudent(req);
  return u.id;
}
router.post('/accounts/:id/reset', async (req, res) => {
  const u = await one(`SELECT u.id, u.login_id, COALESCE(s.name, t.name, o.name) name, u.role FROM users u LEFT JOIN students s ON s.user_id = u.id
    LEFT JOIN teachers t ON t.user_id = u.id LEFT JOIN officers o ON o.user_id = u.id WHERE u.id = ?`, [await ownAccount(req)]);
  const password = temporaryPassword();
  await q('UPDATE users SET password_hash = ?, must_change_password = TRUE, token_version = token_version + 1 WHERE id = ?', [await hashPassword(password), u.id]);
  await log(req, `Reset password of ${u.login_id}`);
  res.render('admin/credentials', { accounts: [{ ...u, password }], back: ACCOUNT_PAGE[u.role] });
});
router.post('/accounts/:id/active', async (req, res) => {
  const active = req.body.active === '1';
  const u = await one('SELECT * FROM users WHERE id = ?', [await ownAccount(req)]);
  await q('UPDATE users SET active = ?, token_version = token_version + 1 WHERE id = ?', [active, u.id]);
  await log(req, `${active ? 'Enabled' : 'Disabled'} login of ${u.login_id}`);
  res.done(u.role === 'student' ? `/admin/students/${u.id}` : ACCOUNT_PAGE[u.role], `Login ${active ? 'enabled' : 'disabled'}.`);
});

// ---------- Teachers ----------
const DESIGNATIONS = ['Professor', 'Associate Professor', 'Assistant Professor', 'Lecturer'];
router.get('/teachers', async (req, res) => res.render('admin/teachers', { list: await teachers(deptOf(req)), departments: await departments(), designations: DESIGNATIONS }));
router.post('/teachers', async (req, res) => {
  const b = req.body;
  const loginId = text(b, 'login_id', { label: 'Teacher ID', required: true, pattern: LOGIN_ID });
  const name = text(b, 'name', { label: 'Name', max: 120, required: true });
  const account = await tx(async (conn) => {
    const u = await createUser(conn, loginId, 'teacher');
    await q('INSERT INTO teachers (user_id, department_id, name, designation) VALUES (?,?,?,?)',
      [u.id, idOf(b.department_id), name, choice(b, 'designation', DESIGNATIONS, 'designation')], conn);
    await log(req, `Added teacher ${loginId}`, conn);
    return u;
  });
  res.render('admin/credentials', { accounts: [{ login_id: loginId, name, password: account.password }], back: '/admin/teachers' });
});
router.post('/teachers/:id', async (req, res) => {
  const r = await q('UPDATE teachers SET designation = ?, name = ?, department_id = ? WHERE user_id = ?', [
    choice(req.body, 'designation', DESIGNATIONS, 'designation'), text(req.body, 'name', { label: 'Name', max: 120, required: true }),
    idOf(req.body.department_id), idOf(req.params.id)]);
  if (!r.affectedRows) throw new UserError('Teacher not found.');
  await log(req, `Updated teacher ${req.body.name}`);
  res.done('/admin/teachers', 'Teacher saved.');
});

// ---------- Courses ----------
router.get('/courses', async (req, res) => {
  const all = await programmes(deptOf(req));
  const programme = all.find((p) => p.id === idOf(req.query.programme)) || all[0];
  const list = programme ? await q('SELECT * FROM courses WHERE programme_id = ? ORDER BY term, code', [programme.id]) : [];
  res.render('admin/courses', { programmes: all, programme, list, edit: list.find((c) => c.id === idOf(req.query.edit)) });
});
router.post('/courses', async (req, res) => {
  const b = req.body;
  const p = await ownProgramme(req, b.programme_id);
  const id = idOf(b.id);
  const values = [
    number(b, 'term', { label: p.term_label, min: 1, max: p.total_terms, integer: true }),
    text(b, 'code', { label: 'Code', max: 20, required: true }), text(b, 'title', { label: 'Title', max: 160, required: true }),
    number(b, 'credit', { label: 'Credit', min: 0.25, max: 20 }), number(b, 'ca_max', { label: 'Class marks', max: 500 }),
    number(b, 'exam_max', { label: 'Exam marks', max: 500 }), b.compulsory === '1', b.in_term_gpa === '1'];
  if (values[4] + values[5] <= 0) throw new UserError('Class marks and exam marks cannot both be zero.');
  if (id) {
    const used = await one('SELECT 1 FROM offerings WHERE course_id = ? AND status <> ? LIMIT 1', [id, 'open']);
    const old = await one('SELECT * FROM courses WHERE id = ? AND programme_id = ?', [id, p.id]);
    if (!old) throw new UserError('Course not found.');
    if (used && (old.term !== values[0] || old.credit !== values[3] || old.ca_max !== values[4] || old.exam_max !== values[5] || Boolean(old.in_term_gpa) !== values[7])) {
      throw new UserError('This course has submitted results, so its marks, credit and term cannot change. Add a new course code instead.');
    }
    await q('UPDATE courses SET term=?, code=?, title=?, credit=?, ca_max=?, exam_max=?, compulsory=?, in_term_gpa=? WHERE id=?', [...values, id]);
  } else {
    await q('INSERT INTO courses (term, code, title, credit, ca_max, exam_max, compulsory, in_term_gpa, programme_id) VALUES (?,?,?,?,?,?,?,?,?)', [...values, p.id]);
  }
  await log(req, `${id ? 'Updated' : 'Added'} course ${values[1]}`);
  res.done(`/admin/courses?programme=${p.id}`, 'Course saved.');
});

// ---------- Academic periods, registration and course teachers ----------
router.get('/periods', async (req, res) => {
  const period = await currentPeriod();
  const all = await programmes(deptOf(req));
  const programme = all.find((p) => p.id === idOf(req.query.programme)) || all[0];
  const courses = period && programme ? await q(
    `SELECT c.*, o.id offering_id, o.teacher_id, o.status, (SELECT COUNT(*) FROM registrations r WHERE r.offering_id = o.id AND r.status <> 'rejected') registered
       FROM courses c LEFT JOIN offerings o ON o.course_id = c.id AND o.period_id = ? WHERE c.programme_id = ? ORDER BY c.term, c.code`, [period.id, programme.id]) : [];
  res.render('admin/periods', { period, periods: await q('SELECT * FROM periods ORDER BY id DESC'), programmes: all, programme, courses, teachers: (await teachers()).filter((t) => t.active) });
});
router.post('/periods', async (req, res) => {
  const name = text(req.body, 'name', { label: 'Name', max: 60, required: true });
  await tx(async (conn) => {
    await q('UPDATE periods SET is_current = FALSE, registration_open = FALSE', [], conn);
    await q('INSERT INTO periods (name, is_current) VALUES (?, TRUE)', [name], conn);
    await log(req, `Started academic period ${name}`, conn);
  });
  res.done('/admin/periods', `${name} is now the current period.`);
});
router.post('/periods/registration', async (req, res) => {
  const open = req.body.open === '1';
  const period = await currentPeriod();
  if (!period) throw new UserError('Start an academic period first.');
  await q('UPDATE periods SET registration_open = ? WHERE id = ?', [open, period.id]);
  await log(req, `${open ? 'Opened' : 'Closed'} registration for ${period.name}`);
  res.done('/admin/periods', `Registration ${open ? 'opened' : 'closed'}.`);
});
router.post('/periods/offerings', async (req, res) => {
  const period = await currentPeriod();
  if (!period) throw new UserError('Start an academic period first.');
  const programmeId = (await ownProgramme(req, req.body.programme_id)).id;
  await tx(async (conn) => {
    const courses = await q(
      `SELECT c.id, c.code, o.id offering_id, o.teacher_id, o.status, (SELECT COUNT(*) FROM registrations r WHERE r.offering_id = o.id) n
         FROM courses c LEFT JOIN offerings o ON o.course_id = c.id AND o.period_id = ? WHERE c.programme_id = ?`, [period.id, programmeId], conn);
    for (const c of courses) {
      if (!(`teacher_${c.id}` in req.body)) continue;
      const teacher = idOf(req.body[`teacher_${c.id}`]);
      if (teacher === (c.teacher_id || 0)) continue;
      if (c.offering_id && c.status !== 'open') throw new UserError(`Marks for ${c.code} are already submitted.`);
      if (!teacher) {
        if (c.n) throw new UserError(`${c.code} has registrations, so it cannot be removed. Choose another teacher instead.`);
        await q('DELETE FROM offerings WHERE id = ?', [c.offering_id], conn);
      } else {
        await q('INSERT INTO offerings (course_id, period_id, teacher_id) VALUES (?,?,?) ON DUPLICATE KEY UPDATE teacher_id = VALUES(teacher_id)', [c.id, period.id, teacher], conn);
        await notify(teacher, `You were assigned ${c.code} for ${period.name}.`, '/teacher', conn);
      }
    }
    await log(req, `Updated course teachers for ${period.name}`, conn);
  });
  res.done(`/admin/periods?programme=${programmeId}`, 'Course teachers saved.');
});

// ---------- Results ----------
router.get('/results', async (req, res) => {
  const list = await q(
    `SELECT o.*, c.code, c.title, p.name programme, p.scheme, pe.name period, t.name teacher, SUM(r.status = 'approved') students,
            SUM(r.status = 'approved' AND r.letter IN ('F','X')) failed
       FROM offerings o JOIN courses c ON c.id = o.course_id JOIN programmes p ON p.id = c.programme_id JOIN periods pe ON pe.id = o.period_id
       JOIN teachers t ON t.user_id = o.teacher_id LEFT JOIN registrations r ON r.offering_id = o.id
      GROUP BY o.id ORDER BY FIELD(o.status,'submitted','open','published'), pe.id DESC, c.code LIMIT 300`);
  res.render('admin/results', { list });
});
router.get('/results/:id', async (req, res) => {
  const o = await one(
    `SELECT o.*, c.code, c.title, c.ca_max, c.exam_max, p.scheme, pe.name period, t.name teacher FROM offerings o JOIN courses c ON c.id = o.course_id
       JOIN programmes p ON p.id = c.programme_id JOIN periods pe ON pe.id = o.period_id JOIN teachers t ON t.user_id = o.teacher_id WHERE o.id = ?`, [idOf(req.params.id)]);
  if (!o) throw new UserError('Course not found.');
  const rows = await q(`SELECT r.*, s.name, u.login_id FROM registrations r JOIN students s ON s.user_id = r.student_id JOIN users u ON u.id = s.user_id
    WHERE r.offering_id = ? AND r.status = 'approved' ORDER BY u.login_id`, [o.id]);
  res.render('admin/result', { offering: o, rows });
});
router.post('/results/:id', async (req, res) => {
  const action = choice(req.body, 'action', ['publish', 'return'], 'action');
  let reopened = 0;
  await tx(async (conn) => {
    const o = await one('SELECT o.*, c.code, p.scheme FROM offerings o JOIN courses c ON c.id = o.course_id JOIN programmes p ON p.id = c.programme_id WHERE o.id = ? FOR UPDATE', [idOf(req.params.id)], conn);
    if (!o) throw new UserError('Course not found.');
    if (action === 'publish') {
      if (o.status !== 'submitted') throw new UserError('Only submitted marks can be published.');
      await q("UPDATE offerings SET status = 'published' WHERE id = ?", [o.id], conn);
      for (const r of await q("SELECT student_id FROM registrations WHERE offering_id = ? AND status = 'approved'", [o.id], conn)) {
        await notify(r.student_id, `Your result for ${o.code} is published.`, '/student/results', conn);
      }
    } else {
      if (o.status === 'open') throw new UserError('These marks are already with the teacher.');
      await q("UPDATE offerings SET status = 'open' WHERE id = ?", [o.id], conn);
      // An outcome-based result goes back to the office, which returns the sheet that needs correcting.
      if (o.scheme !== 'obe') await notify(o.teacher_id, `Marks for ${o.code} were returned to you for correction.`, `/teacher/courses/${o.id}`, conn);
      reopened = o.scheme === 'obe' ? o.id : 0;
    }
    await log(req, `${action === 'publish' ? 'Published results' : `Returned marks (were ${o.status})`} for ${o.code}`, conn);
  });
  if (reopened) return res.done(`/admin/obe/${reopened}`, 'Result reopened. Return the sheet that needs correcting.');
  res.done('/admin/results', action === 'publish' ? 'Results published.' : 'Marks returned to the teacher.');
});

// ---------- Promotion ----------
router.get('/promotion', async (req, res) => {
  const all = await programmes();
  const programme = all.find((p) => p.id === idOf(req.query.programme)) || all[0];
  const term = Math.min(Math.max(idOf(req.query.term) || 1, 1), programme ? programme.total_terms : 1);
  const found = programme ? await q("SELECT user_id FROM students WHERE programme_id = ? AND current_term = ? AND status = 'active'", [programme.id, term]) : [];
  const list = [];
  for (const { user_id } of found) {
    const s = await getStudent(user_id);
    list.push({ ...s, ...(await promotionStatus(s)) });
  }
  list.sort((a, b) => a.login_id.localeCompare(b.login_id));
  res.render('admin/promotion', { programmes: all, programme, term, list });
});
router.post('/promotion', async (req, res) => {
  const chosen = ids(req.body.student);
  if (!chosen.length) throw new UserError('Choose at least one student.');
  const done = await tx(async (conn) => {
    let count = 0;
    for (const id of chosen) {
      await q('SELECT 1 FROM students WHERE user_id = ? FOR UPDATE', [id], conn);
      const s = await getStudent(id, conn);
      // The term is part of the form, so sending it twice cannot promote anyone twice.
      if (!s || s.status !== 'active' || s.current_term !== idOf(req.body.term)) continue;
      const { action } = await promotionStatus(s, conn);
      if (action === 'promote') {
        await q('UPDATE students SET current_term = current_term + 1 WHERE user_id = ?', [id], conn);
        await notify(id, `You are promoted to ${s.term_label} ${s.current_term + 1}.`, '/student', conn);
      } else if (action === 'graduate') {
        await q("UPDATE students SET status = 'graduated' WHERE user_id = ?", [id], conn);
        await notify(id, `Congratulations! You have completed ${s.programme}.`, '/student/results', conn);
      } else continue;
      await log(req, `${action === 'promote' ? `Promoted ${s.login_id} to ${s.term_label} ${s.current_term + 1}` : `Marked ${s.login_id} as graduated`}`, conn);
      count += 1;
    }
    return count;
  });
  res.done(`/admin/promotion?programme=${idOf(req.body.programme_id)}&term=${idOf(req.body.term)}`, `${done} student(s) updated.`);
});

// ---------- Attendance and examination eligibility ----------
async function attendance(dept, conn) {
  const period = await currentPeriod(conn);
  if (!period) return { period: null, list: [] };
  const list = await q(
    `SELECT s.user_id, s.name, u.login_id, p.name programme, s.current_term, p.term_label, AVG(r.attendance_pct) average,
            COUNT(r.attendance_pct) recorded, COUNT(*) courses
       FROM registrations r JOIN offerings o ON o.id = r.offering_id JOIN students s ON s.user_id = r.student_id
       JOIN users u ON u.id = s.user_id JOIN programmes p ON p.id = s.programme_id
      WHERE o.period_id = ? AND r.status = 'approved' AND ? IN (0, p.department_id) GROUP BY s.user_id ORDER BY u.login_id`, [period.id, dept], conn);
  const title = attendanceFeeTitle(period);
  const charged = new Set((await q('SELECT student_id FROM dues WHERE title = ?', [title], conn)).map((d) => d.student_id));
  return { period, title, list: list.map((s) => ({ ...s, ...attendanceStanding(s.average), charged: charged.has(s.user_id), complete: s.recorded === s.courses })) };
}
router.get('/attendance', async (req, res) => res.render('admin/attendance', { ...(await attendance(deptOf(req))), canCharge: req.user.role === 'admin' || req.user.office === 'accounts' }));
router.post('/attendance', async (req, res) => {
  const chosen = new Set(ids(req.body.student));
  const n = await tx(async (conn) => {
    const { title, list } = await attendance(0, conn);
    const due = list.filter((s) => chosen.has(s.user_id) && s.fee && s.complete && !s.charged);
    if (!due.length) throw new UserError('Choose at least one student who owes a fee.');
    for (const s of due) {
      await q('INSERT INTO dues (student_id, title, amount) VALUES (?,?,?)', [s.user_id, title, s.fee], conn);
      await notify(s.user_id, `A non-collegiate fee of Tk ${s.fee} was added for low attendance.`, '/student/dues', conn);
    }
    await log(req, `Charged non-collegiate fee to ${due.length} student(s)`, conn);
    return due.length;
  });
  res.done('/admin/attendance', `Fee charged to ${n} student(s).`);
});

// ---------- Dues ----------
router.get('/dues', async (req, res) => {
  const search = String(req.query.search || '').trim();
  const list = await q(
    `SELECT d.*, u.login_id, s.name FROM dues d JOIN users u ON u.id = d.student_id JOIN students s ON s.user_id = d.student_id
      WHERE d.paid_at IS NULL AND (? = '' OR u.login_id = ?) ORDER BY u.login_id, d.id LIMIT 300`, [search, search]);
  const total = await one('SELECT COUNT(*) n, COALESCE(SUM(amount),0) amount FROM dues WHERE paid_at IS NULL');
  res.render('admin/dues', { list, total, search, programmes: await programmes() });
});
router.post('/dues', async (req, res) => {
  const b = req.body;
  const title = text(b, 'title', { label: 'Title', max: 120, required: true });
  const amount = number(b, 'amount', { label: 'Amount', min: 1, max: 1e7 });
  const dueDate = date(b, 'due_date', { label: 'Last date' });
  const n = await tx(async (conn) => {
    let who;
    if (b.target === 'one') {
      who = await q('SELECT s.user_id FROM students s JOIN users u ON u.id = s.user_id WHERE u.login_id = ?', [String(b.student || '').trim()], conn);
      if (!who.length) throw new UserError('No student has that ID.');
    } else {
      const term = idOf(b.term);
      who = await q("SELECT user_id FROM students WHERE status = 'active' AND programme_id = ? AND (? = 0 OR current_term = ?)", [idOf(b.programme_id), term, term], conn);
      if (!who.length) throw new UserError('No active students match.');
    }
    const existing = new Set((await q('SELECT student_id FROM dues WHERE title = ?', [title], conn)).map((d) => d.student_id));
    const fresh = who.filter((s) => !existing.has(s.user_id));
    if (!fresh.length) throw new UserError('These students already have a due with this title.');
    for (const s of fresh) {
      await q('INSERT INTO dues (student_id, title, amount, due_date) VALUES (?,?,?,?)', [s.user_id, title, amount, dueDate], conn);
      await notify(s.user_id, `New due: ${title}, Tk ${amount}.`, '/student/dues', conn);
    }
    await log(req, `Added due "${title}" for ${fresh.length} student(s)`, conn);
    return fresh.length;
  });
  res.done('/admin/dues', `Due added for ${n} student(s).`);
});
async function clearDue(req, conn, dueId, receipt) {
  const r = await q('UPDATE dues SET paid_at = NOW(), receipt_no = ? WHERE id = ? AND paid_at IS NULL', [receipt, dueId], conn);
  if (!r.affectedRows) return false;
  const d = await one('SELECT d.*, u.login_id FROM dues d JOIN users u ON u.id = d.student_id WHERE d.id = ?', [dueId], conn);
  await notify(d.student_id, `Payment received: ${d.title}, Tk ${d.amount}.`, '/student/dues', conn);
  await log(req, `Cleared due ${dueId} of ${d.login_id}, receipt ${receipt}`, conn);
  return true;
}
router.post('/dues/clear', async (req, res) => {
  const receipt = text(req.body, 'receipt', { label: 'Receipt number', max: 60, required: true });
  if (!(await tx((conn) => clearDue(req, conn, idOf(req.body.id), receipt)))) throw new UserError('This due is already cleared.');
  res.done('/admin/dues', 'Payment recorded.');
});
// CSV columns: due_no, receipt_no
router.post('/dues/import', async (req, res) => {
  let rows;
  try {
    rows = parse(String(req.body.csv || ''), { columns: (h) => h.map((c) => c.trim().toLowerCase()), trim: true, skip_empty_lines: true, bom: true });
  } catch (err) { throw new UserError(`The CSV could not be read: ${err.message}`.slice(0, 200)); }
  if (!rows.length || !('due_no' in rows[0]) || !('receipt_no' in rows[0])) throw new UserError('The CSV needs the columns due_no and receipt_no.');
  await tx(async (conn) => {
    for (const [i, r] of rows.entries()) {
      if (!r.receipt_no || r.receipt_no.length > 60 || !(await clearDue(req, conn, idOf(r.due_no), r.receipt_no))) {
        throw new UserError(`Row ${i + 2}: due ${r.due_no} is unknown or already cleared, or its receipt number is missing. Nothing was changed.`);
      }
    }
  });
  res.done('/admin/dues', `${rows.length} payment(s) recorded.`);
});

// ---------- Scholarships ----------
router.get('/scholarships', async (req, res) => {
  const applications = await q(
    `SELECT a.*, sc.title, sc.amount, s.name, u.login_id, t.name advisor FROM scholarship_applications a JOIN scholarships sc ON sc.id = a.scholarship_id
       JOIN students s ON s.user_id = a.student_id JOIN users u ON u.id = s.user_id LEFT JOIN teachers t ON t.user_id = s.advisor_id
      WHERE a.status = 'recommended' ORDER BY a.id`);
  for (const a of applications) a.cgpa = (await getRecord(a.student_id)).cgpa;
  const list = await q(
    `SELECT s.*, COUNT(a.id) applied, COALESCE(SUM(a.status = 'approved'),0) approved FROM scholarships s
       LEFT JOIN scholarship_applications a ON a.scholarship_id = s.id GROUP BY s.id ORDER BY s.deadline DESC`);
  res.render('admin/scholarships', { applications, list });
});
router.post('/scholarships', async (req, res) => {
  const b = req.body;
  const title = text(b, 'title', { label: 'Title', max: 120, required: true });
  await q('INSERT INTO scholarships (title, description, amount, deadline) VALUES (?,?,?,?)', [
    title, text(b, 'description', { label: 'Description', max: 500, required: true }), number(b, 'amount', { label: 'Amount', min: 1, max: 1e7 }),
    date(b, 'deadline', { label: 'Deadline', required: true })]);
  await log(req, `Added scholarship ${title}`);
  res.done('/admin/scholarships', 'Scholarship added.');
});
router.post('/scholarships/decide', async (req, res) => {
  const decision = choice(req.body, 'decision', ['approved', 'rejected'], 'decision');
  await tx(async (conn) => {
    const a = await one(`SELECT a.*, sc.title, u.login_id FROM scholarship_applications a JOIN scholarships sc ON sc.id = a.scholarship_id
      JOIN users u ON u.id = a.student_id WHERE a.id = ? AND a.status = 'recommended' FOR UPDATE`, [idOf(req.body.id)], conn);
    if (!a) throw new UserError('This application was already decided.');
    await q('UPDATE scholarship_applications SET status = ? WHERE id = ?', [decision, a.id], conn);
    await notify(a.student_id, `Your application for ${a.title} was ${decision}.`, '/student/scholarships', conn);
    await log(req, `${a.title} ${decision} for ${a.login_id}`, conn);
  });
  res.done('/admin/scholarships', `Application ${decision}.`);
});

// ---------- Notices ----------
router.get('/notices', async (req, res) => res.render('admin/notices', { list: await q('SELECT * FROM notices ORDER BY id DESC LIMIT 100') }));
router.post('/notices', async (req, res) => {
  const title = text(req.body, 'title', { label: 'Title', max: 160, required: true });
  await q('INSERT INTO notices (title, body, audience) VALUES (?,?,?)', [
    title, text(req.body, 'body', { label: 'Notice', max: 5000, required: true }), choice(req.body, 'audience', ['everyone', 'students', 'teachers'], 'audience')]);
  await log(req, `Posted notice "${title}"`);
  res.done('/admin/notices', 'Notice posted.');
});
router.post('/notices/delete', async (req, res) => {
  const n = await one('SELECT * FROM notices WHERE id = ?', [idOf(req.body.id)]);
  if (!n) throw new UserError('Notice not found.');
  await q('DELETE FROM notices WHERE id = ?', [n.id]);
  await log(req, `Deleted notice "${n.title}"`);
  res.done('/admin/notices', 'Notice deleted.');
});

// ---------- Faculties, departments, programmes, halls ----------
router.get('/setup', async (req, res) => res.render('admin/setup', {
  faculties: await q('SELECT * FROM faculties ORDER BY name'), departments: await departments(), programmes: await programmes(), halls: await halls(),
}));
// How a programme works out its results. The method is fixed once marks exist, because it decides how they are entered and rounded.
async function saveRules(req, id) {
  const b = req.body;
  const p = await one('SELECT * FROM programmes WHERE id = ?', [id]);
  if (!p) throw new UserError('Programme not found.');
  const scheme = choice(b, 'scheme', ['ordinary', 'obe'], 'result method');
  if (scheme !== p.scheme) {
    const used = await one(
      `SELECT 1 FROM registrations r JOIN offerings o ON o.id = r.offering_id JOIN courses c ON c.id = o.course_id
        WHERE c.programme_id = ? AND (r.ca_marks IS NOT NULL OR r.exam_marks IS NOT NULL OR r.letter IS NOT NULL OR EXISTS (SELECT 1 FROM obe_items i WHERE i.offering_id = o.id)) LIMIT 1`, [id]);
    if (used) throw new UserError('This programme already has marks or course set-ups, so its result method cannot change. Add a new programme for the new curriculum.');
  }
  const percent = (key, label) => number(b, key, { label, max: 100 });
  await q('UPDATE programmes SET scheme = ?, third_gap = ?, formative_pass = ?, summative_pass = ?, clo_formative = ?, clo_attain = ?, clo_class = ? WHERE id = ?', [
    scheme, number(b, 'third_gap', { label: 'Third examiner difference', min: 0.5, max: 500 }), percent('formative_pass', 'Formative pass mark'), percent('summative_pass', 'Summative pass mark'),
    percent('clo_formative', 'Formative weight in a CLO'), percent('clo_attain', 'CLO attained by a student'), percent('clo_class', 'CLO achieved by the class'), id]);
  await log(req, `Updated result rules of ${p.name}`);
}
router.post('/setup/:kind', async (req, res) => {
  const b = req.body;
  const kind = req.params.kind;
  const id = idOf(b.id);
  if (kind === 'rules') {
    await saveRules(req, id);
    return res.done('/admin/setup', 'Result rules saved.');
  }
  const name = text(b, 'name', { label: 'Name', max: kind === 'hall' || kind === 'faculty' ? 120 : 150, required: true });
  if (kind === 'faculty' || kind === 'hall') {
    const table = kind === 'faculty' ? 'faculties' : 'halls';
    if (id) await q(`UPDATE ${table} SET name = ? WHERE id = ?`, [name, id]);
    else await q(`INSERT INTO ${table} (name) VALUES (?)`, [name]);
  } else if (kind === 'department') {
    const faculty = idOf(b.faculty_id);
    if (id) await q('UPDATE departments SET name = ?, faculty_id = ? WHERE id = ?', [name, faculty, id]);
    else await q('INSERT INTO departments (name, faculty_id) VALUES (?,?)', [name, faculty]);
  } else if (kind === 'programme') {
    const rules = [number(b, 'promotion_gpa', { label: 'Promotion GPA', max: 4 }), number(b, 'degree_cgpa', { label: 'Degree CGPA', max: 4 })];
    if (id) await q('UPDATE programmes SET name = ?, promotion_gpa = ?, degree_cgpa = ? WHERE id = ?', [name, ...rules, id]);
    else {
      await q('INSERT INTO programmes (name, promotion_gpa, degree_cgpa, department_id, term_label, total_terms) VALUES (?,?,?,?,?,?)', [
        name, ...rules, idOf(b.department_id), choice(b, 'term_label', ['Year', 'Semester'], 'system'),
        number(b, 'total_terms', { label: 'Length', min: 1, max: 12, integer: true })]);
    }
  } else throw new UserError('Unknown setting.');
  await log(req, `${id ? 'Updated' : 'Added'} ${kind} ${name}`);
  res.done('/admin/setup', 'Saved.');
});

router.use(require('./admin-obe'));
router.use(require('./admin-offices'));
router.use(require('./admin-schedule'));
router.use(require('./admin-services'));

module.exports = router;
