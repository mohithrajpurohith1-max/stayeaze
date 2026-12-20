import { $, $$, api, esc, inr, fmtDate, icon, toast, ripples, reveal, splitWords, live, openModal, closeModal, whatsappPreview, reduceMotion, imgFallback, getMe, accountMenu, showErrors, prettyPhone } from './common.js';

const state = {
  cities: [], stays: [], city: null, category: null, sort: 'rec', config: {},
  checkIn: '', checkOut: '', guests: 1,
  favs: new Set(JSON.parse(localStorage.getItem('sj.favs') || '[]')),
  me: null,
  trips: [],
};
const cityOf = (id) => state.cities.find((c) => c.id === id);
// Dates are plain YYYY-MM-DD strings; do the maths in UTC so the user's time zone can't shift the day.
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const nights = (a, b) => (a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 86400000) : 0);
const catOf = (id) => (state.config.categories || []).find((k) => k.id === id);
const per = (s) => (s.unit === 'month' ? 'month' : 'night');
const minNights = (s) => (s.unit === 'month' ? state.config.minMonthlyNights || 30 : 1);
const costFor = (s, n) => (s.unit === 'month' ? Math.round((s.price * n) / 30) : s.price * n);
const fromText = (c) => (c.from ? `from ${inr(c.from)}` : 'No stays yet');

// ---------------- boot ----------------
init();
async function init() {
  ripples();
  $('.go').innerHTML = icon('search');
  $$('.step').forEach((b) => (b.innerHTML = icon(b.dataset.step === '1' ? 'plus' : 'minus')));
  $('#stayModal .close').innerHTML = icon('close');
  splitWords($('#heroTitle'));

  [state.cities, state.stays, state.config, state.me] = await Promise.all([api('/api/cities'), api('/api/stays'), api('/api/config'), getMe()]);
  renderAccount();

  renderChips();
  renderWhere();
  renderDeck();
  renderKinds();
  renderGrid(true);
  renderBento();
  renderHowPhone();
  setupSearch();
  setupHeader();
  await loadTrips();
  reveal();

  live({
    booking: (b) => {
      const prev = state.trips.find((t) => t.id === b.id);
      state.trips = [b, ...state.trips.filter((t) => t.id !== b.id)];
      renderTrips(b.id);
      if (prev && prev.status !== b.status) {
        if (b.status === 'accepted') toast('Your stay is confirmed', `${b.stay.title}: check WhatsApp for the payment QR.`, 'ok');
        else toast('Request declined', `${b.stay.title} isn't available for those dates.`, 'bad');
      }
    },
    stays: async () => {
      [state.cities, state.stays] = await Promise.all([api('/api/cities'), api('/api/stays')]);
      renderWhere(true);
      renderKinds(true);
      renderGrid();
    },
  });

  const want = new URLSearchParams(location.search).get('stay');
  if (want && state.stays.some((s) => s.id === want)) {
    history.replaceState(null, '', location.pathname);
    openStay(want);
  }
}

// ---------------- account ----------------
function renderAccount() {
  const box = $('#acct');
  const me = state.me;
  if (!me) {
    box.innerHTML = `<a class="host-link" href="/login?role=host&next=%2Fhost">Host login</a><a class="btn sm" href="/login">Log in</a>`;
    return;
  }
  const links = [{ href: '#trips', label: 'My trips' }];
  if (me.role === 'host') links.unshift({ href: '/host', label: 'Host dashboard' });
  if (me.role === 'admin') links.unshift({ href: '/admin', label: 'Admin dashboard' });
  accountMenu(box, me, links);
}
const loginUrl = (extra = '') => `/login?next=${encodeURIComponent('/' + extra)}`;

// ---------------- header ----------------
function setupHeader() {
  const top = $('#top');
  const onScroll = () => top.classList.toggle('scrolled', scrollY > 8);
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();
  $('#heroWhere').onclick = () => { scrollTo({ top: 0, behavior: 'smooth' }); setTimeout(() => togglePanel(true), reduceMotion ? 0 : 250); };
}

// ---------------- city chips ----------------
function renderChips() {
  const box = $('#chips');
  const items = [{ id: null, name: 'All stays' }, ...state.cities];
  box.insertAdjacentHTML('beforeend', items.map((c) => `
    <button class="chip" role="tab" data-city="${c.id ?? ''}" aria-selected="${state.city === c.id}">
      ${icon(c.id || 'all')}<span>${esc(c.name)}</span>
    </button>`).join(''));
  box.addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (b) setCity(b.dataset.city || null, { scroll: true });
  });
  addEventListener('resize', moveInk);
  requestAnimationFrame(moveInk);
  document.fonts?.ready.then(moveInk);
}
function moveInk() {
  const active = $(`.chip[aria-selected="true"]`) || $('.chip');
  const ink = $('.chip-ink');
  if (!active || !ink) return;
  const pad = 14;
  ink.style.width = `${active.offsetWidth - pad * 2}px`;
  ink.style.transform = `translateX(${active.offsetLeft + pad}px)`;
}

$('#stayModal .close').onclick = () => closeModal($('#stayModal'));

function setCity(id, { scroll = false } = {}) {
  state.city = id;
  $$('.chip').forEach((c) => c.setAttribute('aria-selected', String((c.dataset.city || null) === id)));
  moveInk();
  $('.chip[aria-selected="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  const city = cityOf(id);
  $('#whereVal').textContent = city ? city.name : 'Search destinations';
  $('#whereBtn').classList.toggle('filled', Boolean(city));
  renderGrid(true);
  if (scroll) $('#stays').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
}

// ---------------- where dropdown ----------------
function renderWhere(refresh = false) {
  $('#whereList').innerHTML = state.cities.map((c, i) => `
    <li class="wp-item" data-city="${c.id}" style="--i:${i}">
      <button type="button" class="wp-row" aria-expanded="false">
        <img src="${c.image.replace('w=1200', 'w=160')}" alt="" data-fallback>
        <span><b>${esc(c.name)}</b><small>${esc(c.region)} · ${c.count} stays</small></span>
        <span class="hint"><span class="again">Tap to see stays</span>${icon('chevron')}</span>
      </button>
      <div class="wp-more"><div><div class="inner">
        <p>${esc(c.blurb)}</p>
        <div class="facts"><span>Best for <b>${esc(c.bestFor)}</b></span><span>${c.from ? `From <b>${inr(c.from)}</b> a night` : 'No stays listed yet'}</span></div>
        <button type="button" class="btn sm" data-show="${c.id}">Show ${c.count} stays in ${esc(c.name)} ${icon('arrow')}</button>
      </div></div></div>
    </li>`).join('');
  imgFallback($('#whereList'));
  if (refresh) return;

  $('#whereBtn').onclick = () => togglePanel();
  $('#whereList').addEventListener('click', (e) => {
    const show = e.target.closest('[data-show]');
    if (show) return pickCity(show.dataset.show);
    const row = e.target.closest('.wp-row');
    if (!row) return;
    const item = row.parentElement;
    if (item.classList.contains('open')) return pickCity(item.dataset.city); // second click
    $$('.wp-item.open').forEach((x) => { x.classList.remove('open'); x.querySelector('.wp-row').setAttribute('aria-expanded', 'false'); });
    item.classList.add('open');
    row.setAttribute('aria-expanded', 'true');
    setTimeout(() => item.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 200);
  });
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#search')) togglePanel(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') togglePanel(false); });
}
function pickCity(id) {
  togglePanel(false);
  setCity(id, { scroll: true });
}
function togglePanel(force) {
  const panel = $('#wherePanel');
  const btn = $('#whereBtn');
  const open = force ?? panel.hidden;
  if (open && panel.hidden) {
    panel.hidden = false;
    panel.classList.remove('closing');
    btn.setAttribute('aria-expanded', 'true');
    // re-run the stagger
    $$('.wp-item', panel).forEach((li) => { li.style.animation = 'none'; li.offsetHeight; li.style.animation = ''; });
    const cur = state.city && $(`.wp-item[data-city="${state.city}"]`, panel);
    $$('.wp-item.open', panel).forEach((x) => x.classList.remove('open'));
    if (cur) { cur.classList.add('open'); cur.querySelector('.wp-row').setAttribute('aria-expanded', 'true'); }
  } else if (!open && !panel.hidden) {
    btn.setAttribute('aria-expanded', 'false');
    panel.classList.add('closing');
    setTimeout(() => { panel.hidden = true; panel.classList.remove('closing'); }, reduceMotion ? 0 : 200);
  }
}

// ---------------- search bar ----------------
function setupSearch() {
  const qIn = $('#qIn'), qOut = $('#qOut');
  qIn.min = today();
  qOut.min = addDays(today(), 1);
  qIn.onchange = () => {
    state.checkIn = qIn.value;
    qOut.min = qIn.value ? addDays(qIn.value, 1) : addDays(today(), 1);
    if (!qOut.value || qOut.value <= qIn.value) { qOut.value = qIn.value ? addDays(qIn.value, 2) : ''; state.checkOut = qOut.value; }
    if (!qOut.value) qOut.showPicker?.();
  };
  qOut.onchange = () => { state.checkOut = qOut.value; };
  $$('.step').forEach((b) => (b.onclick = () => {
    state.guests = Math.min(16, Math.max(1, state.guests + Number(b.dataset.step)));
    const o = $('#qGuests');
    o.textContent = state.guests;
    o.animate?.([{ transform: 'scale(1.4)' }, { transform: 'none' }], { duration: 350, easing: 'cubic-bezier(.34,1.56,.64,1)' });
    renderGrid();
  }));
  $('#search').onsubmit = (e) => {
    e.preventDefault();
    togglePanel(false);
    renderGrid(true);
    $('#stays').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' });
  };
  $('#sort').onchange = (e) => { state.sort = e.target.value; renderGrid(true); };
}

// ---------------- hero deck ----------------
function renderDeck() {
  const art = $('#heroArt');
  const order = ['goa', 'gokarna', 'dubai', 'udupi', 'bangalore', 'mangalore'].map(cityOf).filter(Boolean);
  art.innerHTML = order.map((c, i) => `
    <div class="deck-card" data-d="${i}" style="--d:${Math.min(i, 3)}" data-city="${c.id}">
      <img src="${c.image}" alt="" data-fallback ${i > 1 ? 'loading="lazy"' : ''}>
      <div class="cap"><span><b>${esc(c.name)}</b><small>${esc(c.region)}</small></span><span class="from">${fromText(c)}<br><small>${c.count} stays</small></span></div>
    </div>`).join('') + `<div class="deck-dots">${order.map((_, i) => `<i class="${i === 0 ? 'on' : ''}"></i>`).join('')}</div>`;
  imgFallback(art);

  let top = 0, timer;
  const cards = $$('.deck-card', art), dots = $$('.deck-dots i', art);
  const layout = () => cards.forEach((c, i) => { const d = (i - top + cards.length) % cards.length; c.dataset.d = d; c.style.setProperty('--d', Math.min(d, 3)); });
  const next = () => {
    const leaving = cards[top];
    leaving.classList.add('leaving');
    setTimeout(() => leaving.classList.remove('leaving'), 700);
    top = (top + 1) % cards.length;
    layout();
    dots.forEach((d, i) => { d.classList.remove('on'); if (i === top) { d.offsetWidth; d.classList.add('on'); } });
  };
  const start = () => { clearInterval(timer); if (!reduceMotion) timer = setInterval(next, 4200); };
  start();
  art.addEventListener('click', (e) => { const c = e.target.closest('.deck-card'); if (c) setCity(c.dataset.city, { scroll: true }); });
  art.addEventListener('pointermove', (e) => {
    const r = art.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
    const img = cards[top].querySelector('img');
    img.style.setProperty('--px', `${x * -18}px`); img.style.setProperty('--py', `${y * -18}px`);
  });
  art.addEventListener('pointerenter', () => clearInterval(timer));
  art.addEventListener('pointerleave', () => { cards[top].querySelector('img').style.cssText = ''; start(); });
}

// ---------------- stays grid ----------------
function visibleStays() {
  let list = state.stays.filter((s) => (!state.city || s.city === state.city) && (!state.category || s.category === state.category) && s.guests >= state.guests);
  const by = { low: (a, b) => a.price - b.price, high: (a, b) => b.price - a.price, rating: (a, b) => b.rating - a.rating };
  if (by[state.sort]) list = [...list].sort(by[state.sort]);
  return list;
}

function renderGrid(animate = false) {
  const list = visibleStays();
  const city = cityOf(state.city);
  const kind = catOf(state.category);
  $('#staysTitle').textContent = kind ? `${kind.name}${city ? ` in ${city.name}` : ''}` : city ? `Stays in ${city.name}` : 'All stays';
  $('#staysSub').textContent = `${list.length} place${list.length === 1 ? '' : 's'} to stay${city ? '' : ' across six destinations'}${state.guests > 1 ? ` for ${state.guests} guests` : ''}${kind?.unit === 'month' ? ' · priced per month' : ''}`;
  renderPills();

  const note = $('#cityNote');
  if (city) {
    note.hidden = false;
    note.innerHTML = `<img src="${city.image.replace('w=1200', 'w=500')}" alt="" data-fallback>
      <div><h3>${esc(city.name)}</h3><p>${esc(city.blurb)}</p><p class="best">Best for <b>${esc(city.bestFor)}</b></p></div>
      <button class="btn ghost sm" type="button" id="clearCity">See all places</button>`;
    note.style.animation = 'none'; note.offsetHeight; note.style.animation = '';
    $('#clearCity').onclick = () => setCity(null);
  } else note.hidden = true;

  const grid = $('#grid');
  if (!list.length) {
    grid.innerHTML = `<div class="empty" style="grid-column:1/-1">${icon('search')}${kind
      ? `No ${esc(kind.name.toLowerCase())}${city ? ` in ${esc(city.name)}` : ''}${state.guests > 1 ? ` for ${state.guests} guests` : ''} yet. Try another place or kind of stay.`
      : `No stays fit ${state.guests} guests here. Try fewer guests or another place.`}</div>`;
    return;
  }
  grid.innerHTML = list.map((s, i) => {
    const c = cityOf(s.city);
    return `<article class="card ${animate ? 'enter' : ''}" style="--i:${Math.min(i, 12)}" tabindex="0" data-id="${s.id}" aria-label="${esc(s.title)}, ${esc(c.name)}, ${inr(s.price)} a ${per(s)}">
      <div class="media">
        ${s.images.map((src, k) => `<img src="${src.replace('w=1200', 'w=700')}" alt="" class="${k === 0 ? 'on' : ''}" loading="lazy" data-fallback>`).join('')}
        ${s.unit === 'month' ? `<span class="tag monthly">${esc(catOf(s.category)?.name || 'Monthly')}</span>` : s.rating >= 4.9 ? '<span class="tag">Guest favourite</span>' : !s.rating ? '<span class="tag">New listing</span>' : ''}
        <button class="heart ${state.favs.has(s.id) ? 'on' : ''}" type="button" aria-label="Save" aria-pressed="${state.favs.has(s.id)}">${icon('heart')}</button>
        <div class="dots">${s.images.map((_, k) => `<i class="${k === 0 ? 'on' : ''}"></i>`).join('')}</div>
      </div>
      <div class="body">
        <div class="row1"><b>${esc(s.area)}, ${esc(c.name)}</b><span class="rating">${s.rating ? `${icon('star')}${s.rating.toFixed(2)}` : '<span class="new">New</span>'}</span></div>
        <span class="sub">${esc(s.title)}</span>
        <span class="sub">${esc(s.type)} · ${s.guests} guests · ${s.beds} bed${s.beds > 1 ? 'rooms' : 'room'}</span>
        <span class="price"><b>${inr(s.price)}</b> ${per(s)}</span>
      </div>
    </article>`;
  }).join('');
  imgFallback(grid);
}

$('#grid').addEventListener('pointermove', (e) => {
  const media = e.target.closest('.media');
  if (!media || e.pointerType !== 'mouse') return;
  const imgs = $$('img', media), dots = $$('.dots i', media);
  const r = media.getBoundingClientRect();
  const k = Math.min(imgs.length - 1, Math.floor(((e.clientX - r.left) / r.width) * imgs.length));
  imgs.forEach((im, i) => im.classList.toggle('on', i === k));
  dots.forEach((d, i) => d.classList.toggle('on', i === k));
});
$('#grid').addEventListener('click', (e) => {
  const heart = e.target.closest('.heart');
  if (heart) { e.stopPropagation(); return toggleFav(heart); }
  const card = e.target.closest('.card');
  if (card) openStay(card.dataset.id, card);
});
$('#grid').addEventListener('keydown', (e) => {
  const card = e.target.closest('.card');
  if (card && (e.key === 'Enter' || e.key === ' ') && e.target === card) { e.preventDefault(); openStay(card.dataset.id, card); }
});

function toggleFav(btn) {
  const id = btn.closest('.card').dataset.id;
  const on = !state.favs.has(id);
  on ? state.favs.add(id) : state.favs.delete(id);
  localStorage.setItem('sj.favs', JSON.stringify([...state.favs]));
  btn.classList.toggle('on', on);
  btn.setAttribute('aria-pressed', String(on));
  if (on && !reduceMotion) {
    for (let i = 0; i < 8; i++) {
      const p = document.createElement('span');
      const a = (i / 8) * Math.PI * 2;
      p.className = 'burst';
      p.style.cssText = `left:16px;top:16px;--x:${Math.cos(a) * 22}px;--y:${Math.sin(a) * 22}px`;
      btn.append(p);
      setTimeout(() => p.remove(), 600);
    }
  }
}

// ---------------- places bento ----------------
// ---------------- kinds of stay ----------------
function kindStats(k, list = state.stays) {
  const own = list.filter((s) => s.category === k.id);
  return { count: own.length, from: own.length ? Math.min(...own.map((s) => s.price)) : null };
}
function renderKinds(refresh = false) {
  const kinds = state.config.categories || [];
  $('#kindList').innerHTML = kinds.map((k, i) => {
    const st = kindStats(k);
    return `<li data-reveal style="--i:${i + 1}">
      <button type="button" class="kind-row ${state.category === k.id ? 'on' : ''}" data-kind="${k.id}" aria-pressed="${state.category === k.id}">
        <img class="kthumb" src="${k.image.replace('w=900', 'w=200')}" alt="" loading="lazy" data-fallback>
        <span class="kname"><b>${esc(k.name)}</b><small>${esc(k.line)}</small></span>
        <span class="kmeta">${st.from ? `<b>from ${inr(st.from)}</b><small>a ${k.unit} · ${st.count} stay${st.count === 1 ? '' : 's'}</small>` : '<small>None listed yet</small>'}</span>
        <span class="karrow">${icon('arrow')}</span>
      </button>
    </li>`;
  }).join('');
  imgFallback($('#kindList'));
  if (refresh) return;

  const art = $('#kindsArt');
  art.innerHTML = kinds.map((k, i) => `<figure class="kart ${i === 0 ? 'on' : ''}" data-kind="${k.id}">
      <img src="${k.image}" alt="" ${i ? 'loading="lazy"' : ''} data-fallback>
      <figcaption><b>${esc(k.name)}</b><span>${k.unit === 'month' ? 'Priced per month' : 'Priced per night'}</span></figcaption>
    </figure>`).join('');
  imgFallback(art);
  const show = (id) => $$('.kart', art).forEach((f) => f.classList.toggle('on', f.dataset.kind === id));
  $('#kindList').addEventListener('pointerover', (e) => { const r = e.target.closest('.kind-row'); if (r) show(r.dataset.kind); });
  $('#kindList').addEventListener('focusin', (e) => { const r = e.target.closest('.kind-row'); if (r) show(r.dataset.kind); });
  $('#kindList').addEventListener('click', (e) => { const r = e.target.closest('.kind-row'); if (r) setCategory(r.dataset.kind, { scroll: true }); });
  $('#kindPills').addEventListener('click', (e) => { const p = e.target.closest('[data-kind]'); if (p) setCategory(p.dataset.kind || null); });
}
function renderPills() {
  const inCity = state.stays.filter((s) => !state.city || s.city === state.city);
  const kinds = (state.config.categories || []).map((k) => ({ ...k, n: kindStats(k, inCity).count }));
  $('#kindPills').innerHTML = `<button type="button" role="tab" data-kind="" aria-selected="${!state.category}">All kinds <span>${inCity.length}</span></button>`
    + kinds.map((k) => `<button type="button" role="tab" data-kind="${k.id}" aria-selected="${state.category === k.id}" ${k.n ? '' : 'class="none"'}>${esc(k.name)} <span>${k.n}</span></button>`).join('');
}
function setCategory(id, { scroll = false } = {}) {
  state.category = id || null;
  $$('.kind-row').forEach((r) => { const on = r.dataset.kind === id; r.classList.toggle('on', on); r.setAttribute('aria-pressed', String(on)); });
  renderGrid(true);
  $('#kindPills [aria-selected="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  if (scroll) $('#stays').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
}

function renderBento() {
  const order = ['goa', 'udupi', 'gokarna', 'dubai', 'mangalore', 'bangalore'].map(cityOf).filter(Boolean);
  $('#bento').innerHTML = order.map((c, i) => `
    <button class="tile" type="button" data-city="${c.id}" data-reveal="scale" style="--i:${i}">
      <img src="${c.image}" alt="" loading="lazy" data-fallback>
      <span class="t"><b>${esc(c.name)}</b><small>${esc(c.bestFor)}</small><span class="go-line">See ${c.count} stays ${icon('arrow')}</span></span>
    </button>`).join('');
  imgFallback($('#bento'));
  $('#bento').onclick = (e) => { const t = e.target.closest('.tile'); if (t) setCity(t.dataset.city, { scroll: true }); };
}

function renderHowPhone() {
  const sample = {
    qr: '/assets/payment-qr.svg',
    from: state.config.businessNumber,
    text: `Hi Priya, your stay is confirmed! ✨\n\n*Om Beach villa with pool*\nOm Beach, Gokarna\n\nCheck-in: Fri, 9 Jan\nCheck-out: Sun, 11 Jan\n2 nights · 4 guests\n\nTotal: *₹15,600*\n\nTo lock in your booking, please pay using the QR code above.`,
  };
  $('#howPhone').innerHTML = whatsappPreview(sample, state.config.businessNumber);
}

// ---------------- stay details + booking ----------------
function openStay(id, card) {
  const s = state.stays.find((x) => x.id === id);
  const c = cityOf(s.city);
  const me = state.me || {};
  const canBook = me.role === 'guest';
  const ci = state.checkIn || '';
  const co = ci && (!state.checkOut || nights(ci, state.checkOut) < minNights(s)) ? addDays(ci, s.unit === 'month' ? minNights(s) : 2) : state.checkOut || '';
  const kind = catOf(s.category);
  const g = Math.min(state.guests, s.guests);

  const html = `
    <div class="gallery n${Math.min(s.images.length, 3)}">${s.images.slice(0, 3).map((src, i) => `<img src="${src}" alt="${i === 0 ? esc(s.title) : ''}" data-fallback>`).join('')}</div>
    <div class="stay-grid">
      <div class="stay-info">
        ${kind ? `<span class="kind-tag">${esc(kind.name)}${s.unit === 'month' ? ' · monthly' : ''}</span>` : ''}
        <h2 id="stayTitle">${esc(s.title)}</h2>
        <div class="where-line">
          <span>${icon('pin')}${esc(s.area)}, ${esc(c.name)}</span>
          <span><svg class="i star" viewBox="0 0 24 24"><path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.8z"/></svg>${s.rating ? `${s.rating.toFixed(2)} · ${s.reviews} reviews` : 'New listing'}</span>
        </div>
        <div class="facts-row">
          <span>${icon('home')}${esc(s.type)}</span>
          <span>${icon('users')}${s.guests} guests</span>
          <span>${icon('bed')}${s.beds} bedroom${s.beds > 1 ? 's' : ''}</span>
          <span>${icon('bath')}${s.baths} bath${s.baths > 1 ? 's' : ''}</span>
        </div>
        <div class="host-line"><span class="avatar">${esc(s.hostName.split(' ').map((p) => p[0]).join(''))}</span><div><b>Hosted by ${esc(s.hostName)}</b><small>Usually replies within a day</small></div></div>
        <p class="about">${esc(s.about)}</p>
        <ul class="amen">${s.amenities.map((a) => `<li>${icon('check')}${esc(a)}</li>`).join('')}</ul>
        <div class="city-blurb"><b>About ${esc(c.name)}.</b> ${esc(c.blurb)}</div>
      </div>
      <aside class="book" id="bookBox">
        <form id="bookForm" novalidate>
          <div style="display:grid;gap:14px">
            <div class="price-line"><b>${inr(s.price)}</b><span class="muted">${per(s)}</span></div>${s.unit === 'month' ? `<p class="fine">Minimum stay ${minNights(s)} days. Charged by the day after the first month.</p>` : ''}
            <div class="two">
              <label class="field" data-f="checkIn"><span>Check in</span><input class="input" type="date" name="checkIn" min="${today()}" value="${ci}" required></label>
              <label class="field" data-f="checkOut"><span>Check out</span><input class="input" type="date" name="checkOut" min="${addDays(ci || today(), minNights(s))}" value="${co}" required></label>
            </div>
            <label class="field" data-f="guests"><span>Guests</span>
              <select class="input" name="guests">${Array.from({ length: s.guests }, (_, i) => `<option ${i + 1 === g ? 'selected' : ''}>${i + 1}</option>`).join('')}</select>
            </label>
            ${canBook ? `<label class="field" data-f="name"><span>Your name</span><input class="input" name="name" autocomplete="name" value="${esc(me.name || '')}" required></label>
            <label class="field" data-f="phone"><span>WhatsApp number</span><input class="input" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="+91 98765 43210" value="${esc(me.phone ? prettyPhone(me.phone) : '')}" required></label>
            <label class="field" data-f="note"><span>Message to the host (optional)</span><textarea class="input" name="note" rows="2" placeholder="Arrival time, special requests"></textarea></label>` : ''}
            <div class="total" id="total" hidden><span></span><span></span></div>
            <p class="fine loyalty-est" id="loyaltyEst" hidden></p>
            <div class="form-err" id="formErr" hidden></div>
            ${canBook ? '<button class="btn accent lg block" type="submit" id="bookBtn">Request to book</button>'
              : state.me ? `<p class="login-ask">You're logged in as a ${me.role === 'host' ? 'homestay owner' : 'admin'}. Use a guest account to book.</p>`
              : `<a class="btn accent lg block" href="${loginUrl(`?stay=${s.id}`)}">Log in to request</a><a class="btn ghost block" href="/login?mode=signup&next=${encodeURIComponent(`/?stay=${s.id}`)}">Create a guest account</a>`}
            <p class="fine">You won't pay yet. The host confirms first, then we send a payment QR to your WhatsApp.</p>
          </div>
        </form>
      </aside>
    </div>`;

  const modal = $('#stayModal');
  const show = () => {
    $('#stayBody').innerHTML = html;
    imgFallback($('#stayBody'));
    if (card) card.querySelector('.media img.on').style.viewTransitionName = '';
    openModal(modal);
    modal.querySelector('.sheet').scrollTop = 0;
    wireBooking(s, c);
  };
  if (card && document.startViewTransition && !reduceMotion) {
    const im = card.querySelector('.media img.on');
    im.style.viewTransitionName = 'stay-hero';
    document.startViewTransition(show);
  } else show();
}

function wireBooking(s, c) {
  const form = $('#bookForm');
  const total = $('#total');
  const loyaltyEst = $('#loyaltyEst');
  const update = () => {
    const n = nights(form.checkIn.value, form.checkOut.value);
    total.hidden = n < minNights(s);
    if (loyaltyEst) loyaltyEst.hidden = true;
    if (n >= minNights(s)) {
      const sub = costFor(s, n);
      total.children[0].textContent = s.unit === 'month' ? `${inr(s.price)} a month × ${n} days` : `${inr(s.price)} × ${n} night${n > 1 ? 's' : ''}`;
      total.children[1].textContent = inr(sub);
      const loy = state.me?.role === 'guest' ? guestLoyalty() : null;
      if (loyaltyEst && loy?.eligible) {
        const disc = Math.round(sub * 0.1);
        loyaltyEst.textContent = `Loyalty milestone (#${loy.nextNumber}): 10% off (−${inr(disc)} → ${inr(sub - disc)}) will be applied if the host accepts.`;
        loyaltyEst.hidden = false;
      }
      total.animate?.([{ opacity: 0.4, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 300 });
    }
  };
  form.checkIn.addEventListener('change', () => {
    form.checkOut.min = addDays(form.checkIn.value || today(), minNights(s));
    if (!form.checkOut.value || nights(form.checkIn.value, form.checkOut.value) < minNights(s)) form.checkOut.value = addDays(form.checkIn.value, s.unit === 'month' ? minNights(s) : 2);
    update();
  });
  form.checkOut.addEventListener('change', update);
  update();

  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!$('#bookBtn')) return;
    $$('.field', form).forEach((f) => { f.classList.remove('has-error'); f.querySelector('.err')?.remove(); });
    $('#formErr').hidden = true;
    const btn = $('#bookBtn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spin"></span> Sending request';
    const body = Object.fromEntries(new FormData(form));
    body.stayId = s.id;
    try {
      const b = await api('/api/bookings', { method: 'POST', body });
      state.trips = [b, ...state.trips];
      renderTrips(b.id);
      $('#bookBox').innerHTML = `<div class="done">
        <span class="tick">${icon('check')}</span>
        <h3>Request sent</h3>
        <p>${esc(s.hostName)} will reply soon. Once they accept, you'll get a WhatsApp message on <b>${esc(body.phone)}</b> with your booking details and a payment QR.</p>
        <span class="code">${esc(b.code)}</span>
        <a class="btn ghost block" href="#trips" id="seeTrips">Track it in My trips</a>
      </div>`;
      $('#seeTrips').onclick = () => closeModal($('#stayModal'));
    } catch (err) {
      btn.disabled = false;
      btn.textContent = 'Request to book';
      $('#formErr').textContent = err.message;
      $('#formErr').hidden = false;
      showErrors(form, err.data?.errors);
    }
  };
}

// ---------------- my trips ----------------
function guestLoyalty() {
  const completedCount = state.trips.filter((t) => t.completed).length;
  const claimed = new Set(state.trips.filter((t) => t.status === 'accepted' && Number(t.loyaltyMilestone) > 0).map((t) => Number(t.loyaltyMilestone)));
  const nextNumber = completedCount + 1;
  const eligible = nextNumber % 5 === 0 && !claimed.has(nextNumber);
  const progress = completedCount % 5;
  return { completedCount, nextNumber, eligible, progress };
}

async function loadTrips() {
  if (state.me?.role === 'guest') {
    try { state.trips = await api('/api/bookings'); } catch { state.trips = []; }
  }
  renderTrips();
}
function renderTrips(flashId) {
  const list = $('#tripList');
  const count = $('#tripsCount');
  count.hidden = state.trips.length === 0;
  if (count.textContent !== String(state.trips.length)) { count.textContent = state.trips.length; count.classList.remove('bump'); count.offsetWidth; count.classList.add('bump'); }
  $('#trips').hidden = false;
  let bar = $('#loyaltyBar');
  if (state.me?.role === 'guest') {
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'loyaltyBar';
      bar.className = 'loyalty-bar';
      list.before(bar);
    }
    const { completedCount, eligible, progress } = guestLoyalty();
    const toNext = 5 - progress;
    bar.innerHTML = `<span><b>${completedCount}</b> completed booking${completedCount === 1 ? '' : 's'}</span>` +
      `<span>${eligible ? 'Milestone reached: your next accepted booking gets <b>10% off</b>!' : `${progress}/5 toward your next 10% loyalty reward (${toNext} more completed stay${toNext === 1 ? '' : 's'})`}</span>`;
    bar.hidden = false;
  } else if (bar) {
    bar.hidden = true;
  }
  if (!state.me) {
    list.innerHTML = `<div class="empty">${icon('calendar')}Log in to see your requests and bookings.<div style="margin-top:14px"><a class="btn sm" href="${loginUrl('#trips')}">Log in</a></div></div>`;
    return;
  }
  if (!state.trips.length) {
    list.innerHTML = `<div class="empty">${icon('calendar')}No trips yet. Requests you send will show up here with their status.</div>`;
    return;
  }
  const label = { pending: 'Waiting for host', accepted: 'Confirmed', rejected: 'Declined' };
  const msg = {
    pending: 'The host has your request. We’ll update this as soon as they reply.',
    accepted: 'Confirmed. Check WhatsApp for your booking details and payment QR.',
    rejected: 'The host couldn’t take this one. Try other dates or another stay.',
  };
  list.innerHTML = state.trips.map((t) => {
    const priceHtml = t.discountPercent > 0
      ? `<s>${inr(t.originalTotal)}</s> −${inr(t.discountAmount)} (${t.discountPercent}% loyalty) · <b>${inr(t.total)}</b>`
      : inr(t.total);
    const pillText = t.completed ? 'Completed' : label[t.status];
    return `
    <div class="trip ${t.id === flashId ? 'flash' : ''}" data-key="${t.id}">
      <img src="${t.stay?.image?.replace('w=1200', 'w=300') || ''}" alt="" data-fallback>
      <div>
        <b>${esc(t.stay?.title || 'Stay')}</b>
        <div class="meta">${esc(t.city?.name || '')} · ${fmtDate(t.checkIn)} to ${fmtDate(t.checkOut)} · ${t.guests} guest${t.guests > 1 ? 's' : ''} · ${priceHtml} · ${esc(t.code)}</div>
        <div class="msg">${msg[t.status]}${t.hostNote ? ` Host: “${esc(t.hostNote)}”` : ''}</div>
        ${t.stay?.address ? `<div class="addr">${icon('pin')}${esc(t.stay.address)}${t.stay.mapUrl ? ` · <a href="${esc(t.stay.mapUrl)}" target="_blank" rel="noopener">Open map</a>` : ''}</div>` : ''}
      </div>
      <span class="pill ${t.status}">${pillText}</span>
    </div>`;
  }).join('');
  imgFallback(list);
}
