for (const el of document.querySelectorAll('[data-autosubmit]')) el.addEventListener('change', () => el.form.requestSubmit());
for (const el of document.querySelectorAll('[data-print]')) el.addEventListener('click', () => window.print());
for (const form of document.querySelectorAll('[data-confirm]')) {
  form.addEventListener('submit', (e) => { if (!window.confirm(form.dataset.confirm)) e.preventDefault(); });
}
for (const el of document.querySelectorAll('[data-fill]')) {
  el.addEventListener('change', async () => { if (el.files[0]) document.getElementById(el.dataset.fill).value = await el.files[0].text(); });
}

const badge = document.getElementById('unread');
if (badge) {
  setInterval(async () => {
    if (document.hidden) return;
    const res = await fetch('/notifications/count').catch(() => null);
    if (!res || !res.ok) return;
    const { unread } = await res.json();
    badge.textContent = unread;
    badge.hidden = !unread;
  }, 60e3);
}

// On phones the menu scrolls sideways, so bring the current page into view.
const side = document.querySelector('.side');
const here = side?.querySelector('[aria-current]');
if (here) side.scrollLeft = here.offsetLeft - 16;

// Fill a marks table from a CSV file. The first column names the row, the others match data-col. Nothing is saved until a button is pressed.
const marksFile = document.querySelector('[data-marks]');
if (marksFile) {
  marksFile.addEventListener('change', async () => {
    const status = document.getElementById('marks-status');
    if (!marksFile.files[0]) return;
    const [head, ...lines] = (await marksFile.files[0].text()).replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
    const cells = (line) => line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    const columns = cells(head || '').map((c) => c.toLowerCase());
    if (!['student_id', 'code'].includes(columns[0])) { status.textContent = 'The first column of the file must be student_id or code.'; return; }
    const rows = new Map([...document.querySelectorAll('[data-key]')].map((r) => [r.dataset.key.toLowerCase(), r]));
    const unknown = [];
    let filled = 0;
    for (const line of lines) {
      const values = cells(line);
      const row = rows.get(values[0].toLowerCase());
      if (!row) { unknown.push(values[0]); continue; }
      for (const input of row.querySelectorAll('[data-col]')) {
        const at = columns.indexOf(input.dataset.col.toLowerCase());
        if (at < 0 || input.disabled) continue;
        if (input.type === 'checkbox') input.checked = ['1', 'yes', 'x'].includes((values[at] || '').toLowerCase());
        else input.value = values[at] || '';
      }
      addUp(row);
      filled += 1;
    }
    status.textContent = `Filled ${filled} row(s). ${unknown.length ? `Not on this page: ${unknown.join(', ')}. ` : ''}Check the marks, then save.`;
  });
}

// Running totals. A row shows its total rounded up, as the server does.
function addUp(row) {
  const out = row.querySelector('[data-total]');
  if (!out) return;
  const typed = [...row.querySelectorAll('[data-mark]')].filter((i) => i.value !== '');
  out.textContent = typed.length ? Math.ceil(typed.reduce((s, i) => s + Number(i.value), 0) - 1e-9) : '-';
}
for (const row of document.querySelectorAll('[data-key]')) row.addEventListener('input', () => addUp(row));

// The set-up page shows how many marks are placed so far.
for (const box of document.querySelectorAll('[data-sums]')) {
  const show = () => {
    const placed = [...box.querySelectorAll('[data-place]')].reduce((s, i) => s + Number(i.value || 0), 0);
    box.querySelector('[data-placed]').textContent = Math.round(placed * 100) / 100;
  };
  box.addEventListener('input', show);
  show();
}
