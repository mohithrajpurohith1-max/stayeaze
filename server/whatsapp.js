// WhatsApp sender.
// With no credentials it runs in "simulated" mode: the message is built exactly as it would be sent,
// saved to the outbox and shown on the admin page. Set the env vars below to send for real via the
// Meta WhatsApp Cloud API.
//
//   WHATSAPP_TOKEN            permanent access token from Meta Business
//   WHATSAPP_PHONE_NUMBER_ID  the phone number ID of your business number
//   PUBLIC_BASE_URL           public https URL of this site (Meta must be able to fetch the QR image)
//   BUSINESS_WHATSAPP         your business number as guests see it, e.g. +91 98450 00000
//
// Note: Meta only delivers free-form messages within 24 hours of the guest messaging you. For
// business-initiated messages you need an approved template; see README.md.

const fs = require('fs');
const path = require('path');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const config = {
  token: process.env.WHATSAPP_TOKEN || '',
  phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
  baseUrl: (process.env.PUBLIC_BASE_URL || '').replace(/\/$/, ''),
  businessNumber: process.env.BUSINESS_WHATSAPP || '+91 00000 00000',
};

const live = () => Boolean(config.token && config.phoneNumberId && config.baseUrl);

// Your fixed payment QR. Drop your own image at public/assets/payment-qr.png (or .jpg).
function qrPath() {
  for (const name of ['payment-qr.png', 'payment-qr.jpg', 'payment-qr.jpeg']) {
    if (fs.existsSync(path.join(PUBLIC_DIR, 'assets', name))) return `/assets/${name}`;
  }
  return '/assets/payment-qr.svg'; // placeholder
}

function normalisePhone(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.length === 10) d = '91' + d; // assume India when no country code
  return d;
}

const inr = (n) => '₹' + Number(n).toLocaleString('en-IN');
const day = (iso) => new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

function buildMessage(booking, stay, city) {
  if (booking.status === 'accepted') {
    return {
      kind: 'confirmation',
      withQr: true,
      text:
`Hi ${booking.name.split(' ')[0]}, your stay is confirmed! ✨

*${stay.title}*
${[stay.address || `${stay.area}, ${city.name}`, stay.pincode].filter(Boolean).join(' ')}${stay.mapUrl ? `\nMap: ${stay.mapUrl}` : ''}

Check-in: ${day(booking.checkIn)}
Check-out: ${day(booking.checkOut)}
${booking.unit === 'month' ? `${booking.nights} days (monthly stay)` : `${booking.nights} night${booking.nights > 1 ? 's' : ''}`} · ${booking.guests} guest${booking.guests > 1 ? 's' : ''}

Total: *${inr(booking.total)}*
Booking ID: ${booking.code}

To lock in your booking, please pay using the QR code above and reply here with a screenshot of the payment.

See you soon,
StayEaze`,
    };
  }
  return {
    kind: 'declined',
    withQr: false,
    text:
`Hi ${booking.name.split(' ')[0]}, thanks for your request for *${stay.title}* (${day(booking.checkIn)} to ${day(booking.checkOut)}).

Unfortunately the host can’t take this booking.${booking.hostNote ? `\nNote from the host: ${booking.hostNote}` : ''}

Reply here and we’ll help you find another stay in ${city.name}.

StayEaze`,
  };
}

async function send({ booking, stay, city }) {
  const msg = buildMessage(booking, stay, city);
  const to = normalisePhone(booking.phone);
  const qr = msg.withQr ? qrPath() : null;
  const record = {
    to,
    from: config.businessNumber,
    kind: msg.kind,
    text: msg.text,
    qr,
    mode: live() ? 'live' : 'simulated',
    status: live() ? 'sending' : 'simulated',
    error: null,
  };

  if (!live()) return record;

  try {
    const body = qr
      ? { messaging_product: 'whatsapp', to, type: 'image', image: { link: config.baseUrl + qr, caption: msg.text } }
      : { messaging_product: 'whatsapp', to, type: 'text', text: { body: msg.text } };
    const res = await fetch(`https://graph.facebook.com/v21.0/${config.phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    record.status = 'sent';
    record.providerId = data?.messages?.[0]?.id || null;
  } catch (err) {
    record.status = 'failed';
    record.error = err.message;
  }
  return record;
}

module.exports = { send, live, config, normalisePhone };
