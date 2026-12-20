# StayEaze: stays booking site

Four pages, one Node.js server backed by **Firebase Cloud Firestore** (via Firebase Admin SDK).

| Page  | URL                          | Who it's for                                                        |
|-------|------------------------------|---------------------------------------------------------------------|
| Guest | http://localhost:3000/       | Browse stays by city; log in to send a booking request              |
| Login | http://localhost:3000/login  | Log in, or create a guest or homestay-owner account                 |
| Host  | http://localhost:3000/host   | Owners: answer requests, add and edit their own homestays           |
| Admin | http://localhost:3000/admin  | Notifications, bookings, WhatsApp outbox, owners and homestays list |

## Firebase & Firestore Setup

1. In the [Firebase Console](https://console.firebase.google.com/), open your project and enable **Cloud Firestore** (create a Firestore database in Native mode).
2. Generate a Service Account key: **Project Settings > Service accounts > Generate new private key**.
   - Never commit the downloaded JSON file or paste secrets into frontend code.
3. Deploy or apply [firestore.rules](firestore.rules) so direct client access to Firestore is denied (`allow read, write: if false;`). All database access goes through the Node.js backend using the Firebase Admin SDK.

## Environment Variables

Copy `.env.example` to `.env` and fill in your Firebase Admin credentials:

```env
PORT=3000
PUBLIC_BASE_URL=
ADMIN_PASSWORD=

FIREBASE_PROJECT_ID=your-project-id
FIREBASE_CLIENT_EMAIL=firebase-adminsdk-xxxxx@your-project-id.iam.gserviceaccount.com
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
```

Keep `.env` out of version control (`.gitignore` already excludes `.env` and service account JSON files).

## Local Development

```bash
npm install
npm start
```

Needs Node 18 or newer. Uploaded photos are stored in `public/uploads/`. On first start against an empty Firestore database, demo accounts and sample stays from `server/seed.js` are seeded automatically.

## Migrating Existing `data/db.json` to Firestore

If you have existing data in `data/db.json`:

```bash
npm run migrate
```

The script (`scripts/migrate-json-to-firestore.js`) validates `data/db.json`, imports `users`, `sessions`, `stays`, `bookings`, `notifications`, `messages`, and `meta/seed` into Firestore in batches, skips any documents that already exist (safe to re-run), verifies record counts, and leaves `data/db.json` untouched.

## Firestore Collections

- `users`: Guest, host, and admin accounts (doc ID: `user.id`, scrypt password hashes).
- `sessions`: Active session tokens (doc ID: SHA-256 token `hash`).
- `stays`: Property listings (doc ID: `stay.id`).
- `bookings`: Booking requests and decisions (doc ID: `booking.id`, overlap-checked via Firestore transactions).
- `notifications`: Admin notifications (doc ID: `notification.id`).
- `messages`: WhatsApp outbox records (doc ID: `message.id`).
- `meta`: Seeding metadata (`meta/seed`).

## Testing (Firebase Emulator Suite)

Tests run exclusively against an isolated **Firebase Firestore Emulator** (`demo-stayeaze-test` on `127.0.0.1:8085`) and refuse to run against the production project (`stayeaze-b0bc8`) or fall back to live Firestore.

Start the Firestore Emulator in one terminal, then run the test suite:

```bash
firebase emulators:start --only firestore
npm test
```

Or run both in one command with Firebase CLI:

```bash
npm run test:emulator
```

Run syntax checks with:

```bash
node --check server.js
```

## Accounts

- **Guests** sign up on `/login` (name, WhatsApp number, password). They must be logged in to request a stay, and **My trips** shows their own requests.
- **Homestay owners** use **Host login** (in the header and footer). New owners pick the "List your homestay" tab there to create their account; that same phone number and password is their host login from then on. On `/host` they only see their own homestays and the requests for them.
- **Admin** is created on first start. Set `ADMIN_PASSWORD` before the first start to choose its password.
- Demo logins for local testing are listed at the top of `server/seed.js`. Change or remove them before going live.

Log in with phone number and password. Passwords are hashed (scrypt); sessions use an HttpOnly cookie.

## Managing homestays (host page)

Owners add or edit a homestay with: photos (up to 12, drag to reorder, first is the cover), name, type, place, description, area, full address, PIN code, map link, price, guests, bedrooms, bathrooms, amenities, and the **owner's name and phone**. A "Show to guests" switch hides a listing without deleting it.

What guests see: everything except the owner's phone number. The full address and map link are shown to the guest only after the host accepts (in My trips and in the WhatsApp confirmation).

## How the booking flow works

1. A logged-in guest picks a stay and sends a request (dates, guests, WhatsApp number).
2. The admin page gets a **New stay request** notification instantly, and the request appears on that owner's host page only.
3. The host accepts or declines. Overlapping accepted bookings are prevented atomically using Firestore transactions.
4. The **same** admin notification updates to Accepted or Declined (it moves to the top and flashes).
5. The guest gets a WhatsApp message from the business number (simulated unless Meta Cloud API env vars are configured).
6. The guest's **My trips** section updates live via Server-Sent Events (SSE).

## Turning on real WhatsApp messages

Right now messages are **simulated**: they're built exactly as they'd be sent and shown on the admin and host pages, but not delivered. To send for real through the Meta WhatsApp Cloud API, set these environment variables in `.env`:

```env
WHATSAPP_TOKEN=...
WHATSAPP_PHONE_NUMBER_ID=...
PUBLIC_BASE_URL=https://your-domain.com
BUSINESS_WHATSAPP="+91 98450 00000"
```

## Deployment Considerations

- Serve over HTTPS and set `PUBLIC_BASE_URL=https://...` so session cookies are marked `Secure`.
- Set `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, and a strong `ADMIN_PASSWORD` in your hosting platform's secret manager.
- Apply `firestore.rules` to lock down direct client access to Firestore.
- `public/uploads/` stores uploaded photos on local disk; for multi-instance or ephemeral-disk hosting, consider moving image uploads to object storage (such as Firebase Storage).

## Files

```
server.js                          HTTP server, API, permissions, live events
server/firebase.js                 Firebase Admin SDK initialization
server/store.js                    Cloud Firestore data-access layer
server/auth.js                     passwords, sessions, login limits
server/seed.js                     cities, demo accounts, sample stays
server/whatsapp.js                 message text, QR, Meta Cloud API sender
scripts/migrate-json-to-firestore.js  idempotent JSON-to-Firestore migration
scripts/test-workflows.js          end-to-end Firestore workflow tests
firestore.rules                    deny-all client Firestore security rules
public/index.html                  guest page       public/js/guest.js
public/login.html                  login / sign up  public/js/login.js
public/host.html                   host page        public/js/host.js
public/admin.html                  admin page       public/js/admin.js
```
