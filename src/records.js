const { q, one } = require('./db');
const { gpa, mustRetake } = require('./grading');

const getStudent = (id, conn) => one(
  `SELECT s.*, u.login_id, u.active, p.name programme, p.term_label, p.total_terms, p.promotion_gpa, p.degree_cgpa,
          p.department_id, d.name department, f.name faculty, h.name hall,
          t.name advisor, t.designation advisor_designation, t.phone advisor_phone, t.email advisor_email
     FROM students s JOIN users u ON u.id = s.user_id
     JOIN programmes p ON p.id = s.programme_id
     JOIN departments d ON d.id = p.department_id
     JOIN faculties f ON f.id = d.faculty_id
     LEFT JOIN halls h ON h.id = s.hall_id
     LEFT JOIN teachers t ON t.user_id = s.advisor_id
    WHERE s.user_id = ?`, [id], conn);

// Published results. When a course was taken more than once, the best attempt counts.
async function getRecord(studentId, conn) {
  const attempts = await q(
    `SELECT c.id course_id, c.code, c.title, c.credit, c.term, c.in_term_gpa, r.letter, r.point, r.kind, pe.name period
       FROM registrations r JOIN offerings o ON o.id = r.offering_id
       JOIN courses c ON c.id = o.course_id JOIN periods pe ON pe.id = o.period_id
      WHERE r.student_id = ? AND r.status = 'approved' AND o.status = 'published'
      ORDER BY c.term, c.code, pe.id`, [studentId], conn);

  const best = new Map();
  for (const a of attempts) {
    const prev = best.get(a.course_id);
    const wins = !prev || a.point > prev.point || (a.point === prev.point && prev.letter === 'X');
    best.set(a.course_id, { ...(wins ? a : prev), attempts: (prev ? prev.attempts : 0) + 1 });
  }
  const courses = [...best.values()];
  const terms = [...new Set(courses.map((c) => c.term))].sort((a, b) => a - b).map((term) => {
    const list = courses.filter((c) => c.term === term);
    return { term, courses: list, gpa: gpa(list.filter((c) => c.in_term_gpa)), credits: list.reduce((s, c) => s + c.credit, 0) };
  });
  return {
    courses, terms, cgpa: gpa(courses),
    earned: courses.filter((c) => !mustRetake(c.letter)).reduce((s, c) => s + c.credit, 0),
  };
}

// What should happen to a student at the end of a term: promote, graduate, hold, or wait for results.
async function promotionStatus(student, conn) {
  const record = await getRecord(student.user_id, conn);
  const done = new Set(record.courses.map((c) => c.course_id));
  const compulsory = await q(
    'SELECT id, code FROM courses WHERE programme_id = ? AND term = ? AND compulsory', [student.programme_id, student.current_term], conn);
  const missing = compulsory.filter((c) => !done.has(c.id)).map((c) => c.code);
  const [{ n: unpublished }] = await q(
    `SELECT COUNT(*) n FROM registrations r JOIN offerings o ON o.id = r.offering_id
      WHERE r.student_id = ? AND r.status <> 'rejected' AND o.status <> 'published'`, [student.user_id], conn);
  const term = record.terms.find((t) => t.term === student.current_term);
  const out = { termGpa: term ? term.gpa : null, cgpa: record.cgpa };

  if (missing.length) return { ...out, action: 'wait', reason: `No result yet: ${missing.join(', ')}` };
  if (unpublished) return { ...out, action: 'wait', reason: `${unpublished} course result(s) not published` };
  if (out.termGpa === null) return { ...out, action: 'wait', reason: 'No results in this term' };
  if (out.termGpa < student.promotion_gpa) {
    return { ...out, action: 'hold', reason: `GPA ${out.termGpa.toFixed(2)} is below ${student.promotion_gpa.toFixed(2)}` };
  }
  if (student.current_term < student.total_terms) return { ...out, action: 'promote', reason: 'Meets the promotion GPA' };

  const weak = record.terms.filter((t) => t.gpa !== null && t.gpa < student.promotion_gpa);
  if (weak.length) return { ...out, action: 'hold', reason: `GPA too low in ${student.term_label} ${weak.map((t) => t.term).join(', ')}` };
  if (record.cgpa < student.degree_cgpa) {
    return { ...out, action: 'hold', reason: `CGPA ${record.cgpa.toFixed(2)} is below ${student.degree_cgpa.toFixed(2)}` };
  }
  return { ...out, action: 'graduate', reason: 'Meets the degree CGPA' };
}

const currentPeriod = (conn) => one('SELECT * FROM periods WHERE is_current LIMIT 1', [], conn);

module.exports = { getStudent, getRecord, promotionStatus, currentPeriod };
