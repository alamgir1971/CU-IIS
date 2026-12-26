// Which administration pages each office may open. Anything not listed here is refused.
// "own" means the office's own department or hall: the route handlers apply that limit.
// Outcome-based results: a department prepares its own, the examination office prepares any and publishes them.
const OBE = [
  ['GET', /^\/obe(\/.*)?$/], ['POST', /^\/obe\/committee$/],
  ['POST', /^\/obe\/\d+\/(examiners|codes|return|decode|finish|sheet\/\d)$/],
];

const OFFICES = {
  department: {
    label: 'Department office',
    menu: ['students', 'teachers', 'courses', 'periods', 'routine', 'attendance', 'obe'],
    allow: [
      ['GET', /^\/students(\/|$)/], ['POST', /^\/students\/(new|import|\d+)$/], ['POST', /^\/accounts\/\d+\/(reset|active)$/], // own
      ['GET', /^\/teachers$/], ['GET', /^\/courses$/], ['POST', /^\/courses$/], // own
      ['GET', /^\/periods$/], ['POST', /^\/periods\/offerings$/], ['GET', /^\/routine$/], ['POST', /^\/routine(\/delete)?$/], // own
      ['GET', /^\/attendance$/], // own
      ...OBE, // own
    ],
  },
  hall: {
    label: 'Hall office',
    menu: ['halls'],
    allow: [['GET', /^\/halls$/], ['POST', /^\/halls\/(seats|decide|vacate)$/]], // own
  },
  exam: {
    label: 'Examination office',
    menu: ['exams', 'attendance', 'obe', 'results', 'promotion', 'documents'],
    allow: [
      ['GET', /^\/exams$/], ['POST', /^\/exams(\/admit-cards)?$/], ['GET', /^\/attendance$/],
      ['GET', /^\/results(\/\d+)?$/], ['POST', /^\/results\/\d+$/], ['GET', /^\/promotion$/], ['POST', /^\/promotion$/],
      ['GET', /^\/documents$/], ['POST', /^\/documents$/], ['GET', /^\/students\/\d+\/transcript$/],
      ...OBE,
    ],
  },
  accounts: {
    label: 'Accounts office',
    menu: ['dues', 'attendance'],
    allow: [['GET', /^\/dues$/], ['POST', /^\/dues(\/clear|\/import)?$/], ['GET', /^\/attendance$/], ['POST', /^\/attendance$/]],
  },
};

function mayOpen(user, method, path) {
  if (user.role === 'admin') return true;
  const office = user.role === 'officer' && OFFICES[user.office];
  if (!office) return false;
  const clean = path.replace(/\/+$/, '').toLowerCase() || '/';
  const verb = method === 'HEAD' ? 'GET' : method;
  return (verb === 'GET' && clean === '/') || office.allow.some(([m, pattern]) => m === verb && pattern.test(clean));
}

module.exports = { OFFICES, mayOpen };
