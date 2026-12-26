// Hall seats, and requests for transcripts and certificates.
const express = require('express');
const { q, one, tx, notify, audit } = require('../db');
const { getRecord } = require('../records');
const { UserError, text, number, choice } = require('../input');

const router = express.Router();
const idOf = (value) => Number(value) || 0;
// A hall office handles only its own hall. 0 means no such limit.
const hallOf = (req) => req.user.hall_id || 0;
const RESIDENTS = "(SELECT COUNT(*) FROM students s WHERE s.hall_id = h.id AND s.residency = 'resident' AND s.status = 'active')";

router.get('/halls', async (req, res) => {
  const halls = await q(`SELECT h.*, ${RESIDENTS} residents, (SELECT COUNT(*) FROM seat_applications a WHERE a.hall_id = h.id AND a.status = 'pending') waiting FROM halls h WHERE ? IN (0, h.id) ORDER BY h.name`, [hallOf(req)]);
  const hall = halls.find((h) => h.id === idOf(req.query.hall)) || halls.find((h) => h.waiting) || halls[0];
  const applications = await q(
    `SELECT a.*, s.name, u.login_id, s.current_term, p.term_label, p.name programme FROM seat_applications a JOIN students s ON s.user_id = a.student_id
       JOIN users u ON u.id = s.user_id JOIN programmes p ON p.id = s.programme_id WHERE a.hall_id = ? AND a.status = 'pending' ORDER BY a.id`, [hall?.id || 0]);
  for (const a of applications) a.cgpa = (await getRecord(a.student_id)).cgpa;
  const residents = await q(
    `SELECT s.user_id, s.name, s.room, u.login_id FROM students s JOIN users u ON u.id = s.user_id
      WHERE s.hall_id = ? AND s.residency = 'resident' AND s.status = 'active' ORDER BY s.room, u.login_id`, [hall?.id || 0]);
  res.render('admin/halls', { halls, hall, applications, residents });
});
router.post('/halls/seats', async (req, res) => {
  const seats = number(req.body, 'seats', { label: 'Seats', max: 5000, integer: true });
  const h = await one(`SELECT h.*, ${RESIDENTS} residents FROM halls h WHERE h.id = ? AND ? IN (0, h.id)`, [idOf(req.body.hall_id), hallOf(req)]);
  if (!h) throw new UserError('Hall not found.');
  if (seats < h.residents) throw new UserError(`${h.name} already has ${h.residents} residents.`);
  await q('UPDATE halls SET seats = ? WHERE id = ?', [seats, h.id]);
  await audit(req.user.id, `Set ${h.name} to ${seats} seats`);
  res.done(`/admin/halls?hall=${h.id}`, 'Seats saved.');
});
router.post('/halls/decide', async (req, res) => {
  const decision = choice(req.body, 'decision', ['allotted', 'rejected'], 'decision');
  const room = text(req.body, 'room', { label: 'Room', max: 20, required: decision === 'allotted' });
  const hallId = await tx(async (conn) => {
    const a = await one(
      `SELECT a.*, u.login_id, s.hall_id current_hall, s.status student_status FROM seat_applications a JOIN students s ON s.user_id = a.student_id
         JOIN users u ON u.id = a.student_id WHERE a.id = ? AND a.status = 'pending' AND ? IN (0, a.hall_id) FOR UPDATE`, [idOf(req.body.id), hallOf(req)], conn);
    if (!a) throw new UserError('This application was already decided.');
    if (decision === 'allotted') {
      // Locking the hall keeps two people from giving away the last seat twice.
      await q('SELECT id FROM halls WHERE id = ? FOR UPDATE', [a.hall_id], conn);
      const h = await one(`SELECT h.*, ${RESIDENTS} residents FROM halls h WHERE h.id = ?`, [a.hall_id], conn);
      if (a.current_hall !== a.hall_id || a.student_status !== 'active') throw new UserError('This student is no longer attached to this hall.');
      if (h.residents >= h.seats) throw new UserError(`${h.name} has no vacant seat.`);
      await q("UPDATE students SET residency = 'resident', room = ? WHERE user_id = ?", [room, a.student_id], conn);
    }
    await q('UPDATE seat_applications SET status = ? WHERE id = ?', [decision, a.id], conn);
    await notify(a.student_id, decision === 'allotted' ? `You were given a hall seat in room ${room}.` : 'Your hall seat application was not successful.', '/student/hall', conn);
    await audit(req.user.id, `Hall seat ${decision} for ${a.login_id}`, conn);
    return a.hall_id;
  });
  res.done(`/admin/halls?hall=${hallId}`, decision === 'allotted' ? 'Seat allotted.' : 'Application rejected.');
});
router.post('/halls/vacate', async (req, res) => {
  const s = await one("SELECT s.*, u.login_id FROM students s JOIN users u ON u.id = s.user_id WHERE s.user_id = ? AND s.residency = 'resident' AND ? IN (0, s.hall_id)", [idOf(req.body.student_id), hallOf(req)]);
  if (!s) throw new UserError('This student is not a resident.');
  await tx(async (conn) => {
    await q("UPDATE students SET residency = 'attached', room = NULL WHERE user_id = ?", [s.user_id], conn);
    await notify(s.user_id, 'Your hall seat was marked as vacated.', '/student/hall', conn);
    await audit(req.user.id, `Vacated the hall seat of ${s.login_id}`, conn);
  });
  res.done(`/admin/halls?hall=${s.hall_id}`, 'Seat vacated.');
});

router.get('/documents', async (req, res) => {
  const list = await q(
    `SELECT d.*, s.name, u.login_id, s.status student_status, (SELECT COALESCE(SUM(amount),0) FROM dues x WHERE x.student_id = d.student_id AND x.paid_at IS NULL) unpaid
       FROM document_requests d JOIN students s ON s.user_id = d.student_id JOIN users u ON u.id = s.user_id
      WHERE d.status IN ('pending','ready') ORDER BY FIELD(d.status,'pending','ready'), d.id`);
  res.render('admin/documents', { list });
});
router.post('/documents', async (req, res) => {
  const decision = choice(req.body, 'decision', ['ready', 'delivered', 'rejected'], 'decision');
  const note = text(req.body, 'note', { label: 'Note', max: 300, required: decision === 'rejected' });
  await tx(async (conn) => {
    const d = await one('SELECT d.*, u.login_id FROM document_requests d JOIN users u ON u.id = d.student_id WHERE d.id = ? FOR UPDATE', [idOf(req.body.id)], conn);
    const from = { ready: ['pending'], delivered: ['ready'], rejected: ['pending'] }[decision];
    if (!d || !from.includes(d.status)) throw new UserError('This request was already handled.');
    if (decision === 'ready' && await one('SELECT id FROM dues WHERE student_id = ? AND paid_at IS NULL LIMIT 1', [d.student_id], conn)) {
      throw new UserError(`${d.login_id} has unpaid dues, so the document cannot be released yet.`);
    }
    await q('UPDATE document_requests SET status = ?, note = COALESCE(?, note) WHERE id = ?', [decision, note, d.id], conn);
    const say = { ready: 'is ready to collect', delivered: 'was handed over', rejected: `was rejected: ${note}` }[decision];
    await notify(d.student_id, `Your ${d.kind.toLowerCase()} ${say}`, '/student/documents', conn);
    await audit(req.user.id, `${d.kind} request of ${d.login_id}: ${decision}`, conn);
  });
  res.done('/admin/documents', 'Request updated.');
});

module.exports = router;
