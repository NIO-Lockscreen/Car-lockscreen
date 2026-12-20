import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const TRANSFER_DAYS = 7;
export const MAX_BYTES = 20 * 1024 * 1024;
export const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif' };
const HEX = /^[a-f0-9]{32}$/;
const KIND = /^(wallpaper|gif)$/;
const PATH = /^car-media\/([a-f0-9]{32})\/(wallpaper|gif)\/([a-f0-9]{32})\.(jpg|png|webp|avif|gif)$/;
export const deviceId = (secret) => typeof secret === 'string' && HEX.test(secret)
  ? createHash('sha256').update(secret).digest('hex').slice(0, 32) : null;
function sign(value, secret) {
  return createHmac('sha256', secret).update('car-media-v1.').update(value).digest('base64url');
}
export function issuePairing(device, kind, secret, now = Date.now()) {
  const id = deviceId(device);
  if (!id || !KIND.test(kind)) throw new Error('Invalid pairing request.');
  const session = randomBytes(16).toString('hex');
  const expires = now + 10 * 60_000;
  const payload = Buffer.from(JSON.stringify({ id, kind, session, expires })).toString('base64url');
  return { session, uploadProof: payload + '.' + sign(payload, secret), expires };
}
export function parseProof(proof, secret, now = Date.now()) {
  if (typeof proof !== 'string' || !/^[\w-]{1,300}\.[\w-]{43}$/.test(proof)) throw new Error('Scan a new QR code.');
  const [payload, mac] = proof.split('.');
  if (!timingSafeEqual(Buffer.from(mac), Buffer.from(sign(payload, secret)))) throw new Error('Scan a new QR code.');
  const pair = JSON.parse(Buffer.from(payload, 'base64url').toString());
  if (!HEX.test(pair.id) || !HEX.test(pair.session) || !KIND.test(pair.kind) ||
      !Number.isSafeInteger(pair.expires) || pair.expires <= now) throw new Error('QR code expired; scan a new one.');
  return pair;
}
export function mediaPath(pathname) {
  const m = typeof pathname === 'string' && PATH.exec(pathname);
  if (!m || (m[2] === 'gif') !== (m[4] === 'gif')) return null;
  return { device: m[1], kind: m[2], session: m[3], ext: m[4] };
}
export function uploadRules(pathname, proof, secret, now = Date.now()) {
  const pair = parseProof(proof, secret, now);
  const path = mediaPath(pathname);
  if (!path || path.device !== pair.id || path.kind !== pair.kind || path.session !== pair.session) throw new Error('That upload does not match the QR code.');
  return { allowedContentTypes: [TYPES[path.ext]], maximumSizeInBytes: MAX_BYTES,
    validUntil: pair.expires, addRandomSuffix: false, allowOverwrite: false,
    ttlDays: TRANSFER_DAYS, cacheControlMaxAge: 3600 };
}
export function ownedMedia(url, device, kind) {
  if (typeof url !== 'string' || !device || !KIND.test(kind)) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.port || u.username || u.password || u.search || u.hash ||
        !/^[a-z\d-]+\.public\.blob\.vercel-storage\.com$/i.test(u.hostname)) return null;
    const pathname = u.pathname.slice(1);
    const path = mediaPath(pathname);
    return path?.device === device && path.kind === kind ? { pathname, url: u.href } : null;
  } catch { return null; }
}
export async function retainMedia({ deviceSecret, kind, url, previous }, storage, now = Date.now()) {
  const device = deviceId(deviceSecret);
  const active = ownedMedia(url, device, kind);
  if (!active) throw new Error('Not a wallpaper owned by this screen.');
  const blob = await storage.head(active.pathname);
  if (blob.url !== active.url) throw new Error('Storage URL does not match.');
  await storage.setTtl(active.pathname, { ttlDays: null });
  const old = ownedMedia(previous, device, kind);
  if (old && old.pathname !== active.pathname) {
    try {
      const oldBlob = await storage.head(old.pathname);
      if (oldBlob.url !== old.url) return { retired: false };
      const ageDays = Math.max(0, Math.floor((now - new Date(oldBlob.uploadedAt).getTime()) / 86_400_000));
      if (ageDays + TRANSFER_DAYS <= 730) await storage.setTtl(old.pathname, { ttlDays: ageDays + TRANSFER_DAYS });
      else await storage.del(old.pathname);
    } catch { return { retired: false }; }
  }
  return { retired: true };
}

export const relayPath = (pair) => `car-relay/${pair.id}/${pair.kind}/${pair.session}.json`;
export function relayUrl(value, pair) {
  if (typeof value !== 'string' || value.length > 2048) throw new Error('Invalid image link.');
  const u = new URL(value);
  if (!/^https?:$/.test(u.protocol) || u.username || u.password ||
      (pair.kind === 'gif' && !u.pathname.toLowerCase().endsWith('.gif'))) throw new Error('Invalid image link.');
  if (/\.public\.blob\.vercel-storage\.com$/i.test(u.hostname) && u.pathname.startsWith('/car-media/')) {
    const path = mediaPath(u.pathname.slice(1));
    if (!path || path.device !== pair.id || path.kind !== pair.kind || path.session !== pair.session) {
      throw new Error('That upload does not match the QR code.');
    }
  }
  return u.href;
}
