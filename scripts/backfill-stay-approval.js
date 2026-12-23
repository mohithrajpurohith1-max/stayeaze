// Idempotent backfill for legacy Firestore `stays` documents missing `approvalStatus`.
// Usage:
//   node scripts/backfill-stay-approval.js --dry-run
//   node scripts/backfill-stay-approval.js
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const { initFirebase } = require('../server/firebase');

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const db = initFirebase();
  const snap = await db.collection('stays').get();

  let total = snap.size;
  let updated = 0;
  let skipped = 0;

  for (const doc of snap.docs) {
    const s = doc.data();
    if (s.approvalStatus !== undefined) {
      skipped++;
      continue;
    }
    const isLive = Boolean(s.active);
    const patch = {
      approvalStatus: isLive ? 'approved' : 'draft',
      submittedAt: s.createdAt || null,
      reviewedAt: isLive ? (s.createdAt || null) : null,
      reviewedBy: isLive ? 'admin' : null,
      rejectionReason: '',
      pendingRevision: null,
    };
    if (dryRun) {
      console.log(`[dry-run] would update stays/${doc.id} -> approvalStatus=${patch.approvalStatus}`);
    } else {
      await doc.ref.update(patch);
    }
    updated++;
  }

  console.log(`Backfill ${dryRun ? '(dry-run) ' : ''}complete: total=${total}, updated=${updated}, skipped=${skipped}`);
}

main().catch((err) => {
  console.error('Backfill failed:', err.message);
  process.exit(1);
});
