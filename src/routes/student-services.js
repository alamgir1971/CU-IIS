// Routine, admit card, registration slip, course materials, hall seat and document requests.
const express = require('express');
const { q, one, tx, notifyOffice } = require('../db');
const { WEEK, getSlots, getAdmitCard } = require('../records');
const { UserError, text, number, choice } = require('../input');

const router = express.Router();
const KINDS = ['Transcript', 'Mark sheet', 'Testimonial', 'Degree certificate'];

router.get('/routine', async (req, res) => {
  const slots = await getSlots(
    "EXISTS (SELECT 1 FROM registrations r WHERE r.offering_id = o.id AND r.student_id = ? AND r.status = 'approved')", [req.user.id]);
  res.render('student/routine', { week: WEEK, slots, card: await getAdmitCard(req.student) });
});
router.get('/admit-card', async (req, res) => res.render('student/admit-card', await getAdmitCard(req.student)));
router.get('/slip', async (req, res) => {
  const { period, courses } = await getAdmitCard(req.student);
  res.render('student/slip', { period, courses });
});
router.get('/courses/:id', async (req, res) => {
  const course = await one(
    `SELECT o.id, c.code, c.title, c.credit, t.name teacher, t.email, pe.name period FROM registrations r JOIN offerings o ON o.id = r.offering_id
       JOIN courses c ON c.id = o.course_id JOIN teachers t ON t.user_id = o.teacher_id JOIN periods pe ON pe.id = o.period_id
      WHERE o.id = ? AND r.student_id = ? AND r.status = 'approved'`, [Number(req.params.id) || 0, req.user.id]);
  if (!course) throw new UserError('You are not registered in this course.');
  res.render('student/course', { course, materials: await q('SELECT * FROM course_materials WHERE offering_id = ? ORDER BY id DESC', [course.id]) });
});

router.get('/hall', async (req, res) => {
  const applications = await q('SELECT a.*, h.name hall FROM seat_applications a JOIN halls h ON h.id = a.hall_id WHERE a.student_id = ? ORDER BY a.id DESC', [req.user.id]);
  res.render('student/hall', { applications });
});
router.post('/hall', async (req, res) => {
  const income = number(req.body, 'family_income', { label: 'Monthly family income', max: 1e8 });
  const reason = text(req.body, 'reason', { label: 'Reason', max: 1000, required: true });
  await tx(async (conn) => {
    const s = await one('SELECT * FROM students WHERE user_id = ? FOR UPDATE', [req.user.id], conn);
    if (s.status !== 'active') throw new UserError('Your studentship is not active.');
    if (!s.hall_id) throw new UserError('You are not attached to a hall yet. Contact the administration.');
    if (s.residency === 'resident') throw new UserError('You already have a hall seat.');
    if (await one("SELECT id FROM seat_applications WHERE student_id = ? AND status = 'pending'", [s.user_id], conn)) throw new UserError('You already have an application waiting.');
    await q('INSERT INTO seat_applications (student_id, hall_id, family_income, reason) VALUES (?,?,?,?)', [s.user_id, s.hall_id, income, reason], conn);
    await notifyOffice('hall', s.hall_id, `${s.name} (${req.user.login_id}) applied for a hall seat.`, '/admin/halls', conn);
  });
  res.done('/student/hall', 'Application sent.');
});

router.get('/documents', async (req, res) => {
  const list = await q('SELECT * FROM document_requests WHERE student_id = ? ORDER BY id DESC', [req.user.id]);
  const { unpaid } = await one('SELECT COALESCE(SUM(amount),0) unpaid FROM dues WHERE student_id = ? AND paid_at IS NULL', [req.user.id]);
  res.render('student/documents', { list, unpaid, kinds: KINDS });
});
router.post('/documents', async (req, res) => {
  const kind = choice(req.body, 'kind', KINDS, 'document');
  const purpose = text(req.body, 'purpose', { label: 'Purpose', max: 300, required: true });
  await tx(async (conn) => {
    const s = await one('SELECT * FROM students WHERE user_id = ? FOR UPDATE', [req.user.id], conn);
    if (kind === 'Degree certificate' && s.status !== 'graduated') throw new UserError('A degree certificate is available after you graduate.');
    if (await one("SELECT id FROM document_requests WHERE student_id = ? AND kind = ? AND status = 'pending'", [s.user_id, kind], conn)) throw new UserError(`You already asked for a ${kind.toLowerCase()}.`);
    await q('INSERT INTO document_requests (student_id, kind, purpose) VALUES (?,?,?)', [s.user_id, kind, purpose], conn);
    await notifyOffice('exam', null, `${s.name} (${req.user.login_id}) asked for a ${kind.toLowerCase()}.`, '/admin/documents', conn);
  });
  res.done('/student/documents', 'Request sent.');
});

module.exports = router;
