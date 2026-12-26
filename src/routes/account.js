const express = require('express');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const { q, one } = require('../db');
const auth = require('../auth');
const { UserError } = require('../input');

const router = express.Router();
const signedIn = (req, res, next) => (req.user ? next() : res.redirect('/login'));

// Limited per address and login ID together, because a whole hall or lab can share one IP address.
const loginLimit = rateLimit({
  windowMs: 15 * 60e3, limit: 10, skipSuccessfulRequests: true,
  requestWasSuccessful: (req, res) => res.statusCode < 400,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${String(req.body?.login_id || '').trim().toLowerCase()}`,
  handler: (req, res) => res.status(429).render('login', { error: 'Too many attempts. Wait 15 minutes and try again.', loginId: '', notices: [] }),
});
const publicNotices = () => q("SELECT * FROM notices WHERE audience = 'everyone' ORDER BY id DESC LIMIT 4");

router.get('/', (req, res) => res.redirect(!req.user ? '/login' : req.user.role === 'officer' ? '/admin' : `/${req.user.role}`));
router.get('/login', async (req, res) => {
  if (req.user) return res.redirect('/');
  res.render('login', { error: null, loginId: '', notices: await publicNotices() });
});
router.post('/login', loginLimit, async (req, res) => {
  const loginId = String(req.body?.login_id || '').trim();
  const user = await auth.checkLogin(loginId, String(req.body?.password || ''));
  if (!user) return res.status(401).render('login', { error: 'The ID or password is incorrect.', loginId, notices: await publicNotices() });
  auth.startSession(res, user);
  res.redirect(303, '/');
});
router.post('/logout', (req, res) => {
  res.clearCookie('session', auth.cookieOptions);
  res.redirect(303, '/login');
});

router.get('/password', signedIn, (req, res) => res.render('password'));
router.post('/password', signedIn, async (req, res) => {
  const { current = '', password = '', confirm = '' } = req.body;
  if (!(await bcrypt.compare(String(current), req.user.password_hash))) throw new UserError('Your current password is incorrect.');
  if (password.length < 8) throw new UserError('The new password needs at least 8 characters.');
  if (Buffer.byteLength(String(password)) > 72) throw new UserError('The new password is too long.');
  if (password === current) throw new UserError('Choose a password different from the current one.');
  if (password !== confirm) throw new UserError('The two new passwords do not match.');
  await q('UPDATE users SET password_hash = ?, must_change_password = FALSE, token_version = token_version + 1 WHERE id = ?',
    [await auth.hashPassword(password), req.user.id]);
  auth.startSession(res, await one('SELECT * FROM users WHERE id = ?', [req.user.id]));
  res.done('/', 'Password changed.');
});

router.get('/notifications', signedIn, async (req, res) => {
  const items = await q('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 100', [req.user.id]);
  await q('UPDATE notifications SET read_at = NOW() WHERE user_id = ? AND read_at IS NULL', [req.user.id]);
  res.locals.unread = 0;
  res.render('notifications', { items });
});
router.get('/notifications/count', (req, res) => {
  if (!req.user) return res.status(401).json({});
  res.json({ unread: res.locals.unread });
});

module.exports = router;
