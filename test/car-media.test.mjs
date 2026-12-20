import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import handler from '../api/car-media.mjs';
import { deviceId, issuePairing, parseProof, uploadRules, retainMedia } from '../lib/car-media.mjs';

const secret = 'server-side-test-secret';
const device = 'd'.repeat(32);
const now = Date.UTC(2026, 11, 20);
const origin = 'https://sample.public.blob.vercel-storage.com/';
const imagePath = (pair, extension = 'jpg') => `car-media/${deviceId(device)}/wallpaper/${pair.session}.${extension}`;

test('a fresh QR grants a bounded upload with automatic expiration', () => {
  const p = issuePairing(device, 'wallpaper', secret, now);
  assert.deepEqual(uploadRules(imagePath(p), p.uploadProof, secret, now), {
    ttlDays: 7, maximumSizeInBytes: 20 * 1024 * 1024, validUntil: now + 600_000,
    addRandomSuffix: false, allowOverwrite: false, allowedContentTypes: ['image/jpeg'], cacheControlMaxAge: 3600
  });
});
test('rejects an old QR, wrong signature, wrong session, and unsafe types', () => {
  const p = issuePairing(device, 'wallpaper', secret, now);
  assert.throws(() => parseProof(p.uploadProof, secret, p.expires), /expired/);
  assert.throws(() => parseProof(p.uploadProof, 'wrong', now), /Scan/);
  assert.throws(() => uploadRules(imagePath({ session: 'a'.repeat(32) }), p.uploadProof, secret, now), /match/);
  for (const ext of ['svg', 'gif', 'html']) assert.throws(() => uploadRules(imagePath(p, ext), p.uploadProof, secret, now), /match/);
});
test('GIF retains the extension the car expects', () => {
  const p = issuePairing(device, 'gif', secret, now);
  const path = `car-media/${deviceId(device)}/gif/${p.session}.gif`;
  assert.deepEqual(uploadRules(path, p.uploadProof, secret, now).allowedContentTypes, ['image/gif']);
});
test('retains the current image and only then schedules the previous one to expire', async () => {
  const next = imagePath({ session: 'b'.repeat(32) });
  const old = imagePath({ session: 'c'.repeat(32) });
  const calls = [];
  const store = {
    head: async (path) => ({ url: origin + path, uploadedAt: new Date(now - 2.5 * 86_400_000) }),
    setTtl: async (...args) => calls.push(args),
    del: async () => assert.fail('Image should not be immediately deleted')
  };
  assert.deepEqual(await retainMedia({ deviceSecret: device, kind: 'wallpaper', url: origin + next, previous: origin + old }, store, now), { retired: true });
  assert.deepEqual(calls, [[next, { ttlDays: null }], [old, { ttlDays: 9 }]]);
  await assert.rejects(retainMedia({ deviceSecret: device, kind: 'wallpaper', url: origin + next.replace(deviceId(device), 'e'.repeat(32)) }, store, now), /Not a wallpaper/);
});
test('retention failure cannot expire the older active image', async () => {
  const next = imagePath({ session: 'b'.repeat(32) });
  const old = imagePath({ session: 'c'.repeat(32) });
  const calls = [];
  const store = {
    head: async (path) => ({ url: origin + path }),
    setTtl: async (...args) => { calls.push(args); throw new Error('storage outage'); },
    del: async () => assert.fail()
  };
  await assert.rejects(retainMedia({ deviceSecret: device, kind: 'wallpaper', url: origin + next, previous: origin + old }, store, now), /outage/);
  assert.deepEqual(calls, [[next, { ttlDays: null }]]);
});
test('Vercel handler returns a real SDK client token, but only with the QR proof', async () => {
  const orig = process.env.BLOB_READ_WRITE_TOKEN;
  process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_teststore_' + randomBytes(16).toString('hex');
  const call = async (body, origin = 'https://car.test') => {
    const result = {};
    await handler({ method: 'POST', headers: { host: 'car.test', origin }, body }, {
      setHeader() {}, status(status) { result.status = status; return this; }, json(body) { result.body = body; }
    });
    return result;
  };
  try {
    const { body: pair, status } = await call({ action: 'pair', deviceSecret: device, kind: 'wallpaper' });
    assert.equal(status, 200);
    const body = { type: 'blob.generate-client-token', payload: { pathname: imagePath(pair), multipart: false } };
    assert.equal((await call(body)).status, 400);
    body.payload.clientPayload = pair.uploadProof;
    const valid = await call(body);
    assert.equal(valid.status, 200);
    assert.match(valid.body.clientToken, /^vercel_blob_client_/);
    assert.equal((await call(body, 'https://other.test')).status, 403);
  } finally {
    if (orig === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
    else process.env.BLOB_READ_WRITE_TOKEN = orig;
  }
});

test('paired media relay only publishes valid URLs under the correct session', async () => {
  const { relayPath, relayUrl } = await import('../lib/car-media.mjs');
  const pairing = issuePairing(device, 'wallpaper', secret, now);
  const pair = parseProof(pairing.uploadProof, secret, now);
  assert.match(relayPath(pair), /^car-relay\//);
  assert.equal(relayUrl(origin + imagePath(pair), pair), origin + imagePath(pair));
  assert.throws(() => relayUrl(origin + imagePath({session:'a'.repeat(32)}), pair), /match/);
  assert.throws(() => relayUrl('javascript:alert(1)', pair), /Invalid/);
  assert.equal(relayUrl('https://example.com/image.png', pair), 'https://example.com/image.png');
});
