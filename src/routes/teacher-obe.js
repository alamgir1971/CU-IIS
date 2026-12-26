// Outcome-based courses: set-up and marks by the course teacher, and script marking by the examiners.
const express = require('express');
const { q, tx } = require('../db');
const { UserError } = require('../input');
const obe = require('../obe-records');

const router = express.Router();
const isObe = async (id) => (await q("SELECT 1 FROM offerings o JOIN courses c ON c.id = o.course_id JOIN programmes p ON p.id = c.programme_id WHERE o.id = ? AND p.scheme = 'obe'", [Number(id) || 0])).length > 0;

async function ownCourse(req, conn) {
  const course = await obe.loadCourse(req.params.id, conn);
  if (course.offering.teacher_id !== req.user.id) throw new UserError('This course is not assigned to you.');
  return course;
}
async function ownScripts(req, conn) {
  const n = Number(req.params.n);
  const course = await obe.loadCourse(req.params.id, conn);
  if (![1, 2, 3].includes(n) || course.offering[`examiner${n}_id`] !== req.user.id) throw new UserError('You are not an examiner of these scripts.');
  return { course, n };
}

// Ordinary courses go on to the usual marks page.
router.get('/courses/:id', async (req, res, next) => {
  if (!(await isObe(req.params.id))) return next();
  const course = await ownCourse(req);
  res.render('teacher/obe-course', { ...course, materials: await q('SELECT * FROM course_materials WHERE offering_id = ? ORDER BY id DESC', [course.offering.id]) });
});
router.post('/courses/:id', async (req, res, next) => {
  if (await isObe(req.params.id)) throw new UserError('This course uses outcome-based marks. Open it again from My courses.');
  next();
});
router.get('/courses/:id/marks.csv', async (req, res, next) => (await isObe(req.params.id) ? res.redirect(`/teacher/courses/${Number(req.params.id)}/formative?format=csv`) : next()));

router.get('/courses/:id/setup', async (req, res) => {
  const course = await ownCourse(req);
  // A set-up can start as a copy of another course the teacher taught, or of an earlier run of this course.
  const { offering: o } = course;
  const sources = await q(
    `SELECT DISTINCT o.id, c.code, pe.name period FROM offerings o JOIN courses c ON c.id = o.course_id JOIN periods pe ON pe.id = o.period_id JOIN obe_items i ON i.offering_id = o.id
      WHERE o.id <> ? AND (o.teacher_id = ? OR o.course_id = ?) AND c.ca_max = ? AND c.exam_max = ? ORDER BY o.id DESC`, [o.id, req.user.id, o.course_id, o.ca_max, o.exam_max]);
  const from = sources.find((s) => s.id === Number(req.query.copy));
  const shown = from ? await obe.loadCourse(from.id) : course;
  res.render('teacher/obe-setup', { ...course, sources, from, shown, limits: obe });
});
router.post('/courses/:id/setup', async (req, res) => {
  await tx(async (conn) => obe.saveSetup(await ownCourse(req, conn), req.body, conn));
  res.done(`/teacher/courses/${req.params.id}`, 'Set-up saved.');
});

function sendSheet(req, res, course, n, back) {
  const sheet = obe.getSheet(course, n);
  if (req.query.format !== 'csv') return res.render('teacher/obe-sheet', { ...course, sheet, back });
  res.attachment(`${course.offering.code.replace(/\W+/g, '-')}-${n ? `examiner-${n}` : 'marks'}.csv`);
  return res.send(obe.sheetCsv(sheet));
}
router.get('/courses/:id/formative', async (req, res) => sendSheet(req, res, await ownCourse(req), 0, `/teacher/courses/${req.params.id}`));
router.post('/courses/:id/formative', async (req, res) => {
  const submit = req.body.action === 'submit';
  await tx(async (conn) => obe.saveSheet(await ownCourse(req, conn), 0, req.body, submit, req.user.id, conn));
  res.done(`/teacher/courses/${req.params.id}/formative`, submit ? 'Marks submitted.' : 'Draft saved.');
});

// Examiners see script codes only, never the students.
router.get('/scripts/:id/:n', async (req, res) => {
  const { course, n } = await ownScripts(req);
  sendSheet(req, res, course, n, '/teacher');
});
router.post('/scripts/:id/:n', async (req, res) => {
  const submit = req.body.action === 'submit';
  await tx(async (conn) => {
    const { course, n } = await ownScripts(req, conn);
    await obe.saveSheet(course, n, req.body, submit, req.user.id, conn);
  });
  res.done(`/teacher/scripts/${req.params.id}/${req.params.n}`, submit ? 'Marks submitted.' : 'Draft saved.');
});

router.sendSheet = sendSheet;
module.exports = router;
