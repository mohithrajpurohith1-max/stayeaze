// Firebase Admin SDK initialization for StayEaze backend.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const { initializeApp, getApps, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');

let db = null;
let initError = null;

function initFirebase() {
  if (db) return db;

  const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const rawKey = process.env.FIREBASE_PRIVATE_KEY;

  if (emulatorHost) {
    const emulatorProjectId = projectId || 'demo-stayeaze-test';
    try {
      const app = getApps().length
        ? getApps()[0]
        : initializeApp({ projectId: emulatorProjectId });
      db = getFirestore(app);
      initError = null;
      return db;
    } catch (err) {
      initError = new Error(`Firebase emulator initialization failed: ${err.message}`);
      throw initError;
    }
  }

  if (!projectId || !clientEmail || !rawKey) {
    initError = new Error(
      'Missing Firebase Admin credentials. Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY in .env.'
    );
    throw initError;
  }

  const privateKey = rawKey.replace(/\\n/g, '\n');

  try {
    const app = getApps().length
      ? getApps()[0]
      : initializeApp({ credential: cert({ projectId, clientEmail, privateKey }) });
    db = getFirestore(app);
    initError = null;
    return db;
  } catch (err) {
    initError = new Error(`Firebase initialization failed: ${err.message}`);
    throw initError;
  }
}

function getDb() {
  return initFirebase();
}

function getInitError() {
  return initError;
}

module.exports = { initFirebase, getDb, getInitError };
