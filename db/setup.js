// Creates the tables in an empty database, adds CU's faculties, departments and halls, and the first admin.
// With --demo it also adds invented students, teachers, courses and results to try the system with.
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { config, pool, q, one } = require('../src/db');
const { gradeMarks } = require('../src/grading');
const bcrypt = require('bcryptjs');
const applyUpdates = require('./updates');
const demoObe = require('./demo-obe');

const demo = process.argv.includes('--demo');
const DEMO_PASSWORD = 'demo1234';

// Names from Wikipedia (University of Chittagong and its faculties page), December 2026. Edit them under Admin > Setup.
const FACULTIES = {
  'Faculty of Arts and Humanities': ['Bengali', 'English', 'History', 'Philosophy', 'Islamic History and Culture', 'Arabic', 'Islamic Studies', 'Drama', 'Persian Language and Literature', 'Pali', 'Sanskrit', 'Music', 'Bangladesh Studies', 'Institute of Modern Languages', 'Institute of Fine Arts'],
  'Faculty of Science': ['Physics', 'Chemistry', 'Mathematics', 'Statistics', 'Applied Chemistry and Chemical Engineering'],
  'Faculty of Business Administration': ['Accounting and Information Systems', 'Management', 'Finance', 'Marketing', 'Human Resource Management', 'Banking and Insurance'],
  'Faculty of Social Sciences': ['Economics', 'Political Science', 'Sociology', 'Public Administration', 'Anthropology', 'International Relations', 'Communication and Journalism', 'Criminology and Police Science', 'Development Studies'],
  'Faculty of Law': ['Law'],
  'Faculty of Biological Sciences': ['Zoology', 'Botany', 'Geography and Environmental Studies', 'Biochemistry and Molecular Biology', 'Microbiology', 'Soil Science', 'Genetic Engineering and Biotechnology', 'Psychology', 'Pharmacy'],
  'Faculty of Engineering': ['Computer Science and Engineering', 'Electrical and Electronic Engineering'],
  'Faculty of Education': ['Institute of Education and Research', 'Physical Education and Sports Science'],
  'Faculty of Marine Science and Fisheries': ['Institute of Marine Sciences', 'Oceanography', 'Fisheries'],
  'Other institutes': ['Institute of Forestry and Environmental Sciences'],
};
const HALLS = ['Alawal Hall', 'Atish Dipankar Srigyan Hall', 'A F Rahman Hall', 'Shahjalal Hall', 'Suhrawardy Hall', 'Shah Amanat Hall', 'Shaheed Abdur Rab Hall', 'Masterda Surya Sen Hall', 'Shaheed Forhad Hall', 'Shamsun Nahar Hall', 'Pritilata Hall', 'Deshnetri Begum Khaleda Zia Hall', 'Nawab Faizunnesa Hall', 'Bijoy 24 Hall', 'Shilpi Rashid Chowdhury Hostel', 'Govinda Gunalanker Hostel'];

async function base() {
  for (const [faculty, list] of Object.entries(FACULTIES)) {
    const { insertId } = await q('INSERT INTO faculties (name) VALUES (?)', [faculty]);
    await q('INSERT INTO departments (faculty_id, name) VALUES ?', [list.map((d) => [insertId, d])]);
  }
  await q('INSERT INTO halls (name) VALUES ?', [HALLS.map((h) => [h])]);
}

async function addUser(loginId, role, password, mustChange) {
  const r = await q('INSERT INTO users (login_id, password_hash, role, must_change_password) VALUES (?,?,?,?)',
    [loginId, await bcrypt.hash(password, 10), role, mustChange]);
  return r.insertId;
}

async function addDemo() {
  const dept = async (name) => (await one('SELECT id FROM departments WHERE name = ?', [name])).id;
  const programme = async (department, name, label, terms) =>
    (await q('INSERT INTO programmes (department_id, name, term_label, total_terms) VALUES (?,?,?,?)', [await dept(department), name, label, terms])).insertId;
  const cse = await programme('Computer Science and Engineering', 'B.Sc. (Engg.) in CSE', 'Semester', 8);
  const eco = await programme('Economics', 'B.S.S. (Hons.) in Economics', 'Year', 4);

  const teacher = async (loginId, name, designation, department) => {
    const id = await addUser(loginId, 'teacher', DEMO_PASSWORD, false);
    await q('INSERT INTO teachers (user_id, department_id, name, designation, email) VALUES (?,?,?,?,?)', [id, await dept(department), name, designation, `${loginId.toLowerCase()}@example.edu`]);
    return id;
  };
  const t1 = await teacher('T1001', 'Demo Teacher One', 'Professor', 'Computer Science and Engineering');
  const t2 = await teacher('T1002', 'Demo Teacher Two', 'Assistant Professor', 'Computer Science and Engineering');
  const t3 = await teacher('T2001', 'Demo Teacher Three', 'Associate Professor', 'Economics');

  const course = async (p, term, code, title, credit, ca, exam, inGpa = true) =>
    (await q('INSERT INTO courses (programme_id, term, code, title, credit, ca_max, exam_max, in_term_gpa) VALUES (?,?,?,?,?,?,?,?)', [p, term, code, title, credit, ca, exam, inGpa])).insertId;
  const first = [
    await course(cse, 1, 'CSE 111', 'Structured Programming', 3, 30, 70), await course(cse, 1, 'CSE 112', 'Structured Programming Lab', 1.5, 20, 30),
    await course(cse, 1, 'MATH 113', 'Differential and Integral Calculus', 3, 30, 70), await course(cse, 1, 'PHY 115', 'Physics', 3, 30, 70)];
  const second = [
    await course(cse, 2, 'CSE 121', 'Data Structures', 3, 30, 70), await course(cse, 2, 'CSE 122', 'Data Structures Lab', 1.5, 20, 30),
    await course(cse, 2, 'CSE 123', 'Discrete Mathematics', 3, 30, 70), await course(cse, 2, 'EEE 125', 'Basic Electronics', 3, 30, 70)];
  const economics = [
    await course(eco, 1, 'ECON 101', 'Principles of Microeconomics', 4, 0, 100), await course(eco, 1, 'ECON 102', 'Principles of Macroeconomics', 4, 0, 100),
    await course(eco, 1, 'ECON 109', 'Sessional', 1, 25, 0, false), await course(eco, 1, 'ECON 110', 'Viva-voce', 1, 0, 25, false)];

  const past = (await q("INSERT INTO periods (name) VALUES ('January to June 2026')")).insertId;
  const now = (await q("INSERT INTO periods (name, is_current, registration_open) VALUES ('July to December 2026', TRUE, TRUE)")).insertId;
  const offer = async (c, period, t, status) => (await q('INSERT INTO offerings (course_id, period_id, teacher_id, status) VALUES (?,?,?,?)', [c, period, t, status])).insertId;
  const taught = [];
  for (const [i, c] of first.entries()) {
    taught.push({ id: await offer(c, past, i % 2 ? t2 : t1, 'published'), ca: i === 1 ? 20 : 30, exam: i === 1 ? 30 : 70 });
    await offer(c, now, i % 2 ? t2 : t1, 'open');
  }
  for (const [i, c] of second.entries()) await offer(c, now, i % 2 ? t2 : t1, 'open');
  for (const c of economics) await offer(c, now, t3, 'open');
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday'];
  for (const [i, c] of second.entries()) {
    const o = await one('SELECT id FROM offerings WHERE course_id = ? AND period_id = ?', [c, now]);
    await q('INSERT INTO routine_slots (offering_id, day, starts, ends, room) VALUES (?,?,?,?,?)', [o.id, days[i], '10:00', '11:30', 'Room 201']);
    await q('UPDATE offerings SET exam_at = ?, exam_room = ? WHERE id = ?', [`2027-01-${10 + i * 3} 10:00:00`, 'Exam Hall 1', o.id]);
  }
  await q('UPDATE halls SET seats = 2');

  // Share of full marks each demo student got in the four courses of semester 1.
  const marks = [[0.86, 0.9, 0.78, 0.82], [0.71, 0.8, 0.43, 0.66], [0.64, 0.7, 0.35, 0.58], [0.92, 0.95, 0.88, 0.81]];
  for (const [i, m] of marks.entries()) {
    const loginId = `2570100${i + 1}`;
    const id = await addUser(loginId, 'student', DEMO_PASSWORD, false);
    await q(`INSERT INTO students (user_id, programme_id, session, name, current_term, advisor_id, hall_id, email) VALUES (?,?,'2024-25',?,2,?,?,?)`,
      [id, cse, `Demo Student ${['One', 'Two', 'Three', 'Four'][i]}`, t1, i + 1, `${loginId}@example.edu`]);
    for (const [k, share] of m.entries()) {
      const { id: offering, ca: caMax, exam: examMax } = taught[k];
      const ca = Math.round(caMax * share);
      const exam = Math.round(examMax * share);
      const g = gradeMarks({ ca, exam, caMax, examMax });
      await q(`INSERT INTO registrations (student_id, offering_id, status, attendance_pct, ca_marks, exam_marks, letter, point) VALUES (?,?,'approved',?,?,?,?,?)`,
        [id, offering, 85 - i * 6, ca, exam, g.letter, g.point]);
    }
    await q("INSERT INTO dues (student_id, title, amount, due_date) VALUES (?, 'Semester fee, July to December 2026', 2500, '2026-12-31')", [id]);
  }
  for (const [i, n] of ['Five', 'Six'].entries()) {
    const id = await addUser(`2540200${i + 1}`, 'student', DEMO_PASSWORD, false);
    await q(`INSERT INTO students (user_id, programme_id, session, name, advisor_id, hall_id) VALUES (?,?,'2025-26',?,?,?)`, [id, eco, `Demo Student ${n}`, t3, 10 + i]);
  }
  const alawal = (await one("SELECT id FROM halls WHERE name = 'Alawal Hall'")).id;
  const cseDept = await dept('Computer Science and Engineering');
  for (const [loginId, office, d, h] of [['dept-cse', 'department', cseDept, null], ['hall-alawal', 'hall', null, alawal], ['exam', 'exam', null, null], ['accounts', 'accounts', null, null]]) {
    const id = await addUser(loginId, 'officer', DEMO_PASSWORD, false);
    await q('INSERT INTO officers (user_id, name, office, department_id, hall_id) VALUES (?,?,?,?,?)', [id, `Demo ${office} officer`, office, d, h]);
  }
  await demoObe({ programme, teacher, course, offer, period: now, addStudent: async (loginId, name, programmeId, advisor, hall) => {
    const id = await addUser(loginId, 'student', DEMO_PASSWORD, false);
    await q("INSERT INTO students (user_id, programme_id, session, name, advisor_id, hall_id) VALUES (?,?,'2025-26',?,?,?)", [id, programmeId, name, advisor, hall]);
    return id;
  } });
  await q(`INSERT INTO scholarships (title, description, amount, deadline) VALUES ('Demo Merit Scholarship', 'For students with strong results. Awarded once a year.', 12000, DATE_ADD(CURDATE(), INTERVAL 60 DAY))`);
  await q(`INSERT INTO notices (title, body, audience) VALUES ('Course registration is open', 'Register for your courses and wait for your advisor to approve them.', 'everyone')`);
}

async function main() {
  const tables = await q('SHOW TABLES');
  if (tables.length) throw new Error(`Database "${config.database}" already has tables. Setup only runs on an empty database.`);
  const adminPassword = demo ? DEMO_PASSWORD : process.env.ADMIN_PASSWORD;
  if (!adminPassword || adminPassword.length < 8) throw new Error('Set ADMIN_PASSWORD (at least 8 characters) in .env first.');

  const conn = await mysql.createConnection({ ...config, multipleStatements: true });
  await conn.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  await conn.end();
  await applyUpdates();
  await base();
  await addUser('admin', 'admin', adminPassword, !demo);
  if (demo) await addDemo();
  console.log(demo
    ? `Demo data ready. Sign in as admin, dept-cse, hall-alawal, exam, accounts, T1001, T3001 or 25701001 with password ${DEMO_PASSWORD}.`
    : 'Database ready. Sign in as admin with ADMIN_PASSWORD; you will be asked to change it.');
}

main().catch((err) => { console.error(err.message); process.exitCode = 1; }).finally(() => pool.end());
