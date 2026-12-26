// Grading rules from the University of Chittagong ordinances. See "Academic rules" in README.md.

const SCALE = [
  [80, 'A+', 4.0], [75, 'A', 3.75], [70, 'A-', 3.5], [65, 'B+', 3.25], [60, 'B', 3.0],
  [55, 'B-', 2.75], [50, 'C+', 2.5], [45, 'C', 2.25], [40, 'D', 2.0], [0, 'F', 0],
];

function gradeFor(percent) {
  const [, letter, point] = SCALE.find(([min]) => percent + 1e-9 >= min);
  return { letter, point };
}

// X marks a student who was absent from the examination.
function gradeMarks({ ca, exam, caMax, examMax, absent }) {
  if (absent) return { letter: 'X', point: 0 };
  return gradeFor(((ca + exam) * 100) / (caMax + examMax));
}

// Second decimal goes up when the third or fourth decimal is not zero: 3.2307 becomes 3.24.
function roundGpa(value) {
  const tenThousandths = Math.floor(value * 10000 + 1e-6);
  return Math.ceil(tenThousandths / 100) / 100;
}

// Outcome-based programmes round to the nearest second decimal instead.
const nearest = (value) => Math.round(value * 100 + 1e-6) / 100;

function gpa(courses, scheme = 'ordinary') {
  const credits = courses.reduce((s, c) => s + c.credit, 0);
  if (!credits) return null;
  return (scheme === 'obe' ? nearest : roundGpa)(courses.reduce((s, c) => s + c.credit * c.point, 0) / credits);
}

const canImprove = (letter) => ['C', 'D'].includes(letter);
const mustRetake = (letter) => ['F', 'X'].includes(letter);

// Average class attendance decides whether a student may sit the examination, and at what fee.
function attendanceStanding(percent) {
  if (percent === null) return { label: 'Not recorded', fee: 0, tone: 'muted' };
  if (percent >= 70) return { label: 'Collegiate', fee: 0, tone: 'good' };
  if (percent >= 60) return { label: 'Non-collegiate', fee: 1000, tone: 'warn' };
  if (percent >= 50) return { label: 'Non-collegiate', fee: 3000, tone: 'warn' };
  if (percent >= 40) return { label: 'Non-collegiate', fee: 7000, tone: 'warn' };
  return { label: 'Not eligible', fee: 0, tone: 'bad' };
}

module.exports = { SCALE, gradeFor, gradeMarks, roundGpa, nearest, gpa, canImprove, mustRetake, attendanceStanding };
