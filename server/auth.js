// Accounts and sessions: scrypt password hashes, random session tokens in an HttpOnly cookie.
const crypto = require('crypto');
const store = require('./store');

const COOKIE = 'sj_session';
const SESSION_DAYS = 30;

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

function checkPassword(password, stored) {
  const [, salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(password, salt, 64);
  const real = Buffer.from(hash, 'hex');
  return real.length === test.length && crypto.timingSafeEqual(real, test);
}

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = Date.now() + SESSION_DAYS * 86400000;
  const { db } = store;
  db.sessions = db.sessions.filter((s) => s.expires > Date.now());
  db.sessions.push({ hash: sha(token), userId, expires });
  store.save();
  const secure = process.env.PUBLIC_BASE_URL?.startsWith('https') ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}`);
}

function destroySession(req, res) {
  const token = parseCookies(req)[COOKIE];
  if (token) {
    const h = sha(token);
    store.db.sessions = store.db.sessions.filter((s) => s.hash !== h);
    store.save();
  }
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

function currentUser(req) {
  const token = parseCookies(req)[COOKIE];
  if (!token) return null;
  const h = sha(token);
  const s = store.db.sessions.find((x) => x.hash === h && x.expires > Date.now());
  if (!s) return null;
  return store.db.users.find((u) => u.id === s.userId && !u.disabled) || null;
}

// Public view of an account (never includes the password hash).
const publicUser = (u) => u && { id: u.id, role: u.role, name: u.name, phone: u.phone, email: u.email || '', createdAt: u.createdAt };

// Very small in-memory limiter for login attempts.
const attempts = new Map();
function tooManyAttempts(key) {
  const now = Date.now();
  const list = (attempts.get(key) || []).filter((t) => now - t < 15 * 60000);
  list.push(now);
  attempts.set(key, list);
  return list.length > 10;
}

module.exports = { hashPassword, checkPassword, createSession, destroySession, currentUser, publicUser, tooManyAttempts };
