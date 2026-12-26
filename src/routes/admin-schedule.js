// Class routine, examination schedule and admit cards for the current period.
const express = require('express');
const { q, one, tx, notify, audit } = require('../db');
const { WEEK, getSlots, currentPeriod } = require('../records');
const { UserError, text, choice } = require('../input');

const router = express.Router();
const idOf = (value) => Number(value) || 0;
// A department office plans only its own programmes.
const deptOf = (req) => req.user.department_id || 0;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

async function pick(req) {
  const programmes = await q('SELECT * FROM programmes WHERE ? IN (0, department_id) ORDER BY name', [deptOf(req)]);
  const programme = programmes.find((p) => p.id === idOf(req.query.programme)) || programmes[0];
  const term = Math.min(Math.max(Math.floor(idOf(req.query.term)) || 1, 1), programme ? programme.total_terms : 1);
  const period = await currentPeriod();
  const offerings = period && programme ? await q(
    `SELECT o.*, c.code, c.title, t.name teacher FROM offerings o JOIN courses c ON c.id = o.course_id JOIN teachers t ON t.user_id = o.teacher_id
      WHERE o.period_id = ? AND c.programme_id = ? AND c.term = ? ORDER BY c.code`, [period.id, programme.id, term]) : [];
  return { programmes, programme, term, period, offerings };
}
const pageOf = (path, body) => `/admin/${path}?programme=${idOf(body.programme_id)}&term=${idOf(body.term)}`;

router.get('/routine', async (req, res) => {
  const data = await pick(req);
  const slots = data.programme ? await getSlots('c.programme_id = ? AND c.term = ?', [data.programme.id, data.term]) : [];
  res.render('admin/routine', { ...data, week: WEEK, slots });
});
router.post('/routine', async (req, res) => {
  const b = req.body;
  const day = choice(b, 'day', WEEK, 'day');
  const starts = text(b, 'starts', { label: 'Start time', required: true, pattern: TIME });
  const ends = text(b, 'ends', { label: 'End time', required: true, pattern: TIME });
  const room = text(b, 'room', { label: 'Room', max: 60, required: true });
  if (ends <= starts) throw new UserError('The class must end after it starts.');
  await tx(async (conn) => {
    // Locking the period makes two people adding classes at once take turns, so clashes are not missed.
    const period = await one('SELECT id FROM periods WHERE is_current FOR UPDATE', [], conn);
    const o = period && await one(
      `SELECT o.*, c.code, c.programme_id, c.term FROM offerings o JOIN courses c ON c.id = o.course_id JOIN programmes p ON p.id = c.programme_id
        WHERE o.id = ? AND o.period_id = ? AND ? IN (0, p.department_id)`, [idOf(b.offering_id), period.id, deptOf(req)], conn);
    if (!o) throw new UserError('Choose a course offered in the current period.');
    const [clash] = await getSlots(
      `rs.day = ? AND rs.starts < ? AND rs.ends > ? AND (rs.room = ? OR o.teacher_id = ? OR (c.programme_id = ? AND c.term = ?))`,
      [day, ends, starts, room, o.teacher_id, o.programme_id, o.term], conn);
    if (clash) {
      throw new UserError(`This clashes with ${clash.code} (${clash.teacher}, ${clash.room}) on ${day}, ${clash.starts.slice(0, 5)} to ${clash.ends.slice(0, 5)}.`);
    }
    await q('INSERT INTO routine_slots (offering_id, day, starts, ends, room) VALUES (?,?,?,?,?)', [o.id, day, starts, ends, room], conn);
    await audit(req.user.id, `Added ${o.code} to the routine: ${day} ${starts}`, conn);
  });
  res.done(pageOf('routine', b), 'Class added.');
});
router.post('/routine/delete', async (req, res) => {
  const s = await one('SELECT rs.*, c.code FROM routine_slots rs JOIN offerings o ON o.id = rs.offering_id JOIN courses c ON c.id = o.course_id JOIN programmes p ON p.id = c.programme_id WHERE rs.id = ? AND ? IN (0, p.department_id)', [idOf(req.body.id), deptOf(req)]);
  if (!s) throw new UserError('This class is already removed.');
  await q('DELETE FROM routine_slots WHERE id = ?', [s.id]);
  await audit(req.user.id, `Removed ${s.code} from the routine: ${s.day} ${s.starts.slice(0, 5)}`);
  res.done(pageOf('routine', req.body), 'Class removed.');
});

router.get('/exams', async (req, res) => res.render('admin/exams', await pick(req)));
router.post('/exams', async (req, res) => {
  const b = req.body;
  await tx(async (conn) => {
    const rows = await q(
      `SELECT o.id, c.code FROM offerings o JOIN courses c ON c.id = o.course_id JOIN periods p ON p.id = o.period_id AND p.is_current
        WHERE c.programme_id = ? AND c.term = ?`, [idOf(b.programme_id), idOf(b.term)], conn);
    const used = new Map();
    for (const o of rows) {
      const at = text(b, `at_${o.id}`, { label: `Date of ${o.code}`, pattern: /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/ });
      if (at && used.has(at)) throw new UserError(`${o.code} and ${used.get(at)} cannot be examined at the same time.`);
      if (at) used.set(at, o.code);
      await q('UPDATE offerings SET exam_at = ?, exam_room = ? WHERE id = ?',
        [at && at.replace('T', ' '), text(b, `room_${o.id}`, { label: `Room for ${o.code}`, max: 60 }), o.id], conn);
    }
    await audit(req.user.id, 'Updated the examination schedule', conn);
  });
  res.done(pageOf('exams', b), 'Examination schedule saved.');
});
router.post('/exams/admit-cards', async (req, res) => {
  const release = req.body.release === '1';
  await tx(async (conn) => {
    const period = await one('SELECT * FROM periods WHERE is_current FOR UPDATE', [], conn);
    if (!period) throw new UserError('Start an academic period first.');
    if (Boolean(period.admit_cards_released) === release) return;
    await q('UPDATE periods SET admit_cards_released = ? WHERE id = ?', [release, period.id], conn);
    if (release) {
      const students = await q(`SELECT DISTINCT r.student_id FROM registrations r JOIN offerings o ON o.id = r.offering_id WHERE o.period_id = ? AND r.status = 'approved'`, [period.id], conn);
      for (const s of students) await notify(s.student_id, `Admit cards for ${period.name} are released.`, '/student/admit-card', conn);
    }
    await audit(req.user.id, `${release ? 'Released' : 'Withdrew'} admit cards for ${period.name}`, conn);
  });
  res.done('/admin/exams', `Admit cards ${release ? 'released' : 'withdrawn'}.`);
});

module.exports = router;
