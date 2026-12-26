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
