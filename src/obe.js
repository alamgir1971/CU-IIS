// Outcome-based results: the calculations only. The rules follow the Student Result Management System
// of CU's Department of Soil Science. See "Outcome-based results" in README.md.
const { gradeFor } = require('./grading');

const EPS = 1e-9;
const up = (value) => Math.ceil(value - EPS);
const sum = (list) => list.reduce((s, v) => s + v, 0);
const mean = (list) => (list.length ? sum(list) / list.length : null);

// Marks are Maps from item id to marks. Every total is rounded up to a whole mark.
const total = (marks) => up(sum([...marks.values()]));

// The items a student answered: for each question, the "or" version if it has marks, otherwise the main one.
function answered(items, marks) {
  const usedOr = new Set(items.filter((i) => i.alternative && marks.has(i.id)).map((i) => i.question));
  return items.filter((i) => Boolean(i.alternative) === usedOr.has(i.question));
}

// Combines the examiners' totals. "third" means the third examiner still has to mark this script.
function combine([a, b, c], gap) {
  if (a === undefined || b === undefined) return { third: false };
  const pair = (x, y) => ({ used: [x, y], marks: up(([a, b, c][x] + [a, b, c][y]) / 2), third: Math.abs(a - b) >= gap - EPS });
  if (Math.abs(a - b) < gap - EPS) return pair(0, 1);
  if (c === undefined) return { third: true };
  // The two closest totals count. When two pairs are equally close, the higher pair does.
  const totals = [a, b, c];
  const distance = ([x, y]) => Math.abs(totals[x] - totals[y]);
  const [best] = [[0, 1], [0, 2], [1, 2]].sort((p, r) => distance(p) - distance(r) || sum(r.map((i) => totals[i])) - sum(p.map((i) => totals[i])));
  return pair(...best);
}

function grade({ formative, summative, caMax, examMax, rules, absent }) {
  if (absent) return { letter: 'X', point: 0, remark: 'Absent' };
  const failed = [
    formative < (caMax * rules.formative_pass) / 100 - EPS && 'formative',
    summative < (examMax * rules.summative_pass) / 100 - EPS && 'summative'].filter(Boolean);
  if (failed.length) return { letter: 'F', point: 0, remark: `Failed ${failed.join(' and ')}` };
  return { ...gradeFor(((formative + summative) * 100) / (caMax + examMax)), remark: '' };
}

// Share of the marks linked to each CLO, from 0 to 1, or null when nothing assessed it.
// "sheets" are the summative marks that counted: two examiners for a script, one sheet for a practical.
function cloShares(items, cloCount, formative, sheets, formativeWeight) {
  const share = (pairs) => (pairs.length ? sum(pairs.map(([item, marks]) => marks.get(item.id) || 0)) / sum(pairs.map(([item]) => item.max_marks)) : null);
  const summativeItems = items.filter((i) => i.part === 'summative');
  const seen = sheets.flatMap((marks) => answered(summativeItems, marks).map((item) => [item, marks]));
  return Array.from({ length: cloCount }, (_, k) => {
    const f = share(items.filter((i) => i.part === 'formative' && i.clo === k + 1).map((i) => [i, formative]));
    const s = share(seen.filter(([i]) => i.clo === k + 1));
    if (f === null || s === null) return f ?? s;
    return (formativeWeight / 100) * f + (1 - formativeWeight / 100) * s;
  });
}

// Position in the class in tenths: 80 means higher than at least 80% of the other students.
function cohort(value, all) {
  if (all.length < 2) return null;
  return Math.min(90, Math.floor((all.filter((v) => v < value).length * 10) / (all.length - 1) + EPS) * 10);
}
const cohortName = (c) => (c === null || c === undefined ? '-' : c ? `${c}th` : 'Below 10th');

const attains = (share, percent) => share !== null && share * 100 >= percent - EPS;

// CLO attainment of a whole class, from the rows made by evaluate().
function classClos(rows, cloCount, rules) {
  return Array.from({ length: cloCount }, (_, k) => {
    const shares = rows.map((r) => r.clos && r.clos[k]).filter((s) => typeof s === 'number');
    const attaining = shares.filter((s) => attains(s, rules.clo_attain)).length;
    const part = shares.length ? attaining / shares.length : null;
    return { clo: k + 1, assessed: shares.length, mean: mean(shares), attaining, share: part, achieved: attains(part, rules.clo_class) };
  });
}

// Everything known so far about a course: a row per student, and a row per script.
function evaluate({ offering, items, registrations, scripts }) {
  const formativeItems = items.filter((i) => i.part === 'formative');
  const theory = offering.obe_kind === 'theory';
  for (const s of scripts) {
    s.totals = [1, 2, 3].map((n) => (s.marks[n].size ? total(s.marks[n]) : undefined));
    const { used = null, marks = null, third } = combine(s.totals, offering.third_gap);
    Object.assign(s, { used, third, summative: marks });
  }
  const byRegistration = new Map(scripts.filter((s) => s.registration_id).map((s) => [s.registration_id, s]));
  const allDecoded = theory && scripts.length > 0 && scripts.every((s) => s.registration_id);
  const rows = registrations.map((r) => {
    const only = (part) => new Map([...r.marks].filter(([id]) => items.find((i) => i.id === id).part === part));
    const formativeMarks = only('formative');
    const script = byRegistration.get(r.id);
    const sheets = theory ? (script && script.used ? script.used.map((n) => script.marks[n + 1]) : []) : [only('summative')].filter((m) => m.size);
    const absent = theory ? allDecoded && !script : Boolean(r.absent);
    const row = {
      ...r, script, absent,
      formative: formativeItems.length && formativeMarks.size === formativeItems.length ? total(formativeMarks) : null,
      summative: theory ? (script ? script.summative : null) : sheets.length && !absent ? total(sheets[0]) : null,
      total: null, letter: null, point: null, remark: '', clos: null, cohort: null,
    };
    if (row.formative !== null && (absent || row.summative !== null)) {
      Object.assign(row, grade({ ...row, caMax: offering.ca_max, examMax: offering.exam_max, rules: offering }));
      if (!absent) {
        row.total = row.formative + row.summative;
        row.clos = cloShares(items, offering.clo_count, formativeMarks, sheets, offering.clo_formative);
        row.attained = row.clos.filter((c) => attains(c, offering.clo_attain)).length;
      }
    }
    return row;
  });
  const totals = rows.map((r) => r.total).filter((t) => t !== null);
  for (const r of rows) if (r.total !== null) r.cohort = cohort(r.total, totals);
  return { rows, clos: classClos(rows, offering.clo_count, offering) };
}

module.exports = { up, sum, mean, total, answered, combine, grade, cloShares, cohort, cohortName, attains, evaluate };
