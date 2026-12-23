import { $, $$, api, esc, inr, fmtDate, ago, icon, toast, ripples, reveal, live, countTo, openModal, closeModal, whatsappPreview, initials, prettyPhone, reduceMotion, imgFallback, getMe, accountMenu, showErrors } from './common.js';

const AMENITIES = ['Wi-Fi', 'Air conditioning', 'Kitchen', 'Parking', 'Pool', 'Private pool', 'Beach access', 'Sea view', 'Breakfast', 'Workspace', 'Washing machine', 'TV', 'Hot water', 'Power backup', 'Garden', 'Pet friendly', 'Lift', 'Gym'];

const state = {
  me: null, bookings: [], messages: [], stays: [], cities: [], config: {},
  view: 'requests', tab: 'pending', fresh: new Set(), flashStay: null,
  edit: null, // stay being edited (null = new)
  photos: [], // [{ url, key, loading }]
  amen: new Set(),
};

init();
async function init() {
  ripples();
  $$('.modal .close').forEach((b) => (b.innerHTML = icon('close')));
  [state.me, state.bookings, state.messages, state.stays, state.cities, state.config] = await Promise.all([
    getMe(), api('/api/bookings'), api('/api/messages'), api('/api/host/stays'), api('/api/cities'), api('/api/config'),
  ]);
  accountMenu($('#acct'), state.me, [{ href: '/', label: 'Guest site' }]);
  const hour = new Date().getHours();
  $('#hello').textContent = `${hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'}, ${state.me.name.split(' ')[0]}`;

  $('#views').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) setView(b.dataset.view); });
  $('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    state.tab = b.dataset.tab;
    $$('#tabs [data-tab]').forEach((t) => t.setAttribute('aria-selected', String(t === b)));
    moveThumb($('#tabs'));
    renderRequests(true);
  });
  addEventListener('resize', () => { moveThumb($('#tabs')); moveThumb($('#views')); });
  document.fonts?.ready.then(() => { moveThumb($('#tabs')); moveThumb($('#views')); });
  addEventListener('scroll', () => $('#bar').classList.toggle('scrolled', scrollY > 6), { passive: true });
  $('#addStay').onclick = () => openEditor(null);
  setupEditor();

  if (location.hash === '#stays' || !state.stays.length) setView('stays', false);
  renderStats();
  renderRequests(true);
  renderStays(true);
  moveThumb($('#tabs')); moveThumb($('#views'));
  reveal();

  live({
    booking: (b) => {
      const isNew = !state.bookings.some((x) => x.id === b.id);
      state.bookings = [b, ...state.bookings.filter((x) => x.id !== b.id)].sort((x, y) => y.createdAt.localeCompare(x.createdAt));
      if (isNew) {
        state.fresh.add(b.id);
        toast('New stay request', `${b.name} · ${b.stay.title}, ${fmtDate(b.checkIn)} to ${fmtDate(b.checkOut)}`);
      }
      renderStats();
      if (isNew || !$(`.req[data-key="${b.id}"] .stamp.go`)) renderRequests();
    },
    message: (m) => { state.messages = [m, ...state.messages.filter((x) => x.id !== m.id)]; },
    stays: (staysList) => {
      if (Array.isArray(staysList)) {
        state.stays = staysList;
        renderStays();
        renderStats();
      }
    },
  }, $('#live'));
  setInterval(() => $$('[data-ago]').forEach((el) => (el.textContent = ago(el.dataset.ago))), 30000);
}

function moveThumb(tabs) {
  const a = $('[aria-selected="true"]', tabs);
  const t = $('.thumb', tabs);
  if (!a || !t) return;
  t.style.left = '4px';
  t.style.width = `${a.offsetWidth}px`;
  t.style.transform = `translateX(${a.offsetLeft - 4}px)`;
}

function setView(view, push = true) {
  state.view = view;
  $$('#views [data-view]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === view)));
  $('#viewRequests').hidden = view !== 'requests';
  $('#viewStays').hidden = view !== 'stays';
  moveThumb($('#views'));
  if (view === 'requests') moveThumb($('#tabs'));
  if (push) history.replaceState(null, '', view === 'stays' ? '#stays' : location.pathname);
}

function renderStats() {
  const by = (s) => state.bookings.filter((b) => b.status === s);
  countTo($('#sPending'), by('pending').length);
  countTo($('#sAccepted'), by('accepted').length);
  countTo($('#sStays'), state.stays.length);
  countTo($('#sValue'), by('accepted').reduce((t, b) => t + b.total, 0), { money: true });
  const hidden = state.stays.filter((s) => !s.active).length;
  $('#sStaysSub').textContent = hidden ? `${state.stays.length - hidden} listed, ${hidden} hidden` : 'listed';
  $('#nPending').textContent = by('pending').length;
}

// ===================== requests =====================
function renderRequests(animate = false) {
  const list = state.bookings;
  const shown = state.tab === 'all' ? list : list.filter((b) => b.status === state.tab);
  const box = $('#reqs');
  if (!shown.length) {
    const empty = {
      pending: state.stays.length ? 'No requests waiting. New ones appear here the moment a guest sends them.' : 'Requests appear here once you add a homestay and guests start booking.',
      accepted: 'No accepted stays yet.', rejected: 'Nothing declined.', all: 'No requests yet.',
    };
    box.innerHTML = `<div class="empty">${icon('inbox')}${empty[state.tab]}${!state.stays.length ? '<div style="margin-top:14px"><button class="btn accent sm" type="button" data-act="add">Add your first homestay</button></div>' : ''}</div>`;
    return;
  }
  box.innerHTML = shown.map(card).join('');
  imgFallback(box);
  state.fresh.clear();
  if (animate && !reduceMotion) $$('.req', box).forEach((el, i) => el.animate([{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }], { duration: 600, delay: i * 50, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' }));
}

function card(b) {
  const label = { pending: 'Waiting', accepted: 'Accepted', rejected: 'Declined' };
  const msg = state.messages.find((m) => m.bookingId === b.id);
  const d = { weekday: 'short', day: 'numeric', month: 'short' };
  return `<article class="req ${state.fresh.has(b.id) ? 'new' : ''}" data-key="${b.id}">
    <img src="${esc(b.stay?.image?.replace('w=1200', 'w=400'))}" alt="" data-fallback>
    <div>
      <div class="who"><span class="avatar">${esc(initials(b.name))}</span><div><b>${esc(b.name)}</b><small>Requested <span data-ago="${b.createdAt}">${ago(b.createdAt)}</span> · ${esc(b.code)}</small></div></div>
      <div class="stay-t">${esc(b.stay?.title)} <span>· ${esc(b.city?.name)}</span></div>
      <div class="meta">
        <span>${icon('calendar')}${fmtDate(b.checkIn, d)} – ${fmtDate(b.checkOut, d)}</span>
        <span>${b.unit === 'month' ? `${b.nights} days, monthly` : `${b.nights} night${b.nights > 1 ? 's' : ''}`}</span>
        <span>${icon('users')}${b.guests} guest${b.guests > 1 ? 's' : ''}</span>
        <span>${icon('chat')}${esc(prettyPhone(b.phone))}</span>
        <span class="money">${b.discountPercent > 0 ? `<s>${inr(b.originalTotal)}</s> ${inr(b.total)} <small>(${b.discountPercent}% loyalty, −${inr(b.discountAmount)})</small>` : inr(b.total)}</span>
      </div>
      ${b.note ? `<div class="note">“${esc(b.note)}”</div>` : ''}
      ${b.hostNote && b.status !== 'pending' ? `<div class="note">Your note: ${esc(b.hostNote)}</div>` : ''}
    </div>
    <div class="side">
      <span class="pill ${b.status}">${b.completed ? 'Completed' : label[b.status]}</span>
      ${b.status === 'pending' ? `
        <div class="decline-box"><div><textarea class="input" placeholder="Optional note for the guest, e.g. booked those nights" maxlength="300"></textarea></div></div>
        <div class="actions">
          <button class="btn ghost" data-act="decline">Decline</button>
          <button class="btn ok" data-act="accept">${icon('check')}Accept</button>
        </div>` : msg ? `
        <span class="sent-line">${icon('chat')}WhatsApp ${msg.status === 'simulated' ? 'message ready (simulated)' : msg.status}</span>
        <button class="link-btn" data-act="view">View message</button>` : ''}
    </div>
    <div class="stamp"><div></div></div>
  </article>`;
}

$('#reqs').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  if (btn.dataset.act === 'add') return openEditor(null);
  const el = btn.closest('.req');
  const id = el.dataset.key;
  const act = btn.dataset.act;

  if (act === 'view') return showMessage(id);
  if (act === 'decline' && !el.classList.contains('declining')) {
    el.classList.add('declining');
    btn.textContent = 'Confirm decline';
    btn.classList.remove('ghost');
    setTimeout(() => el.querySelector('textarea').focus(), 300);
    return;
  }

  const decision = act === 'accept' ? 'accepted' : 'rejected';
  const note = el.querySelector('textarea')?.value || '';
  $$('.actions .btn', el).forEach((b) => (b.disabled = true));
  const orig = btn.innerHTML;
  btn.innerHTML = '<span class="spin"></span>';
  try {
    const { booking, message } = await api(`/api/bookings/${id}/decision`, { method: 'POST', body: { decision, note } });
    state.bookings = state.bookings.map((x) => (x.id === id ? booking : x));
    state.messages = [message, ...state.messages.filter((x) => x.id !== message.id)];
    renderStats();

    const r = el.getBoundingClientRect(), br = btn.getBoundingClientRect();
    const stamp = el.querySelector('.stamp');
    stamp.style.setProperty('--cx', `${br.left + br.width / 2 - r.left}px`);
    stamp.style.setProperty('--cy', `${br.top + br.height / 2 - r.top}px`);
    stamp.classList.add(decision === 'accepted' ? 'ok' : 'bad');
    stamp.firstElementChild.innerHTML = decision === 'accepted' ? `${icon('check')}Accepted · WhatsApp sent` : `${icon('x')}Declined · guest notified`;
    requestAnimationFrame(() => stamp.classList.add('go'));

    const who = prettyPhone(booking.phone);
    if (message.status === 'failed') toast('Saved, but WhatsApp failed', message.error, 'bad');
    else toast(decision === 'accepted' ? 'Stay accepted' : 'Request declined', `${message.status === 'simulated' ? 'Simulated WhatsApp' : 'WhatsApp'} message to ${who}.`, decision === 'accepted' ? 'ok' : '');

    setTimeout(() => {
      if (state.tab === 'pending') {
        const h = el.offsetHeight;
        el.animate([{ height: `${h}px`, opacity: 1 }, { height: '0px', opacity: 0, marginBottom: '-16px', paddingTop: 0, paddingBottom: 0 }], { duration: reduceMotion ? 1 : 450, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'forwards' }).onfinish = () => renderRequests();
      } else renderRequests();
    }, reduceMotion ? 300 : 1300);
  } catch (err) {
    toast('Couldn’t save that', err.message, 'bad');
    btn.innerHTML = orig;
    $$('.actions .btn', el).forEach((b) => (b.disabled = false));
    api('/api/bookings').then((all) => { state.bookings = all; renderRequests(); renderStats(); });
  }
});

function showMessage(bookingId) {
  const m = state.messages.find((x) => x.bookingId === bookingId);
  const b = state.bookings.find((x) => x.id === bookingId);
  if (!m) return;
  $('#msgBody').innerHTML = `${whatsappPreview(m, state.config.businessNumber)}
    <div class="meta">
      <h2>${m.kind === 'confirmation' ? 'Confirmation sent' : 'Decline message'}</h2>
      <span class="pill ${m.status}">${m.status === 'simulated' ? 'Simulated, not delivered' : m.status}</span>
      <dl>
        <dt>To</dt><dd>${esc(prettyPhone(m.to))}</dd>
        <dt>Guest</dt><dd>${esc(b?.name || '')}</dd>
        <dt>Booking</dt><dd>${esc(b?.code || '')}</dd>
        <dt>Sent</dt><dd>${new Date(m.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</dd>
      </dl>
      ${m.error ? `<p class="muted">Error: ${esc(m.error)}</p>` : ''}
    </div>`;
  openModal($('#msgModal'));
}
$('#msgModal .close').onclick = () => closeModal($('#msgModal'));

// ===================== my homestays =====================
const cityName = (id) => state.cities.find((c) => c.id === id)?.name || '';

function stayBadge(s) {
  const st = s.approvalStatus || 'approved';
  if (st === 'draft') return { cls: 'simulated', text: 'Draft' };
  if (st === 'pending_review') return { cls: 'pending', text: 'Pending review' };
  if (st === 'rejected') return { cls: 'rejected', text: 'Rejected' };
  return s.active ? { cls: 'accepted', text: 'Listed' } : { cls: 'simulated', text: 'Hidden' };
}

function renderStays(animate = false) {
  const box = $('#mystays');
  box.innerHTML = state.stays.map((s, i) => {
    const b = stayBadge(s);
    const st = s.approvalStatus || 'approved';
    const rev = s.pendingRevision;
    const canSubmit = st === 'draft' || st === 'rejected' || (st === 'approved' && rev && ['draft', 'rejected'].includes(rev.status));
    const isApproved = st === 'approved';
    const noteHtml = st === 'rejected' && s.rejectionReason
      ? `<div class="rev-note bad">Rejection reason: ${esc(s.rejectionReason)}</div>`
      : isApproved && rev
        ? `<div class="rev-note ${rev.status === 'rejected' ? 'bad' : ''}">${
            rev.status === 'pending_review'
              ? 'Edited version is pending admin review (live listing stays active).'
              : rev.status === 'rejected'
                ? `Revision rejected: ${esc(rev.rejectionReason)} (live listing stays active).`
                : 'Saved draft revision (live listing unchanged).'
          }</div>`
        : '';
    return `
    <article class="mystay ${isApproved && s.active ? '' : 'hidden-stay'} ${state.flashStay === s.id ? 'flash' : ''}" data-id="${s.id}" ${animate ? `data-reveal style="--i:${i}"` : ''}>
      <div class="cover">
        <img src="${esc((s.images[0] || '').replace('w=1200', 'w=700'))}" alt="" data-fallback>
        <span class="pill ${b.cls}">${b.text}</span>
        <span class="count">${s.images.length} photo${s.images.length === 1 ? '' : 's'}</span>
      </div>
      <div class="body">
        <b>${esc(s.title)}</b>
        <span class="sub">${esc(s.type)} · ${esc(s.area)}, ${esc(cityName(s.city))}</span>
        <div class="line"><span><b>${inr(s.price)}</b> ${s.unit === 'month' ? 'month' : 'night'} · ${s.guests} guests</span><span class="muted">${s.bookings} request${s.bookings === 1 ? '' : 's'}</span></div>
        ${noteHtml}
        <div class="acts">
          <button class="btn sm" type="button" data-act="edit">Edit</button>
          ${canSubmit ? '<button class="btn accent sm" type="button" data-act="submit">Submit for review</button>' : ''}
          ${isApproved ? `<button class="btn ghost sm" type="button" data-act="toggle">${s.active ? 'Hide' : 'Show'}</button>` : ''}
          ${isApproved && s.active ? `<a class="btn ghost sm" href="/?stay=${s.id}" target="_blank" rel="noopener">View</a>` : ''}
        </div>
      </div>
    </article>`;
  }).join('') + `
    <button class="add-tile" type="button" data-act="add" ${animate ? `data-reveal style="--i:${state.stays.length}"` : ''}>
      <span class="plus">${icon('plus')}</span>Add a homestay<small>Photos, address, price and details</small>
    </button>`;
  imgFallback(box);
  state.flashStay = null;
  reveal(box);
}

$('#mystays').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  if (btn.dataset.act === 'add') return openEditor(null);
  const s = state.stays.find((x) => x.id === btn.closest('.mystay').dataset.id);
  if (btn.dataset.act === 'edit') return openEditor(s);
  if (btn.dataset.act === 'submit') {
    btn.disabled = true;
    try {
      const updated = await api(`/api/host/stays/${s.id}/submit`, { method: 'POST', body: {} });
      state.stays = state.stays.map((x) => (x.id === s.id ? updated : x));
      state.flashStay = s.id;
      renderStays();
      renderStats();
      toast('Submitted for admin review', updated.title, 'ok');
    } catch (err) { toast('Couldn’t submit', err.message, 'bad'); btn.disabled = false; }
    return;
  }
  if (btn.dataset.act === 'toggle') {
    btn.disabled = true;
    try {
      const updated = await api(`/api/host/stays/${s.id}`, { method: 'PATCH', body: { active: !s.active } });
      state.stays = state.stays.map((x) => (x.id === s.id ? updated : x));
      state.flashStay = s.id;
      renderStays();
      renderStats();
      toast(updated.active ? 'Homestay is visible to guests' : 'Homestay hidden', updated.title, updated.active ? 'ok' : '');
    } catch (err) { toast('Couldn’t update', err.message, 'bad'); btn.disabled = false; }
  }
});

// ===================== editor =====================
function setupEditor() {
  $('#catSel').innerHTML = state.config.categories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  $('#catSel').addEventListener('change', updateUnit);
  $('#typeSel').innerHTML = state.config.stayTypes.map((t) => `<option>${esc(t)}</option>`).join('');
  $('#citySel').innerHTML = `<option value="">Choose a place</option>` + state.cities.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  const form = $('#stayForm');
  form.addEventListener('input', renderPreview);
  form.about.addEventListener('input', () => ($('#aboutCount').textContent = `${form.about.value.length} / 1500`));
  $('#cancelEd').onclick = () => closeModal($('#editor'));
  $('#editor .close').onclick = () => closeModal($('#editor'));
  $('#draftBtn').onclick = () => saveStay(null, 'draft');

  // amenities
  $('#amenChips').addEventListener('click', (e) => {
    const c = e.target.closest('.amen-chip');
    if (!c) return;
    const a = c.dataset.a;
    state.amen.has(a) ? state.amen.delete(a) : state.amen.add(a);
    c.setAttribute('aria-pressed', String(state.amen.has(a)));
  });
  const addAmen = () => {
    const v = $('#amenNew').value.trim();
    if (!v) return;
    state.amen.add(v);
    $('#amenNew').value = '';
    renderAmen();
  };
  $('#amenAdd').onclick = addAmen;
  $('#amenNew').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addAmen(); } });

  // photos
  $('#fileIn').addEventListener('change', (e) => { addFiles([...e.target.files]); e.target.value = ''; });
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); drop.classList.add('over'); } }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('over')));
  drop.addEventListener('drop', (e) => { e.preventDefault(); addFiles([...e.dataTransfer.files].filter((f) => f.type.startsWith('image/'))); });

  const photos = $('#photos');
  let dragKey = null;
  photos.addEventListener('dragstart', (e) => { const ph = e.target.closest('.ph'); if (!ph) return; dragKey = ph.dataset.key; ph.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
  photos.addEventListener('dragend', () => { dragKey = null; $$('.ph', photos).forEach((p) => p.classList.remove('dragging', 'over')); });
  photos.addEventListener('dragover', (e) => { const ph = e.target.closest('.ph'); if (!ph || !dragKey) return; e.preventDefault(); $$('.ph', photos).forEach((p) => p.classList.toggle('over', p === ph && p.dataset.key !== dragKey)); });
  photos.addEventListener('drop', (e) => {
    const ph = e.target.closest('.ph');
    if (!ph || !dragKey) return;
    e.preventDefault();
    e.stopPropagation();
    const from = state.photos.findIndex((p) => p.key === dragKey), to = state.photos.findIndex((p) => p.key === ph.dataset.key);
    const [moved] = state.photos.splice(from, 1);
    state.photos.splice(to, 0, moved);
    renderPhotos();
  });
  photos.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ph]');
    if (!b) return;
    const key = b.closest('.ph').dataset.key;
    const i = state.photos.findIndex((p) => p.key === key);
    if (b.dataset.ph === 'remove') state.photos.splice(i, 1);
    if (b.dataset.ph === 'cover') state.photos.unshift(state.photos.splice(i, 1)[0]);
    if (b.dataset.ph === 'left' && i > 0) [state.photos[i - 1], state.photos[i]] = [state.photos[i], state.photos[i - 1]];
    if (b.dataset.ph === 'right' && i < state.photos.length - 1) [state.photos[i], state.photos[i + 1]] = [state.photos[i + 1], state.photos[i]];
    renderPhotos();
  });

  form.onsubmit = saveStay;
}

function openEditor(stay) {
  state.edit = stay;
  const form = $('#stayForm');
  form.reset();
  showErrors(form, {});
  $('#edErr').hidden = true;
  const st = stay?.approvalStatus || 'approved';
  const src = stay && st === 'approved' && stay.pendingRevision ? stay.pendingRevision : stay;
  $('#edTitle').textContent = stay ? (st === 'approved' ? 'Edit homestay (pending revision)' : 'Edit homestay') : 'Add a homestay';
  $('#saveBtn').textContent = 'Submit for review';
  $('#activeRow').hidden = !stay || st !== 'approved';
  const v = src || { category: 'homestay', guests: 2, beds: 1, baths: 1, type: 'Entire house', active: false, ownerName: state.me.name, ownerPhone: state.me.phone, amenities: ['Wi-Fi'] };
  for (const k of ['title', 'category', 'type', 'city', 'area', 'address', 'pincode', 'mapUrl', 'price', 'guests', 'beds', 'baths', 'about', 'ownerName']) if (form[k]) form[k].value = v[k] ?? '';
  form.ownerPhone.value = v.ownerPhone ? prettyPhone(v.ownerPhone) : '';
  form.active.checked = v.active !== false;
  $('#aboutCount').textContent = `${form.about.value.length} / 1500`;
  state.amen = new Set(v.amenities || []);
  state.photos = (v.images || []).map((url, i) => ({ url, key: `p${i}${Math.random().toString(36).slice(2, 6)}` }));
  updateUnit();
  renderAmen();
  renderPhotos();
  openModal($('#editor'));
  $('#editor').onclick = null; // don't lose edits on a stray backdrop click
  $('#editor .sheet').scrollTop = 0;
}

const unitOfForm = () => state.config.categories.find((c) => c.id === $('#stayForm').category.value)?.unit || 'night';
function updateUnit() {
  const monthly = unitOfForm() === 'month';
  const cat = state.config.categories.find((c) => c.id === $('#stayForm').category.value);
  $('#priceLbl').textContent = monthly ? 'Rent per month (₹)' : 'Price per night (₹)';
  $('#stayForm').price.min = monthly ? 2000 : 300;
  $('#stayForm').price.placeholder = monthly ? '18000' : '3500';
  $('#catHint').textContent = cat ? `${cat.line}${monthly ? ` Priced per month; guests book at least ${state.config.minMonthlyNights} days.` : ''}` : '';
  renderPreview();
}

function renderAmen() {
  const all = [...new Set([...AMENITIES, ...state.amen])];
  $('#amenChips').innerHTML = all.map((a) => `<button type="button" class="amen-chip" data-a="${esc(a)}" aria-pressed="${state.amen.has(a)}">${icon('check')}${esc(a)}</button>`).join('');
}

function renderPhotos() {
  $('#photos').innerHTML = state.photos.map((p, i) => `
    <div class="ph ${p.loading ? 'loading' : ''}" data-key="${p.key}" draggable="${!p.loading}">
      ${p.url ? `<img src="${esc(p.url.replace('w=1200', 'w=400'))}" alt="Photo ${i + 1}">` : ''}
      ${p.loading ? '<span class="bar"><i></i></span>' : `
        ${i === 0 ? '<span class="cover-tag">Cover</span>' : ''}
        <span class="ph-acts">
          ${i > 0 ? '<button type="button" data-ph="left" aria-label="Move photo left" title="Move left">◀</button>' : ''}
          ${i < state.photos.length - 1 ? '<button type="button" data-ph="right" aria-label="Move photo right" title="Move right">▶</button>' : ''}
          ${i ? `<button type="button" data-ph="cover" aria-label="Make cover photo" title="Make cover">${icon('star')}</button>` : ''}
          <button type="button" data-ph="remove" aria-label="Remove photo" title="Remove">${icon('close')}</button>
        </span>`}
    </div>`).join('');
  $('#drop').hidden = state.photos.length >= 12;
  renderPreview();
}

// Resize in the browser so uploads stay safely below Vercel's 4.5 MB body limit.
const MAX_UPLOAD_DATA_URL_LEN = 4_000_000;
async function shrink(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  for (const q of [0.85, 0.72, 0.58]) {
    const out = c.toDataURL('image/jpeg', q);
    if (out.length <= MAX_UPLOAD_DATA_URL_LEN) return out;
  }
  throw new Error('Image is too large even after compression. Choose a smaller photo.');
}

async function addFiles(files) {
  const room = 12 - state.photos.length;
  if (files.length > room) toast('Photo limit reached', `You can add ${room} more photo${room === 1 ? '' : 's'}.`, 'bad');
  for (const file of files.slice(0, room)) {
    const p = { key: `u${Math.random().toString(36).slice(2, 9)}`, loading: true, url: '' };
    state.photos.push(p);
    renderPhotos();
    try {
      const dataUrl = await shrink(file);
      p.url = dataUrl; // local preview while uploading
      renderPhotos();
      const { url } = await api('/api/uploads', { method: 'POST', body: { dataUrl } });
      p.url = url;
      p.loading = false;
    } catch (err) {
      state.photos = state.photos.filter((x) => x !== p);
      toast('Couldn’t upload a photo', err.message || file.name, 'bad');
    }
    renderPhotos();
  }
}

function renderPreview() {
  const f = $('#stayForm');
  const cover = state.photos.find((p) => p.url)?.url;
  $('#preview').innerHTML = `
    <div class="pv-img">${cover ? `<img src="${esc(cover.replace('w=1200', 'w=600'))}" alt="">` : 'Your cover photo'}</div>
    <div class="pv-body">
      <b>${esc(f.area.value || 'Area')}, ${esc(cityName(f.city.value) || 'Place')}</b>
      <span class="sub">${esc(f.title.value || 'Homestay name')}</span>
      <span class="sub">${esc(f.type.value)} · ${Number(f.guests.value) || 0} guests · ${Number(f.beds.value) || 0} bedroom${Number(f.beds.value) === 1 ? '' : 's'}</span>
      <span class="price"><b>${f.price.value ? inr(f.price.value) : '₹–'}</b> ${unitOfForm()}</span>
    </div>`;
}

async function saveStay(e, action = 'submit') {
  e?.preventDefault();
  const form = $('#stayForm');
  if (state.photos.some((p) => p.loading)) return toast('Photos still uploading', 'Wait a moment, then save.');
  const body = Object.fromEntries(new FormData(form));
  body.active = form.active.checked;
  body.action = action;
  body.amenities = [...state.amen];
  body.images = state.photos.map((p) => p.url);
  const btn = action === 'draft' ? $('#draftBtn') : $('#saveBtn');
  const label = btn.textContent;
  btn.disabled = true;
  btn.innerHTML = '<span class="spin"></span> Saving';
  $('#edErr').hidden = true;
  try {
    const saved = state.edit
      ? await api(`/api/host/stays/${state.edit.id}`, { method: 'PUT', body })
      : await api('/api/host/stays', { method: 'POST', body });
    state.stays = state.edit ? state.stays.map((x) => (x.id === saved.id ? saved : x)) : [saved, ...state.stays];
    state.flashStay = saved.id;
    closeModal($('#editor'));
    setView('stays');
    renderStays();
    renderStats();
    const msgTitle = action === 'draft' ? 'Saved as draft' : 'Submitted for review';
    const msgBody = saved.pendingRevision
      ? `${saved.title} edits saved. Your existing listing stays live until admin approves.`
      : action === 'draft'
        ? `${saved.title} is saved as a draft.`
        : `${saved.title} was sent to StayEaze admin for approval.`;
    toast(msgTitle, msgBody, 'ok');
  } catch (err) {
    $('#edErr').textContent = err.message;
    $('#edErr').hidden = false;
    showErrors(form, err.data?.errors);
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}
