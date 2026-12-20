// Image upload storage abstraction: Vercel Blob in production, local public/uploads in development.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const UPLOADS_DIR = path.join(__dirname, '..', 'public', 'uploads');
const MAX_BYTES = 8e6;

function parseDataUrl(dataUrl) {
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!match) {
    const err = new Error('Upload a JPG, PNG or WebP image.');
    err.status = 400;
    throw err;
  }
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length > MAX_BYTES) {
    const err = new Error('Images must be under 8 MB.');
    err.status = 400;
    throw err;
  }
  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const contentType = `image/${match[1]}`;
  const filename = `${crypto.randomBytes(12).toString('hex')}.${ext}`;
  return { buf, ext, contentType, filename };
}

const getBlobToken = () => process.env.BLOB_READ_WRITE_TOKEN || process.env.MBLOB_READ_WRITE_TOKEN || '';

function mode() {
  if (getBlobToken()) return 'vercel-blob';
  if (process.env.VERCEL) return 'unconfigured';
  return 'local';
}

async function saveImage(dataUrl) {
  const { buf, contentType, filename } = parseDataUrl(dataUrl);
  const currentMode = mode();
  const blobToken = getBlobToken();

  if (currentMode === 'vercel-blob') {
    const { put } = require('@vercel/blob');
    const blob = await put(`uploads/${filename}`, buf, {
      access: 'public',
      contentType,
      addRandomSuffix: false,
      token: blobToken,
    });
    return { url: blob.url };
  }

  if (currentMode === 'unconfigured') {
    const err = new Error('Image storage is not configured. Set BLOB_READ_WRITE_TOKEN in Vercel.');
    err.status = 503;
    throw err;
  }

  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  fs.writeFileSync(path.join(UPLOADS_DIR, filename), buf);
  return { url: `/uploads/${filename}` };
}

module.exports = { saveImage, parseDataUrl, mode, UPLOADS_DIR };
