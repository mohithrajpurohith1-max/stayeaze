// Shared helpers for all three pages.

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
export const fmtDate = (iso, opts = { day: 'numeric', month: 'short' }) => new Date(iso.length === 10 ? iso + 'T00:00:00' : iso).toLocaleDateString('en-IN', opts);
export const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('');
export const prettyPhone = (d) => (d?.startsWith('91') && d.length === 12 ? `+91 ${d.slice(2, 7)} ${d.slice(7)}` : `+${d}`);

export function ago(iso) {
  const s = Math.max(1, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60); if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24); if (d < 7) return `${d} d ago`;
  return fmtDate(iso);
}

export async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `Request failed (${res.status})`); e.data = data; throw e; }
  return data;
}

// Live updates via Firestore-backed polling (/api/updates) every 5s.
// Pauses when the tab is hidden, prevents overlapping requests, and cleans up on unload.
export function live(handlers, dotEl, intervalMs = 5000) {
  let timer = null;
  let stopped = false;
  let inFlight = false;
  let initialized = false;

  const prevBookings = new Map();
  const prevNotes = new Map();
  const prevMessages = new Map();
  let prevStaysSig = null;
  let prevOwnersSig = null;
  let prevStaysJson = null;

  const poll = async () => {
    if (stopped || inFlight || document.hidden) return;
    inFlight = true;
    try {
      const data = await api('/api/updates');
      dotEl?.classList.remove('off');

      if (!initialized) {
        if (Array.isArray(data.bookings)) data.bookings.forEach((b) => prevBookings.set(b.id, JSON.stringify(b)));
        if (Array.isArray(data.notifications)) data.notifications.forEach((n) => prevNotes.set(n.id, { updatedAt: n.updatedAt, status: n.status, read: n.read }));
        if (Array.isArray(data.messages)) data.messages.forEach((m) => prevMessages.set(m.id, JSON.stringify(m)));
        if (Array.isArray(data.stays)) prevStaysJson = JSON.stringify(data.stays);
        if (data.staysSignature !== undefined) prevStaysSig = data.staysSignature;
        if (data.ownersSignature !== undefined) prevOwnersSig = data.ownersSignature;
        initialized = true;
        return;
      }

      if (Array.isArray(data.bookings)) {
        for (const b of data.bookings) {
          const snap = JSON.stringify(b);
          if (prevBookings.get(b.id) !== snap) {
            prevBookings.set(b.id, snap);
            handlers.booking?.(b);
          }
        }
      }

      if (Array.isArray(data.notifications)) {
        let hadUnread = false;
        for (const v of prevNotes.values()) if (!v.read) { hadUnread = true; break; }
        let anyUnreadNow = false;
        for (const n of data.notifications) {
          if (!n.read) anyUnreadNow = true;
          const prev = prevNotes.get(n.id);
          if (!prev || prev.updatedAt !== n.updatedAt || prev.status !== n.status) {
            prevNotes.set(n.id, { updatedAt: n.updatedAt, status: n.status, read: n.read });
            handlers.notification?.(n);
          } else {
            prev.read = n.read;
          }
        }
        if (hadUnread && !anyUnreadNow && data.notifications.length) {
          handlers['notifications-read']?.({});
        }
      }

      if (Array.isArray(data.messages)) {
        for (const m of data.messages) {
          const snap = JSON.stringify(m);
          if (prevMessages.get(m.id) !== snap) {
            prevMessages.set(m.id, snap);
            handlers.message?.(m);
          }
        }
      }

      if (Array.isArray(data.stays)) {
        const snap = JSON.stringify(data.stays);
        if (snap !== prevStaysJson) {
          prevStaysJson = snap;
          handlers.stays?.(data.stays);
        }
      }

      if (data.staysSignature !== undefined && data.staysSignature !== prevStaysSig) {
        prevStaysSig = data.staysSignature;
        handlers.stays?.({});
      }

      if (data.ownersSignature !== undefined && data.ownersSignature !== prevOwnersSig) {
        prevOwnersSig = data.ownersSignature;
        handlers.owners?.({});
      }
    } catch {
      dotEl?.classList.add('off');
    } finally {
      inFlight = false;
    }
  };

  const onVis = () => {
    if (!document.hidden && !stopped) poll();
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVis);
    window.removeEventListener('pagehide', stop);
    window.removeEventListener('beforeunload', stop);
  };

  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('pagehide', stop);
  window.addEventListener('beforeunload', stop);
  timer = setInterval(poll, intervalMs);
  poll();
  return stop;
}

// ---------- icons (one-colour line icons) ----------
const paths = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  heart: '<path d="M12 20s-7-4.4-9-9.1C1.7 7.7 3.9 4.5 7.3 4.5c2 0 3.5 1.2 4.7 2.9 1.2-1.7 2.7-2.9 4.7-2.9 3.4 0 5.6 3.2 4.3 6.4C19 15.6 12 20 12 20z"/>',
  star: '<path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.8z"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  x: '<path d="M7 7l10 10M17 7 7 17"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 19c.6-3.2 3-5 6-5s5.4 1.8 6 5"/><path d="M16 5.2a3 3 0 0 1 0 5.6M18 14c1.6.7 2.6 2.4 3 5"/>',
  bed: '<path d="M3 18V7M21 18v-5a3 3 0 0 0-3-3h-8v6M3 15h18"/><circle cx="6.5" cy="11.5" r="1.8"/>',
  bath: '<path d="M4 12h16v2a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M6 12V6a2 2 0 0 1 4 0M7 19l-1 2M17 19l1 2"/>',
  pin: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 1 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  bell: '<path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
  chat: '<path d="M4 19.5 5.3 16A8 8 0 1 1 8 18.7z"/>',
  home: '<path d="M4 11 12 4l8 7v8.5a.5.5 0 0 1-.5.5H15v-6H9v6H4.5a.5.5 0 0 1-.5-.5z"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  inbox: '<path d="M3.5 13 6 5h12l2.5 8v6h-17z"/><path d="M3.5 13H8l1.5 2.5h5L16 13h4.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  wifi: '<path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.8 16a4.8 4.8 0 0 1 6.4 0"/><circle cx="12" cy="19.3" r=".6"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8"/>',
  // city marks
  mangalore: '<path d="M2 15c2 0 2-1.5 4-1.5s2 1.5 4 1.5 2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 4-1.5"/><path d="M2 19c2 0 2-1.5 4-1.5s2 1.5 4 1.5 2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 4-1.5"/><circle cx="16" cy="7" r="2.6"/>',
  udupi: '<path d="M12 2.5v2M8.5 9 12 4.5 15.5 9M7 9h10v3H7zM6 12h12v3H6zM4.5 15h15v5.5h-15zM10.5 20.5V17.5a1.5 1.5 0 0 1 3 0v3"/>',
  gokarna: '<path d="M3 20h18M3 20c1.5-5 4-9 7-11 1.5 2 2 4 2 6"/><path d="M12 20c1-3 3-4.5 5-5"/><circle cx="17.5" cy="6.5" r="2.5"/>',
  bangalore: '<path d="M12 21v-6M12 15c-4 0-6.5-2.2-6.5-5.3A6.5 6.5 0 0 1 12 3.5a6.5 6.5 0 0 1 6.5 6.2c0 3.1-2.5 5.3-6.5 5.3z"/><path d="M12 15l-2.5-2.5M12 13l3-3"/>',
  goa: '<path d="M12 21c0-5 .5-9 2-12"/><path d="M14 9c-1.5-3-4.5-4-7.5-3 2 .5 3.5 1.8 4.3 3.5M14 9c2-2.5 5-3 7.5-1.5-2.2.2-3.8 1.1-4.8 2.5M14 9c2.8.2 4.8 2 5.5 4.5-1.6-1.2-3.4-1.8-5-1.6M14 9c-2.5.5-4.2 2.4-4.5 5"/><path d="M4 21h16"/>',
  dubai: '<path d="M12 2v3M10.8 5h2.4l1 16h-4.4zM8 21l1.2-9h1.4M16 21l-1.2-9h-1.4M5 21h14"/>',
  all: '<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/>',
};
export const icon = (name, cls = 'i') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${paths[name] || ''}</svg>`;

// ---------- toasts ----------
export function toast(title, text = '', tone = '') {
  let box = $('.toasts');
  if (!box) { box = document.createElement('div'); box.className = 'toasts'; box.setAttribute('aria-live', 'polite'); document.body.append(box); }
  const t = document.createElement('div');
  t.className = `toast ${tone}`;
  t.innerHTML = `<span class="dot"></span><div><b>${esc(title)}</b>${text ? `<small>${esc(text)}</small>` : ''}</div><button aria-label="Dismiss">×</button>`;
  const kill = () => { t.classList.add('out'); setTimeout(() => t.remove(), 350); };
  t.querySelector('button').onclick = kill;
  box.append(t);
  setTimeout(kill, 5200);
}

// ---------- ripple on click ----------
export function ripples() {
  document.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.btn, .icon-btn, [data-ripple]');
    if (!el || reduceMotion) return;
    const r = el.getBoundingClientRect();
    const size = Math.max(r.width, r.height) * 2.2;
    const s = document.createElement('span');
    s.className = 'ripple';
    s.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px`;
    el.append(s);
    setTimeout(() => s.remove(), 700);
  });
}

// ---------- reveal on scroll ----------
const io = 'IntersectionObserver' in window
  ? new IntersectionObserver((entries) => entries.forEach((en) => { if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); } }), { rootMargin: '0px 0px -8% 0px', threshold: 0.08 })
  : null;
export function reveal(root = document) {
  $$('[data-reveal]:not(.in), .split:not(.in)', root).forEach((el) => (io ? io.observe(el) : el.classList.add('in')));
}

// Split a heading into words that rise in.
export function splitWords(el) {
  let i = 0;
  el.innerHTML = el.textContent.trim().split(/\s+/).map((w) => `<span class="w"><span style="--i:${i++}">${esc(w)}</span></span>`).join(' ');
  el.classList.add('split');
}

// Animate numbers up.
export function countTo(el, to, { money = false, dur = 900 } = {}) {
  const from = Number(el.dataset.v || 0);
  el.dataset.v = to;
  const fmt = (v) => (money ? inr(Math.round(v)) : Math.round(v).toLocaleString('en-IN'));
  if (reduceMotion || from === to) { el.textContent = fmt(to); return; }
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / dur);
    const e = 1 - Math.pow(1 - k, 4);
    el.textContent = fmt(from + (to - from) * e);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// FLIP: animate elements from old positions to new ones after a DOM change.
export function flip(container, mutate) {
  const kids = () => $$(':scope > [data-key]', container);
  const before = new Map(kids().map((el) => [el.dataset.key, el.getBoundingClientRect()]));
  mutate();
  if (reduceMotion) return;
  kids().forEach((el) => {
    const a = before.get(el.dataset.key);
    const b = el.getBoundingClientRect();
    if (!a) { el.animate([{ opacity: 0, transform: 'translateY(-16px) scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 600, easing: 'cubic-bezier(.22,1,.36,1)' }); return; }
    const dx = a.left - b.left, dy = a.top - b.top;
    if (dx || dy) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 600, easing: 'cubic-bezier(.22,1,.36,1)' });
  });
}

// Modal helpers
export function openModal(el) {
  el.hidden = false;
  el.classList.remove('closing');
  document.body.style.overflow = 'hidden';
  const onKey = (e) => { if (e.key === 'Escape') closeModal(el); };
  el._onKey = onKey;
  document.addEventListener('keydown', onKey);
  el.onclick = (e) => { if (e.target === el) closeModal(el); };
  setTimeout(() => el.querySelector('.close')?.focus(), 50);
}
export function closeModal(el) {
  if (el.hidden) return;
  el.classList.add('closing');
  document.removeEventListener('keydown', el._onKey);
  setTimeout(() => { el.hidden = true; el.classList.remove('closing'); document.body.style.overflow = ''; el.dispatchEvent(new Event('closed')); }, reduceMotion ? 0 : 240);
}

// WhatsApp phone preview
export function whatsappPreview(msg, businessNumber = '') {
  const time = new Date(msg.createdAt || Date.now()).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  const fmt = esc(msg.text).replace(/\*([^*\n]+)\*/g, '<b>$1</b>');
  return `<div class="phone"><div class="screen">
    <div class="bar"><span class="av">S</span><div><b>StayEaze</b><small>${esc(businessNumber || msg.from || 'Business account')}</small></div></div>
    <div class="chat"><span class="day">Today</span>
      <div class="bubble">${msg.qr ? `<img src="${esc(msg.qr)}" alt="Payment QR code">` : ''}${fmt}<time>${time}</time></div>
    </div></div></div>`;
}

// ---------- accounts ----------
export async function getMe() {
  try { return (await api('/api/me')).user; } catch { return null; }
}
export async function logout() {
  try { await api('/api/auth/logout', { method: 'POST', body: {} }); } catch { /* ignore */ }
  location.href = '/login';
}
// Account button with a small menu. links: [{ href, label }]
export function accountMenu(el, user, links = []) {
  el.innerHTML = `<button type="button" class="acct-btn" aria-haspopup="true" aria-expanded="false" data-ripple>
      <span class="avatar sm">${esc(initials(user.name))}</span><span class="acct-name">${esc(user.name.split(' ')[0])}</span>${icon('chevron')}
    </button>
    <div class="acct-menu" hidden>
      <div class="acct-who"><b>${esc(user.name)}</b><small>${esc(prettyPhone(user.phone))} · ${{ guest: 'Guest', host: 'Homestay owner', admin: 'Admin' }[user.role]}</small></div>
      ${links.map((l) => `<a href="${l.href}">${esc(l.label)}</a>`).join('')}
      <button type="button" data-logout>Log out</button>
    </div>`;
  const btn = el.querySelector('.acct-btn'), menu = el.querySelector('.acct-menu');
  const set = (open) => { menu.hidden = !open; btn.setAttribute('aria-expanded', String(open)); };
  btn.onclick = () => set(menu.hidden);
  menu.querySelector('[data-logout]').onclick = logout;
  menu.addEventListener('click', (e) => { if (e.target.closest('a')) set(false); });
  document.addEventListener('pointerdown', (e) => { if (!el.contains(e.target)) set(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') set(false); });
}

// Show field errors returned by the API: { errors: { field: message } }
export function showErrors(form, errors = {}) {
  $$('.field', form).forEach((f) => { f.classList.remove('has-error'); f.querySelector('.err')?.remove(); });
  let first = null;
  for (const [k, msg] of Object.entries(errors)) {
    const f = form.querySelector(`.field[data-f="${k}"]`);
    if (!f) continue;
    f.classList.add('has-error');
    f.insertAdjacentHTML('beforeend', `<span class="err">${esc(msg)}</span>`);
    first ??= f;
  }
  first?.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
}

// Fallback for images that fail to load.
export function imgFallback(root = document) {
  $$('img[data-fallback]:not([data-fb])', root).forEach((img) => {
    img.dataset.fb = '1';
    img.addEventListener('error', () => { img.style.visibility = 'hidden'; img.parentElement?.classList.add('img-missing'); }, { once: true });
  });
}
