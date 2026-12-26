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

// Fill the marks table from a CSV file. Nothing is saved until the teacher presses a button.
const marksFile = document.querySelector('[data-marks]');
if (marksFile) {
  marksFile.addEventListener('change', async () => {
    const status = document.getElementById('marks-status');
    if (!marksFile.files[0]) return;
    const [head, ...lines] = (await marksFile.files[0].text()).replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
    const cells = (line) => line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    const columns = cells(head || '').map((c) => c.toLowerCase());
    if (!columns.includes('student_id')) { status.textContent = 'The file needs a student_id column.'; return; }
    const rows = new Map([...document.querySelectorAll('[data-student]')].map((r) => [r.dataset.student, r]));
    const unknown = [];
    let filled = 0;
    for (const line of lines) {
      const data = Object.fromEntries(cells(line).map((v, i) => [columns[i], v]));
      const row = rows.get(data.student_id);
      if (!row) { unknown.push(data.student_id); continue; }
      for (const [column, field] of [['attendance', 'attendance_'], ['class_marks', 'ca_'], ['exam_marks', 'exam_']]) {
        const input = row.querySelector(`[name^="${field}"]`);
        if (column in data && !input.disabled) input.value = data[column];
      }
      if ('absent' in data) row.querySelector('[name^="absent_"]').checked = ['1', 'yes', 'x'].includes(data.absent.toLowerCase());
      filled += 1;
    }
    status.textContent = `Filled ${filled} student(s). ${unknown.length ? `Not in this course: ${unknown.join(', ')}. ` : ''}Check the marks, then save.`;
  });
}
