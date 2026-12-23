// StayEaze: guest, host and admin pages with accounts, Firestore storage and live updates.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const { initFirebase } = require('./firebase');
const seed = require('./seed');
const store = require('./store');
const auth = require('./auth');
const whatsapp = require('./whatsapp');
const storage = require('./storage');

const { cities, categories } = seed;
const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, '..', 'public');
const UPLOADS = path.join(PUBLIC, 'uploads');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2',
};
const STAY_TYPES = ['Entire house', 'Apartment', 'Villa', 'Cottage', 'Bungalow', 'Private room', 'Farmstay', 'Hut', 'Cabin', 'Serviced suite', 'Resort suite', 'Studio', 'PG room', 'Shared room', 'Co-living room'];
const MIN_MONTHLY_NIGHTS = 30;

// ---------- first run: demo accounts and sample stays ----------
async function firstRun() {
  if (!process.env.VERCEL) {
    try { fs.mkdirSync(UPLOADS, { recursive: true }); } catch { /* read-only fs */ }
  }
  const now = new Date().toISOString();

  const existingUsers = await store.listUsers();
  if (!existingUsers.length) {
    await store.createUser({ ...seed.admin, role: 'admin', password: auth.hashPassword(seed.DEMO_ADMIN_PASSWORD), createdAt: now });
    for (const h of Object.values(seed.hosts)) {
      await store.createUser({ ...h, role: 'host', password: auth.hashPassword(seed.DEMO_HOST_PASSWORD), createdAt: '2026-12-01T09:00:00.000Z' });
    }
  }

  let existingStays = await store.listStays();
  if (!existingStays.length) {
    for (const s of seed.stays) {
      await store.createStay(structuredClone(s));
    }
    existingStays = await store.listStays();
  }

  // Older databases: give every stay a kind of stay, add the new sample stays once, and rename the admin.
  const meta = await store.getSeedMeta();
  if (!meta || (meta.seedVersion || 1) < 2) {
    const kindOf = Object.fromEntries(seed.stays.map((s) => [s.id, s.category]));
    for (const s of existingStays) {
      if (!s.category) {
        const category = kindOf[s.id] || (s.type === 'Villa' ? 'villa' : s.type === 'Farmstay' ? 'farmstay' : 'homestay');
        await store.updateStay(s.id, { category });
      }
    }
    if (existingStays.some((s) => /^s\d+$/.test(s.id))) {
      const existingIds = new Set(existingStays.map((x) => x.id));
      for (const s of seed.stays) {
        if (!existingIds.has(s.id)) await store.createStay(structuredClone(s));
      }
    }
    const adminUser = await store.getUserById('admin');
    if (adminUser && adminUser.name === 'Sojourn Admin') {
      await store.updateUser('admin', { name: seed.admin.name });
    }
    await store.setSeedMeta({ seedVersion: 2, updatedAt: now });
  }
}

// ---------- live events (Server-Sent Events), filtered per viewer ----------
const clients = new Set();
function broadcast(type, makeData, canSee = () => true) {
  for (const c of clients) {
    if (!canSee(c.user)) continue;
    const data = typeof makeData === 'function' ? makeData(c.user) : makeData;
    c.res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  }
}
setInterval(() => { for (const c of clients) c.res.write(': ping\n\n'); }, 25000).unref();

// ---------- helpers ----------
const json = (res, code, data) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};
const readBody = (req, limit = 1e5) => new Promise((resolve, reject) => {
  if (req.body !== undefined && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return resolve(req.body);
  }
  const ct = String(req.headers['content-type'] || '');
  if (!ct.includes('application/json')) return reject(new Error('Send JSON'));
  let raw = '';
  req.on('data', (c) => { raw += c; if (raw.length > limit) { reject(new Error('Too large')); req.destroy(); } });
  req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new Error('Invalid JSON')); } });
  req.on('error', reject);
});

const cityById = (id) => cities.find((c) => c.id === id);
const hostNameFrom = (s, userMap) => (s && userMap?.get(s.hostId)?.name) || s?.ownerName || 'Host';
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const nightsBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const clean = (v, max) => String(v ?? '').trim().slice(0, max);
const catById = (id) => categories.find((c) => c.id === id);
const unitOf = (s) => catById(s.category)?.unit || 'night';
// Monthly stays are charged pro rata by the day (price per 30 nights).
const totalFor = (s, nights) => (unitOf(s) === 'month' ? Math.round((s.price * nights) / 30) : s.price * nights);

// What guests may see of a stay: no owner phone, no exact address.
function publicStay(s, userMap) {
  return {
    id: s.id, city: s.city, category: s.category, unit: unitOf(s), title: s.title, area: s.area, type: s.type, price: s.price,
    rating: s.rating ?? null, reviews: s.reviews ?? 0, guests: s.guests, beds: s.beds, baths: s.baths,
    images: s.images, amenities: s.amenities, about: s.about, hostId: s.hostId, hostName: hostNameFrom(s, userMap), createdAt: s.createdAt,
  };
}
// Full record for the owner and admin.
const fullStay = (s, userMap, bookingsCount = 0) => ({
  ...s,
  approvalStatus: s.approvalStatus || 'approved',
  submittedAt: s.submittedAt ?? null,
  reviewedAt: s.reviewedAt ?? null,
  reviewedBy: s.reviewedBy ?? null,
  rejectionReason: s.rejectionReason || '',
  pendingRevision: s.pendingRevision ?? null,
  unit: unitOf(s),
  hostName: hostNameFrom(s, userMap),
  bookings: bookingsCount,
});

const canSeeBooking = (u, b, s) => u && (u.role === 'admin' || (u.role === 'host' && s?.hostId === u.id) || (u.role === 'guest' && b.guestId === u.id));

function enrich(b, viewer, s, userMap) {
  const c = s && cityById(s.city);
  const showAddress = viewer && (viewer.role !== 'guest' || b.status === 'accepted');
  const hName = hostNameFrom(s, userMap);
  return {
    ...b,
    originalTotal: Number(b.originalTotal ?? b.total),
    discountPercent: Number(b.discountPercent || 0),
    discountAmount: Number(b.discountAmount || 0),
    loyaltyMilestone: b.loyaltyMilestone ?? null,
    completed: store.isCompletedBooking(b),
    stay: s ? {
      id: s.id, title: s.title, area: s.area, unit: unitOf(s), image: s.images[0], hostName: hName, hostId: s.hostId,
      address: showAddress ? [s.address, s.pincode].filter(Boolean).join(' ') : undefined,
      mapUrl: showAddress ? s.mapUrl : undefined,
    } : null,
    city: c ? { id: c.id, name: c.name } : null,
  };
}

function bookingNote(b, s, userMap) {
  const c = cityById(s.city);
  const first = b.name.split(' ')[0];
  const h = hostNameFrom(s, userMap);
  const disc = b.discountPercent > 0 ? ` (${b.discountPercent}% loyalty discount applied)` : '';
  return {
    pending: { title: 'New stay request', text: `${b.name} asked for ${s.title}, ${c.name}. Waiting for ${h}.` },
    accepted: { title: 'Request accepted', text: `${h} accepted ${first}’s stay at ${s.title}${disc}. WhatsApp confirmation sent.` },
    rejected: { title: 'Request declined', text: `${h} declined ${first}’s stay at ${s.title}.` },
  }[b.status];
}

async function pushNotification(n) {
  await store.saveNotification(n);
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

async function stayApprovalNote(s, { title, text, status = 'listed' }) {
  const now = new Date().toISOString();
  await pushNotification({
    id: store.id('nt'), kind: 'stay', stayId: s.id, status,
    title, text, read: false, createdAt: now, updatedAt: now,
  });
}

// ---------- API ----------
async function api(req, res, url) {
  const p = url.pathname;
  const m = req.method;
  const me = await auth.currentUser(req);
  const need = (...roles) => {
    if (!me) { json(res, 401, { error: 'Please log in.' }); return false; }
    if (roles.length && !roles.includes(me.role)) { json(res, 403, { error: 'Your account can’t do that.' }); return false; }
    return true;
  };
  const body = async (limit) => {
    try { return await readBody(req, limit); } catch (err) { json(res, 400, { error: err.message === 'Too large' ? 'That file is too large.' : 'Could not read that request.' }); return null; }
  };

  // ----- live events (SSE for local dev) & Firestore-backed polling (/api/updates) -----
  if (p === '/api/events' && m === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('retry: 2000\n\n');
    const c = { res, user: me };
    clients.add(c);
    req.on('close', () => clients.delete(c));
    return;
  }

  if (p === '/api/updates' && m === 'GET') {
    const serverTime = new Date().toISOString();
    if (!me) {
      const activeStays = await store.listStays({ activeOnly: true });
      const staysSignature = activeStays.map((s) => `${s.id}:${s.updatedAt || ''}`).sort().join('|');
      return json(res, 200, { serverTime, staysSignature });
    }
    if (me.role === 'guest') {
      const [bookings, stays, users] = await Promise.all([
        store.listBookings({ guestId: me.id }),
        store.listStays(),
        store.listUsers(),
      ]);
      const stayMap = new Map(stays.map((s) => [s.id, s]));
      const userMap = new Map(users.map((u) => [u.id, u]));
      const staysSignature = stays.filter((s) => store.isPubliclyVisibleStay(s)).map((s) => `${s.id}:${s.updatedAt || ''}`).sort().join('|');
      return json(res, 200, {
        serverTime,
        staysSignature,
        bookings: bookings.filter((b) => canSeeBooking(me, b, stayMap.get(b.stayId))).map((b) => enrich(b, me, stayMap.get(b.stayId), userMap)),
      });
    }
    if (me.role === 'host') {
      const [bookings, stays, users, msgs] = await Promise.all([
        store.listBookings(),
        store.listStays(),
        store.listUsers(),
        store.listMessages(),
      ]);
      const stayMap = new Map(stays.map((s) => [s.id, s]));
      const userMap = new Map(users.map((u) => [u.id, u]));
      const myBookings = bookings.filter((b) => canSeeBooking(me, b, stayMap.get(b.stayId)));
      const myStays = stays.filter((s) => s.hostId === me.id);
      const myStayIds = new Set(myStays.map((s) => s.id));
      const bkStay = new Map(bookings.map((b) => [b.id, b.stayId]));
      const counts = new Map();
      for (const bk of bookings) counts.set(bk.stayId, (counts.get(bk.stayId) || 0) + 1);
      return json(res, 200, {
        serverTime,
        bookings: myBookings.map((b) => enrich(b, me, stayMap.get(b.stayId), userMap)),
        messages: msgs.filter((x) => myStayIds.has(bkStay.get(x.bookingId))),
        stays: myStays.map((s) => fullStay(s, userMap, counts.get(s.id) || 0)),
      });
    }
    if (me.role === 'admin') {
      const [bookings, stays, users, notifications, messages] = await Promise.all([
        store.listBookings(),
        store.listStays(),
        store.listUsers(),
        store.listNotifications(),
        store.listMessages(),
      ]);
      const stayMap = new Map(stays.map((s) => [s.id, s]));
      const userMap = new Map(users.map((u) => [u.id, u]));
      const ownersSignature = [
        ...users.filter((u) => u.role === 'host').map((u) => `${u.id}:${u.createdAt || ''}`),
        ...stays.map((s) => `${s.id}:${s.updatedAt || ''}:${s.active}:${s.approvalStatus || 'approved'}:${s.pendingRevision?.status || ''}`),
      ].sort().join('|');
      return json(res, 200, {
        serverTime,
        bookings: bookings.map((b) => enrich(b, me, stayMap.get(b.stayId), userMap)),
        notifications,
        messages,
        ownersSignature,
      });
    }
    return json(res, 200, { serverTime });
  }

  // ----- auth -----
  if (p === '/api/me' && m === 'GET') {
    let loyalty = null;
    if (me?.role === 'guest') {
      const guestBookings = await store.listBookings({ guestId: me.id });
      const info = store.computeLoyaltyFromBookings(guestBookings);
      loyalty = {
        completedCount: info.completedCount,
        nextNumber: info.nextNumber,
        eligible: info.eligible,
        discountPercent: info.discountPercent,
        milestoneNumber: info.milestoneNumber,
        step: store.LOYALTY_STEP,
      };
    }
    return json(res, 200, { user: auth.publicUser(me), loyalty });
  }

  if (p === '/api/auth/signup' && m === 'POST') {
    const b = await body(); if (!b) return;
    const name = clean(b.name, 80), phone = whatsapp.normalisePhone(b.phone), email = clean(b.email, 120).toLowerCase();
    const password = String(b.password || ''), role = b.role === 'host' ? 'host' : 'guest';
    const errors = {};
    if (name.length < 2) errors.name = 'Enter your name.';
    if (phone.length < 11 || phone.length > 15) errors.phone = 'Enter a WhatsApp number with country code, or a 10-digit Indian number.';
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'Check the email address.';
    if (password.length < 8) errors.password = 'Use at least 8 characters.';
    if (!errors.phone && await store.getUserByPhone(phone)) errors.phone = 'An account already uses this number. Log in instead.';
    if (Object.keys(errors).length) return json(res, 422, { error: 'Please check the highlighted fields.', errors });
    const user = { id: store.id('u'), role, name, phone, email, password: auth.hashPassword(password), createdAt: new Date().toISOString() };
    await store.createUser(user);
    await auth.createSession(res, user.id);
    if (role === 'host') {
      const now = user.createdAt;
      await pushNotification({ id: store.id('nt'), kind: 'owner', status: 'listed', title: 'New homestay owner', text: `${name} created a host account.`, read: false, createdAt: now, updatedAt: now });
      broadcast('owners', {}, (u) => u?.role === 'admin');
    }
    return json(res, 201, { user: auth.publicUser(user) });
  }

  if (p === '/api/auth/login' && m === 'POST') {
    const b = await body(); if (!b) return;
    const phone = whatsapp.normalisePhone(b.phone);
    const ip = req.socket.remoteAddress || '';
    if (auth.tooManyAttempts(`${ip}|${phone}`)) return json(res, 429, { error: 'Too many attempts. Wait 15 minutes and try again.' });
    const user = await store.getUserByPhone(phone);
    if (!user || user.disabled || !auth.checkPassword(String(b.password || ''), user.password)) return json(res, 401, { error: 'That phone number and password don’t match.' });
    await auth.createSession(res, user.id);
    return json(res, 200, { user: auth.publicUser(user) });
  }

  if (p === '/api/auth/logout' && m === 'POST') { await auth.destroySession(req, res); return json(res, 200, { ok: true }); }

  // ----- public -----
  if (p === '/api/cities') {
    const activeStays = await store.listStays({ activeOnly: true });
    return json(res, 200, cities.map((c) => {
      const list = activeStays.filter((s) => s.city === c.id);
      const nightly = list.filter((s) => unitOf(s) === 'night');
      return { ...c, count: list.length, from: nightly.length ? Math.min(...nightly.map((s) => s.price)) : null };
    }));
  }
  if (p === '/api/stays' && m === 'GET') {
    const city = url.searchParams.get('city');
    const [stays, users] = await Promise.all([
      store.listStays({ activeOnly: true, city: city || null }),
      store.listUsers(),
    ]);
    const userMap = new Map(users.map((u) => [u.id, u]));
    return json(res, 200, stays.map((s) => publicStay(s, userMap)));
  }
  if (p === '/api/config') return json(res, 200, { whatsappMode: whatsapp.live() ? 'live' : 'simulated', businessNumber: whatsapp.config.businessNumber, stayTypes: STAY_TYPES, categories, minMonthlyNights: MIN_MONTHLY_NIGHTS });

  // ----- bookings -----
  if (p === '/api/bookings' && m === 'POST') {
    if (!need('guest')) return;
    const b = await body(); if (!b) return;
    const s = await store.getStayById(b.stayId);
    const name = clean(b.name || me.name, 80);
    const phone = whatsapp.normalisePhone(b.phone || me.phone);
    const guests = Number(b.guests) || 1;
    const errors = {};
    if (!store.isPubliclyVisibleStay(s)) errors.stayId = 'This stay isn’t available.';
    if (name.length < 2) errors.name = 'Enter your name.';
    if (phone.length < 11 || phone.length > 15) errors.phone = 'Enter a WhatsApp number with country code, or a 10-digit Indian number.';
    if (!isDate(b.checkIn)) errors.checkIn = 'Choose a check-in date.';
    if (!isDate(b.checkOut)) errors.checkOut = 'Choose a check-out date.';
    if (isDate(b.checkIn) && isDate(b.checkOut) && nightsBetween(b.checkIn, b.checkOut) < 1) errors.checkOut = 'Check-out must be after check-in.';
    if (s && unitOf(s) === 'month' && isDate(b.checkIn) && isDate(b.checkOut) && nightsBetween(b.checkIn, b.checkOut) < MIN_MONTHLY_NIGHTS) errors.checkOut = `This is a monthly stay. Book at least ${MIN_MONTHLY_NIGHTS} days.`;
    if (isDate(b.checkIn) && b.checkIn < new Date().toISOString().slice(0, 10)) errors.checkIn = 'Check-in can’t be in the past.';
    if (s && (guests < 1 || guests > s.guests)) errors.guests = `This stay fits up to ${s.guests} guests.`;
    if (Object.keys(errors).length) return json(res, 422, { error: errors.stayId || 'Please check the highlighted fields.', errors });

    const nights = nightsBetween(b.checkIn, b.checkOut);
    const now = new Date().toISOString();
    let booking, stay;
    try {
      const result = await store.createBookingAtomic({
        stayId: s.id,
        checkIn: b.checkIn,
        checkOut: b.checkOut,
        buildBooking: (txStay) => {
          const subtotal = totalFor(txStay, nights);
          return {
            id: store.id('bk'), code: store.code(), stayId: txStay.id, guestId: me.id, name, phone, guests,
            checkIn: b.checkIn, checkOut: b.checkOut, nights, unit: unitOf(txStay),
            originalTotal: subtotal, discountPercent: 0, discountAmount: 0, total: subtotal, loyaltyMilestone: null,
            note: clean(b.note, 400), status: 'pending', hostNote: '', createdAt: now, decidedAt: null,
          };
        },
      });
      booking = result.booking;
      stay = result.stay;
    } catch (err) {
      if (err.code === 'STAY_UNAVAILABLE') return json(res, 422, { error: err.message, errors: { stayId: err.message } });
      if (err.code === 'OVERLAP') return json(res, 409, { error: err.message, errors: { checkIn: 'Already booked' } });
      throw err;
    }

    const hostUser = await store.getUserById(stay.hostId);
    const userMap = new Map(hostUser ? [[hostUser.id, hostUser]] : []);
    broadcast('booking', (u) => enrich(booking, u, stay, userMap), (u) => canSeeBooking(u, booking, stay));
    await pushNotification({ id: store.id('nt'), kind: 'booking', bookingId: booking.id, status: 'pending', ...bookingNote(booking, stay, userMap), read: false, createdAt: now, updatedAt: now });
    return json(res, 201, enrich(booking, me, stay, userMap));
  }

  if (p === '/api/bookings' && m === 'GET') {
    if (!need()) return;
    const [bookings, stays, users] = await Promise.all([
      me.role === 'guest' ? store.listBookings({ guestId: me.id }) : store.listBookings(),
      store.listStays(),
      store.listUsers(),
    ]);
    const stayMap = new Map(stays.map((s) => [s.id, s]));
    const userMap = new Map(users.map((u) => [u.id, u]));
    return json(res, 200, bookings.filter((b) => canSeeBooking(me, b, stayMap.get(b.stayId))).map((b) => enrich(b, me, stayMap.get(b.stayId), userMap)));
  }

  const decide = p.match(/^\/api\/bookings\/([\w-]+)\/decision$/);
  if (decide && m === 'POST') {
    if (!need('host')) return;
    const body_ = await body(); if (!body_) return;
    if (!['accepted', 'rejected'].includes(body_.decision)) return json(res, 400, { error: 'Decision must be accepted or rejected.' });

    const decidedAt = new Date().toISOString();
    let b, s;
    try {
      const result = await store.decideBookingAtomic({
        bookingId: decide[1],
        hostId: me.id,
        decision: body_.decision,
        hostNote: clean(body_.note, 300),
        decidedAt,
      });
      b = result.booking;
      s = result.stay;
    } catch (err) {
      if (err.code === 'NOT_FOUND') return json(res, 404, { error: err.message });
      if (err.code === 'ALREADY_DECIDED' || err.code === 'OVERLAP') return json(res, 409, { error: err.message });
      throw err;
    }

    const msg = await whatsapp.send({ booking: b, stay: s, city: cityById(s.city) });
    const message = { id: store.id('wa'), bookingId: b.id, createdAt: new Date().toISOString(), ...msg };
    await store.createMessage(message);
    await store.updateBooking(b.id, { messageId: message.id });
    b.messageId = message.id;

    const userMap = new Map([[me.id, me]]);
    let n = await store.getNotificationByBookingId(b.id);
    if (!n) n = { id: store.id('nt'), kind: 'booking', bookingId: b.id, createdAt: b.createdAt };
    Object.assign(n, { status: b.status, ...bookingNote(b, s, userMap), read: false, updatedAt: b.decidedAt, messageStatus: message.status });
    if (message.status === 'failed') n.text += ` WhatsApp failed: ${message.error}`;
    await store.saveNotification(n);

    const hostOrAdmin = (u) => u && (u.role === 'admin' || (u.role === 'host' && u.id === s.hostId));
    broadcast('message', message, hostOrAdmin);
    broadcast('booking', (u) => enrich(b, u, s, userMap), (u) => canSeeBooking(u, b, s));
    broadcast('notification', n, (u) => u?.role === 'admin');
    return json(res, 200, { booking: enrich(b, me, s, userMap), message });
  }

  // ----- host: homestays -----
  if (p === '/api/host/stays' && m === 'GET') {
    if (!need('host')) return;
    const [stays, allBookings] = await Promise.all([
      store.listStays({ hostId: me.id }),
      store.listBookings(),
    ]);
    const userMap = new Map([[me.id, me]]);
    const counts = new Map();
    for (const bk of allBookings) counts.set(bk.stayId, (counts.get(bk.stayId) || 0) + 1);
    return json(res, 200, stays.map((s) => fullStay(s, userMap, counts.get(s.id) || 0)));
  }
  if (p === '/api/host/stays' && m === 'POST') {
    if (!need('host')) return;
    const b = await body(2e5); if (!b) return;
    const { v, e } = validateStay(b);
    if (Object.keys(e).length) return json(res, 422, { error: 'Please check the highlighted fields.', errors: e });
    const now = new Date().toISOString();
    const submitNow = b.action === 'submit';
    const s = {
      id: store.id('st'), ...v, rating: null, reviews: 0, hostId: me.id,
      active: false,
      approvalStatus: submitNow ? 'pending_review' : 'draft',
      submittedAt: submitNow ? now : null,
      reviewedAt: null,
      reviewedBy: null,
      rejectionReason: '',
      pendingRevision: null,
      createdAt: now, updatedAt: now,
    };
    await store.createStay(s);
    if (submitNow) {
      await stayApprovalNote(s, {
        title: 'Property approval request',
        text: `${me.name} submitted ${s.title} in ${cityById(s.city).name} for review.`,
        status: 'pending',
      });
    }
    broadcast('owners', {}, (u) => u?.role === 'admin');
    return json(res, 201, fullStay(s, new Map([[me.id, me]]), 0));
  }

  const staySubmit = p.match(/^\/api\/host\/stays\/([\w-]+)\/submit$/);
  if (staySubmit && m === 'POST') {
    if (!need('host')) return;
    const s = await store.getStayById(staySubmit[1]);
    if (!s || s.hostId !== me.id) return json(res, 404, { error: 'Homestay not found.' });
    const now = new Date().toISOString();
    const currentStatus = s.approvalStatus || 'approved';
    let patch;
    if (currentStatus === 'approved') {
      if (!s.pendingRevision) return json(res, 400, { error: 'No pending edits to submit.' });
      const { e } = validateStay(s.pendingRevision);
      if (Object.keys(e).length) return json(res, 422, { error: 'Please fix the highlighted fields before submitting.', errors: e });
      patch = {
        pendingRevision: { ...s.pendingRevision, status: 'pending_review', submittedAt: now, rejectionReason: '' },
        updatedAt: now,
      };
    } else if (['draft', 'rejected'].includes(currentStatus)) {
      const { e } = validateStay(s);
      if (Object.keys(e).length) return json(res, 422, { error: 'Please fix the highlighted fields before submitting.', errors: e });
      patch = {
        approvalStatus: 'pending_review',
        submittedAt: now,
        rejectionReason: '',
        active: false,
        updatedAt: now,
      };
    } else {
      return json(res, 409, { error: 'This homestay is already pending review.' });
    }
    const updated = await store.updateStay(s.id, patch);
    const bkList = await store.listBookings({ stayId: s.id });
    await stayApprovalNote(updated, {
      title: currentStatus === 'approved' ? 'Property revision submitted' : 'Property approval request',
      text: `${me.name} submitted ${updated.pendingRevision?.title || updated.title} in ${cityById(updated.pendingRevision?.city || updated.city).name} for review.`,
      status: 'pending',
    });
    broadcast('owners', {}, (u) => u?.role === 'admin');
    return json(res, 200, fullStay(updated, new Map([[me.id, me]]), bkList.length));
  }

  const stayEdit = p.match(/^\/api\/host\/stays\/([\w-]+)$/);
  if (stayEdit && (m === 'PUT' || m === 'PATCH')) {
    if (!need('host')) return;
    const s = await store.getStayById(stayEdit[1]);
    if (!s || s.hostId !== me.id) return json(res, 404, { error: 'Homestay not found.' });
    const b = await body(2e5); if (!b) return;
    const now = new Date().toISOString();
    const currentStatus = s.approvalStatus || 'approved';
    let patch;
    if (m === 'PATCH') { // show / hide only for approved stays
      if (currentStatus !== 'approved') {
        return json(res, 409, { error: 'Only approved homestays can be shown or hidden.' });
      }
      patch = { active: Boolean(b.active), updatedAt: now };
    } else {
      const { v, e } = validateStay(b);
      if (Object.keys(e).length) return json(res, 422, { error: 'Please check the highlighted fields.', errors: e });
      const submitNow = b.action !== 'draft';
      if (currentStatus === 'approved') {
        // Preserve live approved listing; save edits as pendingRevision until admin approves
        patch = {
          pendingRevision: {
            ...v,
            status: submitNow ? 'pending_review' : 'draft',
            submittedAt: submitNow ? now : null,
            reviewedAt: null,
            reviewedBy: null,
            rejectionReason: '',
          },
          updatedAt: now,
        };
      } else {
        patch = {
          ...v,
          active: false,
          approvalStatus: submitNow ? 'pending_review' : 'draft',
          submittedAt: submitNow ? now : null,
          rejectionReason: submitNow ? '' : (s.rejectionReason || ''),
          updatedAt: now,
        };
      }
    }
    const updated = await store.updateStay(s.id, patch);
    const bkList = await store.listBookings({ stayId: s.id });
    if (m === 'PATCH' && currentStatus === 'approved') broadcast('stays', { id: s.id });
    if (m === 'PUT' && (updated.approvalStatus === 'pending_review' || updated.pendingRevision?.status === 'pending_review')) {
      await stayApprovalNote(updated, {
        title: currentStatus === 'approved' ? 'Property revision submitted' : 'Property approval request',
        text: `${me.name} submitted ${updated.pendingRevision?.title || updated.title} in ${cityById(updated.pendingRevision?.city || updated.city).name} for review.`,
        status: 'pending',
      });
    }
    broadcast('owners', {}, (u) => u?.role === 'admin');
    return json(res, 200, fullStay(updated, new Map([[me.id, me]]), bkList.length));
  }

  if (p === '/api/uploads' && m === 'POST') {
    if (!need('host')) return;
    const b = await body(12e6); if (!b) return;
    try {
      const saved = await storage.saveImage(b.dataUrl);
      return json(res, 201, saved);
    } catch (err) {
      return json(res, err.status || 400, { error: err.message || 'Could not upload image.' });
    }
  }

  // ----- admin -----
  if (p === '/api/notifications' && m === 'GET') {
    if (!need('admin')) return;
    return json(res, 200, await store.listNotifications());
  }
  if (p === '/api/notifications/read' && m === 'POST') {
    if (!need('admin')) return;
    await store.markAllNotificationsRead();
    broadcast('notifications-read', {}, (u) => u?.role === 'admin');
    return json(res, 200, { ok: true });
  }
  if (p === '/api/messages' && m === 'GET') {
    if (!need('admin', 'host')) return;
    const msgs = await store.listMessages();
    if (me.role === 'admin') return json(res, 200, msgs);
    const [bookings, stays] = await Promise.all([store.listBookings(), store.listStays({ hostId: me.id })]);
    const myStayIds = new Set(stays.map((s) => s.id));
    const bkStay = new Map(bookings.map((b) => [b.id, b.stayId]));
    return json(res, 200, msgs.filter((x) => myStayIds.has(bkStay.get(x.bookingId))));
  }
  if (p === '/api/admin/stays' && m === 'GET') {
    if (!need('admin')) return;
    const statusFilter = url.searchParams.get('status');
    const [stays, users, bookings] = await Promise.all([
      store.listStays(),
      store.listUsers(),
      store.listBookings(),
    ]);
    const userMap = new Map(users.map((u) => [u.id, u]));
    const counts = new Map();
    for (const bk of bookings) counts.set(bk.stayId, (counts.get(bk.stayId) || 0) + 1);
    const list = stays.map((s) => {
      const host = userMap.get(s.hostId);
      const effectiveStatus = s.pendingRevision?.status === 'pending_review'
        ? 'pending_review'
        : (s.approvalStatus || 'approved');
      return {
        ...fullStay(s, userMap, counts.get(s.id) || 0),
        effectiveStatus,
        host: auth.publicUser(host) || { id: s.hostId, name: s.ownerName || 'Host', phone: s.ownerPhone || '', email: '' },
      };
    });
    return json(res, 200, statusFilter ? list.filter((x) => x.effectiveStatus === statusFilter) : list);
  }

  const adminStayDecide = p.match(/^\/api\/admin\/stays\/([\w-]+)\/decision$/);
  if (adminStayDecide && m === 'POST') {
    if (!need('admin')) return;
    const b = await body(); if (!b) return;
    if (!['approved', 'rejected'].includes(b.decision)) {
      return json(res, 400, { error: 'Decision must be approved or rejected.' });
    }
    const reason = clean(b.reason, 500);
    if (b.decision === 'rejected' && reason.length < 3) {
      return json(res, 422, { error: 'Please provide a rejection reason (at least 3 characters).', errors: { reason: 'Rejection reason is required.' } });
    }
    const s = await store.getStayById(adminStayDecide[1]);
    if (!s) return json(res, 404, { error: 'Homestay not found.' });

    const now = new Date().toISOString();
    const isRevision = (s.approvalStatus || 'approved') === 'approved' && s.pendingRevision?.status === 'pending_review';
    let patch;

    if (isRevision) {
      if (b.decision === 'approved') {
        const rev = s.pendingRevision;
        patch = {
          title: rev.title, category: rev.category, type: rev.type, city: rev.city, area: rev.area,
          address: rev.address, pincode: rev.pincode, mapUrl: rev.mapUrl, price: rev.price,
          guests: rev.guests, beds: rev.beds, baths: rev.baths, about: rev.about,
          ownerName: rev.ownerName, ownerPhone: rev.ownerPhone, amenities: rev.amenities, images: rev.images,
          approvalStatus: 'approved',
          reviewedAt: now,
          reviewedBy: me.id,
          rejectionReason: '',
          pendingRevision: null,
          updatedAt: now,
        };
      } else {
        patch = {
          pendingRevision: {
            ...s.pendingRevision,
            status: 'rejected',
            reviewedAt: now,
            reviewedBy: me.id,
            rejectionReason: reason,
          },
          updatedAt: now,
        };
      }
    } else if (s.approvalStatus === 'pending_review') {
      if (b.decision === 'approved') {
        patch = {
          approvalStatus: 'approved',
          active: true,
          reviewedAt: now,
          reviewedBy: me.id,
          rejectionReason: '',
          updatedAt: now,
        };
      } else {
        patch = {
          approvalStatus: 'rejected',
          active: false,
          reviewedAt: now,
          reviewedBy: me.id,
          rejectionReason: reason,
          updatedAt: now,
        };
      }
    } else {
      return json(res, 409, { error: 'This property is not awaiting review.' });
    }

    const updated = await store.updateStay(s.id, patch);
    const [hostUser, bkList] = await Promise.all([
      store.getUserById(s.hostId),
      store.listBookings({ stayId: s.id }),
    ]);
    const userMap = new Map(hostUser ? [[hostUser.id, hostUser]] : []);
    await stayApprovalNote(updated, {
      title: b.decision === 'approved'
        ? (isRevision ? 'Property revision approved' : 'Homestay approved')
        : (isRevision ? 'Property revision rejected' : 'Homestay rejected'),
      text: b.decision === 'approved'
        ? `${updated.title} in ${cityById(updated.city).name} is now live.`
        : `${updated.title} was rejected: ${reason}`,
      status: b.decision === 'approved' ? 'listed' : 'rejected',
    });
    if (b.decision === 'approved') broadcast('stays', { id: s.id });
    broadcast('owners', {}, (u) => u?.role === 'admin');
    return json(res, 200, fullStay(updated, userMap, bkList.length));
  }

  if (p === '/api/admin/owners' && m === 'GET') {
    if (!need('admin')) return;
    const [hosts, allStays, allBookings] = await Promise.all([
      store.listUsersByRole('host'),
      store.listStays(),
      store.listBookings(),
    ]);
    const userMap = new Map(hosts.map((u) => [u.id, u]));
    const owners = hosts.map((u) => {
      const stays = allStays.filter((s) => s.hostId === u.id).map((s) => {
        const bk = allBookings.filter((b) => b.stayId === s.id);
        return {
          ...fullStay(s, userMap, bk.length),
          accepted: bk.filter((b) => b.status === 'accepted').length,
          pending: bk.filter((b) => b.status === 'pending').length,
          value: bk.filter((b) => b.status === 'accepted').reduce((t, b) => t + b.total, 0),
        };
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
const GATES = { '/host': 'host', '/host.html': 'host', '/admin': 'admin', '/admin.html': 'admin' };

async function serveStatic(req, res, url) {
  const gate = GATES[url.pathname];
  if (gate) {
    const me = await auth.currentUser(req);
    const to = !me ? `/login?next=${encodeURIComponent(url.pathname)}` : me.role !== gate ? HOME[me.role] : null;
    if (to) { res.writeHead(302, { Location: to }); return res.end(); }
  }
  const rel = PAGES[url.pathname] || decodeURIComponent(url.pathname).replace(/^\/+/, '');
  const file = path.normalize(path.join(PUBLIC, rel));
  if (file !== PUBLIC && !file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
  try {
    const data = await fs.promises.readFile(file);
    const headers = { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
    res.writeHead(200, headers);
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  }
}

let initPromise = null;
async function ensureInitialized() {
  if (!initPromise) {
    initPromise = (async () => {
      initFirebase();
      await firstRun();
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

async function handleRequest(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    await ensureInitialized();
  } catch (err) {
    console.error('Initialization failed:', err.message);
    if (url.pathname.startsWith('/api/')) {
      return json(res, 503, { error: 'Service unavailable: Firebase configuration error.' });
    }
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Service unavailable.');
  }

  if (url.pathname.startsWith('/api/')) {
    return api(req, res, url).catch((err) => {
      console.error(err);
      if (!res.headersSent) json(res, 500, { error: 'Something went wrong on our side.' });
    });
  }
  return serveStatic(req, res, url).catch((err) => {
    console.error(err);
    if (!res.headersSent) { res.writeHead(500); res.end('Server error'); }
  });
}

async function start() {
  try {
    await ensureInitialized();
  } catch (err) {
    console.error('Failed to start StayEaze:', err.message);
    process.exit(1);
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res);
  });

  server.listen(PORT, () => {
    console.log(`StayEaze running (Cloud Firestore):
  Guest  http://localhost:${PORT}/
  Login  http://localhost:${PORT}/login
  Host   http://localhost:${PORT}/host
  Admin  http://localhost:${PORT}/admin
  WhatsApp: ${whatsapp.live() ? 'LIVE (Meta Cloud API)' : 'simulated (set WHATSAPP_* env vars to send for real)'}
  Demo logins are listed at the top of server/seed.js`);
  });
}

if (require.main === module) {
  start();
}

module.exports = { start, firstRun, ensureInitialized, handleRequest };
