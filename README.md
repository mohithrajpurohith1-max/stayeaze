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
node --check server/app.js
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

## Deploying to Vercel

StayEaze is configured for zero-build-step deployment on Vercel using its existing GitHub repository (`main` branch).

### 1. Vercel Project Settings
- **Framework Preset:** Other (no frontend build step)
- **Root Directory:** `.` (repository root)
- **Region:** `bom1` (Mumbai, configured in `vercel.json` to sit close to Firestore)
- **Function Routing (`vercel.json` & `api/index.js`):**
  - `/api/*` routes to the shared serverless handler `api/index.js` (wrapping `server/app.js` without calling `server.listen()`).
  - `/host` and `/admin` also route through `api/index.js` so server-side role/session gates and redirects are enforced on direct loads and page refreshes.
  - `/` and `/login` (plus static assets under `public/css`, `public/js`, `public/assets`, `public/fonts`) are served directly as static files.

### 2. Connect Vercel Blob (Persistent Image Uploads)
Local disk (`public/uploads/`) is ephemeral on Vercel serverless functions, so production uploads use **Vercel Blob**:
1. In your Vercel project, go to **Storage > Create Database > Blob** and connect it to the project.
2. Vercel automatically adds `BLOB_READ_WRITE_TOKEN` to your project's Environment Variables.
3. Locally (when `BLOB_READ_WRITE_TOKEN` is unset), uploads save to `public/uploads/`. On Vercel, `server/storage.js` uploads images to Vercel Blob and returns a public `https://` URL.

### 3. Required Environment Variables in Vercel
Add these in **Vercel > Project Settings > Environment Variables** (for Production/Preview):

- `FIREBASE_PROJECT_ID` — Firebase project ID
- `FIREBASE_CLIENT_EMAIL` — Service account email
- `FIREBASE_PRIVATE_KEY` — Service account private key (with `\n` newlines)
- `ADMIN_PASSWORD` — Admin account password
- `PUBLIC_BASE_URL` — Your `https://...` Vercel production URL (ensures `Secure` cookies & WhatsApp QR URLs)
- `BUSINESS_WHATSAPP` — Business display number (e.g. `+91 98450 00000`)
- `BLOB_READ_WRITE_TOKEN` — Provided by Vercel Blob store
- `WHATSAPP_TOKEN` *(optional)* — Meta Cloud API permanent token (leave empty for simulated mode)
- `WHATSAPP_PHONE_NUMBER_ID` *(optional)* — Meta Cloud API phone number ID

### 4. Notification Polling Behavior
Because serverless functions do not share long-lived in-memory SSE connections across invocations, the frontend (`public/js/common.js`) polls `GET /api/updates` every 5 seconds, enforces the same role-based permissions, pauses when the browser tab is hidden, prevents overlapping requests, and cleans up on page unload. Local SSE (`/api/events`) remains available in `server/app.js` for local development.

### 5. Firestore Security Rules
Apply `firestore.rules` in the Firebase Console so direct client access to Firestore is denied (`allow read, write: if false;`).

## Files

```
server/app.js                      HTTP request handler, API, permissions, live events
server/local.js                    Local development HTTP server entry point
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
