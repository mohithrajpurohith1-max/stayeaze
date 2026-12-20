// StayEaze: guest, host and admin pages with accounts and live updates. No dependencies; run `node server.js`.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const seed = require('./server/seed');
const store = require('./server/store');
const auth = require('./server/auth');
const whatsapp = require('./server/whatsapp');

const { cities, categories } = seed;
const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');
const UPLOADS = path.join(PUBLIC, 'uploads');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2',
};
const STAY_TYPES = ['Entire house', 'Apartment', 'Villa', 'Cottage', 'Bungalow', 'Private room', 'Farmstay', 'Hut', 'Cabin', 'Serviced suite', 'Resort suite', 'Studio', 'PG room', 'Shared room', 'Co-living room'];
const MIN_MONTHLY_NIGHTS = 30;

// ---------- first run: demo accounts and sample stays ----------
(function firstRun() {
  const { db } = store;
  const now = new Date().toISOString();
  if (!db.users.length) {
    db.users.push({ ...seed.admin, role: 'admin', password: auth.hashPassword(seed.DEMO_ADMIN_PASSWORD), createdAt: now });
    for (const h of Object.values(seed.hosts)) db.users.push({ ...h, role: 'host', password: auth.hashPassword(seed.DEMO_HOST_PASSWORD), createdAt: '2026-12-01T09:00:00.000Z' });
  }
  if (!db.stays.length) db.stays = structuredClone(seed.stays);
  // Older databases: give every stay a kind of stay, add the new sample stays once, and rename the admin.
  if ((db.seedVersion || 1) < 2) {
    const kindOf = Object.fromEntries(seed.stays.map((s) => [s.id, s.category]));
    for (const s of db.stays) if (!s.category) s.category = kindOf[s.id] || (s.type === 'Villa' ? 'villa' : s.type === 'Farmstay' ? 'farmstay' : 'homestay');
    if (db.stays.some((s) => /^s\d+$/.test(s.id))) for (const s of seed.stays) if (!db.stays.some((x) => x.id === s.id)) db.stays.push(structuredClone(s));
    const a = db.users.find((u) => u.id === 'admin');
    if (a && a.name === 'Sojourn Admin') a.name = seed.admin.name;
    db.seedVersion = 2;
  }
  fs.mkdirSync(UPLOADS, { recursive: true });
  store.save();
})();

// ---------- live events (Server-Sent Events), filtered per viewer ----------
const clients = new Set();
function broadcast(type, makeData, canSee = () => true) {
  for (const c of clients) {
    if (!canSee(c.user)) continue;
    const data = typeof makeData === 'function' ? makeData(c.user) : makeData;
    c.res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  }
}
setInterval(() => { for (const c of clients) c.res.write(': ping\n\n'); }, 25000);

// ---------- helpers ----------
const json = (res, code, data) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};
const readBody = (req, limit = 1e5) => new Promise((resolve, reject) => {
  const ct = String(req.headers['content-type'] || '');
  if (!ct.includes('application/json')) return reject(new Error('Send JSON'));
  let raw = '';
  req.on('data', (c) => { raw += c; if (raw.length > limit) { reject(new Error('Too large')); req.destroy(); } });
  req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new Error('Invalid JSON')); } });
  req.on('error', reject);
});
const db = () => store.db;
const stayById = (id) => db().stays.find((s) => s.id === id);
const cityById = (id) => cities.find((c) => c.id === id);
const userById = (id) => db().users.find((u) => u.id === id);
const hostName = (s) => userById(s.hostId)?.name || s.ownerName || 'Host';
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const nightsBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const overlaps = (a, b) => a.checkIn < b.checkOut && b.checkIn < a.checkOut;
const clean = (v, max) => String(v ?? '').trim().slice(0, max);
const catById = (id) => categories.find((c) => c.id === id);
const unitOf = (s) => catById(s.category)?.unit || 'night';
// Monthly stays are charged pro rata by the day (price per 30 nights).
const totalFor = (s, nights) => (unitOf(s) === 'month' ? Math.round((s.price * nights) / 30) : s.price * nights);

// What guests may see of a stay: no owner phone, no exact address.
function publicStay(s) {
  return {
    id: s.id, city: s.city, category: s.category, unit: unitOf(s), title: s.title, area: s.area, type: s.type, price: s.price,
    rating: s.rating ?? null, reviews: s.reviews ?? 0, guests: s.guests, beds: s.beds, baths: s.baths,
    images: s.images, amenities: s.amenities, about: s.about, hostId: s.hostId, hostName: hostName(s), createdAt: s.createdAt,
  };
}
// Full record for the owner and admin.
const fullStay = (s) => ({ ...s, unit: unitOf(s), hostName: hostName(s), bookings: db().bookings.filter((b) => b.stayId === s.id).length });

const canSeeBooking = (u, b) => u && (u.role === 'admin' || (u.role === 'host' && stayById(b.stayId)?.hostId === u.id) || (u.role === 'guest' && b.guestId === u.id));
function enrich(b, viewer) {
  const s = stayById(b.stayId);
  const c = s && cityById(s.city);
  const showAddress = viewer && (viewer.role !== 'guest' || b.status === 'accepted');
  return {
    ...b,
    stay: s ? { id: s.id, title: s.title, area: s.area, unit: unitOf(s), image: s.images[0], hostName: hostName(s), hostId: s.hostId, address: showAddress ? [s.address, s.pincode].filter(Boolean).join(' ') : undefined, mapUrl: showAddress ? s.mapUrl : undefined } : null,
    city: c ? { id: c.id, name: c.name } : null,
  };
}
function bookingNote(b) {
  const s = stayById(b.stayId);
  const c = cityById(s.city);
  const first = b.name.split(' ')[0];
  const h = hostName(s);
  return {
    pending: { title: 'New stay request', text: `${b.name} asked for ${s.title}, ${c.name}. Waiting for ${h}.` },
    accepted: { title: 'Request accepted', text: `${h} accepted ${first}’s stay at ${s.title}. WhatsApp confirmation sent.` },
    rejected: { title: 'Request declined', text: `${h} declined ${first}’s stay at ${s.title}.` },
  }[b.status];
}
function pushNotification(n) {
  db().notifications.unshift(n);
  db().notifications.sort((x, y) => y.updatedAt.localeCompare(x.updatedAt));
  broadcast('notification', n, (u) => u?.role === 'admin');
}

function validateStay(body) {
  const e = {};
  const v = {
    title: clean(body.title, 80), category: clean(body.category, 20), type: clean(body.type, 40), city: clean(body.city, 20), area: clean(body.area, 60),
    address: clean(body.address, 240), pincode: clean(body.pincode, 12), mapUrl: clean(body.mapUrl, 400),
    price: Math.round(Number(body.price)), guests: Math.round(Number(body.guests)), beds: Math.round(Number(body.beds)), baths: Math.round(Number(body.baths)),
    about: clean(body.about, 1500), ownerName: clean(body.ownerName, 80), ownerPhone: whatsapp.normalisePhone(body.ownerPhone),
    amenities: (Array.isArray(body.amenities) ? body.amenities : []).map((a) => clean(a, 40)).filter(Boolean).slice(0, 24),
    images: (Array.isArray(body.images) ? body.images : []).map((u) => clean(u, 500)).filter((u) => u.startsWith('/uploads/') || u.startsWith('https://')).slice(0, 12),
  };
  if (v.title.length < 4) e.title = 'Give the homestay a name (at least 4 characters).';
  if (!catById(v.category)) e.category = 'Choose the kind of stay.';
  if (!STAY_TYPES.includes(v.type)) e.type = 'Choose a type.';
  if (!cityById(v.city)) e.city = 'Choose a place.';
  if (v.area.length < 2) e.area = 'Enter the area or locality.';
  if (v.address.length < 10) e.address = 'Enter the full address.';
  if (v.pincode && !/^[A-Za-z0-9 -]{3,12}$/.test(v.pincode)) e.pincode = 'Check the PIN code.';
  if (v.mapUrl && !/^https:\/\//.test(v.mapUrl)) e.mapUrl = 'Paste a full https:// map link, or leave it empty.';
  if (catById(v.category)?.unit === 'month') { if (!(v.price >= 2000 && v.price <= 5000000)) e.price = 'Enter a monthly rent between ₹2,000 and ₹50,00,000.'; }
  else if (!(v.price >= 300 && v.price <= 1000000)) e.price = 'Enter a nightly price between ₹300 and ₹10,00,000.';
  if (!(v.guests >= 1 && v.guests <= 40)) e.guests = 'Guests must be 1 to 40.';
  if (!(v.beds >= 0 && v.beds <= 30)) e.beds = 'Bedrooms must be 0 to 30.';
  if (!(v.baths >= 0 && v.baths <= 30)) e.baths = 'Bathrooms must be 0 to 30.';
  if (v.about.length < 20) e.about = 'Describe the place in at least 20 characters.';
  if (v.ownerName.length < 2) e.ownerName = 'Enter the owner’s name.';
  if (v.ownerPhone.length < 11 || v.ownerPhone.length > 15) e.ownerPhone = 'Enter the owner’s phone with country code, or a 10-digit Indian number.';
  if (!v.images.length) e.images = 'Add at least one photo.';
  return { v, e };
}

function stayListedNote(s, verb = 'listed') {
  const now = new Date().toISOString();
  pushNotification({
    id: store.id('nt'), kind: 'stay', stayId: s.id, status: 'listed',
    title: verb === 'listed' ? 'New homestay listed' : 'Homestay updated',
    text: `${hostName(s)} ${verb} ${s.title} in ${cityById(s.city).name}.`,
    read: false, createdAt: now, updatedAt: now,
  });
}

// ---------- API ----------
async function api(req, res, url) {
  const p = url.pathname;
  const m = req.method;
  const me = auth.currentUser(req);
  const need = (...roles) => {
    if (!me) { json(res, 401, { error: 'Please log in.' }); return false; }
    if (roles.length && !roles.includes(me.role)) { json(res, 403, { error: 'Your account can’t do that.' }); return false; }
    return true;
  };
  const body = async (limit) => {
    try { return await readBody(req, limit); } catch (err) { json(res, 400, { error: err.message === 'Too large' ? 'That file is too large.' : 'Could not read that request.' }); return null; }
  };

  // ----- live events -----
  if (p === '/api/events' && m === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('retry: 2000\n\n');
    const c = { res, user: me };
    clients.add(c);
    req.on('close', () => clients.delete(c));
    return;
  }

  // ----- auth -----
  if (p === '/api/me' && m === 'GET') return json(res, 200, { user: auth.publicUser(me) });

  if (p === '/api/auth/signup' && m === 'POST') {
    const b = await body(); if (!b) return;
    const name = clean(b.name, 80), phone = whatsapp.normalisePhone(b.phone), email = clean(b.email, 120).toLowerCase();
    const password = String(b.password || ''), role = b.role === 'host' ? 'host' : 'guest';
    const errors = {};
    if (name.length < 2) errors.name = 'Enter your name.';
    if (phone.length < 11 || phone.length > 15) errors.phone = 'Enter a WhatsApp number with country code, or a 10-digit Indian number.';
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'Check the email address.';
    if (password.length < 8) errors.password = 'Use at least 8 characters.';
    if (!errors.phone && db().users.some((u) => u.phone === phone)) errors.phone = 'An account already uses this number. Log in instead.';
    if (Object.keys(errors).length) return json(res, 422, { error: 'Please check the highlighted fields.', errors });
    const user = { id: store.id('u'), role, name, phone, email, password: auth.hashPassword(password), createdAt: new Date().toISOString() };
    db().users.push(user);
    auth.createSession(res, user.id);
    if (role === 'host') {
      const now = user.createdAt;
      pushNotification({ id: store.id('nt'), kind: 'owner', status: 'listed', title: 'New homestay owner', text: `${name} created a host account.`, read: false, createdAt: now, updatedAt: now });
      broadcast('owners', {}, (u) => u?.role === 'admin');
    }
    store.save();
    return json(res, 201, { user: auth.publicUser(user) });
  }

  if (p === '/api/auth/login' && m === 'POST') {
    const b = await body(); if (!b) return;
    const phone = whatsapp.normalisePhone(b.phone);
    const ip = req.socket.remoteAddress || '';
    if (auth.tooManyAttempts(`${ip}|${phone}`)) return json(res, 429, { error: 'Too many attempts. Wait 15 minutes and try again.' });
    const user = db().users.find((u) => u.phone === phone && !u.disabled);
    if (!user || !auth.checkPassword(String(b.password || ''), user.password)) return json(res, 401, { error: 'That phone number and password don’t match.' });
    auth.createSession(res, user.id);
    return json(res, 200, { user: auth.publicUser(user) });
  }

  if (p === '/api/auth/logout' && m === 'POST') { auth.destroySession(req, res); return json(res, 200, { ok: true }); }

  // ----- public -----
  if (p === '/api/cities') {
    return json(res, 200, cities.map((c) => {
      const list = db().stays.filter((s) => s.active && s.city === c.id);
      const nightly = list.filter((s) => unitOf(s) === 'night');
      return { ...c, count: list.length, from: nightly.length ? Math.min(...nightly.map((s) => s.price)) : null };
    }));
  }
  if (p === '/api/stays' && m === 'GET') {
    const city = url.searchParams.get('city');
    return json(res, 200, db().stays.filter((s) => s.active && (!city || s.city === city)).map(publicStay));
  }
  if (p === '/api/config') return json(res, 200, { whatsappMode: whatsapp.live() ? 'live' : 'simulated', businessNumber: whatsapp.config.businessNumber, stayTypes: STAY_TYPES, categories, minMonthlyNights: MIN_MONTHLY_NIGHTS });

  // ----- bookings -----
  if (p === '/api/bookings' && m === 'POST') {
    if (!need('guest')) return;
    const b = await body(); if (!b) return;
    const s = stayById(b.stayId);
    const name = clean(b.name || me.name, 80);
    const phone = whatsapp.normalisePhone(b.phone || me.phone);
    const guests = Number(b.guests) || 1;
    const errors = {};
    if (!s || !s.active) errors.stayId = 'This stay isn’t available.';
    if (name.length < 2) errors.name = 'Enter your name.';
    if (phone.length < 11 || phone.length > 15) errors.phone = 'Enter a WhatsApp number with country code, or a 10-digit Indian number.';
    if (!isDate(b.checkIn)) errors.checkIn = 'Choose a check-in date.';
    if (!isDate(b.checkOut)) errors.checkOut = 'Choose a check-out date.';
    if (isDate(b.checkIn) && isDate(b.checkOut) && nightsBetween(b.checkIn, b.checkOut) < 1) errors.checkOut = 'Check-out must be after check-in.';
    if (s && unitOf(s) === 'month' && isDate(b.checkIn) && isDate(b.checkOut) && nightsBetween(b.checkIn, b.checkOut) < MIN_MONTHLY_NIGHTS) errors.checkOut = `This is a monthly stay. Book at least ${MIN_MONTHLY_NIGHTS} days.`;
    if (isDate(b.checkIn) && b.checkIn < new Date().toISOString().slice(0, 10)) errors.checkIn = 'Check-in can’t be in the past.';
    if (s && (guests < 1 || guests > s.guests)) errors.guests = `This stay fits up to ${s.guests} guests.`;
    if (Object.keys(errors).length) return json(res, 422, { error: errors.stayId || 'Please check the highlighted fields.', errors });
    if (db().bookings.some((x) => x.stayId === s.id && x.status === 'accepted' && overlaps(x, b))) return json(res, 409, { error: 'Those dates are already booked at this stay. Try other dates.', errors: { checkIn: 'Already booked' } });

    const nights = nightsBetween(b.checkIn, b.checkOut);
    const now = new Date().toISOString();
    const booking = {
      id: store.id('bk'), code: store.code(), stayId: s.id, guestId: me.id, name, phone, guests,
      checkIn: b.checkIn, checkOut: b.checkOut, nights, unit: unitOf(s), total: totalFor(s, nights),
      note: clean(b.note, 400), status: 'pending', hostNote: '', createdAt: now, decidedAt: null,
    };
    db().bookings.unshift(booking);
    store.save();
    broadcast('booking', (u) => enrich(booking, u), (u) => canSeeBooking(u, booking));
    pushNotification({ id: store.id('nt'), kind: 'booking', bookingId: booking.id, status: 'pending', ...bookingNote(booking), read: false, createdAt: now, updatedAt: now });
    return json(res, 201, enrich(booking, me));
  }

  if (p === '/api/bookings' && m === 'GET') {
    if (!need()) return;
    return json(res, 200, db().bookings.filter((b) => canSeeBooking(me, b)).map((b) => enrich(b, me)));
  }

  const decide = p.match(/^\/api\/bookings\/([\w-]+)\/decision$/);
  if (decide && m === 'POST') {
    if (!need('host')) return;
    const body_ = await body(); if (!body_) return;
    const b = db().bookings.find((x) => x.id === decide[1]);
    if (!b || stayById(b.stayId)?.hostId !== me.id) return json(res, 404, { error: 'Request not found.' });
    if (b.status !== 'pending') return json(res, 409, { error: `This request was already ${b.status}.` });
    if (!['accepted', 'rejected'].includes(body_.decision)) return json(res, 400, { error: 'Decision must be accepted or rejected.' });
    if (body_.decision === 'accepted') {
      const clash = db().bookings.find((x) => x.id !== b.id && x.stayId === b.stayId && x.status === 'accepted' && overlaps(x, b));
      if (clash) return json(res, 409, { error: `These dates overlap booking ${clash.code}, which you already accepted.` });
    }
    b.status = body_.decision;
    b.hostNote = clean(body_.note, 300);
    b.decidedAt = new Date().toISOString();

    const s = stayById(b.stayId);
    const msg = await whatsapp.send({ booking: b, stay: s, city: cityById(s.city) });
    const message = { id: store.id('wa'), bookingId: b.id, createdAt: new Date().toISOString(), ...msg };
    db().messages.unshift(message);
    b.messageId = message.id;

    let n = db().notifications.find((x) => x.bookingId === b.id);
    if (!n) { n = { id: store.id('nt'), kind: 'booking', bookingId: b.id, createdAt: b.createdAt }; db().notifications.unshift(n); }
    Object.assign(n, { status: b.status, ...bookingNote(b), read: false, updatedAt: b.decidedAt, messageStatus: message.status });
    if (message.status === 'failed') n.text += ` WhatsApp failed: ${message.error}`;
    db().notifications.sort((x, y) => y.updatedAt.localeCompare(x.updatedAt));
    store.save();

    const hostOrAdmin = (u) => u && (u.role === 'admin' || (u.role === 'host' && u.id === s.hostId));
    broadcast('message', message, hostOrAdmin);
    broadcast('booking', (u) => enrich(b, u), (u) => canSeeBooking(u, b));
    broadcast('notification', n, (u) => u?.role === 'admin');
    return json(res, 200, { booking: enrich(b, me), message });
  }

  // ----- host: homestays -----
  if (p === '/api/host/stays' && m === 'GET') {
    if (!need('host')) return;
    return json(res, 200, db().stays.filter((s) => s.hostId === me.id).map(fullStay));
  }
  if (p === '/api/host/stays' && m === 'POST') {
    if (!need('host')) return;
    const b = await body(2e5); if (!b) return;
    const { v, e } = validateStay(b);
    if (Object.keys(e).length) return json(res, 422, { error: 'Please check the highlighted fields.', errors: e });
    const now = new Date().toISOString();
    const s = { id: store.id('st'), ...v, rating: null, reviews: 0, hostId: me.id, active: b.active !== false, createdAt: now, updatedAt: now };
    db().stays.unshift(s);
    stayListedNote(s, 'listed');
    store.save();
    broadcast('stays', { id: s.id });
    broadcast('owners', {}, (u) => u?.role === 'admin');
    return json(res, 201, fullStay(s));
  }
  const stayEdit = p.match(/^\/api\/host\/stays\/([\w-]+)$/);
  if (stayEdit && (m === 'PUT' || m === 'PATCH')) {
    if (!need('host')) return;
    const s = stayById(stayEdit[1]);
    if (!s || s.hostId !== me.id) return json(res, 404, { error: 'Homestay not found.' });
    const b = await body(2e5); if (!b) return;
    if (m === 'PATCH') { // show / hide only
      s.active = Boolean(b.active);
    } else {
      const { v, e } = validateStay(b);
      if (Object.keys(e).length) return json(res, 422, { error: 'Please check the highlighted fields.', errors: e });
      Object.assign(s, v);
      if (typeof b.active === 'boolean') s.active = b.active;
    }
    s.updatedAt = new Date().toISOString();
    store.save();
    broadcast('stays', { id: s.id });
    broadcast('owners', {}, (u) => u?.role === 'admin');
    return json(res, 200, fullStay(s));
  }

  if (p === '/api/uploads' && m === 'POST') {
    if (!need('host')) return;
    const b = await body(12e6); if (!b) return;
    const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(b.dataUrl || ''));
    if (!match) return json(res, 400, { error: 'Upload a JPG, PNG or WebP image.' });
    const buf = Buffer.from(match[2], 'base64');
    if (buf.length > 8e6) return json(res, 400, { error: 'Images must be under 8 MB.' });
    const name = `${crypto.randomBytes(12).toString('hex')}.${match[1] === 'jpeg' ? 'jpg' : match[1]}`;
    fs.writeFileSync(path.join(UPLOADS, name), buf);
    return json(res, 201, { url: `/uploads/${name}` });
  }

  // ----- admin -----
  if (p === '/api/notifications' && m === 'GET') { if (!need('admin')) return; return json(res, 200, db().notifications); }
  if (p === '/api/notifications/read' && m === 'POST') {
    if (!need('admin')) return;
    db().notifications.forEach((n) => { n.read = true; });
    store.save();
    broadcast('notifications-read', {}, (u) => u?.role === 'admin');
    return json(res, 200, { ok: true });
  }
  if (p === '/api/messages' && m === 'GET') {
    if (!need('admin', 'host')) return;
    const list = me.role === 'admin' ? db().messages : db().messages.filter((x) => stayById(db().bookings.find((b) => b.id === x.bookingId)?.stayId)?.hostId === me.id);
    return json(res, 200, list);
  }
  if (p === '/api/admin/owners' && m === 'GET') {
    if (!need('admin')) return;
    const owners = db().users.filter((u) => u.role === 'host').map((u) => {
      const stays = db().stays.filter((s) => s.hostId === u.id).map((s) => {
        const bk = db().bookings.filter((b) => b.stayId === s.id);
        return { ...fullStay(s), accepted: bk.filter((b) => b.status === 'accepted').length, pending: bk.filter((b) => b.status === 'pending').length, value: bk.filter((b) => b.status === 'accepted').reduce((t, b) => t + b.total, 0) };
      });
      return { ...auth.publicUser(u), stays, value: stays.reduce((t, s) => t + s.value, 0), bookings: stays.reduce((t, s) => t + s.bookings, 0) };
    });
    return json(res, 200, owners);
  }

  return json(res, 404, { error: 'Not found' });
}

// ---------- pages and static files ----------
const PAGES = { '/': 'index.html', '/login': 'login.html', '/host': 'host.html', '/admin': 'admin.html' };
const HOME = { guest: '/', host: '/host', admin: '/admin' };
const GATES = { '/host': 'host', '/admin': 'admin' };

function serveStatic(req, res, url) {
  const gate = GATES[url.pathname];
  if (gate) {
    const me = auth.currentUser(req);
    const to = !me ? `/login?next=${encodeURIComponent(url.pathname)}` : me.role !== gate ? HOME[me.role] : null;
    if (to) { res.writeHead(302, { Location: to }); return res.end(); }
  }
  const rel = PAGES[url.pathname] || decodeURIComponent(url.pathname).replace(/^\/+/, '');
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    const headers = { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
    res.writeHead(200, headers);
    res.end(data);
  });
}

http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) {
    api(req, res, url).catch((err) => { console.error(err); if (!res.headersSent) json(res, 500, { error: 'Something went wrong on our side.' }); });
  } else {
    serveStatic(req, res, url);
  }
}).listen(PORT, () => {
  console.log(`StayEaze running:
  Guest  http://localhost:${PORT}/
  Login  http://localhost:${PORT}/login
  Host   http://localhost:${PORT}/host
  Admin  http://localhost:${PORT}/admin
  WhatsApp: ${whatsapp.live() ? 'LIVE (Meta Cloud API)' : 'simulated (set WHATSAPP_* env vars to send for real)'}
  Demo logins are listed at the top of server/seed.js`);
});
