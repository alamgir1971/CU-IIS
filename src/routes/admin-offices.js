// Logins for the department, hall, examination and accounts offices. Only the administrator can open these.
const express = require('express');
const { q, one, tx, audit } = require('../db');
const { createUser, LOGIN_ID } = require('../accounts');
const { OFFICES } = require('../offices');
const { UserError, text, choice } = require('../input');

const router = express.Router();

async function details(b) {
  const name = text(b, 'name', { label: 'Name', max: 120, required: true });
  const office = choice(b, 'office', Object.keys(OFFICES), 'office');
  const department = office === 'department' ? Number(b.department_id) || 0 : null;
  const hall = office === 'hall' ? Number(b.hall_id) || 0 : null;
  if (department === 0) throw new UserError('Choose the department this person works in.');
  if (hall === 0) throw new UserError('Choose the hall this person works in.');
  return [name, office, department, hall];
}

router.get('/offices', async (req, res) => res.render('admin/offices', {
  offices: OFFICES,
  list: await q(`SELECT o.*, u.login_id, u.active, d.name department, h.name hall FROM officers o JOIN users u ON u.id = o.user_id
    LEFT JOIN departments d ON d.id = o.department_id LEFT JOIN halls h ON h.id = o.hall_id ORDER BY o.office, o.name`),
  departments: await q('SELECT * FROM departments ORDER BY name'), halls: await q('SELECT * FROM halls ORDER BY name'),
}));
router.post('/offices', async (req, res) => {
  const loginId = text(req.body, 'login_id', { label: 'Login ID', required: true, pattern: LOGIN_ID });
  const values = await details(req.body);
  const account = await tx(async (conn) => {
    const u = await createUser(conn, loginId, 'officer');
    await q('INSERT INTO officers (user_id, name, office, department_id, hall_id) VALUES (?,?,?,?,?)', [u.id, ...values], conn);
    await audit(req.user.id, `Added ${OFFICES[values[1]].label} login ${loginId}`, conn);
    return u;
  });
  res.render('admin/credentials', { accounts: [{ login_id: loginId, name: values[0], password: account.password }], back: '/admin/offices' });
});
router.post('/offices/:id', async (req, res) => {
  const o = await one('SELECT o.*, u.login_id FROM officers o JOIN users u ON u.id = o.user_id WHERE o.user_id = ?', [Number(req.params.id) || 0]);
  if (!o) throw new UserError('Login not found.');
  const values = await details(req.body);
  await q('UPDATE officers SET name = ?, office = ?, department_id = ?, hall_id = ? WHERE user_id = ?', [...values, o.user_id]);
  await audit(req.user.id, `Updated office login ${o.login_id}: ${OFFICES[values[1]].label}`);
  res.done('/admin/offices', 'Login saved.');
});

module.exports = router;
