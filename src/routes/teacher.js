const express = require('express');
const { q, one, tx, notify, notifyOffice, audit } = require('../db');
const { WEEK, getSlots, getStudent, getRecord, currentPeriod } = require('../records');
const { gradeMarks } = require('../grading');
const { UserError, text, number, choice, ids } = require('../input');

const router = express.Router();
router.use(async (req, res, next) => {
  req.teacher = res.locals.teacher = await one(
    'SELECT t.*, d.name department FROM teachers t JOIN departments d ON d.id = t.department_id WHERE t.user_id = ?', [req.user.id]);
  next();
});

router.use(require('./teacher-obe'));

router.get('/', async (req, res) => {
  const period = await currentPeriod();
  const courses = await q(
    `SELECT o.id, o.status, c.code, c.title, c.term, p.name programme, p.term_label, pe.name period, pe.is_current,
            SUM(r.status = 'approved') students
       FROM offerings o JOIN courses c ON c.id = o.course_id JOIN programmes p ON p.id = c.programme_id
       JOIN periods pe ON pe.id = o.period_id LEFT JOIN registrations r ON r.offering_id = o.id
      WHERE o.teacher_id = ? GROUP BY o.id ORDER BY pe.is_current DESC, pe.id DESC, c.code`, [req.user.id]);
  const scripts = await q(
    `SELECT o.id, x.n, c.code, c.title, pe.name period, sh.sheet IS NOT NULL submitted, (SELECT COUNT(*) FROM obe_scripts s WHERE s.offering_id = o.id) scripts
       FROM offerings o JOIN (SELECT 1 n UNION SELECT 2 UNION SELECT 3) x ON ELT(x.n, o.examiner1_id, o.examiner2_id, o.examiner3_id) = ?
       JOIN courses c ON c.id = o.course_id JOIN programmes p ON p.id = c.programme_id JOIN periods pe ON pe.id = o.period_id
       LEFT JOIN obe_sheets sh ON sh.offering_id = o.id AND sh.sheet = x.n
      WHERE p.scheme = 'obe' AND o.obe_kind = 'theory' ORDER BY pe.id DESC, c.code`, [req.user.id]);
  const waiting = await one(
    `SELECT (SELECT COUNT(*) FROM registrations r JOIN students s ON s.user_id = r.student_id WHERE s.advisor_id = ? AND r.status = 'pending')
          + (SELECT COUNT(*) FROM scholarship_applications a JOIN students s ON s.user_id = a.student_id WHERE s.advisor_id = ? AND a.status = 'pending') n`,
    [req.user.id, req.user.id]);
  const notices = await q("SELECT * FROM notices WHERE audience IN ('everyone','teachers') ORDER BY id DESC LIMIT 5");
  res.render('teacher/home', { period, courses, scripts, waiting: waiting.n, notices });
});

router.post('/profile', async (req, res) => {
  await q('UPDATE teachers SET phone=?, email=?, address=? WHERE user_id=?', [
    text(req.body, 'phone', { label: 'Phone', max: 20, pattern: /^[+\d][\d -]{5,}$/ }),
    text(req.body, 'email', { label: 'Email', max: 120, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ }),
    text(req.body, 'address', { label: 'Address' }), req.user.id]);
  res.done('/teacher/profile', 'Profile saved.');
});
router.get('/profile', (req, res) => res.render('teacher/profile'));

const getOffering = (req, conn) => one(
  `SELECT o.*, c.code, c.title, c.credit, c.ca_max, c.exam_max, c.term, p.name programme, p.term_label, pe.name period, pe.registration_open
     FROM offerings o JOIN courses c ON c.id = o.course_id JOIN programmes p ON p.id = c.programme_id JOIN periods pe ON pe.id = o.period_id
    WHERE o.id = ? AND o.teacher_id = ? ${conn ? 'FOR UPDATE' : ''}`, [Number(req.params.id) || 0, req.user.id], conn);
const getSheet = (id, conn) => q(
  `SELECT r.*, s.name, u.login_id FROM registrations r JOIN students s ON s.user_id = r.student_id JOIN users u ON u.id = s.user_id
    WHERE r.offering_id = ? AND r.status = 'approved' ORDER BY u.login_id`, [id], conn);

router.get('/courses/:id', async (req, res) => {
  const offering = await getOffering(req);
  if (!offering) throw new UserError('This course is not assigned to you.');
  const materials = await q('SELECT * FROM course_materials WHERE offering_id = ? ORDER BY id DESC', [offering.id]);
  res.render('teacher/marks', { offering, rows: await getSheet(offering.id), materials });
});
// The same columns can be filled in a spreadsheet and loaded back on the marks page.
router.get('/courses/:id/marks.csv', async (req, res) => {
  const offering = await getOffering(req);
  if (!offering) throw new UserError('This course is not assigned to you.');
  const lines = (await getSheet(offering.id)).map((r) =>
    [r.login_id, r.attendance_pct, r.ca_marks, r.exam_marks, r.absent ? 1 : ''].map((v) => v ?? '').join(','));
  res.attachment(`marks-${offering.code.replace(/\W+/g, '-')}.csv`);
  res.send(`${['student_id,attendance,class_marks,exam_marks,absent', ...lines].join('\r\n')}\r\n`);
});
router.post('/courses/:id/materials', async (req, res) => {
  const o = await getOffering(req);
  if (!o) throw new UserError('This course is not assigned to you.');
  const url = text(req.body, 'url', { label: 'Link', max: 500, required: true, pattern: /^https?:\/\/\S+$/i });
  const title = text(req.body, 'title', { label: 'Title', max: 160, required: true });
  await tx(async (conn) => {
    await q('INSERT INTO course_materials (offering_id, title, url) VALUES (?,?,?)', [o.id, title, url], conn);
    for (const r of await getSheet(o.id, conn)) await notify(r.student_id, `New material in ${o.code}: ${title}`, `/student/courses/${o.id}`, conn);
  });
  res.done(`/teacher/courses/${o.id}`, 'Material added.');
});
router.post('/courses/:id/materials/delete', async (req, res) => {
  const o = await getOffering(req);
  if (!o) throw new UserError('This course is not assigned to you.');
  await q('DELETE FROM course_materials WHERE id = ? AND offering_id = ?', [Number(req.body.id) || 0, o.id]);
  res.done(`/teacher/courses/${o.id}`, 'Material removed.');
});
router.get('/routine', async (req, res) => res.render('teacher/routine', { week: WEEK, slots: await getSlots('o.teacher_id = ?', [req.user.id]) }));
router.post('/courses/:id', async (req, res) => {
  const submit = req.body.action === 'submit';
  await tx(async (conn) => {
    const o = await getOffering(req, conn);
    if (!o) throw new UserError('This course is not assigned to you.');
    if (o.status !== 'open') throw new UserError('These marks are already submitted.');
    if (submit && o.registration_open) throw new UserError('Marks can be submitted after course registration closes. Save a draft for now.');
    const rows = await getSheet(o.id, conn);
    if (submit && !rows.length) throw new UserError('No students are registered in this course.');
    for (const r of rows) {
      const b = {};
      for (const k of ['attendance', 'ca', 'exam', 'absent']) b[k] = req.body[`${k}_${r.id}`];
      const at = (what) => `${what} for ${r.login_id}`;
      const attendance = number(b, 'attendance', { label: at('Attendance'), max: 100, required: submit });
      const absent = b.absent === '1';
      const ca = number(b, 'ca', { label: at('Class marks'), max: o.ca_max, required: submit && !absent && o.ca_max > 0 });
      const exam = absent ? null : number(b, 'exam', { label: at('Exam marks'), max: o.exam_max, required: submit && o.exam_max > 0 });
      const grade = absent || (ca !== null || !o.ca_max) && (exam !== null || !o.exam_max)
        ? gradeMarks({ ca: ca || 0, exam: exam || 0, caMax: o.ca_max, examMax: o.exam_max, absent }) : { letter: null, point: null };
      await q('UPDATE registrations SET attendance_pct=?, ca_marks=?, exam_marks=?, absent=?, letter=?, point=? WHERE id=?',
        [attendance, ca, exam, absent, grade.letter, grade.point, r.id], conn);
    }
    if (submit) {
      await q("UPDATE offerings SET status = 'submitted' WHERE id = ?", [o.id], conn);
      await audit(req.user.id, `Submitted marks for ${o.code} (${o.period})`, conn);
      await notifyOffice('exam', null, `${req.teacher.name} submitted marks for ${o.code}.`, '/admin/results', conn);
      for (const a of await q("SELECT id FROM users WHERE role = 'admin' AND active", [], conn)) {
        await notify(a.id, `${req.teacher.name} submitted marks for ${o.code}.`, '/admin/results', conn);
      }
    }
  });
  res.done(`/teacher/courses/${req.params.id}`, submit ? 'Marks submitted for publication.' : 'Draft saved.');
});

router.get('/advisees', async (req, res) => {
  const list = await q(
    `SELECT s.*, u.login_id, p.name programme, p.term_label,
            (SELECT COALESCE(SUM(amount),0) FROM dues d WHERE d.student_id = s.user_id AND d.paid_at IS NULL) unpaid
       FROM students s JOIN users u ON u.id = s.user_id JOIN programmes p ON p.id = s.programme_id
      WHERE s.advisor_id = ? ORDER BY s.status, u.login_id`, [req.user.id]);
  res.render('teacher/advisees', { list });
});
router.get('/advisees/:id', async (req, res) => {
  const student = await getStudent(Number(req.params.id) || 0);
  if (!student || student.advisor_id !== req.user.id) throw new UserError('This student is not one of your advisees.');
  res.render('student/results', { student, record: await getRecord(student.user_id) });
});

router.get('/approvals', async (req, res) => {
  const regs = await q(
    `SELECT r.id, r.kind, r.student_id, s.name, u.login_id, s.current_term, p.term_label, c.code, c.title, c.credit, c.term, o.status offering_status,
            (SELECT COALESCE(SUM(amount),0) FROM dues d WHERE d.student_id = s.user_id AND d.paid_at IS NULL) unpaid
       FROM registrations r JOIN students s ON s.user_id = r.student_id JOIN users u ON u.id = s.user_id
       JOIN programmes p ON p.id = s.programme_id JOIN offerings o ON o.id = r.offering_id JOIN courses c ON c.id = o.course_id
      WHERE s.advisor_id = ? AND r.status = 'pending' ORDER BY u.login_id, c.code`, [req.user.id]);
  const students = new Map();
  for (const r of regs) {
    if (!students.has(r.student_id)) students.set(r.student_id, { ...r, courses: [] });
    students.get(r.student_id).courses.push(r);
  }
  const applications = await q(
    `SELECT a.*, s.name, u.login_id, sc.title FROM scholarship_applications a JOIN students s ON s.user_id = a.student_id
       JOIN users u ON u.id = s.user_id JOIN scholarships sc ON sc.id = a.scholarship_id
      WHERE s.advisor_id = ? AND a.status = 'pending' ORDER BY a.id`, [req.user.id]);
  for (const a of applications) a.cgpa = (await getRecord(a.student_id)).cgpa;
  res.render('teacher/approvals', { students: [...students.values()], applications });
});
router.post('/approvals/courses', async (req, res) => {
  const decision = choice(req.body, 'decision', ['approved', 'rejected'], 'decision');
  const chosen = ids(req.body.registration);
  if (!chosen.length) throw new UserError('Choose at least one course.');
  await tx(async (conn) => {
    const rows = await q(
      `SELECT r.id, r.student_id, c.code, o.status FROM registrations r JOIN students s ON s.user_id = r.student_id
         JOIN offerings o ON o.id = r.offering_id JOIN courses c ON c.id = o.course_id
        WHERE r.id IN (?) AND s.advisor_id = ? AND r.status = 'pending' FOR UPDATE`, [chosen, req.user.id], conn);
    if (!rows.length) throw new UserError('These registrations were already decided.');
    const late = decision === 'approved' && rows.find((r) => r.status !== 'open');
    if (late) throw new UserError(`Marks for ${late.code} are already submitted, so it cannot be approved now.`);
    await q('UPDATE registrations SET status = ? WHERE id IN (?)', [decision, rows.map((r) => r.id)], conn);
    for (const sid of new Set(rows.map((r) => r.student_id))) {
      const codes = rows.filter((r) => r.student_id === sid).map((r) => r.code).join(', ');
      await notify(sid, `Your advisor ${decision} your registration: ${codes}.`, '/student/courses', conn);
    }
  });
  res.done('/teacher/approvals', `Registration ${decision}.`);
});
router.post('/approvals/scholarship', async (req, res) => {
  const decision = choice(req.body, 'decision', ['recommended', 'rejected'], 'decision');
  await tx(async (conn) => {
    const a = await one(
      `SELECT a.id, a.student_id, sc.title FROM scholarship_applications a JOIN students s ON s.user_id = a.student_id
         JOIN scholarships sc ON sc.id = a.scholarship_id WHERE a.id = ? AND s.advisor_id = ? AND a.status = 'pending' FOR UPDATE`,
      [Number(req.body.id) || 0, req.user.id], conn);
    if (!a) throw new UserError('This application was already decided.');
    await q('UPDATE scholarship_applications SET status = ? WHERE id = ?', [decision, a.id], conn);
    await notify(a.student_id, `Your advisor ${decision} your application for ${a.title}.`, '/student/scholarships', conn);
  });
  res.done('/teacher/approvals', `Application ${decision}.`);
});

module.exports = router;
