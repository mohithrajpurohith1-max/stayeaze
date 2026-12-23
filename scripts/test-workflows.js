// End-to-end verification test suite for StayEaze (isolated Firebase Firestore Emulator ONLY).
// Refuses to run against production Firestore. Never loads production .env credentials.
const assert = require('assert');
const http = require('http');
const { spawn } = require('child_process');
const path = require('path');

const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085';
const TEST_PROJECT_ID = 'demo-stayeaze-test';
const PROD_PROJECT_ID = 'stayeaze-b0bc8';
const TEST_PORT = 3456;
const BASE = `http://127.0.0.1:${TEST_PORT}`;

// Guard 1: Enforce local emulator environment before importing Firebase or starting server
function assertEmulatorConfig() {
  if (!EMULATOR_HOST || !/^(127\.0\.0\.1|localhost):\d+$/.test(EMULATOR_HOST)) {
    throw new Error(
      `Refusing to run tests: FIRESTORE_EMULATOR_HOST must point to localhost/127.0.0.1 (got "${EMULATOR_HOST}").`
    );
  }
  if (process.env.FIREBASE_PROJECT_ID === PROD_PROJECT_ID) {
    throw new Error(
      `Refusing to run tests: FIREBASE_PROJECT_ID is set to production project "${PROD_PROJECT_ID}".`
    );
  }
  // Pin isolated emulator env vars so dotenv/ADC never falls back to live Firestore
  process.env.FIRESTORE_EMULATOR_HOST = EMULATOR_HOST;
  process.env.FIREBASE_PROJECT_ID = TEST_PROJECT_ID;
  process.env.FIREBASE_CLIENT_EMAIL = '';
  process.env.FIREBASE_PRIVATE_KEY = '';
  process.env.GOOGLE_APPLICATION_CREDENTIALS = '';
}

// Guard 2: Verify the Firestore Emulator is actually running and reachable (no silent fallback)
function assertEmulatorReachable() {
  const [host, portStr] = EMULATOR_HOST.split(':');
  const port = Number(portStr);
  return new Promise((resolve, reject) => {
    const req = http.get({ host, port, path: '/', timeout: 3000 }, (res) => {
      res.resume();
      resolve();
    });
    req.on('timeout', () => {
      req.destroy();
      reject(new Error(`Firestore Emulator not reachable at ${EMULATOR_HOST} (timeout). Start it with: firebase emulators:start --only firestore`));
    });
    req.on('error', (err) => {
      reject(new Error(`Firestore Emulator not reachable at ${EMULATOR_HOST} (${err.message}). Start it with: firebase emulators:start --only firestore`));
    });
  });
}

assertEmulatorConfig();

const { initFirebase } = require('../server/firebase');
const store = require('../server/store');

function dateOffset(days) {
  const d = new Date(Date.now() + days * 86400000);
  return d.toISOString().slice(0, 10);
}

class Client {
  constructor() {
    this.cookie = '';
  }
  async req(method, urlPath, body) {
    const headers = {};
    if (this.cookie) headers.Cookie = this.cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(BASE + urlPath, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect: 'manual',
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      const pair = setCookie.split(';')[0];
      if (pair.endsWith('=')) this.cookie = '';
      else this.cookie = pair;
    }
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  }
}

function startServerProcess() {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, ['server/local.js'], {
      cwd: path.join(__dirname, '..'),
      env: {
        ...process.env,
        PORT: String(TEST_PORT),
        FIRESTORE_EMULATOR_HOST: EMULATOR_HOST,
        FIREBASE_PROJECT_ID: TEST_PROJECT_ID,
        FIREBASE_CLIENT_EMAIL: '',
        FIREBASE_PRIVATE_KEY: '',
        GOOGLE_APPLICATION_CREDENTIALS: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error('Server start timed out. ' + stderr));
    }, 15000);

    proc.stdout.on('data', (chunk) => {
      if (chunk.toString().includes('StayEaze running')) {
        clearTimeout(timer);
        resolve(proc);
      }
    });
    proc.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    proc.on('exit', (code) => {
      if (code !== null && code !== 0) {
        clearTimeout(timer);
        reject(new Error(`Server exited with code ${code}: ${stderr}`));
      }
    });
  });
}

function openSse(cookie) {
  return new Promise((resolve, reject) => {
    const events = [];
    const req = http.get(`${BASE}/api/events`, { headers: cookie ? { Cookie: cookie } : {} }, (res) => {
      if (res.statusCode !== 200) return reject(new Error(`SSE status ${res.statusCode}`));
      let buf = '';
      res.on('data', (chunk) => {
        buf += chunk.toString();
        const parts = buf.split('\n\n');
        buf = parts.pop();
        for (const part of parts) {
          const evMatch = /^event:\s*(.+)$/m.exec(part);
          const dataMatch = /^data:\s*(.+)$/m.exec(part);
          if (evMatch && dataMatch) {
            events.push({ type: evMatch[1], data: JSON.parse(dataMatch[1]) });
          }
        }
      });
      resolve({ events, close: () => req.destroy() });
    });
    req.on('error', reject);
  });
}

async function main() {
  await assertEmulatorReachable();
  const testStartIso = new Date().toISOString();

  const created = { users: [], stays: [], bookings: [], messages: [] };
  let serverProc = null;

  try {
    // 1. Firebase emulator initialization
    console.log(`1. Testing Firebase Emulator initialization (${EMULATOR_HOST}, project=${TEST_PROJECT_ID})...`);
    const db = initFirebase();
    assert(db, 'Firestore emulator instance should be initialized');

    serverProc = await startServerProcess();
    console.log('   Server started on port', TEST_PORT);

    const anon = new Client();
    const guest1 = new Client();
    const guest2 = new Client();
    const host1 = new Client();
    const host2 = new Client();
    const admin = new Client();

    // 2. Unauthenticated requests (401)
    console.log('2. Testing unauthenticated access rejections (401)...');
    for (const [method, urlPath] of [
      ['GET', '/api/bookings'],
      ['POST', '/api/bookings'],
      ['GET', '/api/host/stays'],
      ['POST', '/api/host/stays'],
      ['GET', '/api/notifications'],
      ['GET', '/api/admin/owners'],
      ['GET', '/api/messages'],
    ]) {
      const r = await anon.req(method, urlPath, method === 'POST' ? {} : undefined);
      assert.strictEqual(r.status, 401, `Expected 401 for ${method} ${urlPath}, got ${r.status}`);
    }

    // 3. User registration (guest1, guest2, host1, host2)
    console.log('3. Testing user registration (guests & hosts)...');
    const suffix = String(Date.now()).slice(-6);
    const guest1Phone = `98${suffix}11`;
    const guest2Phone = `98${suffix}12`;
    const host1Phone = `98${suffix}21`;
    const host2Phone = `98${suffix}22`;

    const g1Signup = await guest1.req('POST', '/api/auth/signup', {
      name: 'Test Guest One', phone: guest1Phone, email: `g1_${suffix}@example.com`, password: 'password123', role: 'guest',
    });
    assert.strictEqual(g1Signup.status, 201);
    created.users.push(g1Signup.data.user.id);

    const g2Signup = await guest2.req('POST', '/api/auth/signup', {
      name: 'Test Guest Two', phone: guest2Phone, email: `g2_${suffix}@example.com`, password: 'password123', role: 'guest',
    });
    assert.strictEqual(g2Signup.status, 201);
    created.users.push(g2Signup.data.user.id);

    const h1Signup = await host1.req('POST', '/api/auth/signup', {
      name: 'Test Host One', phone: host1Phone, email: `h1_${suffix}@example.com`, password: 'password123', role: 'host',
    });
    assert.strictEqual(h1Signup.status, 201);
    created.users.push(h1Signup.data.user.id);

    const h2Signup = await host2.req('POST', '/api/auth/signup', {
      name: 'Test Host Two', phone: host2Phone, email: `h2_${suffix}@example.com`, password: 'password123', role: 'host',
    });
    assert.strictEqual(h2Signup.status, 201);
    created.users.push(h2Signup.data.user.id);

    // 4. User login and logout
    console.log('4. Testing user login and logout...');
    const gLogout = await guest1.req('POST', '/api/auth/logout', {});
    assert.strictEqual(gLogout.status, 200);
    const gMeAfterLogout = await guest1.req('GET', '/api/me');
    assert.strictEqual(gMeAfterLogout.data.user, null);

    const gLogin = await guest1.req('POST', '/api/auth/login', { phone: guest1Phone, password: 'password123' });
    assert.strictEqual(gLogin.status, 200);
    assert.strictEqual(gLogin.data.user.role, 'guest');

    const aLogin = await admin.req('POST', '/api/auth/login', {
      phone: '9000000000',
      password: process.env.ADMIN_PASSWORD || 'admin-demo-2026',
    });
    assert.strictEqual(aLogin.status, 200, 'Admin login failed');
    assert.strictEqual(aLogin.data.user.role, 'admin');

    // 5. Incorrect role permissions (403)
    console.log('5. Testing role-based authorization rejections (403)...');
    assert.strictEqual((await guest1.req('GET', '/api/host/stays')).status, 403);
    assert.strictEqual((await guest1.req('GET', '/api/admin/owners')).status, 403);
    assert.strictEqual((await guest1.req('GET', '/api/notifications')).status, 403);
    assert.strictEqual((await host1.req('GET', '/api/admin/owners')).status, 403);
    assert.strictEqual((await host1.req('GET', '/api/notifications')).status, 403);
    assert.strictEqual((await host1.req('POST', '/api/bookings', {})).status, 403);

    // 6. Real-time SSE connection for admin
    console.log('6. Opening SSE stream for admin...');
    const sse = await openSse(admin.cookie);

    // 7. Guest property browsing
    console.log('7. Testing guest property browsing...');
    const citiesRes = await guest1.req('GET', '/api/cities');
    assert.strictEqual(citiesRes.status, 200);
    assert(Array.isArray(citiesRes.data) && citiesRes.data.length > 0);
    const staysRes = await guest1.req('GET', '/api/stays');
    assert.strictEqual(staysRes.status, 200);
    assert(Array.isArray(staysRes.data) && staysRes.data.length > 0);

    // 8. Property approval lifecycle, draft, submit, reject, approve, and pending revisions
    console.log('8. Testing property approval lifecycle, security, and pending revisions...');
    assert(staysRes.data.length >= 32, 'All 32 seeded stays should be visible');

    const baseStayPayload = {
      title: `Test Villa ${suffix}`,
      category: 'homestay',
      type: 'Entire house',
      city: 'mangalore',
      area: 'Panambur',
      address: '123 Beach Road, Panambur, Mangalore',
      pincode: '575010',
      price: 3500,
      guests: 4,
      beds: 2,
      baths: 2,
      about: 'A comfortable test homestay near the beach for verification.',
      ownerName: 'Test Host One',
      ownerPhone: host1Phone,
      amenities: ['Wi-Fi', 'Parking'],
      images: ['https://images.unsplash.com/photo-1564013799919-ab600027ffc6?w=1200&q=75&auto=format&fit=crop'],
    };

    // Host creates draft (even if trying to inject approvalStatus='approved' and active=true)
    const stayCreate = await host1.req('POST', '/api/host/stays', {
      ...baseStayPayload,
      approvalStatus: 'approved',
      active: true,
    });
    assert.strictEqual(stayCreate.status, 201);
    const stayId = stayCreate.data.id;
    created.stays.push(stayId);
    assert.strictEqual(stayCreate.data.approvalStatus, 'draft', 'Client cannot bypass approvalStatus');
    assert.strictEqual(stayCreate.data.active, false);

    // Draft stay is hidden from public /api/stays and cannot be booked
    const publicDraftCheck = await guest1.req('GET', '/api/stays');
    assert(!publicDraftCheck.data.some((s) => s.id === stayId), 'Draft stay must not appear publicly');
    const draftBook = await guest1.req('POST', '/api/bookings', { stayId, checkIn: dateOffset(5), checkOut: dateOffset(7), guests: 2 });
    assert.strictEqual(draftBook.status, 422, 'Draft stay must not be bookable');

    // Host cannot PATCH active=true on unapproved stay, nor call admin decision endpoint
    assert.strictEqual((await host1.req('PATCH', `/api/host/stays/${stayId}`, { active: true })).status, 409);
    assert.strictEqual((await host1.req('POST', `/api/admin/stays/${stayId}/decision`, { decision: 'approved' })).status, 403);
    assert.strictEqual((await guest1.req('GET', '/api/admin/stays')).status, 403);

    // Host submits draft for review -> pending_review (still hidden from guests)
    const subRes = await host1.req('POST', `/api/host/stays/${stayId}/submit`, {});
    assert.strictEqual(subRes.status, 200);
    assert.strictEqual(subRes.data.approvalStatus, 'pending_review');
    const pendingList = await admin.req('GET', '/api/admin/stays?status=pending_review');
    assert.strictEqual(pendingList.status, 200);
    assert(pendingList.data.some((s) => s.id === stayId));
    assert(!(await guest1.req('GET', '/api/stays')).data.some((s) => s.id === stayId), 'Pending stay must stay hidden');

    // Admin rejects without reason -> 422; rejects with reason -> rejected
    assert.strictEqual((await admin.req('POST', `/api/admin/stays/${stayId}/decision`, { decision: 'rejected', reason: '' })).status, 422);
    const rejRes = await admin.req('POST', `/api/admin/stays/${stayId}/decision`, { decision: 'rejected', reason: 'Add clearer photos' });
    assert.strictEqual(rejRes.status, 200);
    assert.strictEqual(rejRes.data.approvalStatus, 'rejected');
    assert.strictEqual(rejRes.data.rejectionReason, 'Add clearer photos');

    // Host edits rejected stay & resubmits -> pending_review; Admin approves -> approved & live
    const resubRes = await host1.req('PUT', `/api/host/stays/${stayId}`, {
      ...baseStayPayload,
      title: `Updated Villa ${suffix}`,
      price: 4000,
      action: 'submit',
    });
    assert.strictEqual(resubRes.status, 200);
    assert.strictEqual(resubRes.data.approvalStatus, 'pending_review');

    const appRes = await admin.req('POST', `/api/admin/stays/${stayId}/decision`, { decision: 'approved' });
    assert.strictEqual(appRes.status, 200);
    assert.strictEqual(appRes.data.approvalStatus, 'approved');
    assert.strictEqual(appRes.data.active, true);
    assert((await guest1.req('GET', '/api/stays')).data.some((s) => s.id === stayId), 'Approved stay must be visible publicly');

    // Approved stay PATCH toggle still works
    const stayPatchHide = await host1.req('PATCH', `/api/host/stays/${stayId}`, { active: false });
    assert.strictEqual(stayPatchHide.status, 200);
    assert.strictEqual(stayPatchHide.data.active, false);
    const stayPatchShow = await host1.req('PATCH', `/api/host/stays/${stayId}`, { active: true });
    assert.strictEqual(stayPatchShow.status, 200);
    assert.strictEqual(stayPatchShow.data.active, true);

    // Approved property editing uses pendingRevision without hiding the live listing
    const revPut = await host1.req('PUT', `/api/host/stays/${stayId}`, {
      ...baseStayPayload,
      title: `Revised Villa ${suffix}`,
      price: 4500,
      action: 'submit',
    });
    assert.strictEqual(revPut.status, 200);
    assert.strictEqual(revPut.data.title, `Updated Villa ${suffix}`, 'Live title must remain unchanged until revision is approved');
    assert.strictEqual(revPut.data.pendingRevision.status, 'pending_review');
    assert.strictEqual(revPut.data.pendingRevision.title, `Revised Villa ${suffix}`);
    const publicDuringRev = (await guest1.req('GET', '/api/stays')).data.find((s) => s.id === stayId);
    assert(publicDuringRev && publicDuringRev.title === `Updated Villa ${suffix}`, 'Live listing must stay visible during pending revision');

    // Admin rejects revision -> live listing still stays active with original title
    const rejRev = await admin.req('POST', `/api/admin/stays/${stayId}/decision`, { decision: 'rejected', reason: 'Price too high' });
    assert.strictEqual(rejRev.status, 200);
    assert.strictEqual(rejRev.data.pendingRevision.status, 'rejected');
    assert.strictEqual(rejRev.data.pendingRevision.rejectionReason, 'Price too high');
    assert.strictEqual(rejRev.data.title, `Updated Villa ${suffix}`);

    // Host fixes & resubmits revision -> Admin approves -> live listing updates (restore price=4000 for downstream loyalty math)
    const fixRev = await host1.req('PUT', `/api/host/stays/${stayId}`, {
      ...baseStayPayload,
      title: `Approved Revised Villa ${suffix}`,
      price: 4000,
      action: 'submit',
    });
    assert.strictEqual(fixRev.status, 200);
    const appRev = await admin.req('POST', `/api/admin/stays/${stayId}/decision`, { decision: 'approved' });
    assert.strictEqual(appRev.status, 200);
    assert.strictEqual(appRev.data.title, `Approved Revised Villa ${suffix}`);
    assert.strictEqual(appRev.data.pendingRevision, null);
    assert.strictEqual((await guest1.req('GET', '/api/stays')).data.find((s) => s.id === stayId).title, `Approved Revised Villa ${suffix}`);

    // Monthly stay (submitted + approved) for 30-night minimum validation
    const monthlyStayCreate = await host1.req('POST', '/api/host/stays', {
      ...baseStayPayload,
      title: `Monthly Flat ${suffix}`,
      category: 'longterm',
      type: 'Apartment',
      price: 25000,
      action: 'submit',
    });
    assert.strictEqual(monthlyStayCreate.status, 201);
    const monthlyStayId = monthlyStayCreate.data.id;
    created.stays.push(monthlyStayId);
    assert.strictEqual((await admin.req('POST', `/api/admin/stays/${monthlyStayId}/decision`, { decision: 'approved' })).status, 200);

    // 9. Cross-host stay access (404)
    console.log('9. Testing cross-host stay isolation (404)...');
    assert.strictEqual((await host2.req('PATCH', `/api/host/stays/${stayId}`, { active: false })).status, 404);
    assert.strictEqual((await host2.req('PUT', `/api/host/stays/${stayId}`, baseStayPayload)).status, 404);

    // 10. Booking validation edge cases (422)
    console.log('10. Testing booking validation (monthly min 30 nights, capacity, past check-in)...');
    const shortMonthly = await guest1.req('POST', '/api/bookings', {
      stayId: monthlyStayId, checkIn: dateOffset(5), checkOut: dateOffset(20), guests: 2,
    });
    assert.strictEqual(shortMonthly.status, 422, 'Monthly stay < 30 nights should return 422');

    const overCapacity = await guest1.req('POST', '/api/bookings', {
      stayId, checkIn: dateOffset(5), checkOut: dateOffset(7), guests: 10,
    });
    assert.strictEqual(overCapacity.status, 422, 'Exceeding guest capacity should return 422');

    const pastCheckIn = await guest1.req('POST', '/api/bookings', {
      stayId, checkIn: dateOffset(-2), checkOut: dateOffset(1), guests: 2,
    });
    assert.strictEqual(pastCheckIn.status, 422, 'Past check-in date should return 422');

    // 11. Booking request submission
    console.log('11. Testing booking request submission...');
    const checkIn1 = dateOffset(10);
    const checkOut1 = dateOffset(13);
    const bk1 = await guest1.req('POST', '/api/bookings', {
      stayId, checkIn: checkIn1, checkOut: checkOut1, guests: 2, note: 'Test booking 1',
    });
    assert.strictEqual(bk1.status, 201);
    created.bookings.push(bk1.data.id);

    const bk2 = await guest1.req('POST', '/api/bookings', {
      stayId, checkIn: checkIn1, checkOut: checkOut1, guests: 2, note: 'Test booking 2 (overlapping)',
    });
    assert.strictEqual(bk2.status, 201);
    created.bookings.push(bk2.data.id);

    const bk3 = await guest1.req('POST', '/api/bookings', {
      stayId, checkIn: dateOffset(20), checkOut: dateOffset(22), guests: 2, note: 'Test booking 3 (to reject)',
    });
    assert.strictEqual(bk3.status, 201);
    created.bookings.push(bk3.data.id);

    // 12. Cross-host booking decision rejection (404)
    console.log('12. Testing cross-host booking decision isolation (404)...');
    const crossDecide = await host2.req('POST', `/api/bookings/${bk1.data.id}/decision`, { decision: 'accepted' });
    assert.strictEqual(crossDecide.status, 404);

    // 13. Concurrent overlap prevention, acceptance, and rejection
    console.log('13. Testing booking acceptance, rejection, and concurrent overlap prevention...');
    const [dec1, dec2] = await Promise.all([
      host1.req('POST', `/api/bookings/${bk1.data.id}/decision`, { decision: 'accepted', note: 'Welcome!' }),
      host1.req('POST', `/api/bookings/${bk2.data.id}/decision`, { decision: 'accepted', note: 'Welcome!' }),
    ]);
    const statuses = [dec1.status, dec2.status].sort();
    assert.deepStrictEqual(statuses, [200, 409], `Expected one 200 and one 409 on concurrent accept, got ${statuses}`);

    const acceptedRes = dec1.status === 200 ? dec1 : dec2;
    if (acceptedRes.data?.message?.id) created.messages.push(acceptedRes.data.message.id);

    const bkOverlapNew = await guest1.req('POST', '/api/bookings', {
      stayId, checkIn: checkIn1, checkOut: checkOut1, guests: 2,
    });
    assert.strictEqual(bkOverlapNew.status, 409, 'New booking overlapping accepted booking should return 409');

    const dec3 = await host1.req('POST', `/api/bookings/${bk3.data.id}/decision`, { decision: 'rejected', note: 'Unavailable' });
    assert.strictEqual(dec3.status, 200);
    if (dec3.data?.message?.id) created.messages.push(dec3.data.message.id);

    // 14. Guest My Trips & guest booking isolation
    console.log('14. Testing Guest My Trips and guest booking isolation...');
    const g1Trips = await guest1.req('GET', '/api/bookings');
    assert.strictEqual(g1Trips.status, 200);
    assert(g1Trips.data.some((b) => b.id === bk1.data.id));

    const g2Trips = await guest2.req('GET', '/api/bookings');
    assert.strictEqual(g2Trips.status, 200);
    assert(!g2Trips.data.some((b) => b.id === bk1.data.id), 'Guest 2 must not see Guest 1 bookings');

    // 15. Host dashboard
    console.log('15. Testing Host dashboard...');
    const hostStays = await host1.req('GET', '/api/host/stays');
    assert.strictEqual(hostStays.status, 200);
    assert(hostStays.data.some((s) => s.id === stayId));

    // 16. Admin dashboard, notifications, WhatsApp messages, and SSE
    console.log('16. Testing Admin dashboard, notifications, WhatsApp messages, and SSE...');
    const notesRes = await admin.req('GET', '/api/notifications');
    assert.strictEqual(notesRes.status, 200);
    assert(notesRes.data.length > 0);
    assert.strictEqual((await admin.req('POST', '/api/notifications/read', {})).status, 200);

    const ownersRes = await admin.req('GET', '/api/admin/owners');
    assert.strictEqual(ownersRes.status, 200);
    assert(ownersRes.data.some((o) => o.id === h1Signup.data.user.id));

    const msgsRes = await admin.req('GET', '/api/messages');
    assert.strictEqual(msgsRes.status, 200);
    assert(msgsRes.data.some((m) => m.bookingId === bk1.data.id || m.bookingId === bk2.data.id));

    await new Promise((r) => setTimeout(r, 300));
    sse.close();
    assert(sse.events.length > 0, 'Expected SSE events to be received by admin');
    console.log(`   Received ${sse.events.length} SSE events.`);

    console.log('17. Testing Guest Loyalty Discount rules & concurrency...');
    const loyGuest = new Client();
    const loyPhone = `98${suffix}33`;
    const lgSignup = await loyGuest.req('POST', '/api/auth/signup', {
      name: 'Loyalty Guest', phone: loyPhone, email: `loy_${suffix}@example.com`, password: 'password123', role: 'guest',
    });
    assert.strictEqual(lgSignup.status, 201);
    const loyGuestId = lgSignup.data.user.id;
    created.users.push(loyGuestId);

    // Helper to seed historical bookings in the emulator for loyGuest
    async function seedEmulatorBooking(idSuffix, opts) {
      const id = `bk_loy_${suffix}_${idSuffix}`;
      const rec = {
        id,
        code: `SE-L${idSuffix}`,
        stayId,
        guestId: loyGuestId,
        name: 'Loyalty Guest',
        phone: loyPhone,
        guests: 2,
        checkIn: opts.checkIn,
        checkOut: opts.checkOut,
        nights: 2,
        unit: 'night',
        originalTotal: 8000,
        discountPercent: opts.discountPercent || 0,
        discountAmount: opts.discountAmount || 0,
        total: opts.total ?? 8000,
        loyaltyMilestone: opts.loyaltyMilestone ?? null,
        note: '',
        status: opts.status,
        hostNote: '',
        createdAt: new Date().toISOString(),
        decidedAt: opts.status === 'pending' ? null : new Date().toISOString(),
      };
      await store.createDoc('bookings', id, rec);
      created.bookings.push(id);
      return rec;
    }

    // Seed 4 completed bookings (accepted + checkout in the past), plus pending, rejected, cancelled, and future accepted
    for (let i = 1; i <= 4; i++) {
      await seedEmulatorBooking(`c${i}`, { status: 'accepted', checkIn: dateOffset(-40 - i * 4), checkOut: dateOffset(-38 - i * 4) });
    }
    await seedEmulatorBooking('pend', { status: 'pending', checkIn: dateOffset(30), checkOut: dateOffset(32) });
    await seedEmulatorBooking('rej', { status: 'rejected', checkIn: dateOffset(-20), checkOut: dateOffset(-18) });
    await seedEmulatorBooking('canc', { status: 'cancelled', checkIn: dateOffset(-15), checkOut: dateOffset(-13) });
    await seedEmulatorBooking('fut', { status: 'accepted', checkIn: dateOffset(35), checkOut: dateOffset(37) }); // accepted, checkout NOT passed

    // Verify /api/me reports exactly 4 completed bookings and eligible for milestone #5
    const meLoy = await loyGuest.req('GET', '/api/me');
    assert.strictEqual(meLoy.status, 200);
    assert.strictEqual(meLoy.data.loyalty.completedCount, 4);
    assert.strictEqual(meLoy.data.loyalty.eligible, true);
    assert.strictEqual(meLoy.data.loyalty.milestoneNumber, 5);

    // Submit 2 concurrent bookings and accept both simultaneously -> only ONE may claim milestone #5!
    const loyBkA = await loyGuest.req('POST', '/api/bookings', { stayId, checkIn: dateOffset(40), checkOut: dateOffset(42), guests: 2 });
    const loyBkB = await loyGuest.req('POST', '/api/bookings', { stayId, checkIn: dateOffset(45), checkOut: dateOffset(47), guests: 2 });
    assert.strictEqual(loyBkA.status, 201);
    assert.strictEqual(loyBkB.status, 201);
    created.bookings.push(loyBkA.data.id, loyBkB.data.id);

    const [loyDecA, loyDecB] = await Promise.all([
      host1.req('POST', `/api/bookings/${loyBkA.data.id}/decision`, { decision: 'accepted' }),
      host1.req('POST', `/api/bookings/${loyBkB.data.id}/decision`, { decision: 'accepted' }),
    ]);
    assert.strictEqual(loyDecA.status, 200);
    assert.strictEqual(loyDecB.status, 200);
    if (loyDecA.data?.message?.id) created.messages.push(loyDecA.data.message.id);
    if (loyDecB.data?.message?.id) created.messages.push(loyDecB.data.message.id);

    const acceptedPair = [loyDecA.data.booking, loyDecB.data.booking];
    const discounted = acceptedPair.filter((x) => x.discountPercent === 10);
    const nonDiscounted = acceptedPair.filter((x) => x.discountPercent === 0);
    assert.strictEqual(discounted.length, 1, 'Exactly one concurrent acceptance should claim milestone #5');
    assert.strictEqual(nonDiscounted.length, 1, 'Second concurrent acceptance must not claim milestone #5');
    assert.strictEqual(discounted[0].loyaltyMilestone, 5);
    assert.strictEqual(discounted[0].originalTotal, 8000);
    assert.strictEqual(discounted[0].discountAmount, 800);
    assert.strictEqual(discounted[0].total, 7200);

    // Repeated acceptance request must fail with 409 and not duplicate discount
    const repeatAccept = await host1.req('POST', `/api/bookings/${discounted[0].id}/decision`, { decision: 'accepted' });
    assert.strictEqual(repeatAccept.status, 409);

    // Verify consistency across guest, host, and admin views
    const [gView, hView, aView] = await Promise.all([
      loyGuest.req('GET', '/api/bookings'),
      host1.req('GET', '/api/bookings'),
      admin.req('GET', '/api/bookings'),
    ]);
    for (const view of [gView, hView, aView]) {
      const found = view.data.find((x) => x.id === discounted[0].id);
      assert(found, 'Discounted booking should appear in view');
      assert.strictEqual(found.originalTotal, 8000);
      assert.strictEqual(found.discountAmount, 800);
      assert.strictEqual(found.discountPercent, 10);
      assert.strictEqual(found.total, 7200);
      assert.strictEqual(found.completed, false);
    }

    // Seed completed bookings #5..#9 (so completedCount reaches 9) -> 6th..9th have no discount, 10th earns 10%
    await store.updateBooking(discounted[0].id, { checkIn: dateOffset(-12), checkOut: dateOffset(-10) }); // now 5th completed
    for (let i = 6; i <= 9; i++) {
      const bk = await loyGuest.req('POST', '/api/bookings', { stayId, checkIn: dateOffset(50 + i * 3), checkOut: dateOffset(52 + i * 3), guests: 2 });
      assert.strictEqual(bk.status, 201);
      created.bookings.push(bk.data.id);
      const dec = await host1.req('POST', `/api/bookings/${bk.data.id}/decision`, { decision: 'accepted' });
      assert.strictEqual(dec.status, 200);
      assert.strictEqual(dec.data.booking.discountPercent, 0, `Booking #${i} should have 0% discount`);
      if (dec.data?.message?.id) created.messages.push(dec.data.message.id);
      // Mark checkout as passed to simulate completion
      await store.updateBooking(bk.data.id, { checkIn: dateOffset(-9 + i - 6), checkOut: dateOffset(-7 + i - 6) });
    }

    // 10th eligible booking should earn 10% discount (milestone #10)
    const loyBk10 = await loyGuest.req('POST', '/api/bookings', { stayId, checkIn: dateOffset(80), checkOut: dateOffset(82), guests: 2 });
    assert.strictEqual(loyBk10.status, 201);
    created.bookings.push(loyBk10.data.id);
    const loyDec10 = await host1.req('POST', `/api/bookings/${loyBk10.data.id}/decision`, { decision: 'accepted' });
    assert.strictEqual(loyDec10.status, 200);
    assert.strictEqual(loyDec10.data.booking.discountPercent, 10);
    assert.strictEqual(loyDec10.data.booking.loyaltyMilestone, 10);
    assert.strictEqual(loyDec10.data.booking.total, 7200);
    if (loyDec10.data?.message?.id) created.messages.push(loyDec10.data.message.id);

    // Edge Case Test 1: Cancelled 5th booking frees milestone #5 while preserving its financial record
    const cancelGuest = new Client();
    const cancelPhone = `98${suffix}44`;
    const cgSignup = await cancelGuest.req('POST', '/api/auth/signup', {
      name: 'Cancel Edge Guest', phone: cancelPhone, email: `cancel_${suffix}@example.com`, password: 'password123', role: 'guest',
    });
    assert.strictEqual(cgSignup.status, 201);
    const cancelGuestId = cgSignup.data.user.id;
    created.users.push(cancelGuestId);

    for (let i = 1; i <= 4; i++) {
      const id = `bk_canc_${suffix}_${i}`;
      await store.createDoc('bookings', id, {
        id, code: `SE-C${i}`, stayId, guestId: cancelGuestId, name: 'Cancel Edge Guest', phone: cancelPhone,
        guests: 2, checkIn: dateOffset(-40 - i * 4), checkOut: dateOffset(-38 - i * 4), nights: 2, unit: 'night',
        originalTotal: 8000, discountPercent: 0, discountAmount: 0, total: 8000, loyaltyMilestone: null,
        note: '', status: 'accepted', hostNote: '', createdAt: new Date().toISOString(), decidedAt: new Date().toISOString(),
      });
      created.bookings.push(id);
    }

    const bkCancel5 = await cancelGuest.req('POST', '/api/bookings', { stayId, checkIn: dateOffset(90), checkOut: dateOffset(92), guests: 2 });
    assert.strictEqual(bkCancel5.status, 201);
    created.bookings.push(bkCancel5.data.id);
    const decCancel5 = await host1.req('POST', `/api/bookings/${bkCancel5.data.id}/decision`, { decision: 'accepted' });
    assert.strictEqual(decCancel5.status, 200);
    assert.strictEqual(decCancel5.data.booking.discountPercent, 10);
    assert.strictEqual(decCancel5.data.booking.loyaltyMilestone, 5);
    if (decCancel5.data?.message?.id) created.messages.push(decCancel5.data.message.id);

    // Simulate cancellation in Firestore (StayEaze has no cancellation API endpoint; status='cancelled' in data model)
    await store.updateBooking(bkCancel5.data.id, { status: 'cancelled' });

    const meAfterCancel = await cancelGuest.req('GET', '/api/me');
    assert.strictEqual(meAfterCancel.data.loyalty.completedCount, 4, 'Cancelled booking must not count as completed');
    assert.strictEqual(meAfterCancel.data.loyalty.eligible, true, 'Milestone #5 must be re-eligible after cancellation');
    assert.strictEqual(meAfterCancel.data.loyalty.milestoneNumber, 5);

    const cancelledDoc = await store.getBookingById(bkCancel5.data.id);
    assert.strictEqual(cancelledDoc.originalTotal, 8000, 'Cancelled booking financial record must remain intact');
    assert.strictEqual(cancelledDoc.discountAmount, 800);
    assert.strictEqual(cancelledDoc.discountPercent, 10);
    assert.strictEqual(cancelledDoc.total, 7200);

    const bkReclaim5 = await cancelGuest.req('POST', '/api/bookings', { stayId, checkIn: dateOffset(95), checkOut: dateOffset(97), guests: 2 });
    assert.strictEqual(bkReclaim5.status, 201);
    created.bookings.push(bkReclaim5.data.id);
    const decReclaim5 = await host1.req('POST', `/api/bookings/${bkReclaim5.data.id}/decision`, { decision: 'accepted' });
    assert.strictEqual(decReclaim5.status, 200);
    assert.strictEqual(decReclaim5.data.booking.discountPercent, 10, 'New 5th booking should claim milestone #5');
    assert.strictEqual(decReclaim5.data.booking.loyaltyMilestone, 5);
    assert.strictEqual(decReclaim5.data.booking.total, 7200);
    if (decReclaim5.data?.message?.id) created.messages.push(decReclaim5.data.message.id);

    // Edge Case Test 2: Multiple upcoming accepted bookings (3 concurrent accepts at 4 completed)
    const multiGuest = new Client();
    const multiPhone = `98${suffix}55`;
    const mgSignup = await multiGuest.req('POST', '/api/auth/signup', {
      name: 'Multi Upcoming Guest', phone: multiPhone, email: `multi_${suffix}@example.com`, password: 'password123', role: 'guest',
    });
    assert.strictEqual(mgSignup.status, 201);
    const multiGuestId = mgSignup.data.user.id;
    created.users.push(multiGuestId);

    for (let i = 1; i <= 4; i++) {
      const id = `bk_multi_${suffix}_${i}`;
      await store.createDoc('bookings', id, {
        id, code: `SE-M${i}`, stayId, guestId: multiGuestId, name: 'Multi Upcoming Guest', phone: multiPhone,
        guests: 2, checkIn: dateOffset(-40 - i * 4), checkOut: dateOffset(-38 - i * 4), nights: 2, unit: 'night',
        originalTotal: 8000, discountPercent: 0, discountAmount: 0, total: 8000, loyaltyMilestone: null,
        note: '', status: 'accepted', hostNote: '', createdAt: new Date().toISOString(), decidedAt: new Date().toISOString(),
      });
      created.bookings.push(id);
    }

    const bkUp1 = await multiGuest.req('POST', '/api/bookings', { stayId, checkIn: dateOffset(105), checkOut: dateOffset(107), guests: 2 });
    const bkUp2 = await multiGuest.req('POST', '/api/bookings', { stayId, checkIn: dateOffset(110), checkOut: dateOffset(112), guests: 2 });
    const bkUp3 = await multiGuest.req('POST', '/api/bookings', { stayId, checkIn: dateOffset(115), checkOut: dateOffset(117), guests: 2 });
    assert.strictEqual(bkUp1.status, 201);
    assert.strictEqual(bkUp2.status, 201);
    assert.strictEqual(bkUp3.status, 201);
    created.bookings.push(bkUp1.data.id, bkUp2.data.id, bkUp3.data.id);

    const upDecs = await Promise.all([
      host1.req('POST', `/api/bookings/${bkUp1.data.id}/decision`, { decision: 'accepted' }),
      host1.req('POST', `/api/bookings/${bkUp2.data.id}/decision`, { decision: 'accepted' }),
      host1.req('POST', `/api/bookings/${bkUp3.data.id}/decision`, { decision: 'accepted' }),
    ]);
    for (const d of upDecs) {
      assert.strictEqual(d.status, 200);
      if (d.data?.message?.id) created.messages.push(d.data.message.id);
    }
    const upBookings = upDecs.map((d) => d.data.booking);
    const upDiscounted = upBookings.filter((b) => b.discountPercent === 10);
    const upRegular = upBookings.filter((b) => b.discountPercent === 0);
    assert.strictEqual(upDiscounted.length, 1, 'Only 1 of 3 upcoming accepted bookings may claim milestone #5');
    assert.strictEqual(upRegular.length, 2, 'Other 2 upcoming accepted bookings must retain original price');
    for (const r of upRegular) {
      assert.strictEqual(r.originalTotal, 8000);
      assert.strictEqual(r.total, 8000);
      assert.strictEqual(r.loyaltyMilestone, null);
    }

    // Simulate checkout passing on the discounted 5th booking -> counts as 5th completed, next milestone is 10
    await store.updateBooking(upDiscounted[0].id, { checkIn: dateOffset(-5), checkOut: dateOffset(-3) });
    const meMultiAfter = await multiGuest.req('GET', '/api/me');
    assert.strictEqual(meMultiAfter.data.loyalty.completedCount, 5);
    assert.strictEqual(meMultiAfter.data.loyalty.eligible, false);
    assert.strictEqual(meMultiAfter.data.loyalty.nextNumber, 6);

    // 18. Static pages, role gates, local image upload, and /api/updates polling
    console.log('18. Testing page routes, static assets, local upload, and /api/updates polling...');
    for (const staticPath of ['/', '/login', '/css/base.css', '/js/common.js', '/assets/favicon.svg']) {
      const r = await anon.req('GET', staticPath);
      assert.strictEqual(r.status, 200, `Expected 200 for ${staticPath}, got ${r.status}`);
    }
    for (const p of ['/host', '/host.html', '/admin', '/admin.html']) {
      const rAnon = await anon.req('GET', p);
      assert.strictEqual(rAnon.status, 302, `Unauthenticated ${p} should redirect to /login`);
      assert(rAnon.headers.get('location')?.startsWith('/login?next='), `${p} should redirect to /login`);
      const rGuest = await guest1.req('GET', p);
      assert.strictEqual(rGuest.status, 302, `Guest ${p} should redirect to /`);
      assert.strictEqual(rGuest.headers.get('location'), '/');
    }
    for (const p of ['/host', '/host.html']) {
      assert.strictEqual((await host1.req('GET', p)).status, 200, `Authenticated host ${p} should return 200`);
      const rAdmin = await admin.req('GET', p);
      assert.strictEqual(rAdmin.status, 302, `Admin ${p} should redirect to /admin`);
      assert.strictEqual(rAdmin.headers.get('location'), '/admin');
    }
    for (const p of ['/admin', '/admin.html']) {
      assert.strictEqual((await admin.req('GET', p)).status, 200, `Authenticated admin ${p} should return 200`);
      const rHost = await host1.req('GET', p);
      assert.strictEqual(rHost.status, 302, `Host ${p} should redirect to /host`);
      assert.strictEqual(rHost.headers.get('location'), '/host');
    }

    // Local image upload (1x1 PNG) and cleanup
    const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const upRes = await host1.req('POST', '/api/uploads', { dataUrl: tinyPng });
    assert.strictEqual(upRes.status, 201, `Upload failed: ${JSON.stringify(upRes.data)}`);
    assert(upRes.data.url.startsWith('/uploads/'), 'Local upload should return /uploads/... URL');
    const fs = require('fs');
    const uploadedFile = path.join(__dirname, '..', 'public', upRes.data.url.replace(/^\/+/, ''));
    assert(fs.existsSync(uploadedFile), 'Uploaded file should exist on disk in local mode');
    fs.unlinkSync(uploadedFile);

    // /api/updates polling role isolation
    const [uAnon, uGuest, uHost, uAdmin] = await Promise.all([
      anon.req('GET', '/api/updates'),
      guest1.req('GET', '/api/updates'),
      host1.req('GET', '/api/updates'),
      admin.req('GET', '/api/updates'),
    ]);
    assert.strictEqual(uAnon.status, 200);
    assert.strictEqual(uAnon.data.bookings, undefined, 'Anon /api/updates must not return bookings');
    assert.strictEqual(uGuest.status, 200);
    assert(Array.isArray(uGuest.data.bookings), 'Guest /api/updates should return own bookings');
    assert.strictEqual(uGuest.data.notifications, undefined, 'Guest /api/updates must not return admin notifications');
    assert.strictEqual(uHost.status, 200);
    assert(Array.isArray(uHost.data.bookings) && Array.isArray(uHost.data.messages));
    assert.strictEqual(uHost.data.notifications, undefined, 'Host /api/updates must not return admin notifications');
    assert.strictEqual(uAdmin.status, 200);
    assert(Array.isArray(uAdmin.data.notifications) && Array.isArray(uAdmin.data.bookings));

    // 19. Persistence across server restart
    console.log('19. Testing persistence across server restart...');
    serverProc.kill();
    await new Promise((r) => setTimeout(r, 800));
    serverProc = await startServerProcess();

    const guest1Restart = new Client();
    assert.strictEqual((await guest1Restart.req('POST', '/api/auth/login', { phone: guest1Phone, password: 'password123' })).status, 200);
    const tripsAfterRestart = await guest1Restart.req('GET', '/api/bookings');
    assert.strictEqual(tripsAfterRestart.status, 200);
    assert(tripsAfterRestart.data.some((b) => b.id === bk1.data.id), 'Booking should persist after server restart');

    console.log('\nAll emulator verification checks PASSED!');
  } finally {
    if (serverProc) serverProc.kill();

    // Clean up all test-created records from the emulator (including admin session & owner notifications)
    try {
      const db = initFirebase();
      for (const id of created.messages) await store.deleteDoc('messages', id);
      for (const id of created.bookings) {
        const nSnap = await db.collection('notifications').where('bookingId', '==', id).get();
        for (const d of nSnap.docs) await d.ref.delete();
        await store.deleteDoc('bookings', id);
      }
      for (const id of created.stays) {
        const nSnap = await db.collection('notifications').where('stayId', '==', id).get();
        for (const d of nSnap.docs) await d.ref.delete();
        await store.deleteDoc('stays', id);
      }
      // Delete owner-signup notifications created during this test run
      const ownerNotesSnap = await db.collection('notifications').where('kind', '==', 'owner').get();
      for (const d of ownerNotesSnap.docs) {
        if ((d.data().createdAt || '') >= testStartIso) await d.ref.delete();
      }
      // Delete sessions for test users and admin session created during this test run
      for (const id of created.users) {
        const sSnap = await db.collection('sessions').where('userId', '==', id).get();
        for (const d of sSnap.docs) await d.ref.delete();
        await store.deleteDoc('users', id);
      }
      const adminSessions = await db.collection('sessions').where('userId', '==', 'admin').get();
      for (const d of adminSessions.docs) await d.ref.delete();
    } catch {
      // ignore cleanup errors if emulator wasn't running
    }
  }
}

main().catch((err) => {
  console.error('\nVerification FAILED:', err.message || err);
  process.exit(1);
});
