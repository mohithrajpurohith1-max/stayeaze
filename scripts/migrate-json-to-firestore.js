// Idempotent migration from data/db.json to Firebase Cloud Firestore.
// Usage: node scripts/migrate-json-to-firestore.js
const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const { initFirebase } = require('../server/firebase');

const DB_FILE = path.join(__dirname, '..', 'data', 'db.json');
const BATCH_LIMIT = 450;

const GROUPS = [
  { name: 'users', idField: 'id' },
  { name: 'sessions', idField: 'hash' },
  { name: 'stays', idField: 'id' },
  { name: 'bookings', idField: 'id' },
  { name: 'notifications', idField: 'id' },
  { name: 'messages', idField: 'id' },
];

function validateJsonDb(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid db.json: root must be a JSON object.');
  }
  for (const { name, idField } of GROUPS) {
    if (raw[name] !== undefined && !Array.isArray(raw[name])) {
      throw new Error(`Invalid db.json: "${name}" must be an array.`);
    }
    const list = raw[name] || [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item || typeof item !== 'object' || !item[idField]) {
        throw new Error(`Invalid db.json: "${name}[${i}]" is missing "${idField}".`);
      }
    }
  }
}

async function migrateCollection(db, name, records, idField) {
  const stats = { collection: name, total: records.length, imported: 0, skipped: 0, failed: 0 };
  if (!records.length) return stats;

  const colRef = db.collection(name);
  const existingSnap = await colRef.select().get();
  const existingIds = new Set(existingSnap.docs.map((d) => d.id));

  const toInsert = [];
  for (const rec of records) {
    const docId = String(rec[idField]);
    if (existingIds.has(docId)) {
      stats.skipped++;
    } else {
      toInsert.push({ docId, data: rec });
    }
  }

  for (let i = 0; i < toInsert.length; i += BATCH_LIMIT) {
    const chunk = toInsert.slice(i, i + BATCH_LIMIT);
    const batch = db.batch();
    for (const item of chunk) {
      batch.set(colRef.doc(item.docId), item.data);
    }
    try {
      await batch.commit();
      stats.imported += chunk.length;
    } catch (err) {
      console.error(`Batch failed for "${name}" (offset ${i}):`, err.message);
      // Fallback to individual writes so partial progress is preserved.
      for (const item of chunk) {
        try {
          await colRef.doc(item.docId).create(item.data);
          stats.imported++;
        } catch (itemErr) {
          if (itemErr.code === 6 || /already exists/i.test(itemErr.message)) {
            stats.skipped++;
          } else {
            stats.failed++;
            console.error(`  Failed ${name}/${item.docId}:`, itemErr.message);
          }
        }
      }
    }
  }

  return stats;
}

async function main() {
  if (!fs.existsSync(DB_FILE)) {
    throw new Error(`Source JSON file not found at ${DB_FILE}`);
  }

  const raw = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  validateJsonDb(raw);

  const db = initFirebase();
  console.log(`Connected to Firestore project: ${process.env.FIREBASE_PROJECT_ID}`);
  console.log(`Source file: ${DB_FILE}\n`);

  const results = [];
  for (const { name, idField } of GROUPS) {
    const records = raw[name] || [];
    const stats = await migrateCollection(db, name, records, idField);
    results.push(stats);
    console.log(
      `[${stats.collection}] total=${stats.total} imported=${stats.imported} skipped=${stats.skipped} failed=${stats.failed}`
    );
  }

  if (raw.seedVersion !== undefined) {
    const metaRef = db.collection('meta').doc('seed');
    const metaSnap = await metaRef.get();
    if (!metaSnap.exists) {
      await metaRef.set({ seedVersion: raw.seedVersion, migratedAt: new Date().toISOString() });
      console.log(`[meta] seedVersion=${raw.seedVersion} imported`);
    } else {
      console.log(`[meta] seed already exists (skipped)`);
    }
  }

  // Verification: compare source counts with Firestore counts
  console.log('\nVerifying Firestore record counts...');
  let mismatch = false;
  for (const { name } of GROUPS) {
    const expected = (raw[name] || []).length;
    const countSnap = await db.collection(name).count().get();
    const actual = countSnap.data().count;
    const ok = actual >= expected;
    if (!ok) mismatch = true;
    console.log(`  ${name}: json=${expected}, firestore=${actual} ${ok ? 'OK' : 'MISMATCH'}`);
  }

  const totalFailed = results.reduce((sum, r) => sum + r.failed, 0);
  if (totalFailed > 0 || mismatch) {
    process.exitCode = 1;
    console.error('\nMigration completed with errors or count mismatches.');
  } else {
    console.log('\nMigration and verification succeeded. Original data/db.json was preserved.');
  }
}

main().catch((err) => {
  console.error('Migration failed:', err.message);
  process.exit(1);
});
