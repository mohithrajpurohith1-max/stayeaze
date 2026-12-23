import { $, $$, api, esc, inr, fmtDate, ago, icon, toast, ripples, reveal, live, countTo, flip, openModal, closeModal, whatsappPreview, prettyPhone, reduceMotion, getMe, accountMenu, imgFallback } from './common.js';

const state = { me: null, bookings: [], notes: [], messages: [], cities: [], config: {}, owners: [], adminStays: [], feed: 'all', approvalFilter: 'pending_review', view: 'overview', open: new Set(), flash: new Set() };

init();
async function init() {
  ripples();
  $('#bell').insertAdjacentHTML('afterbegin', icon('bell'));
  $('#msgModal .close').innerHTML = icon('close');
  $('#reviewModal .close').innerHTML = icon('close');
  [state.me, state.bookings, state.notes, state.messages, state.cities, state.config, state.owners, state.adminStays] = await Promise.all([
    getMe(), api('/api/bookings'), api('/api/notifications'), api('/api/messages'), api('/api/cities'), api('/api/config'), api('/api/admin/owners'), api('/api/admin/stays'),
  ]);
  accountMenu($('#acct'), state.me, [{ href: '/', label: 'Guest site' }]);
  $('#oCity').insertAdjacentHTML('beforeend', state.cities.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join(''));
  ['oq', 'oCity'].forEach((id) => $(`#${id}`).addEventListener('input', () => renderOwners()));
  $('#views').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) setView(b.dataset.view); });
  $('#owners').addEventListener('click', (e) => {
    const head = e.target.closest('.owner-head');
    if (!head) return;
    const card = head.closest('.owner');
    const id = card.dataset.id;
    state.open.has(id) ? state.open.delete(id) : state.open.add(id);
    card.classList.toggle('open', state.open.has(id));
    head.setAttribute('aria-expanded', String(state.open.has(id)));
  });

  if (state.config.whatsappMode === 'simulated') {
    $('#modeNote').hidden = false;
    $('#modeNote').innerHTML = `${icon('chat')}<span>WhatsApp is in <b>simulated</b> mode. Messages are built exactly as guests would get them, with your payment QR, but nothing is sent yet. Add your WhatsApp Business API details to go live (see README).</span>`;
  }
  $('#waMode').textContent = state.config.whatsappMode === 'live' ? 'Live' : 'Simulated';
  $('#waMode').className = `pill ${state.config.whatsappMode}`;
  $('#fCity').insertAdjacentHTML('beforeend', state.cities.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join(''));

  $('#feedTabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]');
    if (!b) return;
    state.feed = b.dataset.f;
    $$('#feedTabs [data-f]').forEach((t) => t.setAttribute('aria-selected', String(t === b)));
    moveThumb();
    renderFeed(true);
  });
  $('#approvalTabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ap]');
    if (!b) return;
    state.approvalFilter = b.dataset.ap;
    $$('#approvalTabs [data-ap]').forEach((t) => t.setAttribute('aria-selected', String(t === b)));
    moveThumb();
    renderApprovals();
  });
  $('#approvalsList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-review]');
    if (btn) openStayReview(btn.dataset.review);
  });
  $('#reviewModal .close').onclick = () => closeModal($('#reviewModal'));
  $('#readAll').onclick = markRead;
  $('#bell').onclick = () => { $('#feedBox').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' }); setTimeout(markRead, 600); };
  ['q', 'fCity', 'fStatus'].forEach((id) => $(`#${id}`).addEventListener('input', renderTable));
  addEventListener('resize', moveThumb);
  document.fonts?.ready.then(moveThumb);
  if (location.hash === '#owners') setView('owners', false);
  if (location.hash === '#approvals') setView('approvals', false);
  addEventListener('scroll', () => $('#bar').classList.toggle('scrolled', scrollY > 6), { passive: true });

  renderAll(true);
  renderApprovals();
  renderOwners();
  moveThumb();
  reveal();

  live({
    booking: (b) => {
      state.bookings = [b, ...state.bookings.filter((x) => x.id !== b.id)].sort((x, y) => y.createdAt.localeCompare(x.createdAt));
      state.flash.add(b.id);
      renderStats(); renderBars(); renderTable();
    },
    notification: (n) => {
      state.notes = [n, ...state.notes.filter((x) => x.id !== n.id)].sort((x, y) => y.updatedAt.localeCompare(x.updatedAt));
      state.flash.add(n.id);
      renderFeed(false, n.id);
      renderBadge(true);
      const tone = n.status === 'accepted' ? 'ok' : n.status === 'rejected' ? 'bad' : '';
      toast(n.title, n.text, tone);
    },
    message: (m) => { state.messages = [m, ...state.messages.filter((x) => x.id !== m.id)]; renderOutbox(m.id); },
    owners: refreshOwners,
    stays: refreshOwners,
    'notifications-read': () => { state.notes.forEach((n) => (n.read = true)); $$('.note-item').forEach((el) => el.classList.add('read')); renderBadge(); },
  }, $('#live'));
  setInterval(() => $$('[data-ago]').forEach((el) => (el.textContent = ago(el.dataset.ago))), 30000);
}

function moveThumb() {
  for (const tabs of [$('#feedTabs'), $('#approvalTabs'), $('#views')]) {
    if (!tabs) continue;
    const a = $('[aria-selected="true"]', tabs);
    const t = $('.thumb', tabs);
    if (!a || !t || !a.offsetWidth) continue;
    t.style.left = '4px';
    t.style.width = `${a.offsetWidth}px`;
    t.style.transform = `translateX(${a.offsetLeft - 4}px)`;
  }
}

function setView(view, push = true) {
  state.view = view;
  $$('#views [data-view]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === view)));
  $('#viewOverview').hidden = view !== 'overview';
  $('#viewApprovals').hidden = view !== 'approvals';
  $('#viewOwners').hidden = view !== 'owners';
  $('#pageTitle').textContent = view === 'owners' ? 'Owners and homestays' : view === 'approvals' ? 'Property approvals' : 'Overview';
  $('#pageSub').textContent = view === 'owners'
    ? 'Every homestay owner, their listings and private contact details. Only admins see this page.'
    : view === 'approvals'
      ? 'Review new homestay submissions and pending edits before they appear to guests.'
      : 'Every request across your stays, as it happens. Hosts decide; you see the outcome here.';
  moveThumb();
  if (push) history.replaceState(null, '', view === 'owners' ? '#owners' : view === 'approvals' ? '#approvals' : location.pathname);
  if (view === 'owners') renderOwners(true);
  if (view === 'approvals') renderApprovals();
}

let ownersTimer;
function refreshOwners() {
  clearTimeout(ownersTimer);
  ownersTimer = setTimeout(async () => {
    [state.owners, state.adminStays] = await Promise.all([api('/api/admin/owners'), api('/api/admin/stays')]);
    renderOwners();
    renderApprovals();
  }, 150);
}

function renderApprovals() {
  const all = state.adminStays || [];
  const pendingCount = all.filter((s) => s.effectiveStatus === 'pending_review').length;
  $('#nApprovals').textContent = pendingCount;
  const list = all.filter((s) => state.approvalFilter === 'all' || s.effectiveStatus === state.approvalFilter);
  const pillMap = {
    draft: { cls: 'simulated', text: 'Draft' },
    pending_review: { cls: 'pending', text: 'Pending review' },
    approved: { cls: 'accepted', text: 'Approved' },
    rejected: { cls: 'rejected', text: 'Rejected' },
  };
  $('#approvalsList').innerHTML = list.length ? list.map((s) => {
    const rev = s.pendingRevision;
    const view = rev && rev.status === 'pending_review' ? rev : s;
    const p = pillMap[s.effectiveStatus] || pillMap.approved;
    const isRev = Boolean(rev && rev.status === 'pending_review');
    return `
      <article class="ap-card">
        <img src="${esc((view.images?.[0] || '').replace('w=1200', 'w=400'))}" alt="" data-fallback>
        <div class="ap-main">
          <b>${esc(view.title)} ${isRev ? '<span class="lock-tag">Revision</span>' : ''}</b>
          <span class="ap-sub">${esc(view.type)} · ${esc(view.area)}, ${esc(cityName(view.city))} · ${inr(view.price)} / ${s.unit === 'month' ? 'month' : 'night'}</span>
          <span class="ap-sub">Host: <b>${esc(s.host?.name || s.ownerName)}</b> (${esc(prettyPhone(s.host?.phone || s.ownerPhone))}) · ${view.images?.length || 0} photo${(view.images?.length || 0) === 1 ? '' : 's'}</span>
          ${s.rejectionReason && s.effectiveStatus === 'rejected' ? `<small style="color:var(--bad)">Reason: ${esc(s.rejectionReason)}</small>` : ''}
        </div>
        <div class="ap-side">
          <span class="pill ${p.cls}">${p.text}</span>
          <button class="btn sm" type="button" data-review="${s.id}">Inspect & review</button>
        </div>
      </article>`;
  }).join('') : `<div class="empty">${icon('home')}No properties in this state.</div>`;
  imgFallback($('#approvalsList'));
}

function openStayReview(stayId) {
  const s = state.adminStays.find((x) => x.id === stayId);
  if (!s) return;
  const isRev = (s.approvalStatus || 'approved') === 'approved' && s.pendingRevision?.status === 'pending_review';
  const d = isRev ? s.pendingRevision : s;
  const canDecide = s.effectiveStatus === 'pending_review';
  $('#reviewBody').innerHTML = `
    <h2>${esc(d.title)} ${isRev ? '<span class="lock-tag">Proposed revision</span>' : ''}</h2>
    <p class="muted">${esc(d.type)} · ${esc(d.area)}, ${esc(cityName(d.city))} · ${inr(d.price)} / ${s.unit === 'month' ? 'month' : 'night'} · ${d.guests} guests · ${d.beds} beds · ${d.baths} baths</p>
    ${isRev ? `<p class="rev-note" style="margin-top:10px;padding:10px 12px;border-radius:12px;background:var(--wait-soft);color:#6b4a10;font-size:13.5px">Live listing currently shows: <b>${esc(s.title)}</b> (${inr(s.price)}). Approving replaces the live listing with this revision.</p>` : ''}
    <div class="rev-photos">${(d.images || []).map((u) => `<img src="${esc(u.replace('w=1200', 'w=600'))}" alt="" data-fallback>`).join('')}</div>
    <div class="rev-grid">
      <div class="rev-box">
        <b>Property details</b>
        <p>${esc(d.about)}</p>
        <div><b>Amenities:</b> ${esc((d.amenities || []).join(', ') || 'None')}</div>
        <div><b>Address:</b> ${esc([d.address, d.pincode].filter(Boolean).join(', '))}</div>
        ${d.mapUrl ? `<div><a href="${esc(d.mapUrl)}" target="_blank" rel="noopener">Open map link</a></div>` : ''}
      </div>
      <div class="rev-box">
        <b>Host & owner details</b>
        <div><b>Host account:</b> ${esc(s.host?.name || '')} (${esc(prettyPhone(s.host?.phone || ''))})</div>
        ${s.host?.email ? `<div><b>Email:</b> ${esc(s.host.email)}</div>` : ''}
        <div><b>Owner contact:</b> ${esc(d.ownerName)} · ${esc(prettyPhone(d.ownerPhone))}</div>
        <div><b>Status:</b> ${esc(s.effectiveStatus)}</div>
        ${s.rejectionReason ? `<div style="color:var(--bad)"><b>Last rejection reason:</b> ${esc(s.rejectionReason)}</div>` : ''}
      </div>
    </div>
    ${canDecide ? `
      <div class="rev-actions">
        <label class="field"><span>Rejection reason <em class="muted">(required if rejecting)</em></span><textarea class="input" id="revReason" rows="2" maxlength="500" placeholder="Explain what the host needs to fix"></textarea></label>
        <div class="form-err" id="revErr" hidden></div>
        <div class="rev-btns">
          <button class="btn ok" type="button" id="apApprove">${icon('check')}Approve ${isRev ? 'revision' : 'property'}</button>
          <button class="btn ghost" type="button" id="apReject" style="color:var(--bad);border-color:var(--bad-soft)">${icon('x')}Reject with reason</button>
        </div>
      </div>` : ''}`;
  imgFallback($('#reviewBody'));
  if (canDecide) {
    const decide = async (decision) => {
      const reason = $('#revReason').value.trim();
      $('#revErr').hidden = true;
      $('#apApprove').disabled = true;
      $('#apReject').disabled = true;
      try {
        await api(`/api/admin/stays/${s.id}/decision`, { method: 'POST', body: { decision, reason } });
        [state.owners, state.adminStays] = await Promise.all([api('/api/admin/owners'), api('/api/admin/stays')]);
        renderApprovals();
        renderOwners();
        closeModal($('#reviewModal'));
        toast(decision === 'approved' ? 'Property approved' : 'Property rejected', d.title, decision === 'approved' ? 'ok' : '');
      } catch (err) {
        $('#revErr').textContent = err.message;
        $('#revErr').hidden = false;
        $('#apApprove').disabled = false;
        $('#apReject').disabled = false;
      }
    };
    $('#apApprove').onclick = () => decide('approved');
    $('#apReject').onclick = () => decide('rejected');
  }
  openModal($('#reviewModal'));
}

const cityName = (id) => state.cities.find((c) => c.id === id)?.name || id;
const initialsOf = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('');

function renderOwners(animate = false) {
  const q = $('#oq').value.trim().toLowerCase();
  const city = $('#oCity').value;
  const all = state.owners;
  const allStays = all.flatMap((o) => o.stays);
  $('#nOwners').textContent = all.length;
  countTo($('#oOwners'), all.length);
  countTo($('#oStays'), allStays.length);
  countTo($('#oReq'), allStays.reduce((t, s) => t + s.bookings, 0));
  countTo($('#oValue'), all.reduce((t, o) => t + o.value, 0), { money: true });
  const hidden = allStays.filter((s) => !s.active).length;
  $('#oStaysSub').textContent = `${allStays.length - hidden} listed${hidden ? `, ${hidden} hidden` : ''}`;

  const ownerHit = (o) => !q || [o.name, o.phone, o.email].join(' ').toLowerCase().includes(q);
  const stayHit = (s) => !q || [s.title, s.address, s.area, s.ownerName, s.ownerPhone, cityName(s.city)].join(' ').toLowerCase().includes(q);
  const list = all
    .map((o) => ({ ...o, shown: o.stays.filter((s) => (!city || s.city === city) && (ownerHit(o) || stayHit(s))) }))
    .filter((o) => o.shown.length || (!city && ownerHit(o)));

  const box = $('#owners');
  if (!list.length) {
    box.innerHTML = `<div class="empty">${icon('users')}${all.length ? 'No owners match that search.' : 'No homestay owners yet. They appear here when someone creates a host account.'}</div>`;
    return;
  }
  box.innerHTML = list.map((o, i) => {
    const open = state.open.has(o.id) || Boolean(q || city);
    return `<article class="owner card-box ${open ? 'open' : ''} ${animate ? 'anim' : ''}" data-id="${o.id}" style="--i:${i}">
      <button class="owner-head" type="button" aria-expanded="${open}">
        <span class="avatar lg">${esc(initialsOf(o.name))}</span>
        <span class="o-main"><b>${esc(o.name)}</b><small>Owner since ${fmtDate(o.createdAt, { day: 'numeric', month: 'short', year: 'numeric' })}</small></span>
        <span class="o-contact"><span>${icon('chat')}${esc(prettyPhone(o.phone))}</span>${o.email ? `<span>${esc(o.email)}</span>` : ''}</span>
        <span class="o-nums"><span><b>${o.stays.length}</b> homestay${o.stays.length === 1 ? '' : 's'}</span><span><b>${o.bookings}</b> requests</span><span><b>${inr(o.value)}</b> confirmed</span></span>
        <span class="o-chev">${icon('chevron')}</span>
      </button>
      <div class="owner-body"><div>
        ${o.shown.length ? `<div class="table-scroll"><table class="tbl o-tbl">
          <thead><tr><th>Homestay</th><th>Full address</th><th>Owner contact <span class="lock-tag">Private</span></th><th class="num">Price</th><th>Size</th><th>Requests</th><th>Status</th></tr></thead>
          <tbody>${o.shown.map((s) => `<tr>
            <td><div class="o-stay"><img src="${esc((s.images[0] || '').replace('w=1200', 'w=200'))}" alt="" data-fallback><span><b>${esc(s.title)}</b><small>${esc(s.type)} · ${esc(cityName(s.city))} · ${s.images.length} photo${s.images.length === 1 ? '' : 's'}</small></span></div></td>
            <td>${esc(s.address)}${s.pincode ? ` ${esc(s.pincode)}` : ''}${s.mapUrl ? `<small><a href="${esc(s.mapUrl)}" target="_blank" rel="noopener">Map link</a></small>` : ''}</td>
            <td>${esc(s.ownerName || o.name)}<small>${esc(prettyPhone(s.ownerPhone || o.phone))}</small></td>
            <td class="num">${inr(s.price)}<small>${s.unit === 'month' ? 'a month' : 'a night'}</small></td>
            <td>${s.guests} guests<small>${s.beds} bd · ${s.baths} ba</small></td>
            <td>${s.bookings}<small>${s.accepted} accepted · ${s.pending} waiting</small></td>
            <td><span class="pill ${s.active ? 'accepted' : 'simulated'}">${s.active ? 'Listed' : 'Hidden'}</span></td>
          </tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="padding:4px 0 8px">No homestays added yet.</p>'}
      </div></div>
    </article>`;
  }).join('');
  imgFallback(box);
}

function renderAll(first) { renderStats(); renderBadge(); renderFeed(first); renderOutbox(); renderBars(); renderTable(); }

function renderStats() {
  const b = state.bookings;
  const by = (s) => b.filter((x) => x.status === s);
  const decided = by('accepted').length + by('rejected').length;
  countTo($('#sTotal'), b.length);
  countTo($('#sPending'), by('pending').length);
  countTo($('#sAccepted'), by('accepted').length);
  countTo($('#sRejected'), by('rejected').length);
  countTo($('#sValue'), by('accepted').reduce((t, x) => t + x.total, 0), { money: true });
  const oldest = by('pending').at(-1);
  $('#sOldest').textContent = oldest ? `oldest sent ${ago(oldest.createdAt)}` : 'all answered';
  $('#sRate').textContent = decided ? `${Math.round((by('accepted').length / decided) * 100)}% of answered requests` : 'none answered yet';
}

function renderBadge(ring = false) {
  const n = state.notes.filter((x) => !x.read).length;
  const badge = $('#badge');
  badge.hidden = n === 0;
  if (badge.textContent !== String(n)) { badge.textContent = n; badge.style.animation = 'none'; badge.offsetWidth; badge.style.animation = ''; }
  document.title = n ? `(${n}) StayEaze · Admin` : 'StayEaze · Admin';
  if (ring && !reduceMotion) { const b = $('#bell'); b.classList.remove('ring'); b.offsetWidth; b.classList.add('ring'); }
}

function noteHTML(n) {
  const ic = { pending: 'bell', accepted: 'check', rejected: 'x', listed: 'home' }[n.status];
  const updated = n.updatedAt !== n.createdAt && n.kind !== 'stay' && n.kind !== 'owner';
  const isListing = n.kind === 'stay' || n.kind === 'owner';
  const msg = state.messages.find((m) => m.bookingId === n.bookingId);
  return `<li class="note-item ${n.status} ${n.read ? 'read' : ''} ${state.flash.has(n.id) ? 'flash' : ''}" data-key="${n.id}">
    <span class="ic">${icon(ic, `i ${state.flash.has(n.id) ? 'morph' : ''}`)}</span>
    <div>
      <b>${esc(n.title)}</b>
      <p>${esc(n.text)}</p>
      <div class="when">
        <span data-ago="${n.updatedAt}">${ago(n.updatedAt)}</span>
        ${updated ? `<span class="upd">Updated from “new request”</span>` : ''}
        ${msg ? `<button class="link-btn" data-msg="${n.bookingId}">View WhatsApp message</button>` : ''}${isListing ? '<button class="link-btn" data-owners>See owners</button>' : ''}
      </div>
    </div>
    <div class="right"><span class="pill ${n.status}">${{ pending: 'Waiting', accepted: 'Accepted', rejected: 'Declined', listed: n.kind === 'owner' ? 'New owner' : 'Listing' }[n.status]}</span><span class="unread" aria-label="${n.read ? '' : 'Unread'}"></span></div>
  </li>`;
}

function renderFeed(animate = false, changedId) {
  const list = state.notes.filter((n) => state.feed === 'all' || n.status === state.feed);
  const feed = $('#feed');
  const draw = () => {
    feed.innerHTML = list.length ? list.map(noteHTML).join('') : `<li class="empty">${icon('bell')}No notifications${state.feed === 'all' ? ' yet. They appear here the moment a guest sends a request.' : ' here.'}</li>`;
  };
  if (changedId && !reduceMotion) flip(feed, draw);
  else draw();
  if (animate && !reduceMotion) $$('.note-item', feed).forEach((el, i) => el.animate([{ opacity: 0, transform: 'translateX(-12px)' }, { opacity: 1, transform: 'none' }], { duration: 500, delay: i * 35, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' }));
  state.flash.clear();
}
$('#feed').addEventListener('click', (e) => { const b = e.target.closest('[data-msg]'); if (b) showMessage(b.dataset.msg); if (e.target.closest('[data-owners]')) { setView('owners'); scrollTo({ top: 0, behavior: 'smooth' }); } });

async function markRead() {
  if (!state.notes.some((n) => !n.read)) return;
  state.notes.forEach((n) => (n.read = true));
  $$('.note-item').forEach((el, i) => setTimeout(() => el.classList.add('read'), i * 40));
  renderBadge();
  try { await api('/api/notifications/read', { method: 'POST' }); } catch { /* next load will reconcile */ }
}

function renderOutbox(newId) {
  const box = $('#outbox');
  if (!state.messages.length) { box.innerHTML = `<li class="empty">${icon('chat')}Messages to guests appear here after a host decides.</li>`; return; }
  box.innerHTML = state.messages.slice(0, 30).map((m) => {
    const b = state.bookings.find((x) => x.id === m.bookingId);
    return `<li class="${m.id === newId ? 'new' : ''}"><button type="button" data-msg="${m.bookingId}">
      <span class="wa">${icon('chat')}</span>
      <span><b>${esc(b?.name || prettyPhone(m.to))} · ${m.kind === 'confirmation' ? 'Confirmation + QR' : 'Decline note'}</b><small>${esc(prettyPhone(m.to))} · <span data-ago="${m.createdAt}">${ago(m.createdAt)}</span></small></span>
      <span class="pill ${m.status}">${m.status === 'simulated' ? 'Simulated' : m.status}</span>
    </button></li>`;
  }).join('');
}
$('#outbox').addEventListener('click', (e) => { const b = e.target.closest('[data-msg]'); if (b) showMessage(b.dataset.msg); });

function renderBars() {
  const rows = state.cities.map((c) => {
    const l = state.bookings.filter((b) => b.city?.id === c.id);
    return { c, a: l.filter((b) => b.status === 'accepted').length, p: l.filter((b) => b.status === 'pending').length, r: l.filter((b) => b.status === 'rejected').length, t: l.length };
  });
  const max = Math.max(1, ...rows.map((r) => r.t));
  $('#bars').innerHTML = rows.map((r) => `<li><span>${esc(r.c.name)}</span>
    <span class="track" title="${r.a} accepted, ${r.p} waiting, ${r.r} declined"><i class="a" style="width:0" data-w="${(r.a / max) * 100}"></i><i class="p" style="width:0" data-w="${(r.p / max) * 100}"></i><i class="r" style="width:0" data-w="${(r.r / max) * 100}"></i></span>
    <b>${r.t}</b></li>`).join('') +
    `<li class="bars-key" style="display:flex"><span><i style="background:var(--ok)"></i>Accepted</span><span><i style="background:#e0b25c"></i>Waiting</span><span><i style="background:#d9a49c"></i>Declined</span></li>`;
  requestAnimationFrame(() => requestAnimationFrame(() => $$('#bars .track i').forEach((i) => (i.style.width = `${i.dataset.w}%`))));
}

function renderTable() {
  const q = $('#q').value.trim().toLowerCase();
  const city = $('#fCity').value, status = $('#fStatus').value;
  const list = state.bookings.filter((b) =>
    (!city || b.city?.id === city) && (!status || b.status === status) &&
    (!q || [b.name, b.code, b.stay?.title, b.stay?.hostName, b.phone].join(' ').toLowerCase().includes(q)));
  const label = { pending: 'Waiting', accepted: 'Accepted', rejected: 'Declined' };
  $('#rows').innerHTML = list.length ? list.map((b) => `<tr class="${state.flash.has(b.id) ? 'flash' : ''}">
      <td><span class="code">${esc(b.code)}</span><small>${ago(b.createdAt)}</small></td>
      <td>${esc(b.name)}<small>${esc(prettyPhone(b.phone))}</small></td>
      <td>${esc(b.stay?.title)}<small>${esc(b.city?.name)}</small></td>
      <td>${fmtDate(b.checkIn)} – ${fmtDate(b.checkOut)}<small>${b.unit === 'month' ? `${b.nights} days, monthly` : `${b.nights} night${b.nights > 1 ? 's' : ''}`} · ${b.guests} guest${b.guests > 1 ? 's' : ''}</small></td>
      <td class="num">${inr(b.total)}${b.discountPercent > 0 ? `<small>${b.discountPercent}% loyalty · was ${inr(b.originalTotal)} (−${inr(b.discountAmount)})</small>` : ''}</td>
      <td>${esc(b.stay?.hostName)}</td>
      <td><span class="pill ${b.status}">${b.completed ? 'Completed' : label[b.status]}</span></td>
    </tr>`).join('') : `<tr><td colspan="7"><div class="empty">${icon('search')}${state.bookings.length ? 'No bookings match those filters.' : 'No bookings yet.'}</div></td></tr>`;
  const total = list.reduce((t, b) => t + (b.status === 'accepted' ? b.total : 0), 0);
  $('#tblFoot').textContent = `Showing ${list.length} of ${state.bookings.length} bookings · ${inr(total)} accepted in this view`;
}

function showMessage(bookingId) {
  const m = state.messages.find((x) => x.bookingId === bookingId);
  const b = state.bookings.find((x) => x.id === bookingId);
  if (!m) return toast('No message yet', 'The host hasn’t decided on this request.');
  $('#msgBody').innerHTML = `${whatsappPreview(m, state.config.businessNumber)}
    <div class="meta">
      <h2>${m.kind === 'confirmation' ? 'Confirmation with payment QR' : 'Decline message'}</h2>
      <span class="pill ${m.status}">${m.status === 'simulated' ? 'Simulated, not delivered' : m.status}</span>
      <dl>
        <dt>To</dt><dd>${esc(prettyPhone(m.to))}</dd>
        <dt>From</dt><dd>${esc(m.from)}</dd>
        <dt>Guest</dt><dd>${esc(b?.name || '')}</dd>
        <dt>Booking</dt><dd>${esc(b?.code || '')} · ${b?.discountPercent > 0 ? `${inr(b.total)} (was ${inr(b.originalTotal)}, ${b.discountPercent}% loyalty −${inr(b.discountAmount)})` : inr(b?.total)}</dd>
        <dt>Host</dt><dd>${esc(b?.stay?.hostName || '')}</dd>
        <dt>Time</dt><dd>${new Date(m.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</dd>
      </dl>
      ${m.error ? `<p class="muted">Error: ${esc(m.error)}</p>` : ''}
    </div>`;
  openModal($('#msgModal'));
}
$('#msgModal .close').onclick = () => closeModal($('#msgModal'));
