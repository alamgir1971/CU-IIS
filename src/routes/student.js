const express = require('express');
const { q, one, tx, notify } = require('../db');
const { getStudent, getRecord, currentPeriod } = require('../records');
const { canImprove, mustRetake, attendanceStanding } = require('../grading');
const { UserError, text, date, ids } = require('../input');
const { studentClos } = require('../obe-records');

const router = express.Router();
router.use(async (req, res, next) => {
  req.student = res.locals.student = await getStudent(req.user.id);
  next();
});

router.get('/', async (req, res) => {
  const record = await getRecord(req.user.id);
  const dues = await one('SELECT COALESCE(SUM(amount),0) total, COUNT(*) n FROM dues WHERE student_id = ? AND paid_at IS NULL', [req.user.id]);
  const notices = await q("SELECT * FROM notices WHERE audience IN ('everyone','students') ORDER BY id DESC LIMIT 5");
  res.render('student/home', { record, dues, notices, period: await currentPeriod() });
});

router.get('/profile', async (req, res) => res.render('student/profile'));
router.post('/profile', async (req, res) => {
  const b = req.body;
  await q(`UPDATE students SET father_name=?, mother_name=?, date_of_birth=?, blood_group=?, phone=?, guardian_phone=?, email=?, address=? WHERE user_id=?`, [
    text(b, 'father_name', { label: "Father's name", max: 120 }), text(b, 'mother_name', { label: "Mother's name", max: 120 }),
    date(b, 'date_of_birth', { label: 'Date of birth' }), text(b, 'blood_group', { label: 'Blood group', pattern: /^(A|B|AB|O)[+-]$/ }),
    text(b, 'phone', { label: 'Phone', max: 20, pattern: /^[+\d][\d -]{5,}$/ }),
    text(b, 'guardian_phone', { label: "Guardian's phone", max: 20, pattern: /^[+\d][\d -]{5,}$/ }),
    text(b, 'email', { label: 'Email', max: 120, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ }), text(b, 'address', { label: 'Address' }),
    req.user.id]);
  res.done('/student/profile', 'Profile saved.');
});

// Courses this student may register for now: this term's courses, plus earlier ones to retake or improve.
async function registrable(student, period, conn) {
  const record = await getRecord(student.user_id, conn);
  const best = new Map(record.courses.map((c) => [c.course_id, c]));
  const offered = await q(
    `SELECT o.id offering_id, c.id course_id, c.code, c.title, c.credit, c.term, c.compulsory, t.name teacher
       FROM offerings o JOIN courses c ON c.id = o.course_id JOIN teachers t ON t.user_id = o.teacher_id
      WHERE o.period_id = ? AND o.status = 'open' AND c.programme_id = ? AND c.term <= ?
        AND NOT EXISTS (SELECT 1 FROM registrations r WHERE r.offering_id = o.id AND r.student_id = ? AND r.status <> 'rejected')
      ORDER BY c.term DESC, c.code`, [period.id, student.programme_id, student.current_term, student.user_id], conn);
  return offered.flatMap((o) => {
    const previous = best.get(o.course_id);
    if (!previous) return [{ ...o, kind: 'regular' }];
    if (mustRetake(previous.letter)) return [{ ...o, kind: 'retake', previous: previous.letter }];
    // A passed course can be improved once.
    if (canImprove(previous.letter) && previous.attempts === 1) return [{ ...o, kind: 'improvement', previous: previous.letter }];
    return [];
  });
}

router.get('/courses', async (req, res) => {
  const period = await currentPeriod();
  const open = Boolean(period?.registration_open) && req.student.status === 'active';
  const mine = period ? await q(
    `SELECT r.*, c.code, c.title, c.credit, t.name teacher, o.status offering_status,
            (SELECT COUNT(*) FROM course_materials m WHERE m.offering_id = o.id) materials
       FROM registrations r JOIN offerings o ON o.id = r.offering_id JOIN courses c ON c.id = o.course_id
       JOIN teachers t ON t.user_id = o.teacher_id
      WHERE r.student_id = ? AND o.period_id = ? ORDER BY c.code`, [req.user.id, period.id]) : [];
  const recorded = mine.filter((r) => r.status === 'approved' && r.attendance_pct !== null);
  const average = recorded.length ? recorded.reduce((s, r) => s + r.attendance_pct, 0) / recorded.length : null;
  res.render('student/courses', {
    period, open, mine, available: open ? await registrable(req.student, period) : [], average, standing: attendanceStanding(average),
  });
});
router.post('/courses', async (req, res) => {
  const chosen = ids(req.body.offering);
  if (!chosen.length) throw new UserError('Choose at least one course.');
  await tx(async (conn) => {
    const period = await one('SELECT * FROM periods WHERE is_current FOR UPDATE', [], conn);
    if (!period?.registration_open) throw new UserError('Course registration is closed.');
    if (req.student.status !== 'active') throw new UserError('Your studentship is not active.');
    if (!req.student.advisor_id) throw new UserError('You have no advisor yet. Contact your department office.');
    const allowed = new Map((await registrable(req.student, period, conn)).map((c) => [c.offering_id, c]));
    for (const id of chosen) {
      const course = allowed.get(id);
      if (!course) throw new UserError('One of the chosen courses is no longer available. Reload the page and try again.');
      await q(`INSERT INTO registrations (student_id, offering_id, kind) VALUES (?,?,?)
               ON DUPLICATE KEY UPDATE kind = VALUES(kind), status = 'pending'`, [req.user.id, id, course.kind], conn);
    }
    await notify(req.student.advisor_id, `${req.student.name} (${req.student.login_id}) registered for ${chosen.length} course(s).`, '/teacher/approvals', conn);
  });
  res.done('/student/courses', 'Registration sent to your advisor.');
});
router.post('/courses/withdraw', async (req, res) => {
  const r = await q(
    `DELETE r FROM registrations r JOIN offerings o ON o.id = r.offering_id JOIN periods p ON p.id = o.period_id
      WHERE r.id = ? AND r.student_id = ? AND r.status = 'pending' AND p.registration_open`, [Number(req.body.id) || 0, req.user.id]);
  if (!r.affectedRows) throw new UserError('Only a pending registration can be withdrawn while registration is open.');
  res.done('/student/courses', 'Registration withdrawn.');
});

router.get('/results', async (req, res) => res.render('student/results', { record: await getRecord(req.user.id), clos: await studentClos(req.user.id) }));

router.get('/dues', async (req, res) => {
  const dues = await q('SELECT * FROM dues WHERE student_id = ? ORDER BY paid_at IS NOT NULL, due_date, id', [req.user.id]);
  res.render('student/dues', { dues });
});

router.get('/scholarships', async (req, res) => {
  const list = await q(
    `SELECT s.*, a.status, a.created_at applied_at, s.deadline >= CURDATE() open FROM scholarships s
       LEFT JOIN scholarship_applications a ON a.scholarship_id = s.id AND a.student_id = ? ORDER BY s.deadline DESC`, [req.user.id]);
  res.render('student/scholarships', { list });
});
router.post('/scholarships', async (req, res) => {
  const statement = text(req.body, 'statement', { label: 'Statement', max: 1500, required: true });
  if (req.student.status !== 'active') throw new UserError('Your studentship is not active.');
  if (!req.student.advisor_id) throw new UserError('You have no advisor yet. Contact your department office.');
  const s = await one('SELECT * FROM scholarships WHERE id = ? AND deadline >= CURDATE()', [Number(req.body.scholarship_id) || 0]);
  if (!s) throw new UserError('This scholarship is closed.');
  await tx(async (conn) => {
    await q('INSERT INTO scholarship_applications (scholarship_id, student_id, statement) VALUES (?,?,?)', [s.id, req.user.id, statement], conn);
    await notify(req.student.advisor_id, `${req.student.name} (${req.student.login_id}) applied for ${s.title}.`, '/teacher/approvals', conn);
  });
  res.done('/student/scholarships', 'Application sent to your advisor.');
});

router.use(require('./student-services'));

module.exports = router;
