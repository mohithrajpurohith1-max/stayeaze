import { $, $$, api, esc, ripples, getMe, logout, showErrors } from './common.js';

const params = new URLSearchParams(location.search);
const HOME = { guest: '/', host: '/host', admin: '/admin' };

function nextFor(user) {
  const next = params.get('next') || '';
  const safe = next.startsWith('/') && !next.startsWith('//');
  if (!safe) return HOME[user.role];
  if (next.startsWith('/host') && user.role !== 'host') return HOME[user.role];
  if (next.startsWith('/admin') && user.role !== 'admin') return HOME[user.role];
  return next;
}

function setMode(mode) {
  $('#modeTabs').dataset.mode = mode;
  $$('#modeTabs [data-mode]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.mode === mode)));
  $('#loginForm').hidden = mode !== 'login';
  $('#signupForm').hidden = mode !== 'signup';
  $(`#${mode}Form input:not([type=radio])`)?.focus({ preventScroll: true });
  params.set('mode', mode);
  history.replaceState(null, '', `?${params}`);
}

// Host mode: the same login page, worded for homestay owners, with sign-up inside it.
function setHostMode(on) {
  $('#loginTitle').textContent = on ? 'Host login' : 'Welcome back';
  $('#loginSub').textContent = on ? 'Log in to manage your homestays and answer requests.' : 'Guests and admin log in here.';
  $('#loginSwitch').innerHTML = on
    ? 'New homestay owner? <button type="button" class="link-btn" data-go="signup">List your homestay</button>'
    : 'New here? <button type="button" class="link-btn" data-go="signup">Create an account</button>';
  $('#hostSwitch').innerHTML = on
    ? 'Not a host? <button type="button" class="link-btn" data-host="off">Guest login</button>'
    : 'Own a homestay? <button type="button" class="link-btn" data-host="on">Host login</button>';
  $('#signupTab').textContent = on ? 'List your homestay' : 'Create account';
  $('#signupTitle').textContent = on ? 'List your homestay' : 'Create your account';
  setRole(on ? 'host' : 'guest');
  const q = new URLSearchParams(location.search);
  on ? q.set('role', 'host') : q.delete('role');
  if (on && !q.get('next')) q.set('next', '/host');
  if (!on && q.get('next') === '/host') q.delete('next');
  history.replaceState(null, '', `?${q}`);
  for (const k of [...params.keys()]) params.delete(k);
  q.forEach((v, k) => params.set(k, v));
}

function setRole(role) {
  const r = $(`#signupForm input[value="${role}"]`);
  if (r) r.checked = true;
  $('#hostNote').hidden = role !== 'host';
  $('#artLine').textContent = role === 'host'
    ? 'List your homestay, add your photos and answer requests in one place.'
    : 'Homes by the sea, in the hills and in the city. Booked with a message.';
}

async function submit(form, url, body) {
  const btn = form.querySelector('[type=submit]');
  const label = btn.textContent;
  const err = form.querySelector('.form-err');
  err.hidden = true;
  showErrors(form, {});
  btn.disabled = true;
  btn.innerHTML = '<span class="spin"></span>';
  try {
    const { user } = await api(url, { method: 'POST', body });
    btn.innerHTML = 'Welcome ✔';
    setTimeout(() => (location.href = nextFor(user)), 350);
  } catch (e) {
    btn.disabled = false;
    btn.textContent = label;
    err.textContent = e.message;
    err.hidden = false;
    showErrors(form, e.data?.errors);
  }
}

init();
async function init() {
  ripples();
  $('#modeTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-mode]'); if (b) setMode(b.dataset.mode); });
  document.addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    if (go) setMode(go.dataset.go);
    const h = e.target.closest('[data-host]');
    if (h) { setHostMode(h.dataset.host === 'on'); setMode('login'); }
  });
  $$('.pw-toggle').forEach((b) => (b.onclick = () => {
    const i = b.previousElementSibling;
    const show = i.type === 'password';
    i.type = show ? 'text' : 'password';
    b.textContent = show ? 'Hide' : 'Show';
    b.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  }));
  $$('#signupForm input[name=role]').forEach((r) => (r.onchange = () => setRole(r.value)));

  $('#loginForm').onsubmit = (e) => {
    e.preventDefault();
    submit(e.target, '/api/auth/login', Object.fromEntries(new FormData(e.target)));
  };
  $('#signupForm').onsubmit = (e) => {
    e.preventDefault();
    submit(e.target, '/api/auth/signup', Object.fromEntries(new FormData(e.target)));
  };

  setHostMode(params.get('role') === 'host' || (params.get('next') || '').startsWith('/host'));
  setMode(params.get('mode') === 'signup' ? 'signup' : 'login');

  const me = await getMe();
  if (me) {
    const box = $('#already');
    box.hidden = false;
    box.innerHTML = `<div><b>You’re logged in as ${esc(me.name)}</b><div class="muted">${{ guest: 'Guest account', host: 'Homestay owner account', admin: 'Admin account' }[me.role]}</div></div>
      <div class="row"><a class="btn" href="${nextFor(me)}">Continue</a><button class="btn ghost" type="button" id="out">Log out</button></div>`;
    $('#out').onclick = logout;
  }
}
