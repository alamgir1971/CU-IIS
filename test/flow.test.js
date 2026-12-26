// Runs the whole system over HTTP against a throwaway database. Its name must end in "_test".
process.env.DB_NAME = process.env.TEST_DB_NAME || 'cu_iis_test';
if (!process.env.DB_NAME.endsWith('_test')) throw new Error('TEST_DB_NAME must end in _test, because the tests erase it.');

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { pool, q, one } = require('../src/db');
const app = require('../src/app');

let server;
let base;
test.before(async () => {
  const conn = await pool.getConnection();
  await conn.query('SET FOREIGN_KEY_CHECKS = 0');
  for (const row of (await conn.query('SHOW TABLES'))[0]) await conn.query('DROP TABLE ??', [Object.values(row)[0]]);
  conn.destroy();
  execFileSync(process.execPath, [path.join(__dirname, '../db/setup.js'), '--demo'], { env: process.env });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://localhost:${server.address().port}`;
});
test.after(async () => { server.close(); await pool.end(); });

class Browser {
  cookies = {};
  async go(url, form) {
    const res = await fetch(base + url, {
      method: form ? 'POST' : 'GET', redirect: 'manual',
      headers: { cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; '), referer: base + url },
      body: form ? new URLSearchParams(form) : undefined,
    });
    for (const c of res.headers.getSetCookie()) {
      const [, k, v] = c.match(/^([^=]+)=([^;]*)/);
      if (v) this.cookies[k] = v; else delete this.cookies[k];
    }
    if (res.status >= 300 && res.status < 400) return this.go(res.headers.get('location').replace(base, ''));
    this.status = res.status;
    this.html = await res.text();
    this.csrf = this.html.match(/name="_csrf" value="(\w+)"/)?.[1] || this.csrf;
    this.flash = this.html.match(/<p class="flash (?:good|bad)" role="status">([^<]*)/)?.[1];
    return this;
  }
  post(url, data = {}) {
    const p = new URLSearchParams({ _csrf: this.csrf });
    for (const [k, v] of Object.entries(data)) for (const x of [].concat(v)) p.append(k, x);
    return this.go(url, p);
  }
  async login(id, password = 'demo1234') { return this.go('/login', { login_id: id, password }); }
}
const signIn = async (id, password) => { const b = new Browser(); await b.login(id, password); return b; };
const uid = async (loginId) => (await one('SELECT id FROM users WHERE login_id = ?', [loginId])).id;
let admin; let t1; let t2; let s1; let s3;

test('sign-in, roles and CSRF', async () => {
  const bad = await signIn('admin', 'wrong');
  assert.equal(bad.status, 401);
  admin = await signIn('admin'); t1 = await signIn('T1001'); t2 = await signIn('T1002');
  s1 = await signIn('25701001'); s3 = await signIn('25701003');
  assert.match(s1.html, /Demo Student One/);
  assert.equal((await s1.go('/admin/students')).status, 403);
  assert.equal((await s1.go('/teacher')).status, 403);
  await s1.go('/student');
  assert.equal((await s1.go('/student/profile', { phone: '01700000000' })).status, 403);
  assert.match((await new Browser().go('/admin')).html, /<h1>Sign in/);
});

test('every page opens', async () => {
  const sid = await uid('25701001');
  const off = await one("SELECT o.id, o.teacher_id FROM offerings o JOIN periods p ON p.id = o.period_id WHERE p.is_current AND o.teacher_id = ? LIMIT 1", [await uid('T1001')]);
  const pages = [
    [admin, '', '/students', '/students?search=%25', '/students/new', `/students/${sid}`, `/students/${sid}/transcript`, '/teachers', '/courses', '/periods', '/attendance', '/results', `/results/${off.id}`, '/promotion', '/promotion?programme=1&term=2', '/dues', '/scholarships', '/notices', '/setup', '/routine', '/exams', '/halls', '/documents', '/offices'],
    [t1, '', '/routine', '/profile', '/approvals', '/advisees', `/advisees/${sid}`, `/courses/${off.id}`],
    [s1, '', '/routine', '/admit-card', '/slip', '/hall', '/documents', '/profile', '/courses', '/results', '/dues', '/scholarships'],
  ];
  for (const [b, ...urls] of pages) for (const u of urls) {
    const role = b === admin ? '/admin' : b === t1 ? '/teacher' : '/student';
    assert.equal((await b.go(role + u)).status, 200, role + u);
  }
  for (const b of [admin, t1, s1]) for (const u of ['/notifications', '/password']) assert.equal((await b.go(u)).status, 200, u);
  assert.equal((await s1.go('/nowhere')).status, 404);
});

const offer = async (code) => (await one('SELECT o.id FROM offerings o JOIN courses c ON c.id = o.course_id JOIN periods p ON p.id = o.period_id WHERE c.code = ? AND p.is_current', [code])).id;
const regIds = async (loginId) => (await q("SELECT r.id FROM registrations r JOIN offerings o ON o.id = r.offering_id JOIN periods p ON p.id = o.period_id WHERE p.is_current AND r.student_id = ?", [await uid(loginId)])).map((r) => r.id);

test('registration, advisor approval, retake rules', async () => {
  const codes = ['CSE 121', 'CSE 122', 'CSE 123', 'EEE 125'];
  const wanted = await Promise.all(codes.map(offer));
  await s1.go('/student/courses');
  assert.doesNotMatch(s1.html, /MATH 113/); // passed well, so no improvement
  await s1.post('/student/courses', { offering: await offer('MATH 113') });
  assert.match(s1.flash, /no longer available/);
  await s1.post('/student/courses', { offering: wanted });
  assert.match(s1.flash, /sent to your advisor/);

  await s3.go('/student/courses');
  assert.match(s3.html, /retake \(now F\)/);
  await s3.post('/student/courses', { offering: [...wanted, await offer('MATH 113')] });

  await t2.go('/teacher/approvals');
  await t2.post('/teacher/approvals/courses', { decision: 'approved', registration: await regIds('25701001') });
  assert.match(t2.flash, /already decided/); // not the advisor
  await t1.go('/teacher/approvals');
  await t1.post('/teacher/approvals/courses', { decision: 'approved', registration: [...await regIds('25701001'), ...await regIds('25701003')] });
  assert.equal(t1.flash, 'Registration approved.');
  assert.match((await s1.go('/notifications')).html, /approved your registration/);
});

const enter = async (b, code, action, marks) => {
  const id = await offer(code);
  await b.go(`/teacher/courses/${id}`);
  const rows = await q("SELECT r.id, u.login_id FROM registrations r JOIN users u ON u.id = r.student_id WHERE r.offering_id = ? AND r.status = 'approved'", [id]);
  const data = { action };
  for (const r of rows) for (const [k, v] of Object.entries(marks[r.login_id])) data[`${k}_${r.id}`] = v;
  return b.post(`/teacher/courses/${id}`, data);
};
const good = { attendance: 90, ca: 20, exam: 28 };
const low = { attendance: 55, ca: 5, exam: 10 };

test('marks: ownership, limits, locking and publication', async () => {
  const both = { 25701001: good, 25701003: low };
  assert.match((await enter(t1, 'CSE 121', 'submit', both)).flash, /after course registration closes/);
  assert.match((await enter(t1, 'CSE 121', 'save', { 25701001: { ...good, ca: 31 }, 25701003: low })).flash, /from 0 to 30/);
  assert.match((await t2.post(`/teacher/courses/${await offer('CSE 121')}`, { action: 'save' })).flash || t2.html, /not assigned to you/);
  await admin.go('/admin/periods');
  await admin.post('/admin/periods/registration', { open: '0' });
  assert.match((await enter(t1, 'CSE 121', 'submit', { 25701001: good, 25701003: {} })).flash, /is required/);
  for (const [b, code] of [[t1, 'CSE 121'], [t2, 'CSE 122'], [t1, 'CSE 123'], [t2, 'EEE 125']]) {
    assert.match((await enter(b, code, 'submit', both)).flash, /submitted for publication/, code);
  }
  assert.match((await enter(t1, 'CSE 121', 'save', both)).flash, /already submitted/);
  assert.doesNotMatch((await s1.go('/student/results')).html, /CSE 121/);
  await admin.go('/admin/results');
  await admin.post(`/admin/results/${await offer('CSE 121')}`, { action: 'publish' });
  assert.match((await s1.go('/student/results')).html, /CSE 121/);
});

test('promotion waits for results, holds low GPA, cannot repeat', async () => {
  await admin.go('/admin/promotion?programme=1&term=2');
  assert.match(admin.html, /not published|No result yet/);
  for (const c of ['CSE 122', 'CSE 123', 'EEE 125']) await admin.post(`/admin/results/${await offer(c)}`, { action: 'publish' });
  // MATH 113 retake of student 3
  await enter(t1, 'MATH 113', 'submit', { 25701003: { attendance: 55, ca: 20, exam: 40 } });
  await admin.post(`/admin/results/${await offer('MATH 113')}`, { action: 'publish' });
  const [a, c] = [await uid('25701001'), await uid('25701003')];
  await admin.go('/admin/promotion?programme=1&term=2');
  assert.match(admin.html, /GPA 0\.\d\d is below 1\.75/);
  for (let i = 0; i < 2; i++) await admin.post('/admin/promotion', { programme_id: 1, term: 2, student: [a, c] });
  const term = async (id) => (await one('SELECT current_term FROM students WHERE user_id = ?', [id])).current_term;
  assert.equal(await term(a), 3);
  assert.equal(await term(c), 2);
  assert.match((await s3.go('/student/results')).html, /, retake<\/td>/);
});

test('attendance fee is charged once', async () => {
  const c = await uid('25701003');
  await admin.go('/admin/attendance');
  await admin.post('/admin/attendance', { student: [c, await uid('25701001')] });
  assert.match(admin.flash, /1 student/);
  await admin.post('/admin/attendance', { student: c });
  assert.match(admin.flash, /at least one/);
  assert.equal((await one("SELECT amount FROM dues WHERE student_id = ? AND title LIKE 'Non-collegiate%'", [c])).amount, 3000);
});

test('dues: group, single, CSV payment is all or nothing', async () => {
  await admin.post('/admin/dues', { title: 'Lab fee', amount: 100, target: 'group', programme_id: 1, term: '' });
  assert.match(admin.flash, /4 student/);
  const ds = await q("SELECT id FROM dues WHERE title = 'Lab fee'");
  await admin.post('/admin/dues/import', { csv: `due_no,receipt_no\n${ds[0].id},R1\n999999,R2` });
  assert.match(admin.flash, /Row 3.*Nothing was changed/);
  assert.equal((await one("SELECT COUNT(*) n FROM dues WHERE title = 'Lab fee' AND paid_at IS NOT NULL")).n, 0);
  await admin.post('/admin/dues/import', { csv: `due_no,receipt_no\n${ds[0].id},R1` });
  await admin.post('/admin/dues/clear', { id: ds[1].id, receipt: 'R2' });
  assert.equal((await one("SELECT COUNT(*) n FROM dues WHERE title = 'Lab fee' AND paid_at IS NOT NULL")).n, 2);
});

test('scholarship goes student, advisor, administration', async () => {
  await s1.go('/student/scholarships');
  await s1.post('/student/scholarships', { scholarship_id: 1, statement: '<script>alert(1)</script>' });
  await s1.post('/student/scholarships', { scholarship_id: 1, statement: 'again' });
  assert.match(s1.flash, /already exists/);
  await t1.go('/teacher/approvals');
  assert.match(t1.html, /&lt;script&gt;/);
  await t1.post('/teacher/approvals/scholarship', { id: 1, decision: 'recommended' });
  await admin.post('/admin/scholarships/decide', { id: 1, decision: 'approved' });
  assert.equal((await one('SELECT status FROM scholarship_applications WHERE id = 1')).status, 'approved');
});

test('routine refuses clashes, exams cannot overlap', async () => {
  const [a, b, eee] = await Promise.all(['CSE 121', 'CSE 122', 'ECON 101'].map(offer));
  await q('DELETE FROM routine_slots');
  await admin.go('/admin/routine?programme=1&term=2');
  const slot = { programme_id: 1, term: 2, day: 'Sunday', starts: '09:00', ends: '10:00', room: 'R1' };
  await admin.post('/admin/routine', { ...slot, offering_id: a });
  assert.equal(admin.flash, 'Class added.');
  await admin.post('/admin/routine', { ...slot, offering_id: b, starts: '09:30', ends: '10:30', room: 'R2' }); // same students
  assert.match(admin.flash, /clashes with CSE 121/);
  await admin.post('/admin/routine', { ...slot, offering_id: eee, starts: '09:59', ends: '11:00' }); // same room
  assert.match(admin.flash, /clashes with CSE 121/);
  await admin.post('/admin/routine', { ...slot, offering_id: b, starts: '10:00', ends: '11:00' }); // back to back
  assert.equal(admin.flash, 'Class added.');
  assert.match((await s1.go('/student/routine')).html, /09:00 to 10:00/);
  assert.match((await t1.go('/teacher/routine')).html, /R1/);
  const same = { programme_id: 1, term: 2, [`at_${a}`]: '2027-02-01T10:00', [`at_${b}`]: '2027-02-01T10:00' };
  await admin.post('/admin/exams', same);
  assert.match(admin.flash, /same time/);
  await admin.post('/admin/exams', { ...same, [`at_${b}`]: '2027-02-03T10:00', [`room_${a}`]: 'Hall 1' });
  assert.equal(admin.flash, 'Examination schedule saved.');
  assert.match((await s1.go('/student/routine')).html, /1 Feb 2027/);
});

test('admit card needs release, attendance and paid dues', async () => {
  await q("UPDATE dues SET due_date = DATE_ADD(CURDATE(), INTERVAL 5 DAY) WHERE title LIKE 'Semester%'");
  await q("UPDATE dues SET paid_at = NOW() WHERE title = 'Lab fee'");
  assert.match((await s1.go('/student/admit-card')).html, /not released/);
  await admin.post('/admin/exams/admit-cards', { release: '1' });
  assert.match((await s1.go('/student/admit-card')).html, /Controller of Examinations/);
  assert.match((await s3.go('/student/admit-card')).html, /Unpaid: Non-collegiate fee/);
  await q("UPDATE dues SET due_date = DATE_SUB(CURDATE(), INTERVAL 1 DAY) WHERE title LIKE 'Semester%'");
  assert.match((await s1.go('/student/admit-card')).html, /Unpaid: Semester fee/);
  assert.match((await s1.go('/student/slip')).html, /Registration slip/);
});

test('hall seat: one application, no more seats than exist', async () => {
  const hall = (await one('SELECT hall_id FROM students WHERE user_id = ?', [await uid('25701001')])).hall_id;
  await q('UPDATE students SET hall_id = ? WHERE user_id = ?', [hall, await uid('25701003')]);
  await admin.go(`/admin/halls?hall=${hall}`);
  await admin.post('/admin/halls/seats', { hall_id: hall, seats: 1 });
  for (const s of [s1, s3]) {
    await s.go('/student/hall');
    await s.post('/student/hall', { family_income: 15000, reason: 'Far from home' });
    assert.equal(s.flash, 'Application sent.');
  }
  await s1.post('/student/hall', { family_income: 1, reason: 'again' });
  assert.match(s1.flash, /already have an application/);
  const [x, y] = await q('SELECT id FROM seat_applications ORDER BY id');
  await admin.post('/admin/halls/decide', { id: x.id, decision: 'allotted' });
  assert.match(admin.flash, /Room is required/);
  await admin.post('/admin/halls/decide', { id: x.id, decision: 'allotted', room: '101' });
  assert.equal(admin.flash, 'Seat allotted.');
  await admin.post('/admin/halls/decide', { id: y.id, decision: 'allotted', room: '101' });
  assert.match(admin.flash, /no vacant seat/);
  assert.match((await s1.go('/student/hall')).html, /room 101/);
  await admin.post('/admin/halls/vacate', { student_id: await uid('25701001') });
  await admin.post('/admin/halls/decide', { id: y.id, decision: 'allotted', room: '101' });
  assert.equal(admin.flash, 'Seat allotted.');
});

test('documents wait for dues to be cleared', async () => {
  await s1.go('/student/documents');
  await s1.post('/student/documents', { kind: 'Degree certificate', purpose: 'Job' });
  assert.match(s1.flash, /after you graduate/);
  await s1.post('/student/documents', { kind: 'Transcript', purpose: 'Study abroad' });
  assert.equal(s1.flash, 'Request sent.');
  await admin.go('/admin/documents');
  await admin.post('/admin/documents', { id: 1, decision: 'ready' });
  assert.match(admin.flash, /unpaid dues/);
  await q('UPDATE dues SET paid_at = NOW() WHERE student_id = ?', [await uid('25701001')]);
  await admin.post('/admin/documents', { id: 1, decision: 'delivered' });
  assert.match(admin.flash, /already handled/);
  await admin.post('/admin/documents', { id: 1, decision: 'ready' });
  await admin.post('/admin/documents', { id: 1, decision: 'delivered' });
  assert.match((await s1.go('/student/documents')).html, /delivered/);
});

test('materials reach registered students only', async () => {
  const id = await offer('CSE 121');
  await t1.go(`/teacher/courses/${id}`);
  await t1.post(`/teacher/courses/${id}/materials`, { title: 'Bad', url: 'javascript:alert(1)' });
  assert.match(t1.flash, /not in the right format/);
  await t1.post(`/teacher/courses/${id}/materials`, { title: 'Lecture 1', url: 'https://example.com/1.pdf' });
  assert.match((await s1.go(`/student/courses/${id}`)).html, /Lecture 1/);
  assert.match((await (await signIn('25402001')).go(`/student/courses/${id}`)).html, /not registered/);
  assert.match((await t1.go(`/teacher/courses/${id}/marks.csv`)).html, /25701001,90,20,28,/);
  assert.match((await t2.go(`/teacher/courses/${id}/marks.csv`)).html, /not assigned to you/);
});

test('offices: every page is refused unless the office is allowed it', async () => {
  const pages = ['/students', '/students/new', '/teachers', '/courses', '/periods', '/routine', '/exams', '/attendance', '/results', '/promotion', '/dues', '/scholarships', '/halls', '/documents', '/notices', '/offices', '/setup', '/obe'];
  const open = {
    'dept-cse': ['/students', '/students/new', '/teachers', '/courses', '/periods', '/routine', '/attendance', '/obe'],
    'hall-alawal': ['/halls'], exam: ['/exams', '/attendance', '/results', '/promotion', '/documents', '/obe'], accounts: ['/dues', '/attendance'],
  };
  const obe = ['committee', '1/examiners', '1/codes', '1/sheet/1', '1/return', '1/decode', '1/finish'].map((x) => `/obe/${x}`);
  const forms = {
    'dept-cse': ['/students/new', '/students/import', '/students/1', '/accounts/1/reset', '/accounts/1/active', '/courses', '/periods/offerings', '/routine', '/routine/delete', ...obe],
    'hall-alawal': ['/halls/seats', '/halls/decide', '/halls/vacate'],
    exam: ['/exams', '/exams/admit-cards', '/results/1', '/promotion', '/documents', ...obe], accounts: ['/dues', '/dues/clear', '/dues/import', '/attendance'],
  };
  // Every POST route that exists, read from the router, so a new one is refused until it is listed on purpose.
  const posts = [];
  const walk = (stack) => stack.forEach((l) => (l.route ? l.route.methods.post && posts.push(l.route.path.replace(':id', '1').replace(':kind', 'hall').replace(':n', '1')) : l.handle.stack && walk(l.handle.stack)));
  walk(require('../src/routes/admin').stack);
  assert.ok(posts.length > 30);
  for (const id of Object.keys(open)) {
    const b = await signIn(id);
    assert.equal(b.status, 200, id);
    for (const p of pages) assert.equal((await b.go(`/admin${p}`)).status, open[id].includes(p) ? 200 : 403, `${id} GET ${p}`);
    for (const p of posts.filter((x) => !forms[id].includes(x))) assert.equal((await b.post(`/admin${p}`)).status, 403, `${id} POST ${p}`);
    for (const p of forms[id]) assert.ok(posts.includes(p), p);
    for (const p of ['/student', '/teacher']) assert.equal((await b.go(p)).status, 403);
  }
  for (const b of [s1, t1]) assert.equal((await b.go('/admin')).status, 403);
});

test('a department office works only in its own department', async () => {
  const d = await signIn('dept-cse');
  const [eco, own, teacher, adminId] = await Promise.all(['25402001', '25701004', 'T1001', 'admin'].map(uid));
  await d.go('/admin/students');
  assert.match(d.html, /25701001/);
  assert.doesNotMatch(d.html, /25402001/);
  for (const u of [`/admin/students/${eco}`, `/admin/students/${eco}/transcript`]) assert.equal((await d.go(u)).status, 404);
  assert.doesNotMatch((await d.go('/admin/attendance')).html, /Charge the fee/);
  assert.doesNotMatch((await d.go('/admin/courses?programme=2')).html, /ECON/);
  await d.go('/admin/students');
  await d.post(`/admin/students/${eco}`, { name: 'Changed', session: '2025-26' });
  assert.match(d.flash, /not found/);
  for (const id of [eco, teacher, adminId]) {
    await d.post(`/admin/accounts/${id}/reset`);
    assert.match(d.flash, /Account not found|Student not found/);
  }
  await d.post('/admin/students/new', { login_id: 'x-1', name: 'X', session: '2025-26', programme_id: 2 });
  assert.match(d.flash, /one of your programmes/);
  await d.post('/admin/students/import', { csv: 'student_id,name,session,programme\nx-2,X,2025-26,B.S.S. (Hons.) in Economics' });
  assert.match(d.flash, /was not found/);
  await d.post('/admin/courses', { programme_id: 2, term: 1, code: 'E', title: 'E', credit: 1, ca_max: 1, exam_max: 1 });
  assert.match(d.flash, /one of your programmes/);
  await d.post('/admin/periods/offerings', { programme_id: 2 });
  assert.match(d.flash, /one of your programmes/);
  await d.post('/admin/routine', { offering_id: await offer('ECON 101'), day: 'Friday', starts: '08:00', ends: '09:00', room: 'Z' });
  assert.match(d.flash, /Choose a course/);
  // Term, status and hall seat stay as they are, even if the form is altered.
  await d.post(`/admin/students/${own}`, { name: 'Demo Student Four', session: '2024-25', status: 'graduated', current_term: 8, residency: 'resident' });
  assert.equal(d.flash, 'Student saved.');
  assert.deepEqual(await one('SELECT status, current_term, residency FROM students WHERE user_id = ?', [own]), { status: 'active', current_term: 2, residency: 'attached' });
});

test('a hall office works only in its own hall', async () => {
  const h = await signIn('hall-alawal');
  const other = (await one("SELECT id FROM halls WHERE name = 'Pritilata Hall'")).id;
  assert.doesNotMatch((await h.go(`/admin/halls?hall=${other}`)).html, /Pritilata/);
  await h.post('/admin/halls/seats', { hall_id: other, seats: 5 });
  assert.match(h.flash, /Hall not found/);
  const st = await uid('25701002');
  await q("UPDATE students SET hall_id = ?, residency = 'resident', room = '9' WHERE user_id = ?", [other, st]);
  await h.post('/admin/halls/vacate', { student_id: st });
  assert.match(h.flash, /not a resident/);
  const { insertId } = await q("INSERT INTO seat_applications (student_id, hall_id, family_income, reason) VALUES (?,?,1,'x')", [st, other]);
  await h.post('/admin/halls/decide', { id: insertId, decision: 'rejected' });
  assert.match(h.flash, /already decided/);
});

const obeRows = async (id, n) => (n
  ? q('SELECT id, code k FROM obe_scripts WHERE offering_id = ? ORDER BY id', [id])
  : q('SELECT r.id, u.login_id k FROM registrations r JOIN users u ON u.id = r.student_id WHERE r.offering_id = ? ORDER BY k', [id]));
const obeItems = async (id) => Object.fromEntries((await q('SELECT label, id FROM obe_items WHERE offering_id = ?', [id])).map((i) => [i.label, i.id]));

test('outcome-based: examiners, third examiner, decoding, result and reports', async () => {
  const id = await offer('SOIL 1102'); // the demo leaves this one waiting for examiner 2 and the course teacher
  const [a, b, c, exam, dept] = await Promise.all(['T3001', 'T3002', 'T3003', 'exam', 'dept-cse'].map((x) => signIn(x)));
  const item = await obeItems(id);
  const scripts = await obeRows(id, 2);
  const students = await obeRows(id, 0);

  // Examiners see codes only, and only their own sheet.
  await b.go(`/teacher/scripts/${id}/2`);
  assert.match(b.html, /K41/);
  assert.doesNotMatch(b.html, /26606001|Demo Soil Student/);
  assert.match((await b.go(`/teacher/scripts/${id}/1`)).html, /not an examiner/);
  assert.match((await a.go(`/teacher/courses/${id}`)).html, /not assigned to you/);
  assert.match((await c.go(`/teacher/scripts/${id}/3`)).html, /starts after examiners 1 and 2/);
  assert.match((await dept.go(`/admin/obe/${id}`)).html, /Course not found/);
  await dept.go('/admin/obe');
  for (const u of ['codes', 'examiners', 'return', 'decode', 'finish', 'sheet/2']) {
    await dept.post(`/admin/obe/${id}/${u}`, { sheet: 1 });
    assert.match(dept.flash || dept.html, /Course not found/, u);
  }

  // Examiner 2: full marks on questions 3 to 6 and the "or" version of question 2, except as changed below.
  const sheet = (over = {}) => {
    const data = { action: 'submit' };
    for (const s of scripts) for (const q_ of ['Q1', 'Q2 or ', 'Q3', 'Q4', 'Q5', 'Q6']) for (const [p, m] of [['a', 3], ['b', 4]]) data[`m_${s.id}_${item[q_ + p]}`] = m;
    return Object.assign(data, over);
  };
  const [k1] = scripts;
  await b.go(`/teacher/scripts/${id}/2`);
  const refuse = async (over, why) => { await b.post(`/teacher/scripts/${id}/2`, sheet(over)); assert.match(b.flash, why); };
  await refuse({ [`m_${k1.id}_${item.Q2a}`]: 1 }, /both versions of question 2/);
  await refuse({ [`m_${k1.id}_${item.Q1a}`]: 4.5 }, /Q1a for K41 must be a number from 0 to 4/);
  await refuse({ [`m_${k1.id}_${item.Q1a}`]: '' }, /Q1a for K41 is empty/);
  assert.match((await exam.go(`/admin/obe/${id}/decode`)).html, /Decoding opens after/);
  await b.post(`/teacher/scripts/${id}/2`, sheet());
  assert.equal(b.flash, 'Marks submitted.');
  await b.post(`/teacher/scripts/${id}/2`, sheet());
  assert.match(b.flash, /are submitted/);

  // Scripts whose totals differ by 10 or more, and no others, go to examiner 3.
  const totals = new Map();
  for (const r of await q('SELECT s.code, m.examiner, CEILING(SUM(m.marks)) t FROM obe_script_marks m JOIN obe_scripts s ON s.id = m.script_id WHERE s.offering_id = ? GROUP BY s.code, m.examiner', [id])) totals.set(`${r.code}/${r.examiner}`, r.t);
  const far = scripts.filter((s) => Math.abs(totals.get(`${s.k}/1`) - totals.get(`${s.k}/2`)) >= 10);
  assert.ok(far.length > 0 && far.length < scripts.length);
  await c.go(`/teacher/scripts/${id}/3`);
  assert.deepEqual([...c.html.matchAll(/data-key="(\w+)"/g)].map((m) => m[1]), far.map((s) => s.k));
  assert.match((await exam.go(`/admin/obe/${id}/decode`)).html, /Decoding opens after/);
  const third = { action: 'submit' };
  for (const s of far) for (const [label, m] of [['Q1a', 4], ['Q1b', 6], ['Q2a', 4], ['Q2b', 6], ['Q3a', 4], ['Q3b', 6]]) third[`m_${s.id}_${item[label]}`] = m; // 30 in all
  await c.post(`/teacher/scripts/${id}/3`, third);
  assert.equal(c.flash, 'Marks submitted.');

  // Course teacher: formative marks by student.
  await b.go(`/teacher/courses/${id}/formative`);
  const formative = { action: 'submit' };
  for (const s of students) Object.assign(formative, { [`pct_${s.id}`]: 90, [`m_${s.id}_${item.Attendance}`]: 4.5, [`m_${s.id}_${item['Class test 1']}`]: 8, [`m_${s.id}_${item['Class test 2']}`]: 5, [`m_${s.id}_${item.Assignment}`]: 10 });
  await b.post(`/teacher/courses/${id}/formative`, { ...formative, [`m_${students[0].id}_${item.Assignment}`]: '' });
  assert.match(b.flash, /Assignment for 26606001 is required/);
  await b.post(`/teacher/courses/${id}/formative`, formative);
  assert.equal(b.flash, 'Marks submitted.');
  await b.go(`/teacher/courses/${id}/setup`);
  await b.post(`/teacher/courses/${id}/setup`, {});
  assert.match(b.flash, /already submitted/);

  // Decoding: a student cannot have two scripts, and the last student has none.
  await exam.go(`/admin/obe/${id}/decode`);
  await exam.post(`/admin/obe/${id}/finish`);
  assert.match(exam.flash, /Decoding is not done/);
  const link = Object.fromEntries(scripts.map((s, i) => [`student_${s.id}`, students[i].k]));
  await exam.post(`/admin/obe/${id}/decode`, { ...link, [`student_${scripts[1].id}`]: students[0].k });
  assert.match(exam.flash, /26606001 is given for scripts K41 and K17/);
  await exam.post(`/admin/obe/${id}/decode`, { ...link, [`student_${k1.id}`]: '25701001' });
  assert.match(exam.flash, /not registered/);
  await exam.post(`/admin/obe/${id}/decode`, link);
  await exam.post(`/admin/obe/${id}/finish`);
  assert.match(exam.flash, /Result finished/);

  // Check the stored result against the rule worked out here by hand.
  const stored = await q('SELECT r.*, s.code FROM registrations r LEFT JOIN obe_scripts s ON s.registration_id = r.id WHERE r.offering_id = ? ORDER BY r.id', [id]);
  for (const r of stored) {
    assert.equal(r.ca_marks, 28); // 27.5 rounded up
    if (!r.code) { assert.deepEqual([r.letter, r.point, r.absent], ['X', 0, 1]); continue; }
    const [x, y] = [totals.get(`${r.code}/1`), totals.get(`${r.code}/2`)];
    const pairs = [[x, y], [x, 30], [y, 30]].sort((p, s) => Math.abs(p[0] - p[1]) - Math.abs(s[0] - s[1]) || s[0] + s[1] - p[0] - p[1]);
    const [m, n] = Math.abs(x - y) < 10 ? [x, y] : pairs[0];
    assert.equal(r.exam_marks, Math.ceil((m + n) / 2), r.code);
    assert.equal(r.letter === 'F', r.exam_marks < 24, r.code);
  }
  assert.equal(stored.filter((r) => !r.code).length, 1);

  // Publish, then the student sees grades and outcomes. Other pages open.
  const s = await signIn('26606001');
  assert.doesNotMatch((await s.go('/student/results')).html, /SOIL 1102/);
  await exam.post(`/admin/results/${id}`, { action: 'publish' });
  await s.go('/student/results');
  assert.match(s.html, /SOIL 1102/);
  assert.match(s.html, /CLO3/);
  const soil = (await one("SELECT id FROM programmes WHERE scheme = 'obe'")).id;
  for (const u of [`?programme=${soil}`, `/${id}`, `/${id}/clo`, `/${id}/decode`, `/${id}/sheet/1`, `/${id}/sheet/3`, '/print/tabulation', '/print/grades', '/print/summary']) assert.equal((await exam.go(`/admin/obe${u}`)).status, 200, u);
  for (const u of ['', '/setup', '/formative']) assert.equal((await b.go(`/teacher/courses/${id}${u}`)).status, 200, u);
  assert.match((await b.go(`/teacher/courses/${id}/formative?format=csv`)).html, /student_id,attendance_percent,Attendance,Class test 1/);

  // Reopening: returning examiner 1 also reopens the third sheet, and the old result is hidden again.
  await exam.go(`/admin/results/${id}`);
  await exam.post(`/admin/results/${id}`, { action: 'return' });
  assert.match(exam.flash, /Result reopened/);
  await exam.post(`/admin/obe/${id}/return`, { sheet: 1 });
  assert.deepEqual((await q('SELECT sheet FROM obe_sheets WHERE offering_id = ? ORDER BY sheet', [id])).map((r) => r.sheet), [0, 2]);
  assert.doesNotMatch((await s.go('/student/results')).html, /SOIL 1102/);
});

test('outcome-based: set-up rules, practical course, method is fixed once used', async () => {
  const id = await offer('SOIL 1105');
  const a = await signIn('T3001');
  const setup = { obe_kind: 'practical', clo_count: 2, f0_marks: 5, f1_marks: 35, f1_label: 'Lab reports', f1_clo: 1, q1ma_marks: 30, q1ma_clo: 1, q2ma_marks: 30, q2ma_clo: 2 };
  await a.go(`/teacher/courses/${id}/setup`);
  const save = async (over) => { await a.post(`/teacher/courses/${id}/setup`, { ...setup, ...over }); return a.flash; };
  assert.match(await save({ f1_marks: 30 }), /formative marks add up to 35, but this course has 40/);
  assert.match(await save({ q2oa_marks: 20, q2oa_clo: 1 }), /Both versions of question 2 must carry the same/);
  assert.match(await save({ q2ma_clo: 3 }), /CLO of Q2a must be a whole number from 1 to 2/);
  assert.match(await save({ f1_label: '=cmd,1' }), /not in the right format/);
  assert.equal(await save({}), 'Set-up saved.');
  assert.match((await a.post(`/teacher/courses/${id}`, { action: 'submit' })).flash, /outcome-based marks/);

  const item = await obeItems(id);
  const rows = await obeRows(id, 0);
  const data = { action: 'submit' };
  for (const r of rows) Object.assign(data, { [`pct_${r.id}`]: 80, [`m_${r.id}_${item.Attendance}`]: 4, [`m_${r.id}_${item['Lab reports']}`]: 28, [`m_${r.id}_${item.Q1a}`]: 24, [`m_${r.id}_${item.Q2a}`]: 14 });
  data[`absent_${rows[1].id}`] = '1';
  await a.post(`/teacher/courses/${id}/formative`, { ...data, action: 'save' });
  assert.equal(a.flash, 'Draft saved.');
  assert.match(await save({ f1_marks: 20, f2_marks: 15, f2_label: 'Quiz', f2_clo: 2 }), /already has 28 in Lab reports/);
  assert.match(await save({ q2ma_marks: '', q1ma_marks: 60 }), /Q2a already has marks/);
  await a.post(`/teacher/courses/${id}/formative`, data);
  assert.equal(a.flash, 'Marks submitted.');
  await admin.go(`/admin/obe/${id}`);
  await admin.post(`/admin/obe/${id}/finish`);
  assert.match(admin.flash, /Result finished/);
  const got = await q('SELECT ca_marks, exam_marks, letter FROM registrations WHERE offering_id = ? ORDER BY id LIMIT 2', [id]);
  assert.deepEqual(got, [{ ca_marks: 32, exam_marks: 38, letter: 'A-' }, { ca_marks: 32, exam_marks: null, letter: 'X' }]);

  const p = await one("SELECT * FROM programmes WHERE scheme = 'obe'");
  await admin.go('/admin/setup');
  const rules = { id: p.id, scheme: 'obe', third_gap: 12, formative_pass: 40, summative_pass: 40, clo_formative: 40, clo_attain: 50, clo_class: 60 };
  await admin.post('/admin/setup/rules', { ...rules, scheme: 'ordinary' });
  assert.match(admin.flash, /method cannot change/);
  await admin.post('/admin/setup/rules', rules);
  assert.equal((await one('SELECT third_gap FROM programmes WHERE id = ?', [p.id])).third_gap, 12);
  await admin.post('/admin/obe/committee', { programme: p.id, term: 1, chairman: 'Chair <b>', members: 'M1', tabulators: '' });
  assert.match((await admin.go('/admin/obe/print/tabulation')).html, /Chair &lt;b&gt;, Chairman/);
});

test('outcome-based: script codes', async () => {
  const id = await offer('SOIL 1102');
  await admin.go(`/admin/obe/${id}`);
  await admin.post(`/admin/obe/${id}/return`, { sheet: 2 });
  await admin.post(`/admin/obe/${id}/codes`, { codes: 'K41' });
  assert.match(admin.flash, /already has marks, so its code cannot be removed/);
  const codes = (await obeRows(id, 1)).map((r) => r.k);
  await admin.post(`/admin/obe/${id}/codes`, { codes: codes.join('\n'), generate: 12 });
  const now = (await obeRows(id, 1)).map((r) => r.k);
  assert.equal(new Set(now).size, 12);
  assert.ok(now.slice(-5).every((c) => /^\d{5}$/.test(c)));
  await admin.post(`/admin/obe/${id}/examiners`, { examiner1: await uid('T3001'), examiner2: await uid('T3001') });
  assert.match(admin.flash, /three different people/);
});

test('the administrator adds and moves office logins', async () => {
  await admin.go('/admin/offices');
  await admin.post('/admin/offices', { login_id: 'hall-2', name: 'Hall Two', office: 'hall', department_id: 1 });
  assert.match(admin.flash, /Choose the hall/);
  await admin.post('/admin/offices', { login_id: 'hall-2', name: 'Hall Two', office: 'hall', department_id: 1, hall_id: 2 });
  const password = admin.html.match(/<td><code>(\w+)<\/code>/)[1];
  const p = await signIn('hall-2', password);
  assert.match(p.html, /temporary password/);
  await p.post('/password', { current: password, password: 'office-pass', confirm: 'office-pass' });
  assert.equal((await p.go('/admin/halls')).status, 200);
  await admin.go('/admin/offices');
  await admin.post(`/admin/offices/${await uid('hall-2')}`, { name: 'Hall Two', office: 'accounts' });
  assert.equal((await p.go('/admin/halls')).status, 403); // takes effect at once
  assert.equal((await p.go('/admin/dues')).status, 200);
});

test('accounts: CSV import, forced password change, reset and disable', async () => {
  await admin.post('/admin/students/import', { csv: 'student_id,name,session,programme\n25701050,New One,2025-26,B.Sc. (Engg.) in CSE\n25701051,New Two,2025-26,Nope' });
  assert.match(admin.flash, /Row 3.*Nothing was imported/);
  assert.equal(await one("SELECT id FROM users WHERE login_id = '25701050'"), undefined);
  await admin.post('/admin/students/import', { csv: 'student_id,name,session,programme,advisor_id,hall\n25701050,New One,2025-26,B.Sc. (Engg.) in CSE,T1001,Alawal Hall' });
  const password = admin.html.match(/<td><code>(\w+)<\/code>/)[1];
  const fresh = await signIn('25701050', password);
  assert.match(fresh.html, /temporary password/);
  assert.match((await fresh.go('/student/results')).html, /temporary password/);
  await fresh.post('/password', { current: password, password: 'my-own-pass', confirm: 'my-own-pass' });
  assert.match(fresh.html, /New One/);
  const id = await uid('25701050');
  await admin.post(`/admin/accounts/${id}/reset`);
  assert.match((await fresh.go('/student')).html, /<h1>Sign in/);
  await admin.go('/admin/students');
  await admin.post(`/admin/accounts/${await uid('25701002')}/active`, { active: '0' });
  assert.equal((await signIn('25701002')).status, 401);
});

test('administration: teachers, courses, programmes, new period', async () => {
  await admin.go('/admin/setup');
  await admin.post('/admin/setup/programme', { name: 'B.Sc. (Hons.) in Physics', department_id: 1, term_label: 'Year', total_terms: 4, promotion_gpa: 1.75, degree_cgpa: 2.25 });
  assert.equal(admin.flash, 'Saved.');
  const p = (await one("SELECT id FROM programmes WHERE name LIKE '%Physics'")).id;
  await admin.post('/admin/courses', { programme_id: p, term: 1, code: 'PHY 101', title: 'Mechanics', credit: 4, ca_max: 0, exam_max: 100, compulsory: 1, in_term_gpa: 1 });
  assert.equal(admin.flash, 'Course saved.');
  const used = await one("SELECT * FROM courses WHERE code = 'CSE 121'");
  await admin.post('/admin/courses', { id: used.id, programme_id: 1, term: 2, code: 'CSE 121', title: used.title, credit: 4, ca_max: 30, exam_max: 70, compulsory: 1, in_term_gpa: 1 });
  assert.match(admin.flash, /cannot change/);
  await admin.post('/admin/periods', { name: '2027' });
  const c = await one("SELECT id FROM courses WHERE code = 'PHY 101'");
  await admin.post('/admin/periods/offerings', { programme_id: p, [`teacher_${c.id}`]: await uid('T1001') });
  assert.equal(admin.flash, 'Course teachers saved.');
  assert.ok(await offer('PHY 101'));
  assert.equal((await one('SELECT COUNT(*) n FROM periods WHERE is_current')).n, 1);
});

test('repeated wrong passwords are blocked', async () => {
  let b;
  for (let i = 0; i < 11; i++) b = await signIn('25701004', 'nope');
  assert.equal(b.status, 429);
});
