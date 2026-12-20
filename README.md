# StayEaze: stays booking site

Four pages, one small Node server, no dependencies to install.

| Page  | URL                          | Who it's for                                                        |
|-------|------------------------------|---------------------------------------------------------------------|
| Guest | http://localhost:3000/       | Browse stays by city; log in to send a booking request              |
| Login | http://localhost:3000/login  | Log in, or create a guest or homestay-owner account                 |
| Host  | http://localhost:3000/host   | Owners: answer requests, add and edit their own homestays           |
| Admin | http://localhost:3000/admin  | Notifications, bookings, WhatsApp outbox, owners and homestays list |

## Run it

```
npm start
```

Needs Node 18 or newer. Data is saved to `data/db.json` and uploaded photos to `public/uploads/`. Run `npm run reset` to clear all data; the sample stays and demo accounts come back on the next start.

## Accounts

- **Guests** sign up on `/login` (name, WhatsApp number, password). They must be logged in to request a stay, and **My trips** shows their own requests.
- **Homestay owners** use **Host login** (in the header and footer). New owners pick the "List your homestay" tab there to create their account; that same phone number and password is their host login from then on. On `/host` they only see their own homestays and the requests for them.
- **Admin** is created on first start. Set `ADMIN_PASSWORD` before the first start to choose its password.
- Demo logins for local testing are listed at the top of `server/seed.js`. Change or remove them before going live.

Log in with phone number and password. Passwords are hashed (scrypt); sessions use an HttpOnly cookie.

## Managing homestays (host page)

Owners add or edit a homestay with: photos (up to 12, drag to reorder, first is the cover), name, type, place, description, area, full address, PIN code, map link, price, guests, bedrooms, bathrooms, amenities, and the **owner's name and phone**. A "Show to guests" switch hides a listing without deleting it.

What guests see: everything except the owner's phone number. The full address and map link are shown to the guest only after the host accepts (in My trips and in the WhatsApp confirmation).

The admin page's **Owners and homestays** tab lists every owner (account phone, email, join date, totals) and, under each, their homestays with full address and the private owner contact.

## Kinds of stay

Every listing has a kind of stay: Homestays, PG and co-living, Long-term rentals, Villas, Beach stays, Serviced apartments or Farmstays. The home page has a "Stay your way" section listing them, and the stays list has filter buttons for each kind (they combine with the city filter).

PG and co-living and Long-term rentals are **priced per month**. Guests must book at least 30 days, and the total is the monthly rent charged by the day (rent × days ÷ 30). Owners choose the kind of stay in the host page editor; the list of kinds is in `server/seed.js` (`categories`).

## How the booking flow works

1. A logged-in guest picks a stay and sends a request (dates, guests, WhatsApp number).
2. The admin page gets a **New stay request** notification instantly, and the request appears on that owner's host page only.
3. The host accepts or declines.
4. The **same** admin notification updates to Accepted or Declined (it moves to the top and flashes).
5. The guest gets a WhatsApp message from the business number:
   - Accepted: booking details, the address, plus your payment QR image.
   - Declined: a short note, including the host's note if they wrote one.
6. The guest's **My trips** section updates live.

Admin also gets notifications when a new owner signs up and when a homestay is listed. Live updates use Server-Sent Events, and each person only receives events they're allowed to see.

## Your payment QR

Put your QR image at `public/assets/payment-qr.png` (or `.jpg`). It's picked up automatically and replaces the sample placeholder. Use PNG or JPG: WhatsApp doesn't accept SVG images.

## Turning on real WhatsApp messages

Right now messages are **simulated**: they're built exactly as they'd be sent and shown on the admin and host pages, but not delivered. To send for real through the Meta WhatsApp Cloud API, set these environment variables before starting:

```
WHATSAPP_TOKEN=...              # permanent access token (Meta Business > System users)
WHATSAPP_PHONE_NUMBER_ID=...    # ID of your business phone number
PUBLIC_BASE_URL=https://your-domain.com   # public URL so Meta can fetch the QR image
BUSINESS_WHATSAPP="+91 98450 00000"       # shown as the sender on previews
```

On Windows PowerShell, for example: `$env:WHATSAPP_TOKEN="..."; npm start`

Important: WhatsApp only allows free-form messages within 24 hours of the guest last messaging you. For messages you start (which a booking confirmation usually is), Meta requires an **approved message template**. Create a template with an image header and body variables (name, stay, dates, total, booking ID), then change the request body in `server/whatsapp.js` to `type: "template"`.

## Before going live

- Change the admin password (`ADMIN_PASSWORD`) and remove the demo host accounts from `data/db.json`, or start with `npm run reset` after editing `server/seed.js`.
- Serve the site over **https** (set `PUBLIC_BASE_URL=https://...` so the login cookie is marked Secure).
- There is no "forgot password" yet; an admin would need to reset it by hand.
- Replace the sample listings and photos in `server/seed.js` with your own, or remove them and let owners add theirs.
- `data/db.json` is fine for a small site. Move to a real database (SQLite, Postgres) if traffic grows.

## Files

```
server.js            HTTP server, API, permissions, live events
server/auth.js       passwords, sessions, login limits
server/seed.js       cities, demo accounts, sample stays (first start only)
server/store.js      JSON file storage
server/whatsapp.js   message text, QR, Meta Cloud API sender
public/index.html    guest page       public/js/guest.js
public/login.html    login / sign up  public/js/login.js
public/host.html     host page        public/js/host.js
public/admin.html    admin page       public/js/admin.js
public/css/          styles (base.css is shared)
public/fonts/        Figtree (SIL Open Font License, see OFL.txt)
```
