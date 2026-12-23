// Cloud Firestore data-access layer for StayEaze.
const crypto = require('crypto');
const { getDb } = require('./firebase');

const COLLECTIONS = {
  users: 'users',
  sessions: 'sessions',
  stays: 'stays',
  bookings: 'bookings',
  notifications: 'notifications',
  messages: 'messages',
  meta: 'meta',
};

const id = (prefix) => `${prefix}_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;

function code() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c = '';
  for (let i = 0; i < 6; i++) c += chars[crypto.randomInt(chars.length)];
  return `SE-${c}`;
}

const overlaps = (a, b) => a.checkIn < b.checkOut && b.checkIn < a.checkOut;
const isApprovedStay = (s) => Boolean(s && (s.approvalStatus ? s.approvalStatus === 'approved' : true));
const isPubliclyVisibleStay = (s) => Boolean(s && s.active && isApprovedStay(s));
const todayIso = () => new Date().toISOString().slice(0, 10);
const isCompletedBooking = (b, today = todayIso()) => Boolean(b && b.status === 'accepted' && b.checkOut && b.checkOut < today);
const LOYALTY_STEP = 5;
const LOYALTY_DISCOUNT_PERCENT = 10;

function computeLoyaltyFromBookings(guestBookings, today = todayIso()) {
  const completedCount = guestBookings.filter((b) => isCompletedBooking(b, today)).length;
  const claimedMilestones = new Set(
    guestBookings
      .filter((b) => b.status === 'accepted' && Number(b.loyaltyMilestone) > 0)
      .map((b) => Number(b.loyaltyMilestone))
  );
  const nextNumber = completedCount + 1;
  const isMilestone = nextNumber % LOYALTY_STEP === 0;
  const eligible = isMilestone && !claimedMilestones.has(nextNumber);
  return {
    completedCount,
    nextNumber,
    claimedMilestones,
    eligible,
    milestoneNumber: eligible ? nextNumber : null,
    discountPercent: eligible ? LOYALTY_DISCOUNT_PERCENT : 0,
  };
}

function col(name) {
  return getDb().collection(name);
}

function fromSnap(doc) {
  if (!doc || !doc.exists) return null;
  return { id: doc.id, ...doc.data() };
}

async function getById(collectionName, docId) {
  if (!docId) return null;
  const snap = await col(collectionName).doc(String(docId)).get();
  return fromSnap(snap);
}

async function listCollection(collectionName, { where = [], orderBy = null } = {}) {
  let ref = col(collectionName);
  for (const [field, op, value] of where) {
    ref = ref.where(field, op, value);
  }
  if (orderBy) {
    ref = ref.orderBy(orderBy[0], orderBy[1] || 'asc');
  }
  const snap = await ref.get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

async function queryOne(collectionName, field, value) {
  const snap = await col(collectionName).where(field, '==', value).limit(1).get();
  if (snap.empty) return null;
  const d = snap.docs[0];
  return { id: d.id, ...d.data() };
}

async function createDoc(collectionName, docId, data) {
  const ref = docId ? col(collectionName).doc(String(docId)) : col(collectionName).doc();
  const payload = { ...data, id: docId || ref.id };
  await ref.set(payload);
  return payload;
}

async function updateDoc(collectionName, docId, patch) {
  const ref = col(collectionName).doc(String(docId));
  const snap = await ref.get();
  if (!snap.exists) return null;
  await ref.update(patch);
  return { id: snap.id, ...snap.data(), ...patch };
}

async function setDoc(collectionName, docId, data, merge = true) {
  const ref = col(collectionName).doc(String(docId));
  await ref.set(data, { merge });
  return { id: docId, ...data };
}

async function deleteDoc(collectionName, docId) {
  if (!docId) return false;
  await col(collectionName).doc(String(docId)).delete();
  return true;
}

// ---------- Users ----------
const getUserById = (userId) => getById(COLLECTIONS.users, userId);
const getUserByPhone = (phone) => queryOne(COLLECTIONS.users, 'phone', phone);
const listUsers = () => listCollection(COLLECTIONS.users);
const listUsersByRole = (role) => listCollection(COLLECTIONS.users, { where: [['role', '==', role]] });
const createUser = (user) => createDoc(COLLECTIONS.users, user.id, user);
const updateUser = (userId, patch) => updateDoc(COLLECTIONS.users, userId, patch);

// ---------- Sessions ----------
async function getSession(hash) {
  if (!hash) return null;
  const snap = await col(COLLECTIONS.sessions).doc(hash).get();
  if (!snap.exists) return null;
  const data = snap.data();
  if (!data || data.expires <= Date.now()) {
    await snap.ref.delete().catch(() => {});
    return null;
  }
  return data;
}

async function createSessionRecord(session) {
  await col(COLLECTIONS.sessions).doc(session.hash).set(session);
  return session;
}

async function deleteSession(hash) {
  if (!hash) return;
  await col(COLLECTIONS.sessions).doc(hash).delete();
}

async function pruneExpiredSessions() {
  const snap = await col(COLLECTIONS.sessions).where('expires', '<=', Date.now()).limit(200).get();
  if (snap.empty) return 0;
  const batch = getDb().batch();
  snap.docs.forEach((d) => batch.delete(d.ref));
  await batch.commit();
  return snap.size;
}

// ---------- Stays ----------
const getStayById = (stayId) => getById(COLLECTIONS.stays, stayId);

async function listStays({ activeOnly = false, city = null, hostId = null } = {}) {
  const where = [];
  if (hostId) where.push(['hostId', '==', hostId]);
  else if (city) where.push(['city', '==', city]);
  const list = await listCollection(COLLECTIONS.stays, { where });
  const filtered = activeOnly ? list.filter((s) => isPubliclyVisibleStay(s)) : list;
  return filtered.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

const createStay = (stay) => createDoc(COLLECTIONS.stays, stay.id, stay);
const updateStay = (stayId, patch) => updateDoc(COLLECTIONS.stays, stayId, patch);

// ---------- Bookings (with atomic transactions for overlap prevention) ----------
const getBookingById = (bookingId) => getById(COLLECTIONS.bookings, bookingId);

async function listBookings({ stayId = null, guestId = null } = {}) {
  const where = [];
  if (stayId) where.push(['stayId', '==', stayId]);
  else if (guestId) where.push(['guestId', '==', guestId]);
  const list = await listCollection(COLLECTIONS.bookings, { where });
  return list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

async function createBookingAtomic({ stayId, checkIn, checkOut, buildBooking }) {
  const db = getDb();
  return db.runTransaction(async (tx) => {
    const stayRef = col(COLLECTIONS.stays).doc(String(stayId));
    const staySnap = await tx.get(stayRef);
    const stayData = staySnap.exists ? { id: staySnap.id, ...staySnap.data() } : null;
    if (!isPubliclyVisibleStay(stayData)) {
      const err = new Error('This stay isn’t available.');
      err.code = 'STAY_UNAVAILABLE';
      throw err;
    }
    const stay = stayData;

    const bkQuery = col(COLLECTIONS.bookings).where('stayId', '==', stay.id);
    const bkSnap = await tx.get(bkQuery);
    const clash = bkSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .find((x) => x.status === 'accepted' && overlaps(x, { checkIn, checkOut }));

    if (clash) {
      const err = new Error('Those dates are already booked at this stay. Try other dates.');
      err.code = 'OVERLAP';
      err.clash = clash;
      throw err;
    }

    const booking = buildBooking(stay);
    const bkRef = col(COLLECTIONS.bookings).doc(booking.id);
    tx.set(bkRef, booking);
    return { booking, stay };
  });
}

async function decideBookingAtomic({ bookingId, hostId, decision, hostNote, decidedAt }) {
  const db = getDb();
  return db.runTransaction(async (tx) => {
    const bkRef = col(COLLECTIONS.bookings).doc(String(bookingId));
    const bkSnap = await tx.get(bkRef);
    if (!bkSnap.exists) {
      const err = new Error('Request not found.');
      err.code = 'NOT_FOUND';
      throw err;
    }
    const booking = { id: bkSnap.id, ...bkSnap.data() };

    const stayRef = col(COLLECTIONS.stays).doc(String(booking.stayId));
    const staySnap = await tx.get(stayRef);
    if (!staySnap.exists || staySnap.data().hostId !== hostId) {
      const err = new Error('Request not found.');
      err.code = 'NOT_FOUND';
      throw err;
    }
    const stay = { id: staySnap.id, ...staySnap.data() };

    if (booking.status !== 'pending') {
      const err = new Error(`This request was already ${booking.status}.`);
      err.code = 'ALREADY_DECIDED';
      throw err;
    }

    if (decision === 'accepted') {
      const bkQuery = col(COLLECTIONS.bookings).where('stayId', '==', booking.stayId);
      const bkSnapAll = await tx.get(bkQuery);
      const clash = bkSnapAll.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .find((x) => x.id !== booking.id && x.status === 'accepted' && overlaps(x, booking));
      if (clash) {
        const err = new Error(`These dates overlap booking ${clash.code}, which you already accepted.`);
        err.code = 'OVERLAP';
        err.clash = clash;
        throw err;
      }
    }

    // Read guest doc + guest's bookings inside the transaction to serialize concurrent milestone claims
    const guestRef = col(COLLECTIONS.users).doc(String(booking.guestId));
    const guestSnap = await tx.get(guestRef);
    const guestBkQuery = col(COLLECTIONS.bookings).where('guestId', '==', booking.guestId);
    const guestBkSnap = await tx.get(guestBkQuery);
    const guestBookings = guestBkSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

    const originalTotal = Number(booking.originalTotal ?? booking.total);
    let patch;

    if (decision === 'accepted') {
      const loyalty = computeLoyaltyFromBookings(guestBookings.filter((x) => x.id !== booking.id));
      const discountPercent = loyalty.discountPercent;
      const discountAmount = discountPercent > 0 ? Math.round((originalTotal * discountPercent) / 100) : 0;
      const finalTotal = originalTotal - discountAmount;
      patch = {
        status: decision,
        hostNote,
        decidedAt,
        originalTotal,
        discountPercent,
        discountAmount,
        total: finalTotal,
        loyaltyMilestone: loyalty.milestoneNumber,
      };
      if (guestSnap.exists) {
        tx.update(guestRef, { lastLoyaltyDecisionAt: decidedAt });
      }
    } else {
      patch = {
        status: decision,
        hostNote,
        decidedAt,
        originalTotal,
        discountPercent: 0,
        discountAmount: 0,
        total: originalTotal,
        loyaltyMilestone: null,
      };
    }

    tx.update(bkRef, patch);
    return { booking: { ...booking, ...patch }, stay };
  });
}

const updateBooking = (bookingId, patch) => updateDoc(COLLECTIONS.bookings, bookingId, patch);

// ---------- Notifications ----------
async function listNotifications() {
  return listCollection(COLLECTIONS.notifications, { orderBy: ['updatedAt', 'desc'] });
}

const getNotificationByBookingId = (bookingId) => queryOne(COLLECTIONS.notifications, 'bookingId', bookingId);
const saveNotification = (n) => setDoc(COLLECTIONS.notifications, n.id, n, true);

async function markAllNotificationsRead() {
  const snap = await col(COLLECTIONS.notifications).where('read', '==', false).get();
  if (snap.empty) return 0;
  const db = getDb();
  let count = 0;
  for (let i = 0; i < snap.docs.length; i += 450) {
    const batch = db.batch();
    snap.docs.slice(i, i + 450).forEach((d) => {
      batch.update(d.ref, { read: true });
      count++;
    });
    await batch.commit();
  }
  return count;
}

// ---------- Messages ----------
async function listMessages() {
  return listCollection(COLLECTIONS.messages, { orderBy: ['createdAt', 'desc'] });
}

const createMessage = (msg) => createDoc(COLLECTIONS.messages, msg.id, msg);

// ---------- Meta / Seed ----------
const getSeedMeta = () => getById(COLLECTIONS.meta, 'seed');
const setSeedMeta = (data) => setDoc(COLLECTIONS.meta, 'seed', data, true);

module.exports = {
  COLLECTIONS,
  id,
  code,
  isApprovedStay,
  isPubliclyVisibleStay,
  todayIso,
  isCompletedBooking,
  computeLoyaltyFromBookings,
  LOYALTY_STEP,
  LOYALTY_DISCOUNT_PERCENT,
  getById,
  listCollection,
  queryOne,
  createDoc,
  updateDoc,
  setDoc,
  deleteDoc,
  getUserById,
  getUserByPhone,
  listUsers,
  listUsersByRole,
  createUser,
  updateUser,
  getSession,
  createSessionRecord,
  deleteSession,
  pruneExpiredSessions,
  getStayById,
  listStays,
  createStay,
  updateStay,
  getBookingById,
  listBookings,
  createBookingAtomic,
  decideBookingAtomic,
  updateBooking,
  listNotifications,
  getNotificationByBookingId,
  saveNotification,
  markAllNotificationsRead,
  listMessages,
  createMessage,
  getSeedMeta,
  setSeedMeta,
};
