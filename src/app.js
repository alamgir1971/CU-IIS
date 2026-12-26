const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const { one } = require('./db');
const auth = require('./auth');
const { UserError } = require('./input');
const { OFFICES, mayOpen } = require('./offices');
const { SCALE } = require('./grading');
const { attains, cohortName } = require('./obe');

const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));
app.set('trust proxy', Number(process.env.TRUST_PROXY || 0));

const secure = process.env.COOKIE_SECURE === '1';
app.use(helmet({
  strictTransportSecurity: secure,
  contentSecurityPolicy: { directives: { 'script-src': ["'self'"], 'upgrade-insecure-requests': secure ? [] : null } },
}));
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use(express.urlencoded({ extended: true, limit: '2mb', parameterLimit: 40000 }));
app.use(cookieParser());
app.use(auth.loadUser);

app.use(async (req, res, next) => {
  Object.assign(res.locals, {
    university: process.env.UNIVERSITY_NAME || 'University of Chittagong',
    user: req.user, offices: OFFICES, csrf: req.csrf, path: req.path, flash: null, unread: 0,
    money: (n) => `৳${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`,
    fixed: (n) => (n === null || n === undefined ? '-' : Number(n).toFixed(2)),
    scale: SCALE, attains, cohortName, percent: (share) => (typeof share === 'number' ? `${Math.round(share * 100 + 1e-9)}%` : ''),
    clock: (t) => (t ? String(t).slice(-8, -3) : ''),
    day: (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '-'),
  });
  if (req.cookies.flash) {
    try { res.locals.flash = JSON.parse(req.cookies.flash); } catch { /* ignore a damaged cookie */ }
    res.clearCookie('flash');
  }
  res.done = (url, message, tone = 'good') => {
    res.cookie('flash', JSON.stringify({ message, tone }), { ...auth.cookieOptions, maxAge: 60e3 });
    res.redirect(303, url);
  };
  if (req.user) {
    res.locals.unread = (await one('SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND read_at IS NULL', [req.user.id])).n;
  }
  next();
});
app.use(auth.checkCsrf);

app.use(require('./routes/account'));
app.use('/student', auth.requireAccess((u) => u.role === 'student'), require('./routes/student'));
app.use('/teacher', auth.requireAccess((u) => u.role === 'teacher'), require('./routes/teacher'));
app.use('/admin', auth.requireAccess((u, req) => mayOpen(u, req.method, req.path)), require('./routes/admin'));

app.use((req, res) => res.status(404).render('error', { title: 'Page not found', message: 'Check the address, or use the menu.' }));

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  let message = err instanceof UserError ? err.message : null;
  if (err.code === 'ER_DUP_ENTRY') message = 'That record already exists.';
  if (err.code === 'ER_NO_REFERENCED_ROW_2') message = 'One of the chosen items no longer exists. Reload the page and try again.';
  if (message && req.method === 'POST') {
    // Return to the form, but only to a path on this site.
    let back = '/';
    try {
      const u = new URL(req.get('referer'));
      if (u.host === req.get('host')) back = u.pathname + u.search;
    } catch { /* no referer */ }
    return res.done(back, message, 'bad');
  }
  if (message) return res.status(404).render('error', { title: 'Not found', message });
  const status = err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 500) console.error(err);
  res.status(status).render('error', { title: 'Something went wrong', message: 'The request could not be completed. Try again, or contact the administrator.' });
});

module.exports = app;
