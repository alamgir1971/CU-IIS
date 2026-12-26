const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { one } = require('./db');

const SECRET = process.env.JWT_SECRET;
if (!SECRET || SECRET.length < 32) throw new Error('Set JWT_SECRET in .env to a random string of at least 32 characters.');

const HOURS = 8;
const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: process.env.COOKIE_SECURE === '1' };
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(12).toString('hex'), 10);

const hashPassword = (p) => bcrypt.hash(p, 10);
// Readable temporary password without look-alike characters.
function temporaryPassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from({ length: 10 }, () => chars[crypto.randomInt(chars.length)]).join('');
}

function startSession(res, user) {
  const token = jwt.sign(
    { sub: String(user.id), v: user.token_version, csrf: crypto.randomBytes(18).toString('hex') },
    SECRET, { expiresIn: `${HOURS}h`, algorithm: 'HS256' });
  res.cookie('session', token, { ...cookieOptions, maxAge: HOURS * 3600e3 });
}

async function checkLogin(loginId, password) {
  const user = await one('SELECT * FROM users WHERE login_id = ?', [loginId]);
  // Compare even when the user does not exist, so timing does not reveal which IDs are real.
  const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
  return ok && user && user.active ? user : null;
}

async function loadUser(req, res, next) {
  req.user = null;
  let claims;
  try { claims = jwt.verify(req.cookies.session || '', SECRET, { algorithms: ['HS256'] }); } catch { return next(); }
  const user = await one(
    `SELECT u.*, COALESCE(s.name, t.name, o.name, 'Administrator') name, o.office, o.department_id, o.hall_id FROM users u
       LEFT JOIN students s ON s.user_id = u.id LEFT JOIN teachers t ON t.user_id = u.id
       LEFT JOIN officers o ON o.user_id = u.id WHERE u.id = ?`, [claims.sub]);
  if (user && user.active && user.token_version === claims.v) {
    req.user = user;
    req.csrf = claims.csrf;
  }
  next();
}

// allowed decides from the signed-in user and the request.
function requireAccess(allowed) {
  return (req, res, next) => {
    if (!req.user) return res.redirect('/login');
    if (req.user.must_change_password) return res.redirect('/password');
    if (!allowed(req.user, req)) return res.status(403).render('error', { title: 'Not allowed', message: 'Your account cannot open this page.' });
    next();
  };
}

function checkCsrf(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || !req.user) return next();
  if (req.body?._csrf === req.csrf) return next();
  res.status(403).render('error', { title: 'Form expired', message: 'Go back, reload the page and send the form again.' });
}

module.exports = { cookieOptions, hashPassword, temporaryPassword, startSession, checkLogin, loadUser, requireAccess, checkCsrf };
